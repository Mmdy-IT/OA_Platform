from __future__ import annotations

import hashlib
import json
import logging
import os
import socket
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from . import db as db_module
from . import scm_sync
from .db import db_cursor, utcnow


logger = logging.getLogger(__name__)

ACTIVE_STATUSES = {"pending", "processing", "retry_wait"}
RETRYABLE_STATUSES = {"failed", "blocked", "canceled"}
RETRY_DELAYS_SECONDS = (60, 300, 900, 3600, 21600, 21600, 21600, 21600)

_SNAPSHOT_KEYS = (
    "id",
    "contract_no",
    "contract_code",
    "title",
    "template_id",
    "template_name",
    "template_version",
    "template_category",
    "template_content",
    "fields_schema",
    "field_values",
    "table_adjustments",
    "bundle_id",
    "bundle",
    "status",
    "creator_id",
    "creator_name",
    "reviewer_id",
    "reviewer_name",
    "reviewed_at",
    "review_comment",
    "template_sync_scm",
)


class SyncJobStateError(RuntimeError):
    """Raised when a persistent sync job cannot enter the requested state."""


def _json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _loads(value: Any, fallback: Any) -> Any:
    try:
        parsed = json.loads(str(value or ""))
    except (TypeError, ValueError):
        return fallback
    return parsed if isinstance(parsed, type(fallback)) else fallback


def _parse_iso(value: Any) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _publication_snapshot(contract: dict[str, Any]) -> dict[str, Any]:
    return {
        key: contract.get(key)
        for key in _SNAPSHOT_KEYS
        if key in contract
    }


def _snapshot_hash(contract: dict[str, Any]) -> str:
    return hashlib.sha256(_json(_publication_snapshot(contract)).encode("utf-8")).hexdigest()


def _max_attempts() -> int:
    try:
        return max(int(os.getenv("OA_SCM_MAX_ATTEMPTS", "8")), 1)
    except ValueError:
        return 8


def _lease_seconds() -> int:
    try:
        configured = int(os.getenv("OA_SCM_LEASE_SECONDS", "180"))
        timeout = float(scm_sync.get_settings().get("timeout_seconds") or 15)
    except (TypeError, ValueError):
        configured = 180
        timeout = 15
    return max(configured, int(timeout * 2) + 30, 30)


def _worker_id() -> str:
    return f"{socket.gethostname()}:{os.getpid()}:{os.urandom(4).hex()}"[:100]


def _config_error() -> scm_sync.ScmSyncError | None:
    return scm_sync.configuration_error(scm_sync.get_settings())


def create_job(
    conn,
    *,
    contract_id: int,
    target_contract_id: int,
    contract: dict[str, Any],
    now: str | None = None,
) -> tuple[int, bool]:
    timestamp = now or utcnow()
    snapshot = _publication_snapshot(contract)
    snapshot_json = _json(snapshot)
    sync_key = f"oa-contract:{target_contract_id}:{_snapshot_hash(contract)}"
    existing = conn.execute(
        "SELECT id FROM contract_scm_sync_jobs WHERE sync_key = ?",
        (sync_key,),
    ).fetchone()
    if existing:
        return int(existing["id"]), False

    payload = scm_sync.extract_publish_payload(contract)
    config_error = _config_error()
    status = "blocked" if config_error is not None else "pending"
    conn.execute(
        """
        INSERT INTO contract_scm_sync_jobs(
            contract_id, target_contract_id, sync_key, status,
            attempt_count, max_attempts, next_retry_at, locked_until,
            worker_id, last_error_code, last_error_message, last_http_status,
            scm_contract_id, result_json, snapshot_json, payload_json,
            pdf_path, pdf_sha256, created_at, started_at, finished_at, updated_at
        ) VALUES (?, ?, ?, ?, 0, ?, NULL, NULL, '', ?, ?, NULL, NULL, '{}', ?, ?, '', '', ?, NULL, NULL, ?)
        """,
        (
            contract_id,
            target_contract_id,
            sync_key,
            status,
            _max_attempts(),
            config_error.code if config_error else "",
            str(config_error or ""),
            snapshot_json,
            _json(payload),
            timestamp,
            timestamp,
        ),
    )
    row = conn.execute(
        "SELECT id FROM contract_scm_sync_jobs WHERE sync_key = ?",
        (sync_key,),
    ).fetchone()
    return int(row["id"]), True


def _retry_delay(attempt_count: int) -> timedelta:
    index = max(min(attempt_count - 1, len(RETRY_DELAYS_SECONDS) - 1), 0)
    return timedelta(seconds=RETRY_DELAYS_SECONDS[index])


def _job_public(row, *, include_result: bool = False) -> dict[str, Any]:
    status = str(row["status"])
    data = {
        "id": int(row["id"]),
        "contract_id": int(row["contract_id"]),
        "target_contract_id": int(row["target_contract_id"]),
        "status": status,
        "attempt_count": int(row["attempt_count"] or 0),
        "max_attempts": int(row["max_attempts"] or 0),
        "next_retry_at": row["next_retry_at"],
        "last_error_code": str(row["last_error_code"] or ""),
        "last_error_message": str(row["last_error_message"] or ""),
        "last_http_status": row["last_http_status"],
        "scm_contract_id": row["scm_contract_id"],
        "created_at": row["created_at"],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
        "updated_at": row["updated_at"],
        "can_retry": status in RETRYABLE_STATUSES,
    }
    if include_result and status == "succeeded":
        data["scm_contract"] = _loads(row["result_json"], {})
    return data


def get_job(conn, job_id: int):
    return conn.execute(
        "SELECT * FROM contract_scm_sync_jobs WHERE id = ?",
        (job_id,),
    ).fetchone()


def contract_sync_info(conn, contract_id: int) -> dict[str, Any]:
    contract = conn.execute(
        """
        SELECT id, template_id, bundle_id, status
          FROM contracts
         WHERE id = ?
        """,
        (contract_id,),
    ).fetchone()
    if not contract:
        return {"status": "not_required", "can_retry": False}

    contract_ids = [contract_id]
    primary_id = contract_id
    if contract["bundle_id"]:
        members = conn.execute(
            """
            SELECT id, template_category
              FROM contracts
             WHERE bundle_id = ?
             ORDER BY id ASC
            """,
            (contract["bundle_id"],),
        ).fetchall()
        contract_ids = [int(item["id"]) for item in members]
        primary = next(
            (
                item
                for item in members
                if str(item["template_category"] or "") != "通用类"
            ),
            None,
        )
        if primary is not None:
            primary_id = int(primary["id"])

    placeholders = ", ".join(["?"] * len(contract_ids))
    row = conn.execute(
        f"""
        SELECT *
          FROM contract_scm_sync_jobs
         WHERE target_contract_id = ?
            OR contract_id IN ({placeholders})
         ORDER BY id DESC
         LIMIT 1
        """,
        (primary_id, *contract_ids),
    ).fetchone()
    if row:
        return _job_public(row)

    template_sync = False
    if contract["template_id"] is not None:
        template = conn.execute(
            "SELECT sync_scm FROM templates WHERE id = ?",
            (contract["template_id"],),
        ).fetchone()
        template_sync = bool(template and template["sync_scm"])
    if not row:
        return {
            "id": None,
            "status": "not_queued" if template_sync else "not_required",
            "attempt_count": 0,
            "max_attempts": _max_attempts(),
            "next_retry_at": None,
            "last_error_code": "",
            "last_error_message": "",
            "last_http_status": None,
            "scm_contract_id": None,
            "created_at": None,
            "started_at": None,
            "finished_at": None,
            "updated_at": None,
            "can_retry": (
                template_sync and str(contract["status"]) == "approved"
            ),
        }


def reset_for_manual_retry(conn, job_id: int) -> None:
    row = get_job(conn, job_id)
    if not row:
        raise SyncJobStateError("同步任务不存在")
    if str(row["status"]) == "processing":
        raise SyncJobStateError("合同正在同步，请稍后再试")
    if str(row["status"]) == "succeeded":
        raise SyncJobStateError("合同已经同步成功，无需重复提交")
    timestamp = utcnow()
    cursor = conn.execute(
        """
        UPDATE contract_scm_sync_jobs
           SET status = 'pending',
               attempt_count = 0,
               max_attempts = ?,
               next_retry_at = NULL,
               locked_until = NULL,
               worker_id = '',
               last_error_code = '',
               last_error_message = '',
               last_http_status = NULL,
               finished_at = NULL,
               updated_at = ?
         WHERE id = ?
           AND status IN ('pending', 'retry_wait', 'failed', 'blocked', 'canceled')
        """,
        (_max_attempts(), timestamp, job_id),
    )
    if int(cursor.rowcount or 0) != 1:
        raise SyncJobStateError("同步任务状态已变化，请刷新后重试")


def _mark_attempt_started(job_id: int) -> int:
    timestamp = utcnow()
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE contract_scm_sync_jobs
               SET attempt_count = attempt_count + 1,
                   started_at = COALESCE(started_at, ?),
                   updated_at = ?
             WHERE id = ?
            """,
            (timestamp, timestamp, job_id),
        )
        row = conn.execute(
            "SELECT attempt_count FROM contract_scm_sync_jobs WHERE id = ?",
            (job_id,),
        ).fetchone()
    return int(row["attempt_count"] or 0)


def _claim_row(row, *, force: bool = False) -> bool:
    now = utcnow()
    status = str(row["status"])
    if status == "processing":
        locked = _parse_iso(row["locked_until"])
        if locked and locked > _parse_iso(now):
            return False
        condition = (
            "id = ? AND status = 'processing' "
            "AND COALESCE(locked_until, '') = ?"
        )
        params: tuple[Any, ...] = (
            int(row["id"]),
            str(row["locked_until"] or ""),
        )
    elif status == "retry_wait":
        retry_at = _parse_iso(row["next_retry_at"])
        if not force and retry_at and retry_at > _parse_iso(now):
            return False
        condition = "id = ? AND status = 'retry_wait'"
        params = (int(row["id"]),)
    elif status in {"pending", "failed", "blocked", "canceled"}:
        if status != "pending" and not force:
            return False
        condition = "id = ? AND status = ?"
        params = (int(row["id"]), status)
    elif status == "succeeded":
        return False
    else:
        return False

    lease_until = (
        _parse_iso(now) + timedelta(seconds=_lease_seconds())
    ).astimezone(timezone.utc).isoformat(timespec="seconds")
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            f"""
            UPDATE contract_scm_sync_jobs
               SET status = 'processing',
                   locked_until = ?,
                   worker_id = ?,
                   updated_at = ?
             WHERE {condition}
            """,
            (lease_until, _worker_id(), now, *params),
        )
    return cursor.rowcount == 1


def _claim_specific(job_id: int, *, force: bool = False) -> bool:
    with db_cursor() as conn:
        row = get_job(conn, job_id)
    return bool(row and _claim_row(row, force=force))


def _claim_next() -> int | None:
    now = utcnow()
    with db_cursor() as conn:
        rows = conn.execute(
            """
            SELECT *
              FROM contract_scm_sync_jobs
             WHERE status = 'pending'
                OR (status = 'retry_wait' AND next_retry_at <= ?)
                OR (status = 'processing' AND locked_until < ?)
             ORDER BY id ASC
             LIMIT 20
            """,
            (now, now),
        ).fetchall()
    for row in rows:
        if _claim_row(row):
            return int(row["id"])
    return None


def _resolve_pdf_path(relative_path: str) -> Path:
    data_root = Path(db_module.DATA_DIR).resolve()
    sync_root = (data_root / "scm_sync").resolve()
    path = (data_root / relative_path).resolve()
    if sync_root != path and sync_root not in path.parents:
        raise ValueError("SCM 同步 PDF 路径超出数据目录")
    return path


def _write_pdf(job_id: int, payload_bytes: bytes) -> tuple[str, str]:
    data_root = Path(db_module.DATA_DIR).resolve()
    directory = data_root / "scm_sync" / str(job_id)
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / "contract.pdf"
    fd, temp_name = tempfile.mkstemp(prefix=".contract-", suffix=".pdf", dir=directory)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(payload_bytes)
        os.replace(temp_name, target)
    except Exception:
        Path(temp_name).unlink(missing_ok=True)
        raise
    relative = target.relative_to(data_root).as_posix()
    return relative, hashlib.sha256(payload_bytes).hexdigest()


def _prepare_pdf(row, snapshot: dict[str, Any]) -> tuple[dict[str, Any], bytes]:
    existing_path = str(row["pdf_path"] or "").strip()
    existing_sha = str(row["pdf_sha256"] or "").strip()
    if existing_path and existing_sha:
        path = _resolve_pdf_path(existing_path)
        if path.is_file():
            pdf_bytes = path.read_bytes()
            if hashlib.sha256(pdf_bytes).hexdigest() == existing_sha:
                return _loads(row["payload_json"], {}), pdf_bytes

    payload, pdf_bytes = scm_sync.prepare_contract_publication(snapshot)
    relative, digest = _write_pdf(int(row["id"]), pdf_bytes)
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE contract_scm_sync_jobs
               SET payload_json = ?, pdf_path = ?, pdf_sha256 = ?, updated_at = ?
             WHERE id = ?
            """,
            (_json(payload), relative, digest, utcnow(), int(row["id"])),
        )
    return payload, pdf_bytes


def _mark_blocked(job_id: int, error: scm_sync.ScmSyncError) -> None:
    timestamp = utcnow()
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE contract_scm_sync_jobs
               SET status = 'blocked',
                   locked_until = NULL,
                   worker_id = '',
                   last_error_code = ?,
                   last_error_message = ?,
                   last_http_status = ?,
                   finished_at = ?,
                   updated_at = ?
             WHERE id = ?
            """,
            (
                error.code,
                str(error),
                error.http_status,
                timestamp,
                timestamp,
                job_id,
            ),
        )


def _mark_success(job_id: int, result: dict[str, Any]) -> None:
    timestamp = utcnow()
    scm_id = result.get("id")
    try:
        scm_contract_id = int(scm_id) if scm_id is not None else None
    except (TypeError, ValueError):
        scm_contract_id = None
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE contract_scm_sync_jobs
               SET status = 'succeeded',
                   locked_until = NULL,
                   worker_id = '',
                   next_retry_at = NULL,
                   last_error_code = '',
                   last_error_message = '',
                   last_http_status = NULL,
                   scm_contract_id = ?,
                   result_json = ?,
                   finished_at = ?,
                   updated_at = ?
             WHERE id = ?
            """,
            (
                scm_contract_id,
                _json(result),
                timestamp,
                timestamp,
                job_id,
            ),
        )


def _mark_failure(
    job_id: int,
    *,
    attempt_count: int,
    error: scm_sync.ScmSyncError,
) -> None:
    timestamp = utcnow()
    with db_cursor() as conn:
        row = conn.execute(
            "SELECT max_attempts FROM contract_scm_sync_jobs WHERE id = ?",
            (job_id,),
        ).fetchone()
    max_attempts = int(row["max_attempts"] or _max_attempts())
    will_retry = bool(error.retryable and attempt_count < max_attempts)
    next_retry_at = (
        (_parse_iso(timestamp) + _retry_delay(attempt_count))
        .astimezone(timezone.utc)
        .isoformat(timespec="seconds")
        if will_retry
        else None
    )
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE contract_scm_sync_jobs
               SET status = ?,
                   next_retry_at = ?,
                   locked_until = NULL,
                   worker_id = '',
                   last_error_code = ?,
                   last_error_message = ?,
                   last_http_status = ?,
                   finished_at = ?,
                   updated_at = ?
             WHERE id = ?
            """,
            (
                "retry_wait" if will_retry else "failed",
                next_retry_at,
                error.code,
                str(error),
                error.http_status,
                None if will_retry else timestamp,
                timestamp,
                job_id,
            ),
        )


def _execute_claimed(job_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        row = get_job(conn, job_id)
    if not row:
        return None

    config_error = _config_error()
    if config_error is not None:
        _mark_blocked(job_id, config_error)
        with db_cursor() as conn:
            return _job_public(get_job(conn, job_id))

    snapshot = _loads(row["snapshot_json"], {})
    attempt_count: int | None = None
    try:
        payload, pdf_bytes = _prepare_pdf(row, snapshot)
        attempt_count = _mark_attempt_started(job_id)
        result = scm_sync.publish_prepared_contract(snapshot, payload, pdf_bytes)
    except scm_sync.ScmSyncError as exc:
        if attempt_count is None:
            attempt_count = _mark_attempt_started(job_id)
        _mark_failure(
            job_id,
            attempt_count=attempt_count,
            error=exc,
        )
        logger.warning("SCM sync job %s failed: %s", job_id, exc)
    except Exception as exc:
        logger.exception("Unexpected SCM sync job failure %s", job_id)
        if attempt_count is None:
            attempt_count = _mark_attempt_started(job_id)
        _mark_failure(
            job_id,
            attempt_count=attempt_count,
            error=scm_sync.ScmSyncError(
                "供应链同步发生内部错误，请联系管理员",
                code="unexpected_error",
                retryable=False,
            ),
        )
    else:
        _mark_success(job_id, result)
        logger.info("SCM sync job %s completed", job_id)

    with db_cursor() as conn:
        updated = get_job(conn, job_id)
        return _job_public(updated, include_result=True)


def process_job(job_id: int, *, force: bool = False) -> dict[str, Any] | None:
    if not _claim_specific(job_id, force=force):
        with db_cursor() as conn:
            row = get_job(conn, job_id)
            return _job_public(row, include_result=True) if row else None
    return _execute_claimed(job_id)


def release_blocked_jobs() -> int:
    if _config_error() is not None:
        return 0
    timestamp = utcnow()
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            """
            UPDATE contract_scm_sync_jobs
               SET status = 'pending',
                   next_retry_at = NULL,
                   last_error_code = '',
                   last_error_message = '',
                   last_http_status = NULL,
                   finished_at = NULL,
                   updated_at = ?
             WHERE status = 'blocked'
               AND last_error_code IN ('disabled', 'missing_base_url')
            """,
            (timestamp,),
        )
    return max(int(cursor.rowcount or 0), 0)


def run_due_jobs(limit: int = 10) -> int:
    release_blocked_jobs()
    processed = 0
    while processed < max(limit, 1):
        job_id = _claim_next()
        if job_id is None:
            break
        _execute_claimed(job_id)
        processed += 1
    return processed


def snapshot_paths_for_contracts(conn, contract_ids: list[int]) -> list[str]:
    if not contract_ids:
        return []
    placeholders = ", ".join(["?"] * len(contract_ids))
    rows = conn.execute(
        f"""
        SELECT DISTINCT pdf_path
          FROM contract_scm_sync_jobs
         WHERE (
                contract_id IN ({placeholders})
             OR target_contract_id IN ({placeholders})
         )
           AND pdf_path <> ''
        """,
        (*contract_ids, *contract_ids),
    ).fetchall()
    return [str(row["pdf_path"]) for row in rows if str(row["pdf_path"] or "").strip()]


def remove_snapshot_files(relative_paths: list[str]) -> None:
    directories: set[Path] = set()
    for relative in relative_paths:
        try:
            path = _resolve_pdf_path(relative)
        except ValueError:
            continue
        path.unlink(missing_ok=True)
        directories.add(path.parent)
    for directory in directories:
        try:
            directory.rmdir()
        except OSError:
            pass
