from __future__ import annotations

import asyncio
import json
import logging
import mimetypes
import os
import re
import secrets
import shutil
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from urllib.parse import quote, unquote

from fastapi import (
    BackgroundTasks,
    Depends,
    FastAPI,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from . import (
    approval_flows,
    bank_accounts,
    contract_archive,
    db as db_module,
    generic_approvals,
    inline_images,
    procurement,
    party_db,
    scm_sync,
    scm_sync_jobs,
    supply_chain,
    user_permissions,
    warehouse_db,
)
from .amounts import apply_auto_amounts, apply_table_row_auto_values
from .contract_number import (
    DEFAULT_CONTRACT_CODE,
    build_contract_number,
    next_contract_number,
    normalize_contract_code,
    normalize_party_code,
)
from .config import get_feishu_settings, password_login_enabled
from .db import BASE_DIR, db_cursor, init_db, utcnow
from .feishu import FeishuAuthError, get_feishu_client
from . import feishu_notify
from .field_validation import (
    invalid_field_summary,
    invalid_field_values,
    parse_multi_select_value,
)
from .importers import import_document
from .pdf import build_contract_pdf
from .richtext import (
    SYSTEM_PLACEHOLDER_KEYS,
    extract_placeholders,
    fields_from_placeholders,
    next_version,
    normalize_content,
)
from .roles import has_any_role, has_role, normalize_roles, primary_role, roles_from_values
from .schemas import (
    ContractCreate,
    ContractSubmitRequest,
    GenericApprovalCreate,
    GenericApprovalDraftSubmit,
    GenericApprovalDraftUpdate,
    GenericApprovalRequirementsRequest,
    ContractUpdate,
    ApprovalFlowPayload,
    ApprovalCatalogPayload,
    ApprovalAccessPayload,
    ApprovalGroupPayload,
    ApprovalHandoverPayload,
    ApprovalOrderPayload,
    APPROVAL_CATEGORIES,
    BatchReviewRequest,
    BankAccountInput,
    RelatedApprovalQuery,
    BundleRulePayload,
    LoginRequest,
    NotificationReadRequest,
    PartyCreate,
    PermissionRequestCreate,
    PermissionRequestReview,
    PermissionUpdate,
    PermissionModulePayload,
    ReviewRequest,
    TemplatePayload,
    normalize_field_values,
)
from .security import (
    SESSION_COOKIE,
    create_session,
    delete_session,
    get_current_user,
    require_permission,
    require_roles,
    verify_password,
)
from .tables import normalize_table_adjustments
from .user_permissions import resolve_access_profile
from .operations_routes import procurement_router, supply_router


FRONTEND_DIST = BASE_DIR / "frontend" / "dist"
MAX_TEMPLATE_IMPORT_BYTES = 12 * 1024 * 1024
FEISHU_STATE_COOKIE = "oa_feishu_state"
FEISHU_NEXT_COOKIE = "oa_feishu_next"
logger = logging.getLogger(__name__)


def require_approval_flow_access(
    user: dict = Depends(get_current_user),
) -> dict:
    if has_role(user, "admin"):
        return user
    granted = set(user.get("permissions") or [])
    if granted.intersection({"approval_flows", "templates", "approvals_catalog"}):
        return user
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="没有权限访问审批流程",
    )


ATTACHMENT_EXTENSIONS = {
    ".xlsx",
    ".xls",
    ".doc",
    ".docx",
    ".dox",
    ".pdf",
    ".png",
    ".jpg",
    ".jpeg",
    ".jfif",
    ".gif",
    ".bmp",
    ".webp",
    ".tif",
    ".tiff",
    ".svg",
    ".ico",
    ".heic",
    ".heif",
    ".avif",
}
MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
MAX_ATTACHMENTS_PER_CONTRACT = 30
TEMPLATE_APPROVAL_CATEGORY = "合同及用章"


def _template_approval_settings() -> dict:
    return {
        "allow_withdraw": True,
        "allow_edit": True,
        "notify_approver": True,
        "submitter_scope": "all",
        "submitter_departments": [],
        "submitter_user_ids": [],
    }


def _sync_template_approval(
    conn, template_id: int, *, created_by: int | None = None
) -> None:
    template = conn.execute(
        """
        SELECT name, category, description, status, is_published
          FROM templates
         WHERE id = ?
        """,
        (template_id,),
    ).fetchone()
    if not template:
        return
    now = utcnow()
    existing = conn.execute(
        "SELECT id FROM oa_approval_catalog WHERE template_id = ?",
        (template_id,),
    ).fetchone()
    if str(template["category"] or "").strip() == "通用类":
        if existing:
            conn.execute(
                """
                UPDATE oa_approval_catalog
                   SET status = 'disabled', updated_at = ?
                 WHERE id = ?
                """,
                (now, existing["id"]),
            )
        return
    if template["status"] != "active" and not existing:
        return
    approval_name = f"{template['name']}审批"[:120]
    description = str(template["description"] or "").strip()[:500]
    published = bool(template["is_published"])
    desired_status = (
        "active" if template["status"] == "active" and published else "disabled"
    )
    if existing:
        conn.execute(
            """
            UPDATE oa_approval_catalog
               SET name = ?, category = ?, description = ?,
                   status = ?,
                   updated_at = ?
             WHERE id = ?
            """,
            (
                approval_name,
                TEMPLATE_APPROVAL_CATEGORY,
                description,
                desired_status,
                now,
                existing["id"],
            ),
        )
        approval_flows.sync_template_flow_binding(conn, template_id)
        return
    sort_row = conn.execute(
        "SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM oa_approval_catalog"
    ).fetchone()
    next_sort_order = int(sort_row["next_order"] or 1) if sort_row else 1
    conn.execute(
        """
        INSERT INTO oa_approval_catalog(
            template_id, name, category, description, form_schema_json,
            settings_json, status, sort_order, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?)
        """,
        (
            template_id,
            approval_name,
            TEMPLATE_APPROVAL_CATEGORY,
            description,
            json.dumps(_template_approval_settings(), ensure_ascii=False),
            desired_status,
            next_sort_order,
            created_by,
            now,
            now,
        ),
    )
    approval_flows.sync_template_flow_binding(conn, template_id)


def _sync_existing_template_approvals() -> None:
    with db_cursor(commit=True) as conn:
        rows = conn.execute("SELECT id FROM templates ORDER BY id ASC").fetchall()
        for row in rows:
            _sync_template_approval(conn, int(row["id"]))


def _scm_worker_enabled() -> bool:
    return os.getenv("OA_SCM_WORKER_ENABLED", "true").strip().lower() not in {
        "0",
        "false",
        "no",
        "off",
    }


async def _scm_sync_worker_loop() -> None:
    while True:
        try:
            processed = await asyncio.to_thread(scm_sync_jobs.run_due_jobs)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("SCM 同步 Worker 执行失败")
            processed = 0
        if processed:
            await asyncio.sleep(0.2)
            continue
        try:
            interval = max(
                float(os.getenv("OA_SCM_WORKER_INTERVAL_SECONDS", "10")),
                0.5,
            )
        except ValueError:
            interval = 10.0
        await asyncio.sleep(interval)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    procurement.ensure_tables()
    supply_chain.ensure_tables()
    _sync_existing_template_approvals()
    worker_task = (
        asyncio.create_task(_scm_sync_worker_loop())
        if _scm_worker_enabled()
        else None
    )
    try:
        yield
    finally:
        if worker_task is not None:
            worker_task.cancel()
            with suppress(asyncio.CancelledError):
                await worker_task


app = FastAPI(
    title="绵绵聚道 · OA 平台",
    description="绵绵聚道内部协同办公平台，一期上线合同模板、合同起草、法务审核与 PDF 下载",
    version="1.0.0",
    lifespan=lifespan,
)

app.include_router(procurement_router)
app.include_router(supply_router)

cors_origins = [
    item.strip()
    for item in os.getenv("OA_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
    if item.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


def _load_json(raw: str | None, default):
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return default


def _attachments_root() -> Path:
    return Path(db_module.DATA_DIR) / "attachments"


def _inline_images_root() -> Path:
    return Path(db_module.DATA_DIR) / "contract-inline-images"


def _approval_upload_root() -> Path:
    return Path(db_module.DATA_DIR) / "approval_uploads"


def _attachment_dict(row) -> dict:
    return {
        "id": row["id"],
        "contract_id": row["contract_id"],
        "original_name": row["original_name"],
        "content_type": row["content_type"],
        "size": row["size"],
        "created_at": row["created_at"],
    }


def _contract_attachments(conn, contract_id: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT id, contract_id, original_name, content_type, size, created_at
          FROM contract_attachments
         WHERE contract_id = ?
         ORDER BY id ASC
        """,
        (contract_id,),
    ).fetchall()
    return [_attachment_dict(row) for row in rows]


def _attachment_access(row, user: dict, *, require_editable: bool) -> None:
    if row["creator_id"] != user["id"] and not has_any_role(user, "admin", "legal"):
        raise HTTPException(status_code=403, detail="无权操作该合同附件")
    if require_editable and row["status"] not in {"draft", "rejected"}:
        raise HTTPException(status_code=409, detail="仅草稿或已驳回合同可以修改附件")


def _remove_attachment_files(conn, contract_ids: list[int]) -> None:
    if not contract_ids:
        return
    placeholders = ", ".join(["?"] * len(contract_ids))
    rows = conn.execute(
        f"""
        SELECT contract_id, stored_name
          FROM contract_attachments
         WHERE contract_id IN ({placeholders})
        """,
        contract_ids,
    ).fetchall()
    for row in rows:
        path = _attachments_root() / str(row["contract_id"]) / str(row["stored_name"])
        try:
            path.unlink(missing_ok=True)
        except OSError:
            logger.warning("Failed to remove attachment file %s", path)
    for contract_id in contract_ids:
        directory = _attachments_root() / str(contract_id)
        try:
            directory.rmdir()
        except OSError:
            pass


def _contract_inline_image_ids(adjustments: dict) -> set[str]:
    found: set[str] = set()
    if not isinstance(adjustments, dict):
        return found
    for rows in adjustments.values():
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, dict):
                continue
            images = row.get("images")
            if not isinstance(images, dict):
                continue
            for items in images.values():
                if not isinstance(items, list):
                    continue
                for item in items:
                    if not isinstance(item, dict):
                        continue
                    image_id = str(item.get("id") or "").strip().lower()
                    if inline_images.INLINE_IMAGE_ID_RE.fullmatch(image_id):
                        found.add(image_id)
    return found


def _validate_inline_image_refs(contract_id: int, adjustments: dict) -> None:
    image_ids = _contract_inline_image_ids(adjustments)
    if not image_ids:
        return
    directory = _inline_images_root() / str(contract_id)
    missing = [
        image_id
        for image_id in sorted(image_ids)
        if not (directory / f"{image_id}.webp").is_file()
    ]
    if missing:
        raise HTTPException(
            status_code=422,
            detail="合同表格中的图片不存在或已失效，请重新上传后再保存",
        )


def _prune_inline_images(contract_id: int, adjustments: dict) -> None:
    directory = _inline_images_root() / str(contract_id)
    if not directory.is_dir():
        return
    referenced = {
        f"{image_id}.webp" for image_id in _contract_inline_image_ids(adjustments)
    }
    for path in list(directory.iterdir()):
        if not path.is_file() or path.name in referenced:
            continue
        try:
            path.unlink(missing_ok=True)
        except OSError:
            logger.warning("Failed to remove inline image file %s", path)
    try:
        directory.rmdir()
    except OSError:
        pass


def _remove_inline_image_files(contract_ids: list[int]) -> None:
    for contract_id in contract_ids:
        directory = _inline_images_root() / str(contract_id)
        try:
            shutil.rmtree(directory, ignore_errors=True)
        except OSError:
            logger.warning("Failed to remove inline image directory %s", directory)


def _public_user(user: dict) -> dict:
    data = {
        key: user.get(key)
        for key in (
            "id",
            "username",
            "display_name",
            "role",
            "department",
            "job_title",
            "avatar_url",
        )
    }
    data["permissions"] = list(user.get("permissions") or [])
    data["roles"] = list(user.get("roles") or roles_from_values(user.get("role")))
    data["avatar_url"] = str(user.get("avatar_url") or "")
    return data


def _cookie_secure() -> bool:
    return os.getenv("OA_SECURE_COOKIE", "false").lower() == "true"


def _set_session_cookie(response: Response, token: str, max_age: int) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(),
    )


def _safe_next_path(value: str | None, default: str = "/dashboard") -> str:
    candidate = (value or "").strip()
    if not candidate.startswith("/") or candidate.startswith("//"):
        return default
    return candidate


def _decode_cookie_value(value: str | None) -> str:
    candidate = (value or "").strip()
    if len(candidate) >= 2 and candidate.startswith('"') and candidate.endswith('"'):
        candidate = candidate[1:-1]
    return unquote(candidate)


def _feishu_login_error(code: str) -> RedirectResponse:
    return RedirectResponse(f"/login?feishu_error={quote(code)}", status_code=302)


def _template_dict(row) -> dict:
    data = dict(row)
    data["fields"] = _filter_system_fields(_load_json(data.pop("fields_json", "[]"), []))
    data["is_published"] = bool(data.get("is_published"))
    data["sync_scm"] = bool(data.get("sync_scm"))
    if data.get("approval_catalog_id") is not None:
        data["approval_catalog_id"] = int(data["approval_catalog_id"])
    return data


def _filter_system_fields(fields: list[dict]) -> list[dict]:
    return [
        field
        for field in fields
        if str(field.get("key", "")).strip() not in SYSTEM_PLACEHOLDER_KEYS
    ]


def _sync_contract_archive(
    *,
    oa_contract_id: int,
    contract_no: str,
    contract_code: str,
    contract_name: str,
    contract_status: str,
    initiator_name: str,
    template_name: str,
    template_version: str,
    contract_category: str,
    approver_name: str = "",
    review_comment: str = "",
    approved_at: str | None = None,
) -> None:
    try:
        contract_archive.sync_contract_record(
            oa_contract_id=oa_contract_id,
            contract_no=contract_no,
            contract_code=contract_code,
            contract_name=contract_name,
            contract_status=contract_status,
            initiator_name=initiator_name,
            approver_name=approver_name,
            template_name=template_name,
            template_version=template_version,
            contract_category=contract_category,
            review_comment=review_comment,
            approved_at=approved_at,
        )
    except contract_archive.ContractArchiveError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


def _contract_summary(row) -> dict:
    keys = (
        "id",
        "contract_no",
        "contract_code",
        "title",
        "template_name",
        "template_version",
        "template_category",
        "bundle_id",
        "status",
        "creator_id",
        "creator_name",
        "reviewer_id",
        "reviewer_name",
        "created_at",
        "updated_at",
        "submitted_at",
        "reviewed_at",
        "review_comment",
    )
    data = {key: row[key] for key in keys}
    if "creator_dept_level1" in row.keys():
        levels = [
            str(row[f"creator_dept_level{index}"] or "").strip()
            for index in range(1, 5)
        ]
        data["creator_department"] = "/".join(
            level for level in levels if level
        )
    elif "creator_department" in row.keys():
        data["creator_department"] = str(row["creator_department"] or "")
    if "flow_current_handler" in row.keys() or "current_handler" in row.keys():
        flow_handler = (
            str(row["flow_current_handler"] or "")
            if "flow_current_handler" in row.keys()
            else ""
        )
        data["current_handler"] = flow_handler or (
            "法务" if data.get("status") == "pending" else ""
        )
    if data.get("template_category") == "通用类" and data.get("bundle_id"):
        data["contract_no"] = ""
    return data


def _event_dict(row) -> dict:
    return {
        "id": row["id"],
        "action": row["action"],
        "actor_name": row["actor_name"],
        "from_status": row["from_status"],
        "to_status": row["to_status"],
        "comment": row["comment"],
        "created_at": row["created_at"],
    }


def _bundle_members(conn, bundle_id: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT id, contract_no, title, template_name, template_category,
               status, updated_at
          FROM contracts
         WHERE bundle_id = ?
         ORDER BY id ASC
        """,
        (bundle_id,),
    ).fetchall()
    return [
        {
            "id": row["id"],
            "contract_no": "" if row["template_category"] == "通用类" else row["contract_no"],
            "title": row["title"],
            "template_name": row["template_name"],
            "template_category": row["template_category"],
            "status": row["status"],
            "updated_at": row["updated_at"],
        }
        for row in rows
    ]


def _bundle_dict(conn, bundle_id: int) -> dict | None:
    row = conn.execute(
        "SELECT * FROM contract_bundles WHERE id = ?", (bundle_id,)
    ).fetchone()
    if not row:
        return None
    members = _bundle_members(conn, bundle_id)
    return {
        "id": row["id"],
        "bundle_no": row["bundle_no"],
        "creator_name": row["creator_name"],
        "department": row["department"],
        "members": members,
        "all_approved": bool(members)
        and all(item["status"] == "approved" for item in members),
    }


def _bundle_number(conn, now: str) -> str:
    date_part = now[:10].replace("-", "")
    prefix = f"BND{date_part}"
    row = conn.execute(
        "SELECT COUNT(*) AS total FROM contract_bundles WHERE bundle_no LIKE ?",
        (f"{prefix}%",),
    ).fetchone()
    sequence = int(row["total"] or 0) + 1
    while True:
        candidate = f"{prefix}{sequence:04d}"
        exists = conn.execute(
            "SELECT 1 FROM contract_bundles WHERE bundle_no = ?", (candidate,)
        ).fetchone()
        if not exists:
            return candidate
        sequence += 1


def _required_bundle_templates(conn, template_id: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT r.id AS rule_id, r.name AS rule_name, r.required_template_id,
               t.name, t.category, t.version
          FROM contract_bundle_rules r
          JOIN templates t ON t.id = r.required_template_id
         WHERE r.enabled = 1
           AND r.trigger_template_id = ?
           AND t.status = 'active'
           AND t.category = '通用类'
         ORDER BY r.id ASC
        """,
        (template_id,),
    ).fetchall()
    unique: dict[int, dict] = {}
    for row in rows:
        unique.setdefault(
            int(row["required_template_id"]),
            {
                "rule_id": row["rule_id"],
                "rule_name": row["rule_name"],
                "id": row["required_template_id"],
                "name": row["name"],
                "category": row["category"],
                "version": row["version"],
            },
        )
    return list(unique.values())


_PARTY_NAME_KEYS = {
    "甲方": {"party_a", "party_a_name", "甲方", "甲方名称", "甲方主体名称"},
    "乙方": {"party_b", "party_b_name", "乙方", "乙方名称", "乙方主体名称"},
}


def _party_name(
    fields: list[dict], values: dict[str, str], party_type: str
) -> str:
    auto_fill_role = "party_a_name" if party_type == "甲方" else "party_b_name"
    for field in fields:
        if str(field.get("auto_fill") or "") == auto_fill_role:
            value = values.get(str(field.get("key") or ""), "").strip()
            if value:
                return value
    party_keys = _PARTY_NAME_KEYS[party_type]
    for field in fields:
        key = str(field.get("key") or "").strip()
        label = str(field.get("label") or "").replace(" ", "").strip()
        if key in party_keys or label in party_keys:
            value = values.get(key, "").strip()
            if value:
                return value
    return ""


def _party_code_for_contract(
    fields: list[dict],
    values: dict[str, str],
    party_type: str,
) -> str | None:
    party_name = _party_name(fields, values, party_type)
    if not party_name:
        return None
    try:
        code = party_db.party_code_for_party(party_name, party_type)
    except party_db.PartyDatabaseError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"{party_type}主体信息库暂时不可用，请稍后重试",
        ) from exc
    if not code:
        raise HTTPException(
            status_code=422,
            detail=(
                f"{party_type}主体「{party_name}」尚未配置主体编码，"
                f"请先在{party_type}主体信息中维护"
            ),
        )
    try:
        return normalize_party_code(code)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _contract_number_exists(
    conn, contract_no: str, exclude_contract_id: int | None = None
) -> bool:
    if exclude_contract_id is None:
        row = conn.execute(
            "SELECT 1 FROM contracts WHERE contract_no = ?",
            (contract_no,),
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT 1 FROM contracts WHERE contract_no = ? AND id <> ?",
            (contract_no, exclude_contract_id),
        ).fetchone()
    return row is not None


def _refreshed_contract_identity(conn, row, fields: list[dict], values: dict[str, str]) -> tuple[str, str]:
    current_no = str(row["contract_no"])
    current_code = str(row["contract_code"] or DEFAULT_CONTRACT_CODE)
    if row["template_category"] == "通用类" and row["bundle_id"]:
        return current_no, current_code
    party_a_code = _party_code_for_contract(fields, values, "甲方")
    party_b_code = _party_code_for_contract(fields, values, "乙方")
    if party_a_code and party_b_code:
        new_code = party_a_code
        new_no = build_contract_number(party_a_code, party_b_code)
    elif party_a_code and party_a_code != current_code:
        new_code = party_a_code
        try:
            new_no = next_contract_number(conn, new_code)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
    else:
        return current_no, current_code
    if new_no == current_no and new_code == current_code:
        return current_no, current_code
    if new_no != current_no and _contract_number_exists(
        conn, new_no, int(row["id"])
    ):
        raise HTTPException(
            status_code=409,
            detail=f"合同编号「{new_no}」已被其他合同使用",
        )
    return new_no, new_code


def _insert_contract_record(
    conn,
    template_row,
    *,
    title: str,
    field_values: dict,
    table_adjustments: dict,
    user: dict,
    bundle_id: int | None = None,
    contract_code_override: str | None = None,
) -> int:
    all_fields = _load_json(template_row["fields_json"], [])
    fields = _fields_used_in_content(template_row["content"], all_fields)
    values = normalize_field_values(field_values)
    values = warehouse_db.resolve_warehouse_values(values, fields)
    adjustments = normalize_table_adjustments(
        template_row["content"], table_adjustments
    )
    adjustments = apply_table_row_auto_values(template_row["content"], adjustments)
    if _contract_inline_image_ids(adjustments):
        raise HTTPException(
            status_code=422,
            detail="请先保存合同草稿后再上传表格图片",
        )
    values = apply_auto_amounts(template_row["content"], adjustments, fields, values)
    values = _filter_values(values, fields)
    _ensure_valid_field_values(fields, values)
    now = utcnow()
    if contract_code_override:
        contract_code = normalize_contract_code(contract_code_override)
        try:
            contract_no = next_contract_number(conn, contract_code)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
    else:
        party_a_code = _party_code_for_contract(fields, values, "甲方")
        party_b_code = _party_code_for_contract(fields, values, "乙方")
        contract_code = party_a_code or DEFAULT_CONTRACT_CODE
        if party_a_code and party_b_code:
            contract_no = build_contract_number(party_a_code, party_b_code)
            if _contract_number_exists(conn, contract_no):
                raise HTTPException(
                    status_code=409,
                    detail=(
                        f"合同编号「{contract_no}」已存在，"
                        "同一甲方和乙方主体不能重复生成相同合同编号"
                    ),
                )
        else:
            try:
                contract_no = next_contract_number(conn, contract_code)
            except ValueError as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc
    cursor = conn.execute(
        """
        INSERT INTO contracts(
            contract_no, contract_code, template_id, template_name, template_version,
            template_category,
            template_content, fields_schema_json, title, field_values_json,
            table_adjustments_json, bundle_id,
            status, creator_id, creator_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)
        """,
        (
            contract_no,
            contract_code,
            template_row["id"],
            template_row["name"],
            template_row["version"],
            template_row["category"],
            template_row["content"],
            template_row["fields_json"],
            title.strip(),
            json.dumps(values, ensure_ascii=False),
            json.dumps(adjustments, ensure_ascii=False),
            bundle_id,
            user["id"],
            user["display_name"],
            now,
            now,
        ),
    )
    contract_id = cursor.lastrowid
    _insert_event(conn, contract_id, "created", user, None, "draft", "创建合同草稿")
    _sync_contract_archive(
        oa_contract_id=contract_id,
        contract_no=contract_no,
        contract_code=contract_code,
        contract_name=title.strip(),
        contract_status="draft",
        initiator_name=user["display_name"],
        template_name=template_row["name"],
        template_version=template_row["version"],
        contract_category=template_row["category"],
    )
    return contract_id


def _submit_bundle(
    conn,
    row,
    user: dict,
    approver_selections: dict[str, list[int]] | None = None,
) -> dict:
    members = conn.execute(
        "SELECT * FROM contracts WHERE bundle_id = ? ORDER BY id ASC",
        (row["bundle_id"],),
    ).fetchall()
    if not members:
        raise HTTPException(status_code=409, detail="合同包内没有合同")

    for member in members:
        if member["status"] in {"pending", "approved"}:
            continue
        all_fields = _load_json(member["fields_schema_json"], [])
        fields = _fields_used_in_content(member["template_content"], all_fields)
        values = _load_json(member["field_values_json"], {})
        adjustments = _load_json(member["table_adjustments_json"], {})
        adjustments = apply_table_row_auto_values(member["template_content"], adjustments)
        values = warehouse_db.resolve_warehouse_values(values, fields)
        values = apply_auto_amounts(member["template_content"], adjustments, fields, values)
        values = _filter_values(values, fields)
        _ensure_valid_field_values(fields, values)
        missing = [
            str(field.get("label") or field.get("key") or "")
            for field in fields
            if not _field_value_present(
                field, values.get(str(field.get("key") or ""), "")
            )
        ]
        if missing:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": f"合同包内《{member['title']}》仍有空白项未填写：{'、'.join(missing)}",
                    "fields": missing,
                },
            )

    now = utcnow()
    for member in members:
        if member["status"] in {"pending", "approved"}:
            continue
        all_fields = _load_json(member["fields_schema_json"], [])
        fields = _fields_used_in_content(member["template_content"], all_fields)
        values = _load_json(member["field_values_json"], {})
        adjustments = _load_json(member["table_adjustments_json"], {})
        adjustments = apply_table_row_auto_values(member["template_content"], adjustments)
        values = warehouse_db.resolve_warehouse_values(values, fields)
        values = apply_auto_amounts(member["template_content"], adjustments, fields, values)
        contract_no, contract_code = _refreshed_contract_identity(
            conn, member, fields, values
        )
        conn.execute(
            """
            UPDATE contracts
               SET contract_no = ?, contract_code = ?,
                   status = 'pending', submitted_at = ?, updated_at = ?,
                   field_values_json = ?, table_adjustments_json = ?,
                   reviewed_at = NULL, reviewer_id = NULL, reviewer_name = NULL,
                   review_comment = ''
             WHERE id = ?
            """,
            (
                contract_no,
                contract_code,
                now,
                now,
                json.dumps(values, ensure_ascii=False),
                json.dumps(adjustments, ensure_ascii=False),
                member["id"],
            ),
        )
        updated_row = conn.execute(
            "SELECT * FROM contracts WHERE id = ?", (member["id"],)
        ).fetchone()
        flow_started = False
        try:
            flow_started = approval_flows.start_contract_approval(
                conn,
                updated_row,
                user,
                approver_selections=approver_selections,
            ) is not None
        except approval_flows.ApprovalFlowError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        _insert_event(
            conn,
            member["id"],
            "submitted",
            user,
            member["status"],
            "pending",
            "合同包提交法务审核",
        )
        _sync_contract_archive(
            oa_contract_id=member["id"],
            contract_no=contract_no,
            contract_code=contract_code,
            contract_name=member["title"],
            contract_status="pending",
            initiator_name=member["creator_name"],
            template_name=member["template_name"],
            template_version=member["template_version"],
            contract_category=member["template_category"],
        )

    conn.execute(
        "UPDATE contract_bundles SET updated_at = ? WHERE id = ?",
        (now, row["bundle_id"]),
    )
    return _fetch_contract(conn, row["id"], user)


def _bundle_rule_dict(row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "trigger_template_id": row["trigger_template_id"],
        "trigger_template_name": row["trigger_template_name"],
        "required_template_id": row["required_template_id"],
        "required_template_name": row["required_template_name"],
        "enabled": bool(row["enabled"]),
        "updated_at": row["updated_at"],
    }


def _sync_bundle_titles(conn, row, primary_title: str) -> None:
    if not row["bundle_id"] or row["template_category"] == "通用类":
        return
    members = conn.execute(
        """
        SELECT id, template_name
          FROM contracts
         WHERE bundle_id = ? AND template_category = '通用类'
        """,
        (row["bundle_id"],),
    ).fetchall()
    now = utcnow()
    for member in members:
        title = f"{primary_title}·{member['template_name']}"[:200]
        conn.execute(
            "UPDATE contracts SET title = ?, updated_at = ? WHERE id = ?",
            (title, now, member["id"]),
        )


def _ensure_bundle_companion(conn, row) -> None:
    if not row["bundle_id"] or row["template_category"] == "通用类":
        return
    required_ids = {
        int(item["required_template_id"])
        for item in conn.execute(
            """
            SELECT r.required_template_id
              FROM contract_bundle_rules r
              JOIN templates t ON t.id = r.required_template_id
             WHERE r.trigger_template_id = ?
               AND r.enabled = 1
               AND t.status = 'active'
               AND t.category = '通用类'
            """,
            (row["template_id"],),
        ).fetchall()
    }
    companion_ids = {
        int(item["template_id"])
        for item in conn.execute(
            """
            SELECT template_id
              FROM contracts
             WHERE bundle_id = ?
               AND contract_code = ?
               AND template_category = '通用类'
            """,
            (row["bundle_id"], row["contract_code"]),
        ).fetchall()
    }
    if required_ids and required_ids.issubset(companion_ids):
        return
    if not required_ids:
        return
    raise HTTPException(
        status_code=422,
        detail="该合同属于合同包，请先填写并保存通用合同模板，再保存或提交主合同。",
    )


def _create_missing_bundle_companions(conn, row, user: dict) -> list[int]:
    if not row["bundle_id"] or row["template_category"] == "通用类":
        return []
    required_rows = conn.execute(
        """
        SELECT t.*
          FROM contract_bundle_rules r
          JOIN templates t ON t.id = r.required_template_id
         WHERE r.trigger_template_id = ?
           AND r.enabled = 1
           AND t.status = 'active'
           AND t.category = '通用类'
         ORDER BY r.id ASC
        """,
        (row["template_id"],),
    ).fetchall()
    existing = {
        int(item["template_id"])
        for item in conn.execute(
            """
            SELECT template_id
              FROM contracts
             WHERE bundle_id = ?
               AND contract_code = ?
               AND template_category = '通用类'
            """,
            (row["bundle_id"], row["contract_code"]),
        ).fetchall()
    }
    field_values = _load_json(row["field_values_json"], {})
    created: list[int] = []
    for template in required_rows:
        template_id = int(template["id"])
        if template_id in existing:
            continue
        title = f"{row['title']}·{template['name']}"[:200]
        created.append(
            _insert_contract_record(
                conn,
                template,
                title=title,
                field_values=field_values,
                table_adjustments={},
                user=user,
                bundle_id=row["bundle_id"],
                contract_code_override=row["contract_code"],
            )
        )
        existing.add(template_id)
    if created:
        conn.execute(
            "UPDATE contract_bundles SET updated_at = ? WHERE id = ?",
            (utcnow(), row["bundle_id"]),
        )
    return created


def _contract_detail(conn, row) -> dict:
    fields = _filter_system_fields(
        _fields_used_in_content(
            row["template_content"],
            _load_json(row["fields_schema_json"], []),
        )
    )
    adjustments = apply_table_row_auto_values(
        row["template_content"], _load_json(row["table_adjustments_json"], {})
    )
    values = _load_json(row["field_values_json"], {})
    values = warehouse_db.resolve_warehouse_values(values, fields)
    values = _filter_values(values, fields)
    data = _contract_summary(row)
    data.update(
        {
            "template_id": row["template_id"],
            "template_content": row["template_content"],
            "fields_schema": fields,
            "field_values": apply_auto_amounts(
                row["template_content"], adjustments, fields, values
            ),
            "table_adjustments": adjustments,
            "creator_id": row["creator_id"],
            "reviewer_name": row["reviewer_name"],
        }
    )
    events = conn.execute(
        "SELECT * FROM contract_events WHERE contract_id = ? ORDER BY id ASC",
        (row["id"],),
    ).fetchall()
    data["events"] = [_event_dict(event) for event in events]
    data["bundle"] = _bundle_dict(conn, row["bundle_id"]) if row["bundle_id"] else None
    data["attachments"] = _contract_attachments(conn, int(row["id"]))
    data["approval"] = approval_flows.contract_approval_detail(conn, int(row["id"]))
    data["scm_sync"] = scm_sync_jobs.contract_sync_info(conn, int(row["id"]))
    return data


def _fetch_template(conn, template_id: int, user: dict | None = None) -> dict:
    row = conn.execute(
        """
        SELECT t.*, u.display_name AS creator_name,
               (SELECT id FROM oa_approval_catalog ac
                 WHERE ac.template_id = t.id ORDER BY ac.id ASC LIMIT 1)
                   AS approval_catalog_id,
               (SELECT COUNT(*) FROM contracts c WHERE c.template_id = t.id) AS usage_count
          FROM templates t
          LEFT JOIN users u ON u.id = t.created_by
         WHERE t.id = ?
        """,
        (template_id,),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="合同模板不存在")
    if (
        user
        and "templates" not in set(user.get("permissions") or [])
        and (row["status"] != "active" or not bool(row["is_published"]))
    ):
        raise HTTPException(status_code=404, detail="合同模板不存在")
    return _template_dict(row)


def _is_contract_participant(conn, contract_id: int, user_id: int) -> bool:
    row = conn.execute(
        """
        SELECT 1 FROM contract_approval_tasks
         WHERE contract_id = ? AND approver_id = ?
        UNION ALL
        SELECT 1 FROM contract_approval_cc
         WHERE contract_id = ? AND user_id = ?
        LIMIT 1
        """,
        (contract_id, user_id, contract_id, user_id),
    ).fetchone()
    return bool(row)


def _can_view_contract(
    conn, contract_id: int, creator_id: int, user: dict
) -> bool:
    if creator_id == int(user["id"]):
        return True
    if "reviews" in set(user.get("permissions") or []) or has_any_role(
        user, "admin", "legal"
    ):
        return True
    return _is_contract_participant(conn, contract_id, int(user["id"]))


def _fetch_contract(conn, contract_id: int, user: dict) -> dict:
    row = conn.execute("SELECT * FROM contracts WHERE id = ?", (contract_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="合同不存在")
    if not _can_view_contract(conn, int(row["id"]), int(row["creator_id"]), user):
        raise HTTPException(status_code=403, detail="无权查看该合同")
    return _contract_detail(conn, row)


def _filter_values(values: dict[str, str], fields: list[dict]) -> dict[str, str]:
    allowed = {field["key"] for field in fields}
    return {key: value for key, value in values.items() if key in allowed}


def _fields_used_in_content(content: str, fields: list[dict]) -> list[dict]:
    used = set(extract_placeholders(content))
    return [field for field in fields if str(field.get("key") or "") in used]


def _ensure_valid_field_values(fields: list[dict], values: dict[str, str]) -> None:
    invalid = invalid_field_values(fields, values)
    if invalid:
        raise HTTPException(
            status_code=422,
            detail={
                "message": invalid_field_summary(invalid),
                "fields": [item["label"] for item in invalid],
            },
        )


def _missing_required(fields: list[dict], values: dict[str, str]) -> list[str]:
    return [
        field["label"]
        for field in fields
        if field.get("required")
        and not _field_value_present(field, values.get(field["key"], ""))
    ]


def _field_value_present(field: dict, value: str) -> bool:
    if str(field.get("type") or "") == "multi_select":
        return bool(parse_multi_select_value(value))
    return bool(str(value or "").strip())


def _insert_event(
    conn,
    contract_id: int,
    action: str,
    user: dict,
    from_status: str | None,
    to_status: str | None,
    comment: str = "",
) -> None:
    conn.execute(
        """
        INSERT INTO contract_events(
            contract_id, action, actor_id, actor_name,
            from_status, to_status, comment, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            contract_id,
            action,
            user["id"],
            user["display_name"],
            from_status,
            to_status,
            comment,
            utcnow(),
        ),
    )


def _queue_feishu_notify(
    background_tasks: BackgroundTasks,
    notifier,
    *args,
    **kwargs,
) -> None:
    """飞书机器人卡片推送开关关闭时跳过投递，审批节点通知改由站内消息承担。"""
    if not feishu_notify.bot_notify_enabled():
        return
    background_tasks.add_task(notifier, *args, **kwargs)


def _scm_sync_target_id(conn, contract_id: int) -> int | None:
    row = conn.execute(
        "SELECT id, status, template_category, bundle_id FROM contracts WHERE id = ?",
        (contract_id,),
    ).fetchone()
    if not row or row["status"] != "approved":
        return None
    if not row["bundle_id"]:
        if row["template_category"] == "通用类":
            return None
        return int(row["id"])
    members = conn.execute(
        """
        SELECT id, status, template_category
          FROM contracts
         WHERE bundle_id = ?
         ORDER BY id ASC
        """,
        (row["bundle_id"],),
    ).fetchall()
    if not members or any(member["status"] != "approved" for member in members):
        return None
    primary = next(
        (
            member
            for member in members
            if member["template_category"] != "通用类"
        ),
        None,
    )
    return int(primary["id"]) if primary else None


def _create_scm_sync_job(
    conn,
    *,
    reviewed_contract_id: int,
    target_contract_id: int,
) -> int | None:
    row = conn.execute(
        "SELECT * FROM contracts WHERE id = ?",
        (target_contract_id,),
    ).fetchone()
    if not row:
        return None
    template_row = (
        conn.execute(
            "SELECT sync_scm FROM templates WHERE id = ?",
            (row["template_id"],),
        ).fetchone()
        if row["template_id"] is not None
        else None
    )
    contract = _contract_detail(conn, row)
    contract["template_sync_scm"] = bool(
        template_row and template_row["sync_scm"]
    )
    if not scm_sync.contract_eligible(contract):
        return None
    job_id, _created = scm_sync_jobs.create_job(
        conn,
        contract_id=reviewed_contract_id,
        target_contract_id=target_contract_id,
        contract=contract,
    )
    return job_id


def _queue_scm_contract_sync(
    background_tasks: BackgroundTasks,
    job_id: int,
) -> None:
    # This only wakes the persistent worker early; the database row is the source of truth.
    background_tasks.add_task(scm_sync_jobs.process_job, job_id)


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "绵绵聚道"}


@app.post("/api/auth/login")
def login(payload: LoginRequest, response: Response):
    if not password_login_enabled():
        raise HTTPException(status_code=403, detail="当前仅支持飞书登录")
    with db_cursor() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE username = ?", (payload.username.strip(),)
        ).fetchone()
    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="账号或密码错误")
    token, max_age = create_session(row["id"])
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=os.getenv("OA_SECURE_COOKIE", "false").lower() == "true",
    )
    user = {
        "id": row["id"],
        "username": row["username"],
        "display_name": row["display_name"],
        "role": row["role"],
        "roles": roles_from_values(row["role"], row["roles_json"]),
        "department": user_permissions.department_text(row),
    }
    profile = resolve_access_profile(user)
    user.update(
        {
            "role": profile["role"],
            "roles": profile.get("roles", user.get("roles", [])),
            "department": profile["department"],
            "job_title": profile["job_title"],
            "avatar_url": profile.get("avatar_url", ""),
            "permissions": profile["permissions"],
        }
    )
    return {"user": _public_user(user)}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    delete_session(request.cookies.get(SESSION_COOKIE))
    response.delete_cookie(SESSION_COOKIE, httponly=True, samesite="lax")
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: dict = Depends(get_current_user)):
    return {"user": user}


@app.get("/api/auth/feishu/config")
def feishu_config():
    try:
        settings = get_feishu_settings()
    except RuntimeError:
        return {"enabled": False}
    return {"enabled": bool(settings["enabled"])}


@app.get("/api/auth/feishu/login")
def feishu_login(
    next_path: str = Query(default="/dashboard", alias="next"),
):
    try:
        settings = get_feishu_settings()
        client = get_feishu_client()
    except (RuntimeError, FeishuAuthError) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not settings["enabled"]:
        raise HTTPException(status_code=503, detail="飞书登录未启用")

    state = secrets.token_urlsafe(24)
    target = _safe_next_path(next_path)
    response = RedirectResponse(client.build_auth_url(state), status_code=302)
    response.set_cookie(
        FEISHU_STATE_COOKIE,
        state,
        max_age=600,
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(),
    )
    response.set_cookie(
        FEISHU_NEXT_COOKIE,
        quote(target, safe=""),
        max_age=600,
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(),
    )
    return response


@app.get("/api/auth/feishu/callback")
def feishu_callback(request: Request):
    params = request.query_params
    if params.get("error"):
        return _feishu_login_error("cancelled")

    code = (params.get("code") or "").strip()
    state = (params.get("state") or "").strip()
    saved_state = _decode_cookie_value(request.cookies.get(FEISHU_STATE_COOKIE))
    if (
        not code
        or not state
        or not saved_state
        or not secrets.compare_digest(state, saved_state)
    ):
        return _feishu_login_error("state_invalid")

    target = _safe_next_path(_decode_cookie_value(request.cookies.get(FEISHU_NEXT_COOKIE)))
    try:
        settings = get_feishu_settings()
        profile = get_feishu_client().get_user_info_by_code(code)
        union_id = str(profile.get("union_id") or "").strip()
        if not union_id:
            return _feishu_login_error("missing_union_id")
        user = user_permissions.ensure_feishu_user(
            union_id=union_id,
            display_name=str(profile.get("name") or "").strip(),
            avatar_url=str(profile.get("avatar_url") or "").strip(),
            department=str(profile.get("department_name") or "").strip(),
            employee_no=str(profile.get("employee_no") or ""),
            open_id=str(profile.get("open_id") or ""),
            auto_provision=bool(settings["auto_provision"]),
        )
    except user_permissions.FeishuProvisionError as exc:
        logger.warning("Feishu user is not bound: %s", exc)
        return _feishu_login_error("unbound")
    except FeishuAuthError as exc:
        logger.warning("Feishu OAuth failed: %s", exc)
        return _feishu_login_error("auth_failed")
    except (RuntimeError, user_permissions.UserPermissionError) as exc:
        logger.exception("Feishu login dependency failed: %s", exc)
        return _feishu_login_error("permission_unavailable")

    token, max_age = create_session(int(user["id"]))
    response = RedirectResponse(target, status_code=302)
    _set_session_cookie(response, token, max_age)
    response.delete_cookie(FEISHU_STATE_COOKIE)
    response.delete_cookie(FEISHU_NEXT_COOKIE)
    return response


@app.get("/feishu")
def feishu_entry(request: Request):
    if request.cookies.get(SESSION_COOKIE):
        return RedirectResponse("/dashboard", status_code=302)
    return RedirectResponse(
        "/api/auth/feishu/login?next=/dashboard", status_code=302
    )


@app.get("/api/dashboard")
def dashboard(user: dict = Depends(require_permission("dashboard"))):
    can_review = "reviews" in set(user.get("permissions") or [])
    with db_cursor() as conn:
        if not can_review:
            counts_rows = conn.execute(
                "SELECT status, COUNT(*) AS total FROM contracts WHERE creator_id = ? GROUP BY status",
                (user["id"],),
            ).fetchall()
            recent = conn.execute(
                "SELECT * FROM contracts WHERE creator_id = ? ORDER BY updated_at DESC LIMIT 6",
                (user["id"],),
            ).fetchall()
            pending = conn.execute(
                "SELECT * FROM contracts WHERE creator_id = ? AND status = 'pending' ORDER BY submitted_at DESC LIMIT 5",
                (user["id"],),
            ).fetchall()
            scope = "mine"
        else:
            counts_rows = conn.execute(
                "SELECT status, COUNT(*) AS total FROM contracts GROUP BY status"
            ).fetchall()
            recent = conn.execute(
                "SELECT * FROM contracts ORDER BY updated_at DESC LIMIT 6"
            ).fetchall()
            pending = conn.execute(
                "SELECT * FROM contracts WHERE status = 'pending' ORDER BY submitted_at ASC LIMIT 5"
            ).fetchall()
            scope = "all"

        counts = {row["status"]: row["total"] for row in counts_rows}
        template_count = conn.execute(
            "SELECT COUNT(*) AS total FROM templates "
            "WHERE status = 'active' AND is_published = 1"
        ).fetchone()["total"]

    stats = {
        "total": sum(counts.values()),
        "draft": counts.get("draft", 0),
        "pending": counts.get("pending", 0),
        "approved": counts.get("approved", 0),
        "rejected": counts.get("rejected", 0),
        "templates": template_count,
    }
    return {
        "scope": scope,
        "stats": stats,
        "recent_contracts": [_contract_summary(row) for row in recent],
        "pending_contracts": [_contract_summary(row) for row in pending],
    }


def _contract_todo_entries(
    conn, user_id: int, *, include_legacy_pool: bool = False
) -> list[dict]:
    assigned_condition = """
        EXISTS (
          SELECT 1
            FROM contract_approvals ca
            JOIN contract_approval_tasks t ON t.approval_id = ca.id
           WHERE ca.contract_id = c.id
             AND ca.status = 'pending'
             AND t.approver_id = ?
             AND t.status = 'pending'
             AND t.is_active = 1
        )
    """
    if include_legacy_pool:
        todo_condition = f"""
            (
              {assigned_condition}
              OR (
                c.creator_id <> ?
                AND NOT EXISTS (
                  SELECT 1 FROM contract_approvals ca
                   WHERE ca.contract_id = c.id AND ca.status = 'pending'
                )
              )
            )
        """
        filter_params = (user_id, user_id)
    else:
        todo_condition = assigned_condition
        filter_params = (user_id,)
    rows = conn.execute(
        f"""
        SELECT c.id, c.title, c.contract_no, c.creator_name,
               COALESCE(
                   (
                     SELECT MIN(t.created_at)
                       FROM contract_approvals ca
                       JOIN contract_approval_tasks t ON t.approval_id = ca.id
                      WHERE ca.contract_id = c.id
                        AND ca.status = 'pending'
                        AND t.approver_id = ?
                        AND t.status = 'pending'
                        AND t.is_active = 1
                   ),
                   c.submitted_at,
                   c.updated_at
               ) AS todo_at
          FROM contracts c
         WHERE c.status = 'pending'
           AND {todo_condition}
         ORDER BY todo_at DESC
         LIMIT 50
        """,
        (user_id, *filter_params),
    ).fetchall()
    return [
        {
            "key": f"todo:contract:{row['id']}:{row['todo_at'] or ''}",
            "source": "contract",
            "title": str(row["title"] or ""),
            "doc_no": str(row["contract_no"] or ""),
            "creator": str(row["creator_name"] or ""),
            "at": str(row["todo_at"] or ""),
            "single_title": "合同待审核",
            "link": f"/contracts/{row['id']}",
            "link_state": {"from": "center"},
        }
        for row in rows
    ]


def _approval_todo_entries(conn, user_id: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT r.id, r.approval_name, r.request_no, r.creator_name,
               (
                 SELECT MIN(t.created_at)
                   FROM approval_request_tasks t
                  WHERE t.request_id = r.id
                    AND t.approver_id = ?
                    AND t.status = 'pending'
                    AND t.is_active = 1
               ) AS todo_at
          FROM approval_requests r
         WHERE r.status = 'pending'
           AND r.creator_id <> ?
           AND EXISTS (
                 SELECT 1
                   FROM approval_request_tasks t
                  WHERE t.request_id = r.id
                    AND t.approver_id = ?
                    AND t.status = 'pending'
                    AND t.is_active = 1
               )
         ORDER BY todo_at DESC
         LIMIT 50
        """,
        (user_id, user_id, user_id),
    ).fetchall()
    return [
        {
            "key": f"todo:approval:{row['id']}:{row['todo_at'] or ''}",
            "source": "approval",
            "title": str(row["approval_name"] or ""),
            "doc_no": str(row["request_no"] or ""),
            "creator": str(row["creator_name"] or ""),
            "at": str(row["todo_at"] or ""),
            "single_title": "审批待处理",
            "link": f"/approval-requests/{row['id']}",
            "link_state": {"from": "center"},
        }
        for row in rows
    ]


def _result_entries(conn, user_id: int) -> list[dict]:
    entries: list[dict] = []
    rows = conn.execute(
        """
        SELECT id, title, contract_no, status, review_comment,
               COALESCE(NULLIF(reviewed_at, ''), updated_at) AS done_at
          FROM contracts
         WHERE creator_id = ? AND status IN ('approved', 'rejected')
         ORDER BY done_at DESC
         LIMIT 20
        """,
        (user_id,),
    ).fetchall()
    for row in rows:
        approved = row["status"] == "approved"
        entries.append(
            {
                "key": f"result:contract:{row['id']}:{row['status']}:{row['done_at'] or ''}",
                "kind": "approved" if approved else "rejected",
                "source": "contract",
                "title": str(row["title"] or ""),
                "doc_no": str(row["contract_no"] or ""),
                "detail": (
                    "可下载正式 PDF"
                    if approved
                    else str(row["review_comment"] or "请查看审核意见")
                ),
                "at": str(row["done_at"] or ""),
                "single_title": "合同审核通过" if approved else "合同审核被驳回",
                "link": f"/contracts/{row['id']}",
                "link_state": {"from": "center"},
            }
        )

    rows = conn.execute(
        """
        SELECT r.id, r.approval_name, r.request_no, r.status,
               (
                 SELECT t.comment
                   FROM approval_request_tasks t
                  WHERE t.request_id = r.id AND t.status = 'rejected'
                  ORDER BY t.id DESC
                  LIMIT 1
               ) AS reject_comment,
               COALESCE(NULLIF(r.finished_at, ''), r.updated_at) AS done_at
          FROM approval_requests r
         WHERE r.creator_id = ? AND r.status IN ('approved', 'rejected')
         ORDER BY done_at DESC
         LIMIT 20
        """,
        (user_id,),
    ).fetchall()
    for row in rows:
        approved = row["status"] == "approved"
        comment = str(row["reject_comment"] or "").strip()
        entries.append(
            {
                "key": f"result:approval:{row['id']}:{row['status']}:{row['done_at'] or ''}",
                "kind": "approved" if approved else "rejected",
                "source": "approval",
                "title": str(row["approval_name"] or ""),
                "doc_no": str(row["request_no"] or ""),
                "detail": (
                    "审批已通过"
                    if approved
                    else comment or "审批被驳回，请查看详情"
                ),
                "at": str(row["done_at"] or ""),
                "single_title": "审批已通过" if approved else "审批被驳回",
                "link": f"/approval-requests/{row['id']}",
                "link_state": {"from": "center"},
            }
        )
    return entries


def _aggregate_message(
    *,
    kind: str,
    entries: list[dict],
    single_title: str,
    group_title: str,
    list_link: str,
    list_state: dict,
) -> dict:
    newest = max((entry.get("at") or "" for entry in entries), default="")
    first = entries[0]
    if len(entries) == 1:
        return {
            "id": first["key"],
            "kind": kind,
            "title": single_title,
            "description": f"{first['title']} · {first.get('detail') or ('发起人 ' + first['creator'])}",
            "count": 1,
            "keys": [first["key"]],
            "link": first["link"],
            "link_state": first["link_state"],
            "created_at": newest,
        }
    return {
        "id": f"{kind}:group",
        "kind": kind,
        "title": group_title.format(count=len(entries)),
        "description": f"最新：{first['title']}",
        "count": len(entries),
        "keys": [entry["key"] for entry in entries],
        "link": list_link,
        "link_state": list_state,
        "created_at": newest,
    }


def _notification_messages(conn, user: dict) -> list[dict]:
    user_id = int(user["id"])
    can_review = "reviews" in set(user.get("permissions") or [])
    messages: list[dict] = []

    todo: list[dict] = []
    if can_review:
        todo.extend(
            _contract_todo_entries(conn, user_id, include_legacy_pool=True)
        )
    else:
        todo.extend(_contract_todo_entries(conn, user_id))
    todo.extend(_approval_todo_entries(conn, user_id))
    todo.sort(key=lambda entry: entry["at"], reverse=True)
    if todo:
        messages.append(
            _aggregate_message(
                kind="todo",
                entries=todo,
                single_title=todo[0]["single_title"],
                group_title="{count} 项审批待处理",
                list_link="/approvals/center",
                list_state={"tab": "todo"},
            )
        )

    results = _result_entries(conn, user_id)
    groups: dict[tuple[str, str], list[dict]] = {}
    for entry in results:
        groups.setdefault((entry["source"], entry["kind"]), []).append(entry)
    for (source, outcome), entries in groups.items():
        approved = outcome == "approved"
        label = "合同" if source == "contract" else "审批"
        messages.append(
            _aggregate_message(
                kind=outcome,
                entries=entries,
                single_title=entries[0]["single_title"],
                group_title=(
                    f"{{count}} 份{label}审核通过"
                    if source == "contract" and approved
                    else f"{{count}} 份{label}审核被驳回"
                    if source == "contract"
                    else f"{{count}} 条审批已通过"
                    if approved
                    else f"{{count}} 条审批被驳回"
                ),
                list_link="/approvals/center",
                list_state={"tab": "mine"},
            )
        )
    return messages


@app.get("/api/notifications")
def notifications(user: dict = Depends(get_current_user)):
    with db_cursor() as conn:
        messages = _notification_messages(conn, user)
        read_keys = {
            str(row["message_key"])
            for row in conn.execute(
                "SELECT message_key FROM oa_notification_reads WHERE user_id = ?",
                (user["id"],),
            ).fetchall()
        }
    for message in messages:
        message["read"] = all(key in read_keys for key in message["keys"])
    messages.sort(key=lambda message: message.get("created_at") or "", reverse=True)
    return {
        "items": messages[:20],
        "unread_count": sum(1 for message in messages if not message["read"]),
    }


@app.post("/api/notifications/read")
def mark_notifications_read(
    payload: NotificationReadRequest,
    user: dict = Depends(get_current_user),
):
    keys = [str(key).strip() for key in payload.keys if str(key).strip()]
    if not keys:
        return {"marked": 0}
    now = utcnow()
    with db_cursor(commit=True) as conn:
        for key in keys[:200]:
            conn.execute(
                """
                INSERT OR IGNORE INTO oa_notification_reads(user_id, message_key, read_at)
                VALUES (?, ?, ?)
                """,
                (user["id"], key, now),
            )
    return {"marked": len(keys[:200])}


@app.get("/api/bank-accounts")
def list_bank_accounts(user: dict = Depends(get_current_user)):
    return {"items": bank_accounts.list_accounts(int(user["id"]))}


@app.post("/api/bank-accounts", status_code=status.HTTP_201_CREATED)
def create_bank_account(
    payload: BankAccountInput,
    user: dict = Depends(get_current_user),
):
    try:
        return bank_accounts.create_account(payload.model_dump(), int(user["id"]))
    except bank_accounts.BankAccountConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except bank_accounts.BankAccountLimit as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc


@app.put("/api/bank-accounts/{account_id}")
def update_bank_account(
    account_id: int,
    payload: BankAccountInput,
    user: dict = Depends(get_current_user),
):
    try:
        return bank_accounts.update_account(
            account_id, payload.model_dump(), int(user["id"])
        )
    except bank_accounts.BankAccountNotFound as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc
    except bank_accounts.BankAccountConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.delete("/api/bank-accounts/{account_id}")
def delete_bank_account(
    account_id: int,
    user: dict = Depends(get_current_user),
):
    try:
        bank_accounts.delete_account(account_id, int(user["id"]))
    except bank_accounts.BankAccountNotFound as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc
    return {"ok": True}


@app.get("/api/parties")
def parties(
    q: str = "",
    party_type: str = "",
    _user: dict = Depends(
        require_permission("party_a", "parties", "contracts", "templates")
    ),
):
    try:
        items = party_db.list_parties(query=q, party_type=party_type)
    except party_db.PartyDatabaseError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="主体信息库暂时不可用，请稍后重试或手动填写主体名称。",
        ) from None
    return {"items": items}


@app.post("/api/parties", status_code=status.HTTP_201_CREATED)
def create_party(
    payload: PartyCreate,
    user: dict = Depends(get_current_user),
):
    required_permission = "party_a" if payload.party_type == "甲方" else "parties"
    if required_permission not in set(user.get("permissions") or []):
        raise HTTPException(status_code=403, detail="没有权限维护该类型主体信息")
    try:
        return party_db.create_party(payload.model_dump())
    except party_db.PartyConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except party_db.PartyDatabaseError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="主体信息库暂时不可用，请稍后重试。",
        ) from exc


@app.put("/api/parties/{credit_code}")
def update_party(
    credit_code: str,
    payload: PartyCreate,
    user: dict = Depends(get_current_user),
):
    required_permission = "party_a" if payload.party_type == "甲方" else "parties"
    if required_permission not in set(user.get("permissions") or []):
        raise HTTPException(status_code=403, detail="没有权限维护该类型主体信息")
    try:
        return party_db.update_party(credit_code, payload.model_dump())
    except party_db.PartyNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except party_db.PartyConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except party_db.PartyDatabaseError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="主体信息库暂时不可用，请稍后重试。",
        ) from exc


@app.get("/api/warehouses")
def warehouses(_user: dict = Depends(require_permission("contracts", "templates"))):
    try:
        items = warehouse_db.list_warehouses()
    except warehouse_db.WarehouseDatabaseError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="仓库信息库暂时不可用，请稍后重试。",
        ) from None
    return {"items": items}


@app.get("/api/templates")
def list_templates(
    q: str = "",
    template_status: str = Query(default="", alias="status"),
    mine: bool = False,
    user: dict = Depends(get_current_user),
):
    clauses = []
    params: list = []
    can_manage = "templates" in set(user.get("permissions") or [])
    if not can_manage:
        clauses.append("t.status = 'active' AND t.is_published = 1")
    else:
        if mine and not has_role(user, "admin"):
            clauses.append("(t.created_by = ? OR t.created_by IS NULL)")
            params.append(user["id"])
        if template_status in {"active", "archived"}:
            clauses.append("t.status = ?")
            params.append(template_status)
    if q.strip():
        clauses.append("(t.name LIKE ? OR t.category LIKE ? OR t.description LIKE ?)")
        keyword = f"%{q.strip()}%"
        params.extend([keyword, keyword, keyword])
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"""
            SELECT t.*, u.display_name AS creator_name,
                   (SELECT id FROM oa_approval_catalog ac
                     WHERE ac.template_id = t.id ORDER BY ac.id ASC LIMIT 1)
                       AS approval_catalog_id,
                   (SELECT COUNT(*) FROM contracts c WHERE c.template_id = t.id) AS usage_count
              FROM templates t
              LEFT JOIN users u ON u.id = t.created_by
              {where}
             ORDER BY CASE t.status WHEN 'active' THEN 0 ELSE 1 END, t.updated_at DESC
            """,
            params,
        ).fetchall()
    return {"items": [_template_dict(row) for row in rows], "total": len(rows)}


@app.get("/api/template-categories")
def template_categories(
    _user: dict = Depends(require_permission("contracts", "templates")),
):
    with db_cursor() as conn:
        rows = conn.execute(
            """
            SELECT category AS value FROM templates WHERE TRIM(category) <> ''
            UNION
            SELECT template_category AS value FROM contracts WHERE TRIM(template_category) <> ''
            ORDER BY value ASC
            """
        ).fetchall()
    return {"items": [str(row["value"]).strip() for row in rows if str(row["value"]).strip()]}


@app.get("/api/approval-flows")
def list_approval_flows(
    _user: dict = Depends(require_approval_flow_access),
):
    return {"items": approval_flows.list_flows()}


@app.get("/api/approval-flows/options")
def approval_flow_options(
    _user: dict = Depends(require_approval_flow_access),
):
    return {"items": approval_flows.flow_options()}


@app.get("/api/approval-flows/users")
def approval_flow_users(
    _user: dict = Depends(require_approval_flow_access),
):
    try:
        return {"items": user_permissions.list_approval_flow_users()}
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/approval-flows/by-catalog/{catalog_id}")
def get_approval_flow_by_catalog(
    catalog_id: int,
    _user: dict = Depends(require_approval_flow_access),
):
    try:
        return approval_flows.get_flow_by_catalog(catalog_id)
    except approval_flows.ApprovalFlowError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/approval-flows/{flow_id}")
def get_approval_flow(
    flow_id: int,
    _user: dict = Depends(require_approval_flow_access),
):
    try:
        return approval_flows.get_flow(flow_id)
    except approval_flows.ApprovalFlowError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/approval-flows", status_code=status.HTTP_201_CREATED)
def create_approval_flow(
    payload: ApprovalFlowPayload,
    user: dict = Depends(require_approval_flow_access),
):
    try:
        return approval_flows.save_flow(payload.model_dump(), user)
    except approval_flows.ApprovalFlowError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.put("/api/approval-flows/{flow_id}")
def update_approval_flow(
    flow_id: int,
    payload: ApprovalFlowPayload,
    user: dict = Depends(require_approval_flow_access),
):
    try:
        return approval_flows.save_flow(payload.model_dump(), user, flow_id)
    except approval_flows.ApprovalFlowError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/approval-flows/{flow_id}/publish")
def publish_approval_flow(
    flow_id: int,
    user: dict = Depends(require_approval_flow_access),
):
    try:
        return approval_flows.publish_flow(flow_id, user)
    except approval_flows.ApprovalFlowError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/approval-flows/{flow_id}/disable")
def disable_approval_flow(
    flow_id: int,
    _user: dict = Depends(require_approval_flow_access),
):
    try:
        return approval_flows.disable_flow(flow_id)
    except approval_flows.ApprovalFlowError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _approval_catalog_dict(row) -> dict:
    return {
        "id": int(row["id"]),
        "template_id": int(row["template_id"]) if row["template_id"] is not None else None,
        "name": str(row["name"]),
        "category": str(row["category"]),
        "description": str(row["description"] or ""),
        "form_schema": _load_json(row["form_schema_json"], []),
        "settings": _load_json(row["settings_json"], {}),
        "status": str(row["status"]),
        "sort_order": int(row["sort_order"] or 0),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _can_submit_catalog(settings: dict, user: dict) -> bool:
    if has_role(user, "admin"):
        return True
    scope = str(settings.get("submitter_scope") or "all")
    if scope in {"all", "permission"}:
        return True
    if scope == "none":
        return False

    user_id = user.get("id")
    selected_users = {
        int(item)
        for item in (settings.get("submitter_user_ids") or [])
        if str(item).isdigit()
    }
    if user_id is not None and int(user_id) in selected_users:
        return True

    selected_departments = {
        str(item).strip()
        for item in (settings.get("submitter_departments") or [])
        if str(item).strip()
    }
    if not selected_departments:
        return False
    levels = [
        str(level).strip()
        for level in (user.get("department_levels") or [])
        if str(level).strip()
    ]
    for index in range(1, len(levels) + 1):
        if "/".join(levels[:index]) in selected_departments:
            return True
    return False


def _approval_item_groups(conn) -> list[dict]:
    catalog_rows = conn.execute(
        """
        SELECT id, name, category, template_id
          FROM oa_approval_catalog
         WHERE status = 'active'
         ORDER BY sort_order ASC, id ASC
        """
    ).fetchall()
    template_rows = conn.execute(
        """
        SELECT id, name
          FROM templates
         WHERE status = 'active' AND is_published = 1 AND category <> '通用类'
         ORDER BY id ASC
        """
    ).fetchall()
    catalog_by_category: dict[str, list[dict]] = {}
    for row in catalog_rows:
        if row["template_id"] is not None:
            continue
        catalog_by_category.setdefault(str(row["category"]), []).append(
            {
                "key": f"catalog:{int(row['id'])}",
                "name": str(row["name"]),
                "item_type": "catalog",
                "item_id": int(row["id"]),
            }
        )
    template_items = [
        {
            "key": f"template:{int(row['id'])}",
            "name": str(row["name"]),
            "item_type": "template",
            "item_id": int(row["id"]),
        }
        for row in template_rows
    ]
    groups = []
    for category in _approval_group_names(conn):
        items = list(catalog_by_category.get(category, []))
        if category == "合同及用章":
            items = [*template_items, *items]
        groups.append({"category": category, "items": items})
    return groups


def _approval_group_names(conn) -> list[str]:
    rows = conn.execute(
        """
        SELECT name FROM oa_approval_groups
         ORDER BY sort_order ASC, id ASC
        """
    ).fetchall()
    names = [str(row["name"]) for row in rows]
    if names:
        return names
    return list(APPROVAL_CATEGORIES)


def _approval_access_map(conn) -> dict[int, dict]:
    records: dict[int, dict] = {}
    for row in conn.execute(
        "SELECT oa_user_id, can_use, item_scope FROM oa_approval_access"
    ).fetchall():
        records[int(row["oa_user_id"])] = {
            "approval_enabled": bool(row["can_use"]),
            "approval_scope": str(row["item_scope"] or "all"),
            "approval_items": [],
        }
    for row in conn.execute(
        "SELECT oa_user_id, item_type, item_id FROM oa_approval_item_access"
    ).fetchall():
        user_id = int(row["oa_user_id"])
        record = records.setdefault(
            user_id,
            {
                "approval_enabled": True,
                "approval_scope": "custom",
                "approval_items": [],
            },
        )
        record["approval_items"].append(
            f"{row['item_type']}:{int(row['item_id'])}"
        )
    for record in records.values():
        record["approval_items"].sort()
    return records


def _approval_access_for_user(
    conn, oa_user_id: int, user: dict | None = None
) -> dict:
    if user and has_role(user, "admin"):
        return {
            "approval_enabled": True,
            "approval_scope": "all",
            "approval_items": [],
        }
    return _approval_access_map(conn).get(
        int(oa_user_id),
        {"approval_enabled": True, "approval_scope": "all", "approval_items": []},
    )


def _save_approval_access(
    conn,
    oa_user_id: int,
    *,
    enabled: bool,
    scope: str,
    item_keys: list[str],
    valid_keys: set[str],
) -> dict:
    scope = scope if scope in {"all", "custom"} else "all"
    normalized = sorted({str(key).strip() for key in item_keys if str(key).strip()})
    if scope == "all":
        normalized = []
    else:
        unknown = sorted(set(normalized) - valid_keys)
        if unknown:
            raise HTTPException(status_code=422, detail="审批权限项不正确")
    conn.execute(
        """
        INSERT INTO oa_approval_access(oa_user_id, can_use, item_scope, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(oa_user_id) DO UPDATE SET
            can_use = excluded.can_use,
            item_scope = excluded.item_scope,
            updated_at = excluded.updated_at
        """,
        (oa_user_id, 1 if enabled else 0, scope, utcnow()),
    )
    conn.execute(
        "DELETE FROM oa_approval_item_access WHERE oa_user_id = ?",
        (oa_user_id,),
    )
    if scope == "custom":
        for key in normalized:
            item_type, raw_id = key.split(":", 1)
            conn.execute(
                """
                INSERT INTO oa_approval_item_access(oa_user_id, item_type, item_id)
                VALUES (?, ?, ?)
                """,
                (oa_user_id, item_type, int(raw_id)),
            )
    return {
        "approval_enabled": enabled,
        "approval_scope": scope,
        "approval_items": normalized,
    }


def _grant_approval_items(conn, oa_user_id: int, item_keys: list[str]) -> None:
    existing = _approval_access_for_user(conn, oa_user_id)
    scope = str(existing["approval_scope"])
    current_items = set(existing["approval_items"])
    current_items.update(item_keys)
    _save_approval_access(
        conn,
        oa_user_id,
        enabled=True,
        scope="all" if scope == "all" else "custom",
        item_keys=sorted(current_items),
        valid_keys=set(current_items),
    )


@app.get("/api/approval-catalog")
def list_approval_catalog(
    scope: str = "active",
    user: dict = Depends(get_current_user),
):
    can_manage = has_role(user, "admin") or "approvals_catalog" in set(
        user.get("permissions") or []
    )
    if scope == "all" and not can_manage:
        raise HTTPException(status_code=403, detail="仅管理员可查看全部审批目录")
    with db_cursor() as conn:
        where = "" if scope == "all" else "WHERE status = 'active'"
        categories = _approval_group_names(conn)
        rows = conn.execute(
            f"""
            SELECT * FROM oa_approval_catalog
             {where}
             ORDER BY sort_order ASC, id ASC
            """
        ).fetchall()
    return {
        "categories": categories,
        "items": [_approval_catalog_dict(row) for row in rows],
    }


@app.get("/api/approval-catalog/departments")
def list_approval_catalog_departments(
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    try:
        return {"items": user_permissions.department_tree()}
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/org/departments")
def list_org_departments(_user: dict = Depends(get_current_user)):
    try:
        return {"items": user_permissions.department_tree()}
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/approval-launch-data")
def approval_launch_data(user: dict = Depends(get_current_user)):
    with db_cursor() as conn:
        categories = _approval_group_names(conn)
        access = _approval_access_for_user(
            conn, user["id"], user
        )
        allowed = (
            set(access["approval_items"])
            if access["approval_scope"] == "custom"
            else None
        )
        catalog_rows = conn.execute(
            """
            SELECT id, name, category, settings_json, template_id
              FROM oa_approval_catalog
             WHERE status = 'active'
             ORDER BY sort_order ASC, id ASC
            """
        ).fetchall()
        template_rows = conn.execute(
            """
            SELECT id, name, category
              FROM templates
             WHERE status = 'active' AND is_published = 1 AND category <> '通用类'
             ORDER BY id ASC
            """
        ).fetchall()
    catalog = []
    for row in catalog_rows:
        if row["template_id"] is not None:
            continue
        if allowed and f"catalog:{int(row['id'])}" not in allowed:
            continue
        if not _can_submit_catalog(_load_json(row["settings_json"], {}), user):
            continue
        catalog.append(
            {
                "id": int(row["id"]),
                "name": str(row["name"]),
                "category": str(row["category"]),
            }
        )
    templates = [
        {
            "id": int(row["id"]),
            "name": str(row["name"]),
            "category": str(row["category"]),
        }
        for row in template_rows
        if not allowed or f"template:{int(row['id'])}" in allowed
    ]
    return {
        "categories": categories,
        "catalog": catalog,
        "templates": templates,
        "access": {
            "can_use": bool(access["approval_enabled"]),
            "item_scope": access["approval_scope"],
            "items": access["approval_items"],
        },
    }


@app.get("/api/approval-requests/catalog/{catalog_id}")
def generic_approval_definition(
    catalog_id: int,
    _user: dict = Depends(get_current_user),
):
    try:
        return generic_approvals.catalog_definition(catalog_id)
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/approval-requests/requirements")
def generic_approval_requirements(
    payload: GenericApprovalRequirementsRequest,
    user: dict = Depends(get_current_user),
):
    with db_cursor() as conn:
        row = conn.execute(
            "SELECT settings_json FROM oa_approval_catalog WHERE id = ?",
            (payload.catalog_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="审批不存在")
    if not _can_submit_catalog(_load_json(row["settings_json"], {}), user):
        raise HTTPException(status_code=403, detail="你不在该审批的可提交范围内")
    _require_approval_access(user, f"catalog:{payload.catalog_id}")
    try:
        return {
            "items": generic_approvals.approver_requirements(
                payload.catalog_id, payload.form_values, user
            )
        }
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/approval-requests/related-options")
def generic_approval_related_options(
    payload: RelatedApprovalQuery,
    user: dict = Depends(get_current_user),
):
    return {
        "items": generic_approvals.related_options(
            user,
            scopes=[scope.model_dump() for scope in payload.scopes],
            only_approved=payload.only_approved,
            query=payload.query,
        )
    }


@app.post("/api/approval-requests", status_code=status.HTTP_201_CREATED)
def create_generic_approval(
    payload: GenericApprovalCreate,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
):
    with db_cursor() as conn:
        row = conn.execute(
            "SELECT settings_json FROM oa_approval_catalog WHERE id = ?",
            (payload.catalog_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="审批不存在")
    if not _can_submit_catalog(_load_json(row["settings_json"], {}), user):
        raise HTTPException(status_code=403, detail="你不在该审批的可提交范围内")
    _require_approval_access(user, f"catalog:{payload.catalog_id}")
    try:
        if payload.status == "draft":
            return generic_approvals.save_draft(
                payload.catalog_id,
                payload.form_values,
                user,
            )
        item = generic_approvals.create_request(
            payload.catalog_id,
            payload.form_values,
            payload.approver_selections,
            user,
        )
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _queue_feishu_notify(
        background_tasks,
        feishu_notify.notify_generic_approval_pending,
        item["id"],
    )
    return item


@app.put("/api/approval-requests/{request_id}")
def update_generic_approval_draft(
    request_id: int,
    payload: GenericApprovalDraftUpdate,
    user: dict = Depends(get_current_user),
):
    try:
        return generic_approvals.update_draft(
            request_id, payload.form_values, user
        )
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/approval-requests/{request_id}/submit")
def submit_generic_approval_draft(
    request_id: int,
    payload: GenericApprovalDraftSubmit,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
):
    with db_cursor() as conn:
        row = conn.execute(
            "SELECT catalog_id FROM approval_requests WHERE id = ?",
            (request_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="审批不存在")
        catalog_id = int(row["catalog_id"])
        catalog = conn.execute(
            "SELECT settings_json FROM oa_approval_catalog WHERE id = ?",
            (catalog_id,),
        ).fetchone()
    if not catalog:
        raise HTTPException(status_code=404, detail="审批不存在")
    if not _can_submit_catalog(_load_json(catalog["settings_json"], {}), user):
        raise HTTPException(status_code=403, detail="你不在该审批的可提交范围内")
    _require_approval_access(user, f"catalog:{catalog_id}")
    try:
        item = generic_approvals.submit_draft(
            request_id,
            payload.form_values,
            payload.approver_selections,
            user,
        )
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _queue_feishu_notify(
        background_tasks,
        feishu_notify.notify_generic_approval_pending,
        item["id"],
    )
    return item


@app.get("/api/approval-requests/center")
def generic_approval_center(user: dict = Depends(get_current_user)):
    return generic_approvals.center_requests(user)


@app.get("/api/approval-requests")
def list_generic_approvals(
    scope: str = "mine",
    status_value: str = Query(default="", alias="status"),
    q: str = "",
    user: dict = Depends(get_current_user),
):
    try:
        items = generic_approvals.list_requests(
            user,
            scope=scope,
            status=status_value,
            query=q,
        )
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    return {"items": items, "total": len(items)}


def _approval_request_visible(item: dict, user: dict) -> bool:
    creator_id = int(item["creator_id"])
    if item.get("status") == "draft":
        return creator_id == int(user["id"])
    participant_ids = {
        int(task["approver_id"]) for task in item.get("tasks", [])
    } | {int(cc["user_id"]) for cc in item.get("cc", [])}
    return (
        creator_id == int(user["id"])
        or int(user["id"]) in participant_ids
        or has_role(user, "admin")
    )


def _approval_file_meta(values: object, stored_name: str) -> dict | None:
    if isinstance(values, dict):
        if str(values.get("stored_name") or "") == stored_name:
            return values
        for value in values.values():
            found = _approval_file_meta(value, stored_name)
            if found:
                return found
    elif isinstance(values, list):
        for value in values:
            found = _approval_file_meta(value, stored_name)
            if found:
                return found
    return None


@app.get("/api/approval-requests/{request_id}")
def get_generic_approval(
    request_id: int,
    user: dict = Depends(get_current_user),
):
    try:
        item = generic_approvals.get_request(request_id)
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if not _approval_request_visible(item, user):
        raise HTTPException(status_code=403, detail="无权查看该审批")
    return item


@app.get("/api/approval-requests/{request_id}/files/{stored_name}")
def get_generic_approval_file(
    request_id: int,
    stored_name: str,
    download: bool = False,
    user: dict = Depends(get_current_user),
):
    if not re.fullmatch(r"[0-9a-f]{32}\.[a-z0-9]+", stored_name):
        raise HTTPException(status_code=404, detail="附件不存在")
    try:
        item = generic_approvals.get_request(request_id)
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if not _approval_request_visible(item, user):
        raise HTTPException(status_code=403, detail="无权查看该审批附件")
    meta = _approval_file_meta(item.get("form_values") or {}, stored_name)
    if not meta:
        raise HTTPException(status_code=404, detail="附件不存在")
    path = _approval_upload_root() / stored_name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="附件文件已丢失")
    display_name = Path(str(meta.get("name") or stored_name)).name
    media_type = str(meta.get("content_type") or "").strip()
    if not media_type:
        media_type = (
            mimetypes.guess_type(display_name)[0]
            or "application/octet-stream"
        )
    return FileResponse(
        path,
        media_type=media_type,
        filename=display_name,
        content_disposition_type="attachment" if download else "inline",
    )


@app.post("/api/approval-requests/{request_id}/review")
def review_generic_approval(
    request_id: int,
    payload: ReviewRequest,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
):
    try:
        item = generic_approvals.review_request(
            request_id,
            user,
            decision=payload.decision,
            comment=payload.comment,
        )
    except generic_approvals.GenericApprovalTaskError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if item["status"] in {"approved", "rejected"}:
        _queue_feishu_notify(
            background_tasks,
            feishu_notify.notify_generic_approval_result,
            request_id,
            decision=payload.decision,
            comment=payload.comment,
            reviewer_name=user["display_name"],
        )
    else:
        _queue_feishu_notify(
            background_tasks,
            feishu_notify.notify_generic_approval_pending,
            request_id,
        )
    return item


@app.post("/api/approval-requests/{request_id}/withdraw")
def withdraw_generic_approval(
    request_id: int,
    user: dict = Depends(get_current_user),
):
    try:
        return generic_approvals.withdraw_request(request_id, user)
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.delete("/api/approval-requests/{request_id}")
def delete_generic_approval(
    request_id: int,
    user: dict = Depends(get_current_user),
):
    try:
        generic_approvals.delete_request(request_id, user)
    except generic_approvals.GenericApprovalError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    return {"ok": True}


@app.post("/api/approval-requests/upload")
async def upload_generic_approval_files(
    files: list[UploadFile] = File(...),
    _user: dict = Depends(get_current_user),
):
    if not files:
        raise HTTPException(status_code=422, detail="请选择要上传的附件")
    allowed_suffixes = {
        ".xlsx",
        ".xls",
        ".docx",
        ".doc",
        ".pdf",
        ".jpg",
        ".jpeg",
        ".png",
        ".gif",
        ".webp",
    }
    root = _approval_upload_root()
    root.mkdir(parents=True, exist_ok=True)
    items = []
    for upload in files:
        original_name = Path(upload.filename or "附件").name[:255]
        suffix = Path(original_name).suffix.lower()
        if suffix not in allowed_suffixes:
            raise HTTPException(
                status_code=400,
                detail=f"附件 {original_name} 的类型不受支持",
            )
        payload = await upload.read()
        if len(payload) > 20 * 1024 * 1024:
            raise HTTPException(
                status_code=413,
                detail=f"附件 {original_name} 超过 20MB",
            )
        stored_name = f"{secrets.token_hex(16)}{suffix}"
        (root / stored_name).write_bytes(payload)
        items.append(
            {
                "name": original_name,
                "stored_name": stored_name,
                "size": len(payload),
                "content_type": upload.content_type or "",
            }
        )
    return {"items": items}


@app.post("/api/approval-catalog", status_code=status.HTTP_201_CREATED)
def create_approval_catalog(
    payload: ApprovalCatalogPayload,
    user: dict = Depends(require_permission("approvals_catalog")),
):
    now = utcnow()
    payload_data = payload.model_dump()
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            """
            INSERT INTO oa_approval_catalog(
                name, category, description, form_schema_json, settings_json,
                status, sort_order,
                created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name,
                payload.category,
                payload.description,
                json.dumps(payload_data["form_schema"], ensure_ascii=False),
                json.dumps(payload_data["settings"], ensure_ascii=False),
                payload.status,
                payload.sort_order,
                user["id"],
                now,
                now,
            ),
        )
        row = conn.execute(
            "SELECT * FROM oa_approval_catalog WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
    return _approval_catalog_dict(row)


@app.get("/api/approval-groups")
def list_approval_groups(
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    with db_cursor() as conn:
        rows = conn.execute(
            """
            SELECT g.*,
                   (SELECT COUNT(*) FROM oa_approval_catalog c
                     WHERE c.category = g.name) AS item_count
              FROM oa_approval_groups g
             ORDER BY g.sort_order ASC, g.id ASC
            """
        ).fetchall()
    return {
        "items": [
            {
                "id": int(row["id"]),
                "name": str(row["name"]),
                "sort_order": int(row["sort_order"] or 0),
                "item_count": int(row["item_count"] or 0),
            }
            for row in rows
        ]
    }


@app.post("/api/approval-groups", status_code=status.HTTP_201_CREATED)
def create_approval_group(
    payload: ApprovalGroupPayload,
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    with db_cursor(commit=True) as conn:
        exists = conn.execute(
            "SELECT id FROM oa_approval_groups WHERE name = ?",
            (payload.name,),
        ).fetchone()
        if exists:
            raise HTTPException(status_code=409, detail="分组名称已存在")
        next_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) + 10 AS value FROM oa_approval_groups"
        ).fetchone()["value"]
        cursor = conn.execute(
            """
            INSERT INTO oa_approval_groups(name, sort_order, created_at, updated_at)
            VALUES (?, ?, ?, ?)
            """,
            (payload.name, int(next_order), utcnow(), utcnow()),
        )
    return {"id": int(cursor.lastrowid), "name": payload.name}


@app.put("/api/approval-groups/order")
def reorder_approval_groups(
    payload: ApprovalOrderPayload,
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    now = utcnow()
    with db_cursor(commit=True) as conn:
        for index, group_id in enumerate(payload.ids):
            conn.execute(
                "UPDATE oa_approval_groups SET sort_order = ?, updated_at = ? WHERE id = ?",
                (index * 10, now, group_id),
            )
    return {"ok": True}


@app.put("/api/approval-groups/{group_id}")
def update_approval_group(
    group_id: int,
    payload: ApprovalGroupPayload,
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    with db_cursor(commit=True) as conn:
        current = conn.execute(
            "SELECT * FROM oa_approval_groups WHERE id = ?", (group_id,)
        ).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail="审批分组不存在")
        duplicate = conn.execute(
            "SELECT id FROM oa_approval_groups WHERE name = ? AND id <> ?",
            (payload.name, group_id),
        ).fetchone()
        if duplicate:
            raise HTTPException(status_code=409, detail="分组名称已存在")
        now = utcnow()
        conn.execute(
            "UPDATE oa_approval_groups SET name = ?, updated_at = ? WHERE id = ?",
            (payload.name, now, group_id),
        )
        conn.execute(
            "UPDATE oa_approval_catalog SET category = ?, updated_at = ? WHERE category = ?",
            (payload.name, now, current["name"]),
        )
    return {"ok": True, "id": group_id, "name": payload.name}


@app.get("/api/approval-handover/users")
def approval_handover_users(
    _user: dict = Depends(require_permission("approvals_handover")),
):
    try:
        users = user_permissions.list_approval_flow_users()
    except user_permissions.UserPermissionError:
        with db_cursor() as conn:
            users = [
                {
                    "id": int(row["id"]),
                    "display_name": str(row["display_name"]),
                    "username": str(row["username"]),
                    "role": str(row["role"]),
                    "roles": roles_from_values(
                        row.get("role"), row.get("roles_json")
                    ),
                    "department": user_permissions.department_text(row),
                    "job_title": "",
                    "avatar_url": "",
                }
                for row in conn.execute(
                    "SELECT * FROM users ORDER BY id ASC"
                ).fetchall()
            ]
    return {"items": users}


@app.get("/api/approval-handover/summary")
def approval_handover_summary(
    target_user_id: int,
    approval_names: str = "",
    _user: dict = Depends(require_permission("approvals_handover")),
):
    selected = {
        item.strip() for item in approval_names.split(",") if item.strip()
    }
    with db_cursor() as conn:
        pending_rows = conn.execute(
            """
            SELECT c.template_name AS name, COUNT(*) AS total
              FROM contract_approval_tasks t
              JOIN contracts c ON c.id = t.contract_id
             WHERE t.approver_id = ?
               AND t.status = 'pending'
               AND c.status = 'pending'
             GROUP BY c.template_name
            """,
            (target_user_id,),
        ).fetchall()
        started_rows = conn.execute(
            """
            SELECT template_name AS name, COUNT(*) AS total
              FROM contracts
             WHERE creator_id = ? AND status = 'pending'
             GROUP BY template_name
            """,
            (target_user_id,),
        ).fetchall()
        identity_rows = conn.execute(
            """
            SELECT c.template_name AS name,
                   COUNT(DISTINCT t.node_key) AS total
              FROM contract_approval_tasks t
              JOIN contracts c ON c.id = t.contract_id
             WHERE t.approver_id = ?
             GROUP BY c.template_name
            """,
            (target_user_id,),
        ).fetchall()
    merged: dict[str, dict] = {}
    for row in pending_rows:
        merged.setdefault(
            str(row["name"]),
            {"name": str(row["name"]), "pending_count": 0, "started_count": 0, "identity_count": 0},
        )["pending_count"] = int(row["total"])
    for row in started_rows:
        merged.setdefault(
            str(row["name"]),
            {"name": str(row["name"]), "pending_count": 0, "started_count": 0, "identity_count": 0},
        )["started_count"] = int(row["total"])
    for row in identity_rows:
        merged.setdefault(
            str(row["name"]),
            {"name": str(row["name"]), "pending_count": 0, "started_count": 0, "identity_count": 0},
        )["identity_count"] = int(row["total"])
    items = [
        item
        for item in merged.values()
        if not selected or item["name"] in selected
    ]
    items.sort(key=lambda item: item["name"])
    return {"items": items}


def _replace_user_in_definition(
    definition: dict, source_user_id: int, target_user_id: int
) -> tuple[dict, int]:
    changed = 0
    for node in definition.get("nodes") or []:
        if str(node.get("approver_type") or "") != "user":
            continue
        user_ids = [int(item) for item in node.get("user_ids") or []]
        if source_user_id not in user_ids:
            continue
        replaced = []
        for user_id in user_ids:
            value = target_user_id if user_id == source_user_id else user_id
            if value not in replaced:
                replaced.append(value)
        node["user_ids"] = replaced
        changed += 1
    return definition, changed


@app.post("/api/approval-handover", status_code=status.HTTP_201_CREATED)
def create_approval_handover(
    payload: ApprovalHandoverPayload,
    user: dict = Depends(require_permission("approvals_handover")),
):
    if payload.source_user_id == payload.target_user_id:
        raise HTTPException(status_code=422, detail="被交接人和交接人不能相同")
    names = sorted({name.strip() for name in payload.approval_names if name.strip()})
    if not names:
        raise HTTPException(status_code=422, detail="请选择要交接的审批")
    placeholders = ", ".join(["?"] * len(names))
    now = utcnow()
    pending_count = 0
    started_count = 0
    identity_count = 0
    with db_cursor(commit=True) as conn:
        if "pending" in payload.scopes:
            rows = conn.execute(
                f"""
                SELECT t.id, t.approver_name
                  FROM contract_approval_tasks t
                  JOIN contracts c ON c.id = t.contract_id
                 WHERE t.approver_id = ?
                   AND t.status = 'pending'
                   AND c.status = 'pending'
                   AND c.template_name IN ({placeholders})
                """,
                [payload.source_user_id, *names],
            ).fetchall()
            pending_count = len(rows)
            conn.execute(
                f"""
                UPDATE contract_approval_tasks
                   SET approver_id = ?, approver_name = ?
                 WHERE id IN ({", ".join(["?"] * len(rows))})
                """,
                [
                    payload.target_user_id,
                    payload.target_user_name,
                    *[row["id"] for row in rows],
                ],
            ) if rows else None
        if "started" in payload.scopes:
            started_count = conn.execute(
                f"""
                SELECT COUNT(*) AS total FROM contracts
                 WHERE creator_id = ? AND status = 'pending'
                   AND template_name IN ({placeholders})
                """,
                [payload.source_user_id, *names],
            ).fetchone()["total"]
            conn.execute(
                f"""
                UPDATE contracts
                   SET creator_id = ?, creator_name = ?, updated_at = ?
                 WHERE creator_id = ? AND status = 'pending'
                   AND template_name IN ({placeholders})
                """,
                [
                    payload.target_user_id,
                    payload.target_user_name,
                    now,
                    payload.source_user_id,
                    *names,
                ],
            )
        if "identity" in payload.scopes:
            approval_rows = conn.execute(
                f"""
                SELECT ca.id, ca.definition_snapshot_json
                  FROM contract_approvals ca
                  JOIN contracts c ON c.id = ca.contract_id
                 WHERE ca.status = 'pending'
                   AND c.template_name IN ({placeholders})
                """,
                names,
            ).fetchall()
            for approval_row in approval_rows:
                definition = _load_json(
                    approval_row["definition_snapshot_json"], {"nodes": []}
                )
                updated, changed = _replace_user_in_definition(
                    definition, payload.source_user_id, payload.target_user_id
                )
                if changed:
                    identity_count += changed
                    conn.execute(
                        "UPDATE contract_approvals SET definition_snapshot_json = ?, updated_at = ? WHERE id = ?",
                        (
                            json.dumps(updated, ensure_ascii=False),
                            now,
                            approval_row["id"],
                        ),
                    )
            flow_rows = conn.execute(
                f"""
                SELECT DISTINCT approval_flow_id
                  FROM templates
                 WHERE name IN ({placeholders})
                   AND approval_flow_id IS NOT NULL
                """,
                names,
            ).fetchall()
            for flow_row in flow_rows:
                versions = conn.execute(
                    """
                    SELECT id, definition_json
                      FROM approval_flow_versions
                     WHERE flow_id = ? AND status IN ('draft', 'published')
                    """,
                    (flow_row["approval_flow_id"],),
                ).fetchall()
                for version in versions:
                    definition = _load_json(
                        version["definition_json"], {"nodes": []}
                    )
                    updated, changed = _replace_user_in_definition(
                        definition,
                        payload.source_user_id,
                        payload.target_user_id,
                    )
                    if changed:
                        identity_count += changed
                        conn.execute(
                            "UPDATE approval_flow_versions SET definition_json = ?, updated_at = ? WHERE id = ?",
                            (
                                json.dumps(updated, ensure_ascii=False),
                                now,
                                version["id"],
                            ),
                        )
                conn.execute(
                    "UPDATE approval_flows SET updated_at = ? WHERE id = ?",
                    (now, flow_row["approval_flow_id"]),
                )
        cursor = conn.execute(
            """
            INSERT INTO oa_approval_handover_history(
                source_user_id, source_user_name, target_user_id, target_user_name,
                approval_names_json, scopes_json, pending_count, started_count,
                operator_id, operator_name, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)
            """,
            (
                payload.source_user_id,
                payload.source_user_name,
                payload.target_user_id,
                payload.target_user_name,
                json.dumps(names, ensure_ascii=False),
                json.dumps(payload.scopes, ensure_ascii=False),
                int(pending_count),
                int(started_count),
                user["id"],
                str(user.get("display_name") or ""),
                now,
            ),
        )
    return {
        "id": int(cursor.lastrowid),
        "pending_count": int(pending_count),
        "started_count": int(started_count),
        "identity_count": int(identity_count),
    }


@app.get("/api/approval-handover/history")
def list_approval_handover_history(
    _user: dict = Depends(require_permission("approvals_handover")),
):
    with db_cursor() as conn:
        rows = conn.execute(
            """
            SELECT * FROM oa_approval_handover_history
             ORDER BY created_at DESC, id DESC
             LIMIT 500
            """
        ).fetchall()
    return {
        "items": [
            {
                "id": int(row["id"]),
                "source_user_id": int(row["source_user_id"]),
                "source_user_name": str(row["source_user_name"]),
                "target_user_id": int(row["target_user_id"]),
                "target_user_name": str(row["target_user_name"]),
                "approval_names": _load_json(row["approval_names_json"], []),
                "scopes": _load_json(row["scopes_json"], []),
                "pending_count": int(row["pending_count"]),
                "started_count": int(row["started_count"]),
                "operator_name": str(row["operator_name"]),
                "status": str(row["status"]),
                "created_at": row["created_at"],
            }
            for row in rows
        ]
    }


@app.delete("/api/approval-groups/{group_id}")
def delete_approval_group(
    group_id: int,
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    with db_cursor(commit=True) as conn:
        row = conn.execute(
            "SELECT * FROM oa_approval_groups WHERE id = ?", (group_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="审批分组不存在")
        count = conn.execute(
            "SELECT COUNT(*) AS total FROM oa_approval_catalog WHERE category = ?",
            (row["name"],),
        ).fetchone()["total"]
        if count:
            raise HTTPException(status_code=409, detail="分组下仍有审批，不能删除")
        conn.execute("DELETE FROM oa_approval_groups WHERE id = ?", (group_id,))
    return {"ok": True}


@app.put("/api/approval-catalog/order")
def reorder_approval_catalog(
    payload: ApprovalOrderPayload,
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    now = utcnow()
    with db_cursor(commit=True) as conn:
        for index, item_id in enumerate(payload.ids):
            conn.execute(
                "UPDATE oa_approval_catalog SET sort_order = ?, updated_at = ? WHERE id = ?",
                (index * 10, now, item_id),
            )
    return {"ok": True}


@app.post("/api/approval-catalog/{item_id}/copy", status_code=status.HTTP_201_CREATED)
def copy_approval_catalog(
    item_id: int,
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    now = utcnow()
    with db_cursor(commit=True) as conn:
        source = conn.execute(
            "SELECT * FROM oa_approval_catalog WHERE id = ?", (item_id,)
        ).fetchone()
        if not source:
            raise HTTPException(status_code=404, detail="审批不存在")
        base_name = f"{source['name']}（副本）"
        name = base_name
        suffix = 2
        while conn.execute(
            "SELECT 1 FROM oa_approval_catalog WHERE name = ?", (name,)
        ).fetchone():
            name = f"{base_name}{suffix}"
            suffix += 1
        next_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) + 10 AS value FROM oa_approval_catalog"
        ).fetchone()["value"]
        cursor = conn.execute(
            """
            INSERT INTO oa_approval_catalog(
                name, category, description, form_schema_json, settings_json,
                status, sort_order,
                created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'disabled', ?, NULL, ?, ?)
            """,
            (
                name,
                source["category"],
                source["description"],
                source["form_schema_json"],
                source["settings_json"],
                int(next_order),
                now,
                now,
            ),
        )
        row = conn.execute(
            "SELECT * FROM oa_approval_catalog WHERE id = ?",
            (cursor.lastrowid,),
        ).fetchone()
    return _approval_catalog_dict(row)


@app.put("/api/approval-catalog/{item_id}")
def update_approval_catalog(
    item_id: int,
    payload: ApprovalCatalogPayload,
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    payload_data = payload.model_dump()
    with db_cursor(commit=True) as conn:
        existing = conn.execute(
            "SELECT id FROM oa_approval_catalog WHERE id = ?", (item_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="审批不存在")
        conn.execute(
            """
            UPDATE oa_approval_catalog
               SET name = ?, category = ?, description = ?,
                   form_schema_json = ?, settings_json = ?,
                   status = ?, sort_order = ?, updated_at = ?
             WHERE id = ?
            """,
            (
                payload.name,
                payload.category,
                payload.description,
                json.dumps(payload_data["form_schema"], ensure_ascii=False),
                json.dumps(payload_data["settings"], ensure_ascii=False),
                payload.status,
                payload.sort_order,
                utcnow(),
                item_id,
            ),
        )
        row = conn.execute(
            "SELECT * FROM oa_approval_catalog WHERE id = ?", (item_id,)
        ).fetchone()
    return _approval_catalog_dict(row)


@app.delete("/api/approval-catalog/{item_id}")
def delete_approval_catalog(
    item_id: int,
    _user: dict = Depends(require_permission("approvals_catalog")),
):
    with db_cursor(commit=True) as conn:
        existing = conn.execute(
            "SELECT id FROM oa_approval_catalog WHERE id = ?", (item_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="审批不存在")
        conn.execute("DELETE FROM oa_approval_catalog WHERE id = ?", (item_id,))
    return {"ok": True}


@app.get("/api/approval-access")
def list_approval_access(_user: dict = Depends(require_roles("admin"))):
    try:
        users = user_permissions.list_approval_flow_users()
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    with db_cursor() as conn:
        access = _approval_access_map(conn)
    return {
        "items": [
            {
                **item,
                **access.get(
                    int(item["id"]),
                    {
                        "approval_enabled": True,
                        "approval_scope": "all",
                        "approval_items": [],
                    },
                ),
            }
            for item in users
        ]
    }


@app.put("/api/approval-access/{oa_user_id}")
def update_approval_access(
    oa_user_id: int,
    payload: ApprovalAccessPayload,
    _user: dict = Depends(require_roles("admin")),
):
    with db_cursor(commit=True) as conn:
        existing = _approval_access_for_user(conn, oa_user_id)
        valid_keys = {
            item["key"]
            for group in _approval_item_groups(conn)
            for item in group["items"]
        }
        access = _save_approval_access(
            conn,
            oa_user_id,
            enabled=payload.can_use,
            scope=payload.item_scope or str(existing["approval_scope"]),
            item_keys=(
                payload.approval_items
                if payload.approval_items is not None
                else list(existing["approval_items"])
            ),
            valid_keys=valid_keys,
        )
    return {"ok": True, "can_use": payload.can_use, **access}


@app.get("/api/approval-access/me")
def my_approval_access(user: dict = Depends(get_current_user)):
    with db_cursor() as conn:
        access = _approval_access_for_user(conn, user["id"], user)
    return {
        "can_use": bool(access["approval_enabled"]),
        "item_scope": access["approval_scope"],
        "items": access["approval_items"],
    }


def _require_approval_access(user: dict, item_key: str | None = None) -> None:
    with db_cursor() as conn:
        access = _approval_access_for_user(conn, user["id"], user)
    if not bool(access["approval_enabled"]):
        raise HTTPException(
            status_code=403,
            detail="审批使用权未开通，请联系管理员",
        )
    if (
        item_key
        and access["approval_scope"] == "custom"
        and item_key not in set(access["approval_items"])
    ):
        raise HTTPException(status_code=403, detail="该审批项未开通，请联系管理员")


@app.post("/api/templates/import")
async def import_template(
    file: UploadFile = File(...),
    _user: dict = Depends(require_permission("templates")),
):
    filename = Path(file.filename or "template").name
    suffix = Path(filename).suffix.lower()
    if suffix not in {".docx", ".pdf"}:
        raise HTTPException(status_code=400, detail="仅支持 Word（.docx）或 PDF 文件")
    payload = await file.read()
    if not payload:
        raise HTTPException(status_code=400, detail="文件内容为空，请重新选择")
    if len(payload) > MAX_TEMPLATE_IMPORT_BYTES:
        raise HTTPException(status_code=413, detail="文件超过 12MB，请压缩或精简后重试")
    try:
        result = import_document(filename, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail="文件解析失败，请确认文件格式后重试") from exc

    content = normalize_content(result.content)
    keys = extract_placeholders(content)
    return {
        "name": result.name,
        "contract_code": DEFAULT_CONTRACT_CODE,
        "category": "通用",
        "description": f"由 {filename} 导入，请在保存前核对正文、空白项与填写要求。",
        "instructions": "",
        "content": content,
        "fields": fields_from_placeholders(keys),
        "source": {
            "filename": filename,
            "type": result.kind,
            "warnings": result.warnings,
            "placeholder_count": len(keys),
        },
    }


@app.get("/api/templates/{template_id}")
def get_template(
    template_id: int,
    user: dict = Depends(require_permission("contracts", "templates")),
):
    with db_cursor() as conn:
        return _fetch_template(conn, template_id, user)


@app.post("/api/templates", status_code=status.HTTP_201_CREATED)
def create_template(
    payload: TemplatePayload,
    user: dict = Depends(require_permission("templates")),
):
    data = payload.model_dump()
    content = normalize_content(data["content"])
    now = utcnow()
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            """
            INSERT INTO templates(
                name, contract_code, category, description, instructions, content, fields_json,
                approval_flow_id, sync_scm, version, status, is_published,
                created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?, ?)
            """,
            (
                data["name"],
                data["contract_code"],
                data["category"],
                data["description"].strip(),
                data["instructions"].strip(),
                content,
                json.dumps(data["fields"], ensure_ascii=False),
                data.get("approval_flow_id"),
                1 if data.get("sync_scm") else 0,
                "V1.0",
                user["id"],
                now,
                now,
            ),
        )
        template_id = cursor.lastrowid
        _sync_template_approval(conn, int(template_id), created_by=user["id"])
        return _fetch_template(conn, template_id, user)


@app.put("/api/templates/{template_id}")
def update_template(
    template_id: int,
    payload: TemplatePayload,
    user: dict = Depends(require_permission("templates")),
):
    data = payload.model_dump()
    content = normalize_content(data["content"])
    fields_json = json.dumps(data["fields"], ensure_ascii=False)
    with db_cursor(commit=True) as conn:
        existing = conn.execute(
            "SELECT content, fields_json, version FROM templates WHERE id = ?", (template_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="合同模板不存在")
        current_version = existing["version"] or "V1.0"
        changed = existing["content"] != content or existing["fields_json"] != fields_json
        version = next_version(current_version) if changed else current_version
        conn.execute(
            """
            UPDATE templates
               SET name = ?, contract_code = ?, category = ?, description = ?, instructions = ?,
                   content = ?, fields_json = ?, sync_scm = ?,
                   version = ?, updated_at = ?
             WHERE id = ?
            """,
            (
                data["name"],
                data["contract_code"],
                data["category"],
                data["description"].strip(),
                data["instructions"].strip(),
                content,
                fields_json,
                1 if data.get("sync_scm") else 0,
                version,
                utcnow(),
                template_id,
            ),
        )
        _sync_template_approval(conn, template_id, created_by=user["id"])
        return _fetch_template(conn, template_id, user)


@app.delete("/api/templates/{template_id}")
def archive_template(
    template_id: int,
    user: dict = Depends(require_permission("templates")),
):
    with db_cursor(commit=True) as conn:
        row = conn.execute("SELECT id FROM templates WHERE id = ?", (template_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同模板不存在")
        conn.execute(
            "UPDATE templates SET status = 'archived', updated_at = ? WHERE id = ?",
            (utcnow(), template_id),
        )
        conn.execute(
            """
            UPDATE oa_approval_catalog
               SET status = 'disabled', updated_at = ?
             WHERE template_id = ?
            """,
            (utcnow(), template_id),
        )
    return {"ok": True, "message": "模板已归档，历史合同不受影响"}


@app.post("/api/templates/{template_id}/publish")
def publish_template(
    template_id: int,
    user: dict = Depends(require_permission("templates")),
):
    with db_cursor(commit=True) as conn:
        row = conn.execute(
            "SELECT id, status, category FROM templates WHERE id = ?",
            (template_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同模板不存在")
        if str(row["status"]) != "active":
            raise HTTPException(status_code=409, detail="已归档模板不能发布")
        if str(row["category"] or "").strip() == "通用类":
            raise HTTPException(
                status_code=422,
                detail="通用类模板随主合同签署，无需单独发布",
            )
        conn.execute(
            """
            UPDATE templates
               SET is_published = 1, updated_at = ?
             WHERE id = ?
            """,
            (utcnow(), template_id),
        )
        _sync_template_approval(conn, template_id, created_by=user["id"])
        return _fetch_template(conn, template_id, user)


@app.delete("/api/templates/{template_id}/permanent")
def permanently_delete_template(
    template_id: int,
    _user: dict = Depends(require_permission("templates")),
):
    with db_cursor(commit=True) as conn:
        row = conn.execute(
            "SELECT id, status FROM templates WHERE id = ?", (template_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同模板不存在")
        if row["status"] != "archived":
            raise HTTPException(status_code=409, detail="仅已归档的合同模板可以删除")
        conn.execute(
            "DELETE FROM oa_approval_catalog WHERE template_id = ?", (template_id,)
        )
        conn.execute("DELETE FROM templates WHERE id = ?", (template_id,))
    return {"ok": True, "message": "模板已永久删除，历史合同快照不受影响"}


@app.get("/api/contracts")
def list_contracts(
    q: str = "",
    contract_status: str = Query(default="", alias="status"),
    template_id: int | None = None,
    scope: str = "mine",
    user: dict = Depends(get_current_user),
):
    clauses = []
    params: list = []
    if scope == "todo":
        assigned_condition = """
            EXISTS (
              SELECT 1
                FROM contract_approvals ca
                JOIN contract_approval_tasks t ON t.approval_id = ca.id
               WHERE ca.contract_id = contracts.id
                 AND ca.status = 'pending'
                 AND t.approver_id = ?
                 AND t.status = 'pending'
                 AND t.is_active = 1
            )
        """
        clauses.append("contracts.status = 'pending'")
        if "reviews" in set(user.get("permissions") or []):
            clauses.append(
                f"""
                (
                  {assigned_condition}
                  OR (
                    contracts.creator_id <> ?
                    AND NOT EXISTS (
                      SELECT 1 FROM contract_approvals ca
                       WHERE ca.contract_id = contracts.id
                         AND ca.status = 'pending'
                    )
                  )
                )
                """
            )
            params.extend([user["id"], user["id"]])
        else:
            clauses.append(assigned_condition)
            params.append(user["id"])
    elif scope == "cc":
        clauses.append(
            """
            EXISTS (
                SELECT 1 FROM contract_approval_cc cc
                 WHERE cc.contract_id = contracts.id
                   AND cc.user_id = ?
            )
            AND contracts.status <> 'draft'
            """
        )
        params.append(user["id"])
    elif scope == "all":
        if not has_role(user, "admin") and "reviews" not in set(
            user.get("permissions") or []
        ):
            raise HTTPException(status_code=403, detail="没有权限查看全部合同")
        clauses.append("(status <> 'draft' OR creator_id = ?)")
        params.append(user["id"])
    else:
        clauses.append("creator_id = ?")
        params.append(user["id"])
    if contract_status in {"draft", "pending", "approved", "rejected"}:
        clauses.append("status = ?")
        params.append(contract_status)
    if scope == "all" and contract_status == "pending":
        clauses.append(
            """
            (
              NOT EXISTS (
                SELECT 1 FROM contract_approvals ca
                 WHERE ca.contract_id = contracts.id AND ca.status = 'pending'
              )
              OR EXISTS (
                SELECT 1
                  FROM contract_approvals ca
                  JOIN contract_approval_tasks t ON t.approval_id = ca.id
                 WHERE ca.contract_id = contracts.id
                   AND ca.status = 'pending'
                   AND t.approver_id = ?
                   AND t.status = 'pending'
                   AND t.is_active = 1
              )
            )
            """
        )
        params.append(user["id"])
    if template_id:
        clauses.append("template_id = ?")
        params.append(template_id)
    if q.strip():
        clauses.append("(title LIKE ? OR contract_no LIKE ? OR template_name LIKE ? OR creator_name LIKE ?)")
        keyword = f"%{q.strip()}%"
        params.extend([keyword, keyword, keyword, keyword])
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"""
            SELECT contracts.*,
                   users.dept_level1 AS creator_dept_level1,
                   users.dept_level2 AS creator_dept_level2,
                   users.dept_level3 AS creator_dept_level3,
                   users.dept_level4 AS creator_dept_level4,
                   (
                     SELECT GROUP_CONCAT(DISTINCT t.approver_name)
                       FROM contract_approvals ca
                       JOIN contract_approval_tasks t
                         ON t.approval_id = ca.id
                        AND t.node_key = ca.current_node_key
                        AND t.status = 'pending'
                        AND t.is_active = 1
                      WHERE ca.contract_id = contracts.id
                        AND ca.status = 'pending'
                   ) AS flow_current_handler
              FROM contracts
              LEFT JOIN users ON users.id = contracts.creator_id
              {where}
             ORDER BY contracts.updated_at DESC
             LIMIT 300
            """,
            params,
        ).fetchall()
    return {"items": [_contract_summary(row) for row in rows], "total": len(rows)}


@app.get("/api/bundle-requirements")
def bundle_requirements(
    template_id: int,
    _user: dict = Depends(require_permission("contracts", "templates")),
):
    with db_cursor() as conn:
        items = _required_bundle_templates(
            conn, template_id
        )
    return {"items": items}


@app.get("/api/bundle-rules")
def list_bundle_rules(_user: dict = Depends(require_permission("templates"))):
    with db_cursor() as conn:
        rows = conn.execute(
            """
            SELECT r.*, tt.name AS trigger_template_name,
                   rt.name AS required_template_name
              FROM contract_bundle_rules r
              JOIN templates tt ON tt.id = r.trigger_template_id
              JOIN templates rt ON rt.id = r.required_template_id
             ORDER BY r.id DESC
            """
        ).fetchall()
    return {"items": [_bundle_rule_dict(row) for row in rows]}


@app.post("/api/bundle-rules", status_code=status.HTTP_201_CREATED)
def create_bundle_rule(
    payload: BundleRulePayload,
    _user: dict = Depends(require_permission("templates")),
):
    data = payload.model_dump()
    if data["trigger_template_id"] == data["required_template_id"]:
        raise HTTPException(status_code=422, detail="触发模板和配套模板不能相同")
    now = utcnow()
    with db_cursor(commit=True) as conn:
        templates = conn.execute(
            "SELECT id, name, category FROM templates WHERE id IN (?, ?)",
            (data["trigger_template_id"], data["required_template_id"]),
        ).fetchall()
        template_map = {int(row["id"]): str(row["name"]) for row in templates}
        if len(template_map) != 2:
            raise HTTPException(status_code=422, detail="模板不存在")
        category_map = {int(row["id"]): str(row["category"]) for row in templates}
        if category_map[data["trigger_template_id"]] == "通用类":
            raise HTTPException(status_code=422, detail="通用类模板不能作为合同包主合同")
        if category_map[data["required_template_id"]] != "通用类":
            raise HTTPException(status_code=422, detail="必须配套模板须选择通用类模板")
        name = data["name"].strip() or (
            f"{template_map[data['trigger_template_id']]} → "
            f"{template_map[data['required_template_id']]}"
        )
        try:
            cursor = conn.execute(
                """
                INSERT INTO contract_bundle_rules(
                    name, trigger_template_id, required_template_id,
                    enabled, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    name,
                    data["trigger_template_id"],
                    data["required_template_id"],
                    1 if data["enabled"] else 0,
                    now,
                    now,
                ),
            )
        except db_module.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="相同的合同包规则已存在") from exc
        row = conn.execute(
            """
            SELECT r.*, tt.name AS trigger_template_name,
                   rt.name AS required_template_name
              FROM contract_bundle_rules r
              JOIN templates tt ON tt.id = r.trigger_template_id
              JOIN templates rt ON rt.id = r.required_template_id
             WHERE r.id = ?
            """,
            (cursor.lastrowid,),
        ).fetchone()
    return _bundle_rule_dict(row)


@app.put("/api/bundle-rules/{rule_id}")
def update_bundle_rule(
    rule_id: int,
    payload: BundleRulePayload,
    _user: dict = Depends(require_permission("templates")),
):
    data = payload.model_dump()
    if data["trigger_template_id"] == data["required_template_id"]:
        raise HTTPException(status_code=422, detail="触发模板和配套模板不能相同")
    with db_cursor(commit=True) as conn:
        existing = conn.execute(
            "SELECT id FROM contract_bundle_rules WHERE id = ?", (rule_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="合同包规则不存在")
        templates = conn.execute(
            "SELECT id, name, category FROM templates WHERE id IN (?, ?)",
            (data["trigger_template_id"], data["required_template_id"]),
        ).fetchall()
        template_map = {int(row["id"]): str(row["name"]) for row in templates}
        if len(template_map) != 2:
            raise HTTPException(status_code=422, detail="模板不存在")
        category_map = {int(row["id"]): str(row["category"]) for row in templates}
        if category_map[data["trigger_template_id"]] == "通用类":
            raise HTTPException(status_code=422, detail="通用类模板不能作为合同包主合同")
        if category_map[data["required_template_id"]] != "通用类":
            raise HTTPException(status_code=422, detail="必须配套模板须选择通用类模板")
        try:
            conn.execute(
                """
                UPDATE contract_bundle_rules
                   SET name = ?, trigger_template_id = ?, required_template_id = ?,
                       enabled = ?, updated_at = ?
                 WHERE id = ?
                """,
                (
                    data["name"].strip()
                    or (
                        f"{template_map[data['trigger_template_id']]} → "
                        f"{template_map[data['required_template_id']]}"
                    ),
                    data["trigger_template_id"],
                    data["required_template_id"],
                    1 if data["enabled"] else 0,
                    utcnow(),
                    rule_id,
                ),
            )
        except db_module.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="相同的合同包规则已存在") from exc
        row = conn.execute(
            """
            SELECT r.*, tt.name AS trigger_template_name,
                   rt.name AS required_template_name
              FROM contract_bundle_rules r
              JOIN templates tt ON tt.id = r.trigger_template_id
              JOIN templates rt ON rt.id = r.required_template_id
             WHERE r.id = ?
            """,
            (rule_id,),
        ).fetchone()
    return _bundle_rule_dict(row)


@app.delete("/api/bundle-rules/{rule_id}")
def delete_bundle_rule(
    rule_id: int,
    _user: dict = Depends(require_permission("templates")),
):
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            "DELETE FROM contract_bundle_rules WHERE id = ?", (rule_id,)
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="合同包规则不存在")
    return {"ok": True}


@app.get("/api/contracts/{contract_id}")
def get_contract(
    contract_id: int,
    user: dict = Depends(get_current_user),
):
    with db_cursor() as conn:
        return _fetch_contract(conn, contract_id, user)


@app.get("/api/contracts/{contract_id}/attachments")
def list_contract_attachments(
    contract_id: int,
    user: dict = Depends(get_current_user),
):
    with db_cursor() as conn:
        contract = conn.execute(
            "SELECT * FROM contracts WHERE id = ?", (contract_id,)
        ).fetchone()
        if not contract:
            raise HTTPException(status_code=404, detail="合同不存在")
        if not _can_view_contract(
            conn, contract_id, int(contract["creator_id"]), user
        ):
            raise HTTPException(status_code=403, detail="无权查看该合同附件")
        return {"items": _contract_attachments(conn, contract_id)}


@app.post("/api/contracts/{contract_id}/attachments", status_code=status.HTTP_201_CREATED)
async def upload_contract_attachments(
    contract_id: int,
    files: list[UploadFile] = File(...),
    user: dict = Depends(get_current_user),
):
    if not files:
        raise HTTPException(status_code=422, detail="请选择要上传的附件")
    with db_cursor(commit=True) as conn:
        contract = conn.execute(
            "SELECT * FROM contracts WHERE id = ?", (contract_id,)
        ).fetchone()
        if not contract:
            raise HTTPException(status_code=404, detail="合同不存在")
        _attachment_access(contract, user, require_editable=True)
        existing_count = conn.execute(
            "SELECT COUNT(*) AS total FROM contract_attachments WHERE contract_id = ?",
            (contract_id,),
        ).fetchone()["total"]
        if int(existing_count) + len(files) > MAX_ATTACHMENTS_PER_CONTRACT:
            raise HTTPException(
                status_code=422,
                detail=f"每份合同最多上传 {MAX_ATTACHMENTS_PER_CONTRACT} 个附件",
            )

        directory = _attachments_root() / str(contract_id)
        directory.mkdir(parents=True, exist_ok=True)
        written_paths: list[Path] = []
        created_ids: list[int] = []
        try:
            for upload in files:
                original_name = Path(upload.filename or "附件").name[:255]
                suffix = Path(original_name).suffix.lower()
                content_type = str(upload.content_type or "")
                if suffix not in ATTACHMENT_EXTENSIONS and not content_type.lower().startswith("image/"):
                    raise HTTPException(
                        status_code=422,
                        detail=f"不支持的附件格式：{suffix or '未知'}",
                    )
                payload = await upload.read()
                if len(payload) > MAX_ATTACHMENT_BYTES:
                    raise HTTPException(status_code=413, detail="单个附件不能超过 20MB")
                stored_name = f"{secrets.token_hex(16)}{suffix}"
                path = directory / stored_name
                path.write_bytes(payload)
                written_paths.append(path)
                cursor = conn.execute(
                    """
                    INSERT INTO contract_attachments(
                        contract_id, original_name, stored_name, content_type,
                        size, uploaded_by, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        contract_id,
                        original_name,
                        stored_name,
                        content_type,
                        len(payload),
                        user["id"],
                        utcnow(),
                    ),
                )
                created_ids.append(int(cursor.lastrowid))
        except Exception:
            for path in written_paths:
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass
            try:
                directory.rmdir()
            except OSError:
                pass
            raise
        placeholders = ", ".join(["?"] * len(created_ids))
        rows = conn.execute(
            f"""
            SELECT id, contract_id, original_name, content_type, size, created_at
              FROM contract_attachments
             WHERE id IN ({placeholders})
             ORDER BY id ASC
            """,
            created_ids,
        ).fetchall()
        return {"items": [_attachment_dict(row) for row in rows]}


@app.get("/api/attachments/{attachment_id}/download")
def download_attachment(
    attachment_id: int,
    user: dict = Depends(get_current_user),
):
    with db_cursor() as conn:
        attachment = conn.execute(
            """
            SELECT a.*, c.creator_id, c.status
              FROM contract_attachments a
              JOIN contracts c ON c.id = a.contract_id
             WHERE a.id = ?
            """,
            (attachment_id,),
        ).fetchone()
        if not attachment:
            raise HTTPException(status_code=404, detail="附件不存在")
        if not _can_view_contract(
            conn,
            int(attachment["contract_id"]),
            int(attachment["creator_id"]),
            user,
        ):
            raise HTTPException(status_code=403, detail="无权下载该附件")
        path = (
            _attachments_root()
            / str(attachment["contract_id"])
            / str(attachment["stored_name"])
        )
        if not path.is_file():
            raise HTTPException(status_code=404, detail="附件文件不存在")
        return FileResponse(
            path,
            filename=attachment["original_name"],
            media_type=attachment["content_type"] or "application/octet-stream",
        )


@app.delete("/api/attachments/{attachment_id}")
def delete_attachment(
    attachment_id: int,
    user: dict = Depends(get_current_user),
):
    with db_cursor(commit=True) as conn:
        attachment = conn.execute(
            """
            SELECT a.*, c.creator_id, c.status
              FROM contract_attachments a
              JOIN contracts c ON c.id = a.contract_id
             WHERE a.id = ?
            """,
            (attachment_id,),
        ).fetchone()
        if not attachment:
            raise HTTPException(status_code=404, detail="附件不存在")
        _attachment_access(attachment, user, require_editable=True)
        conn.execute("DELETE FROM contract_attachments WHERE id = ?", (attachment_id,))
        path = (
            _attachments_root()
            / str(attachment["contract_id"])
            / str(attachment["stored_name"])
        )
        try:
            path.unlink(missing_ok=True)
            path.parent.rmdir()
        except OSError:
            pass
    return {"ok": True}


@app.post(
    "/api/contracts/{contract_id}/inline-images",
    status_code=status.HTTP_201_CREATED,
)
async def upload_contract_inline_image(
    contract_id: int,
    file: UploadFile = File(...),
    user: dict = Depends(require_permission("contracts")),
):
    with db_cursor() as conn:
        contract = conn.execute(
            "SELECT * FROM contracts WHERE id = ?", (contract_id,)
        ).fetchone()
        if not contract:
            raise HTTPException(status_code=404, detail="合同不存在")
        if contract["creator_id"] != user["id"] and not has_role(user, "admin"):
            raise HTTPException(status_code=403, detail="无权修改该合同")
        if contract["status"] not in {"draft", "rejected"}:
            raise HTTPException(status_code=409, detail="仅草稿或已驳回合同可以上传表格图片")

    original_name = inline_images.normalize_image_name(file.filename)
    suffix = Path(original_name).suffix.lower()
    if suffix not in inline_images.ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=422,
            detail="表格图片仅支持 JPG、PNG、WebP、BMP、TIFF 格式",
        )
    payload = await file.read(inline_images.MAX_INLINE_IMAGE_BYTES + 1)
    if len(payload) > inline_images.MAX_INLINE_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="单张图片不能超过 10MB")
    try:
        webp_bytes, width, height = inline_images.process_image(payload)
    except inline_images.InlineImageError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    directory = _inline_images_root() / str(contract_id)
    directory.mkdir(parents=True, exist_ok=True)
    existing_count = sum(
        1
        for path in directory.iterdir()
        if path.is_file()
        and inline_images.INLINE_IMAGE_FILENAME_RE.fullmatch(path.name)
    )
    if existing_count >= inline_images.MAX_INLINE_IMAGES_PER_CONTRACT:
        raise HTTPException(
            status_code=422,
            detail=(
                "每份合同最多上传 "
                f"{inline_images.MAX_INLINE_IMAGES_PER_CONTRACT} 张表格图片"
            ),
        )
    image_id = secrets.token_hex(16)
    stored_path = directory / f"{image_id}.webp"
    stored_path.write_bytes(webp_bytes)
    return {
        "item": {
            "id": image_id,
            "name": original_name,
            "size": len(webp_bytes),
            "width": width,
            "height": height,
            "content_type": "image/webp",
        }
    }


@app.get("/api/contracts/{contract_id}/inline-images/{filename}")
def get_contract_inline_image(
    contract_id: int,
    filename: str,
    user: dict = Depends(get_current_user),
):
    if not inline_images.INLINE_IMAGE_FILENAME_RE.fullmatch(filename):
        raise HTTPException(status_code=404, detail="合同图片不存在")
    with db_cursor() as conn:
        contract = conn.execute(
            "SELECT id, creator_id FROM contracts WHERE id = ?", (contract_id,)
        ).fetchone()
        if not contract:
            raise HTTPException(status_code=404, detail="合同不存在")
        if not _can_view_contract(
            conn,
            contract_id,
            int(contract["creator_id"]),
            user,
        ):
            raise HTTPException(status_code=403, detail="无权查看该合同图片")
    path = _inline_images_root() / str(contract_id) / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="合同图片文件不存在")
    return FileResponse(
        path,
        media_type="image/webp",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@app.post("/api/contracts", status_code=status.HTTP_201_CREATED)
def create_contract(
    payload: ContractCreate,
    user: dict = Depends(require_permission("contracts")),
):
    with db_cursor(commit=True) as conn:
        template_row = conn.execute(
            "SELECT * FROM templates WHERE id = ? AND status = 'active'", (payload.template_id,)
        ).fetchone()
        if not template_row:
            raise HTTPException(status_code=404, detail="合同模板不存在或已归档")
        _require_approval_access(user, f"template:{payload.template_id}")
        if template_row["category"] == "通用类":
            raise HTTPException(
                status_code=422,
                detail="通用类合同模板不能单独创建合同，只能作为合同包配套合同使用",
            )
        contract_id = _insert_contract_record(
            conn,
            template_row,
            title=payload.title,
            field_values=payload.field_values,
            table_adjustments=payload.table_adjustments,
            user=user,
        )
        return _fetch_contract(conn, contract_id, user)


@app.post("/api/contracts/bundle", status_code=status.HTTP_201_CREATED)
def create_contract_bundle(
    payload: ContractCreate,
    user: dict = Depends(require_permission("contracts")),
):
    with db_cursor(commit=True) as conn:
        template_row = conn.execute(
            "SELECT * FROM templates WHERE id = ? AND status = 'active'",
            (payload.template_id,),
        ).fetchone()
        if not template_row:
            raise HTTPException(status_code=404, detail="合同模板不存在或已归档")
        _require_approval_access(user, f"template:{payload.template_id}")
        if template_row["category"] == "通用类":
            raise HTTPException(
                status_code=422,
                detail="通用类合同模板不能作为主合同，只能作为合同包配套合同使用",
            )

        required_templates = _required_bundle_templates(
            conn, payload.template_id
        )
        bundle_id = None
        if required_templates:
            now = utcnow()
            bundle_no = _bundle_number(conn, now)
            cursor = conn.execute(
                """
                INSERT INTO contract_bundles(
                    bundle_no, creator_id, creator_name, department, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    bundle_no,
                    user["id"],
                    user["display_name"],
                    str(user.get("department") or ""),
                    now,
                    now,
                ),
            )
            bundle_id = int(cursor.lastrowid)

        primary_id = _insert_contract_record(
            conn,
            template_row,
            title=payload.title,
            field_values=payload.field_values,
            table_adjustments=payload.table_adjustments,
            user=user,
            bundle_id=bundle_id,
        )

        return _fetch_contract(conn, primary_id, user)


@app.post("/api/contracts/{contract_id}/bundle-companions")
def ensure_bundle_companions(
    contract_id: int,
    user: dict = Depends(require_permission("contracts")),
):
    with db_cursor(commit=True) as conn:
        row = conn.execute("SELECT * FROM contracts WHERE id = ?", (contract_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同不存在")
        if row["creator_id"] != user["id"] and not has_role(user, "admin"):
            raise HTTPException(status_code=403, detail="无权修改该合同")
        if row["status"] not in {"draft", "rejected"}:
            raise HTTPException(status_code=409, detail="仅草稿或已驳回的合同可以补建通用合同")
        created_ids = _create_missing_bundle_companions(conn, row, user)
        return {
            "created_contract_ids": created_ids,
            "next_contract_id": created_ids[0] if created_ids else None,
            "contract": _fetch_contract(conn, contract_id, user),
        }


@app.put("/api/contracts/{contract_id}")
def update_contract(
    contract_id: int,
    payload: ContractUpdate,
    user: dict = Depends(require_permission("contracts")),
):
    saved_adjustments: dict = {}
    with db_cursor(commit=True) as conn:
        row = conn.execute("SELECT * FROM contracts WHERE id = ?", (contract_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同不存在")
        if row["creator_id"] != user["id"] and not has_role(user, "admin"):
            raise HTTPException(status_code=403, detail="无权修改该合同")
        if row["status"] not in {"draft", "rejected"}:
            raise HTTPException(status_code=409, detail="仅草稿或已驳回的合同可以修改")
        title = payload.title.strip() if payload.title is not None else row["title"]
        if not title:
            raise HTTPException(status_code=422, detail="合同名称不能为空")
        if row["template_category"] == "通用类" and row["bundle_id"]:
            primary = conn.execute(
                """
                SELECT title
                  FROM contracts
                 WHERE bundle_id = ? AND template_category <> '通用类'
                 ORDER BY id ASC
                 LIMIT 1
                """,
                (row["bundle_id"],),
            ).fetchone()
            if primary:
                title = f"{primary['title']}·{row['template_name']}"[:200]
        fields = _fields_used_in_content(
            row["template_content"],
            _load_json(row["fields_schema_json"], []),
        )
        current_values = _load_json(row["field_values_json"], {})
        current_adjustments = _load_json(row["table_adjustments_json"], {})
        if payload.field_values is not None:
            current_values = _filter_values(normalize_field_values(payload.field_values), fields)
        if payload.table_adjustments is not None:
            current_adjustments = normalize_table_adjustments(
                row["template_content"], payload.table_adjustments
            )
        current_adjustments = apply_table_row_auto_values(
            row["template_content"], current_adjustments
        )
        _validate_inline_image_refs(contract_id, current_adjustments)
        current_values = warehouse_db.resolve_warehouse_values(current_values, fields)
        current_values = apply_auto_amounts(
            row["template_content"], current_adjustments, fields, current_values
        )
        current_values = _filter_values(current_values, fields)
        _ensure_valid_field_values(fields, current_values)
        contract_no, contract_code = _refreshed_contract_identity(
            conn, row, fields, current_values
        )
        conn.execute(
            """
            UPDATE contracts
               SET contract_no = ?, contract_code = ?, title = ?,
                   field_values_json = ?, table_adjustments_json = ?, updated_at = ?
             WHERE id = ?
            """,
            (
                contract_no,
                contract_code,
                title,
                json.dumps(current_values, ensure_ascii=False),
                json.dumps(current_adjustments, ensure_ascii=False),
                utcnow(),
                contract_id,
            ),
        )
        _sync_bundle_titles(conn, row, title)
        _insert_event(conn, contract_id, "updated", user, row["status"], row["status"], "更新合同内容")
        _sync_contract_archive(
            oa_contract_id=contract_id,
            contract_no=contract_no,
            contract_code=contract_code,
            contract_name=title,
            contract_status=row["status"],
            initiator_name=row["creator_name"],
            approver_name=row["reviewer_name"] or "",
            template_name=row["template_name"],
            template_version=row["template_version"],
            contract_category=row["template_category"],
            review_comment=row["review_comment"] or "",
        )
        saved_adjustments = current_adjustments
        result = _fetch_contract(conn, contract_id, user)
    _prune_inline_images(contract_id, saved_adjustments)
    return result


@app.get("/api/contracts/{contract_id}/approver-requirements")
def contract_approver_requirements(
    contract_id: int,
    user: dict = Depends(require_permission("contracts")),
):
    with db_cursor() as conn:
        row = conn.execute(
            "SELECT * FROM contracts WHERE id = ?", (contract_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同不存在")
        if row["creator_id"] != user["id"]:
            raise HTTPException(
                status_code=403,
                detail="仅合同发起人可以设置审批人",
            )
        if row["status"] not in {"draft", "rejected"}:
            raise HTTPException(
                status_code=409,
                detail="当前状态不可设置审批人",
            )
        try:
            items = approval_flows.submitter_approver_requirements(conn, row)
        except approval_flows.ApprovalFlowError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"items": items}


@app.post("/api/contracts/{contract_id}/submit")
def submit_contract(
    contract_id: int,
    background_tasks: BackgroundTasks,
    payload: ContractSubmitRequest | None = None,
    user: dict = Depends(require_permission("contracts")),
):
    with db_cursor(commit=True) as conn:
        row = conn.execute("SELECT * FROM contracts WHERE id = ?", (contract_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同不存在")
        _require_approval_access(user, f"template:{int(row['template_id'])}")
        if row["creator_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="仅合同发起人可以提交审核")
        if row["status"] not in {"draft", "rejected"}:
            raise HTTPException(status_code=409, detail="当前状态不可提交审核")
        _ensure_bundle_companion(conn, row)
        if row["bundle_id"]:
            result = _submit_bundle(
                conn,
                row,
                user,
                approver_selections=(
                    payload.approver_selections if payload else {}
                ),
            )
            has_flow = conn.execute(
                """
                SELECT 1
                  FROM contract_approvals ca
                  JOIN contracts c ON c.id = ca.contract_id
                 WHERE c.bundle_id = ? AND ca.status = 'pending'
                 LIMIT 1
                """,
                (row["bundle_id"],),
            ).fetchone()
            if not has_flow:
                _queue_feishu_notify(
                    background_tasks,
                    feishu_notify.notify_legal_contract_pending,
                    contract_id,
                )
            return result
        fields = _fields_used_in_content(
            row["template_content"],
            _load_json(row["fields_schema_json"], []),
        )
        values = _load_json(row["field_values_json"], {})
        adjustments = _load_json(row["table_adjustments_json"], {})
        adjustments = apply_table_row_auto_values(row["template_content"], adjustments)
        values = warehouse_db.resolve_warehouse_values(values, fields)
        values = apply_auto_amounts(
            row["template_content"], adjustments, fields, values
        )
        values = _filter_values(values, fields)
        _ensure_valid_field_values(fields, values)
        missing = _missing_required(fields, values)
        if missing:
            raise HTTPException(
                status_code=422,
                detail={"message": "请补充以下必填内容", "fields": missing},
            )
        contract_no, contract_code = _refreshed_contract_identity(
            conn, row, fields, values
        )
        now = utcnow()
        action = "resubmitted" if row["status"] == "rejected" else "submitted"
        conn.execute(
            """
            UPDATE contracts
               SET contract_no = ?, contract_code = ?, status = 'pending',
                   submitted_at = ?, updated_at = ?, field_values_json = ?,
                   table_adjustments_json = ?,
                   reviewed_at = NULL, reviewer_id = NULL, reviewer_name = NULL,
                   review_comment = ''
             WHERE id = ?
            """,
            (
                contract_no,
                contract_code,
                now,
                now,
                json.dumps(values, ensure_ascii=False),
                json.dumps(adjustments, ensure_ascii=False),
                contract_id,
            ),
        )
        updated_row = conn.execute(
            "SELECT * FROM contracts WHERE id = ?", (contract_id,)
        ).fetchone()
        flow_started = False
        try:
            flow_started = approval_flows.start_contract_approval(
                conn,
                updated_row,
                user,
                approver_selections=(
                    payload.approver_selections if payload else {}
                ),
            ) is not None
        except approval_flows.ApprovalFlowError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        _insert_event(
            conn,
            contract_id,
            action,
            user,
            row["status"],
            "pending",
            "提交审批流程" if action == "submitted" else "修改后重新提交审批",
        )
        _sync_contract_archive(
            oa_contract_id=contract_id,
            contract_no=contract_no,
            contract_code=contract_code,
            contract_name=row["title"],
            contract_status="pending",
            initiator_name=row["creator_name"],
            template_name=row["template_name"],
            template_version=row["template_version"],
            contract_category=row["template_category"],
        )
        if not flow_started:
            _queue_feishu_notify(
                background_tasks,
                feishu_notify.notify_legal_contract_pending,
                contract_id,
            )
        return _fetch_contract(conn, contract_id, user)


@app.post("/api/contracts/{contract_id}/withdraw")
def withdraw_contract(
    contract_id: int,
    user: dict = Depends(require_permission("contracts")),
):
    with db_cursor(commit=True) as conn:
        row = conn.execute("SELECT * FROM contracts WHERE id = ?", (contract_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同不存在")
        if row["creator_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="仅合同发起人可以撤回")
        if row["status"] != "pending":
            raise HTTPException(status_code=409, detail="仅待审核合同可以撤回")
        conn.execute(
            "UPDATE contracts SET status = 'draft', submitted_at = NULL, updated_at = ? WHERE id = ?",
            (utcnow(), contract_id),
        )
        conn.execute(
            """
            UPDATE contract_approvals
               SET status = 'canceled', finished_at = ?, updated_at = ?
             WHERE contract_id = ? AND status = 'pending'
            """,
            (utcnow(), utcnow(), contract_id),
        )
        conn.execute(
            """
            UPDATE contract_approval_tasks
               SET status = 'skipped'
             WHERE contract_id = ? AND status = 'pending'
            """,
            (contract_id,),
        )
        _insert_event(conn, contract_id, "withdrawn", user, "pending", "draft", "撤回审核")
        _sync_contract_archive(
            oa_contract_id=contract_id,
            contract_no=row["contract_no"],
            contract_code=row["contract_code"] or DEFAULT_CONTRACT_CODE,
            contract_name=row["title"],
            contract_status="draft",
            initiator_name=row["creator_name"],
            template_name=row["template_name"],
            template_version=row["template_version"],
            contract_category=row["template_category"],
        )
        return _fetch_contract(conn, contract_id, user)


@app.post("/api/contracts/{contract_id}/review")
def review_contract(
    contract_id: int,
    payload: ReviewRequest,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
):
    return _perform_contract_review(
        contract_id, payload, background_tasks, user
    )


@app.post("/api/contracts/batch-review")
def batch_review_contracts(
    payload: BatchReviewRequest,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
):
    results: list[dict] = []
    for contract_id in dict.fromkeys(payload.contract_ids):
        try:
            contract = _perform_contract_review(
                contract_id, payload, background_tasks, user
            )
            results.append(
                {
                    "id": contract_id,
                    "ok": True,
                    "title": contract.get("title", ""),
                    "contract_no": contract.get("contract_no", ""),
                }
            )
        except HTTPException as exc:
            results.append(
                {
                    "id": contract_id,
                    "ok": False,
                    "detail": str(exc.detail),
                }
            )
    succeeded = sum(1 for item in results if item["ok"])
    return {
        "results": results,
        "succeeded": succeeded,
        "failed": len(results) - succeeded,
    }


def _contract_review_mode(conn, contract_id: int, user: dict) -> str:
    active_approval = conn.execute(
        """
        SELECT 1 FROM contract_approvals
         WHERE contract_id = ? AND status = 'pending'
         LIMIT 1
        """,
        (contract_id,),
    ).fetchone()
    if active_approval:
        task = conn.execute(
            """
            SELECT 1
              FROM contract_approvals ca
              JOIN contract_approval_tasks t ON t.approval_id = ca.id
             WHERE ca.contract_id = ?
               AND ca.status = 'pending'
               AND t.node_key = ca.current_node_key
               AND t.approver_id = ?
               AND t.status = 'pending'
               AND t.is_active = 1
             LIMIT 1
            """,
            (contract_id, user["id"]),
        ).fetchone()
        if not task:
            raise HTTPException(status_code=403, detail="当前没有你的审批任务")
        return "flow"
    if "reviews" not in set(user.get("permissions") or []):
        raise HTTPException(status_code=403, detail="没有权限访问该子模块")
    return "legacy"


def _perform_contract_review(
    contract_id: int,
    payload: ReviewRequest,
    background_tasks: BackgroundTasks,
    user: dict,
):
    with db_cursor(commit=True) as conn:
        row = conn.execute("SELECT * FROM contracts WHERE id = ?", (contract_id,)).fetchone()
        if not row:
            if "reviews" not in set(user.get("permissions") or []):
                raise HTTPException(status_code=403, detail="没有权限访问该子模块")
            raise HTTPException(status_code=404, detail="合同不存在")
        review_mode = _contract_review_mode(conn, contract_id, user)
        if row["status"] != "pending":
            raise HTTPException(status_code=409, detail="仅待审核合同可以执行审核")
        if review_mode == "legacy" and row["creator_id"] == user["id"]:
            raise HTTPException(status_code=409, detail="不能审核本人发起的合同")
        now = utcnow()
        try:
            flow_result = approval_flows.act_on_approval(
                conn,
                contract_id,
                user,
                decision=payload.decision,
                comment=payload.comment,
            )
        except approval_flows.ApprovalTaskError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except approval_flows.ApprovalFlowError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if review_mode == "flow" and flow_result is None:
            raise HTTPException(
                status_code=409, detail="审批流程状态已变化，请刷新后重试"
            )
        if flow_result is not None:
            if flow_result.get("status") == "pending":
                conn.execute(
                    "UPDATE contracts SET updated_at = ? WHERE id = ?",
                    (now, contract_id),
                )
                _insert_event(
                    conn,
                    contract_id,
                    "approval_node_approved",
                    user,
                    "pending",
                    "pending",
                    payload.comment or "审批节点通过，进入下一节点",
                )
                return _fetch_contract(conn, contract_id, user)
            new_status = (
                "approved" if flow_result.get("status") == "approved" else "rejected"
            )
        else:
            new_status = "approved" if payload.decision == "approve" else "rejected"
        conn.execute(
            """
            UPDATE contracts
               SET status = ?, reviewed_at = ?, updated_at = ?,
                   reviewer_id = ?, reviewer_name = ?, review_comment = ?
             WHERE id = ?
            """,
            (new_status, now, now, user["id"], user["display_name"], payload.comment, contract_id),
        )
        _insert_event(
            conn,
            contract_id,
            new_status,
            user,
            "pending",
            new_status,
            payload.comment or ("审核通过" if new_status == "approved" else "退回修改"),
        )
        _sync_contract_archive(
            oa_contract_id=contract_id,
            contract_no=row["contract_no"],
            contract_code=row["contract_code"] or DEFAULT_CONTRACT_CODE,
            contract_name=row["title"],
            contract_status=new_status,
            initiator_name=row["creator_name"],
            approver_name=user["display_name"],
            template_name=row["template_name"],
            template_version=row["template_version"],
            contract_category=row["template_category"],
            review_comment=payload.comment,
            approved_at=now if new_status == "approved" else None,
        )
        if new_status == "approved":
            sync_target_id = _scm_sync_target_id(conn, contract_id)
            if sync_target_id is not None:
                sync_job_id = _create_scm_sync_job(
                    conn,
                    reviewed_contract_id=contract_id,
                    target_contract_id=sync_target_id,
                )
                if sync_job_id is not None:
                    _queue_scm_contract_sync(background_tasks, sync_job_id)
        _queue_feishu_notify(
            background_tasks,
            feishu_notify.notify_contract_review_result,
            contract_id,
            decision=payload.decision,
            comment=payload.comment,
            reviewer_name=user["display_name"],
        )
        return _fetch_contract(conn, contract_id, user)


@app.delete("/api/contracts/{contract_id}")
def delete_contract(
    contract_id: int,
    user: dict = Depends(require_permission("contracts")),
):
    snapshot_paths: list[str] = []
    with db_cursor(commit=True) as conn:
        row = conn.execute("SELECT * FROM contracts WHERE id = ?", (contract_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同不存在")
        if row["creator_id"] != user["id"] and not has_any_role(user, "admin", "legal"):
            raise HTTPException(status_code=403, detail="无权删除该合同")
        if row["bundle_id"]:
            members = conn.execute(
                "SELECT * FROM contracts WHERE bundle_id = ? ORDER BY id ASC",
                (row["bundle_id"],),
            ).fetchall()
        else:
            members = [row]
        if (
            not has_any_role(user, "admin", "legal")
            and any(member["status"] not in {"draft", "rejected"} for member in members)
        ):
            raise HTTPException(status_code=409, detail="仅草稿或已驳回的合同可以删除")
        member_ids = [int(member["id"]) for member in members]
        _remove_attachment_files(conn, member_ids)
        snapshot_paths = scm_sync_jobs.snapshot_paths_for_contracts(conn, member_ids)
        placeholders = ", ".join(["?"] * len(member_ids))
        conn.execute(
            f"DELETE FROM contracts WHERE id IN ({placeholders})",
            member_ids,
        )
        if row["bundle_id"]:
            conn.execute("DELETE FROM contract_bundles WHERE id = ?", (row["bundle_id"],))
        try:
            for member_id in member_ids:
                contract_archive.delete_contract_record(oa_contract_id=member_id)
        except contract_archive.ContractArchiveError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
    scm_sync_jobs.remove_snapshot_files(snapshot_paths)
    _remove_inline_image_files(member_ids)
    return {"ok": True, "deleted_count": len(member_ids)}


@app.get("/api/contracts/{contract_id}/pdf")
def contract_pdf(
    contract_id: int,
    user: dict = Depends(get_current_user),
):
    with db_cursor() as conn:
        contract = _fetch_contract(conn, contract_id, user)
    if contract["status"] != "approved":
        raise HTTPException(status_code=409, detail="法务审核通过后方可下载 PDF")
    if contract.get("bundle") and not contract["bundle"]["all_approved"]:
        raise HTTPException(
            status_code=409,
            detail="合同包内全部合同审核通过后方可下载 PDF",
        )
    pdf_bytes = build_contract_pdf(contract)
    safe_title = re.sub(r'[\\/:*?"<>|]', "_", contract["title"]).strip(" .") or contract["contract_no"]
    file_stem = contract["contract_no"] or safe_title or "contract"
    headers = {
        "Content-Disposition": (
            f'attachment; filename="{file_stem}.pdf"; '
            f"filename*=UTF-8''{quote(safe_title + '.pdf')}"
        ),
        "Cache-Control": "private, no-store",
    }
    return Response(content=pdf_bytes, media_type="application/pdf", headers=headers)


@app.post("/api/contracts/{contract_id}/sync-scm")
def sync_contract_to_scm(
    contract_id: int,
    user: dict = Depends(require_permission("contracts", "reviews")),
):
    job_id = 0
    conflict_detail = ""
    config_error: scm_sync.ScmSyncError | None = None
    with db_cursor(commit=True) as conn:
        row = conn.execute(
            "SELECT * FROM contracts WHERE id = ?", (contract_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="合同不存在")
        permissions = set(user.get("permissions") or [])
        if (
            row["creator_id"] != user["id"]
            and "reviews" not in permissions
            and not has_any_role(user, "admin", "legal")
        ):
            raise HTTPException(status_code=403, detail="无权同步该合同")
        target_id = _scm_sync_target_id(conn, contract_id)
        contract = _contract_detail(conn, row)
        if contract["status"] != "approved":
            raise HTTPException(
                status_code=409,
                detail="仅审核通过的合同可以同步至供应链平台",
            )
        if contract.get("bundle_id") and target_id is None:
            raise HTTPException(
                status_code=409,
                detail="合同包内全部合同审核通过后方可同步至供应链平台",
            )
        template_row = (
            conn.execute(
                "SELECT sync_scm FROM templates WHERE id = ?",
                (row["template_id"],),
            ).fetchone()
            if row["template_id"] is not None
            else None
        )
        contract["template_sync_scm"] = bool(
            template_row and template_row["sync_scm"]
        )
        if not scm_sync.contract_eligible(contract):
            raise HTTPException(
                status_code=409,
                detail="当前合同模板未开启「同步SCM」，无法同步至供应链平台",
            )
        job_id, _created = scm_sync_jobs.create_job(
            conn,
            contract_id=contract_id,
            target_contract_id=target_id or contract_id,
            contract=contract,
        )
        job = scm_sync_jobs.get_job(conn, job_id)
        existing_status = str(job["status"])
        if existing_status == "processing":
            conflict_detail = "合同正在同步，请稍后再试"
        elif existing_status != "succeeded":
            config_error = scm_sync.configuration_error()
            if config_error is None:
                try:
                    scm_sync_jobs.reset_for_manual_retry(conn, job_id)
                except scm_sync_jobs.SyncJobStateError as exc:
                    conflict_detail = str(exc)

    if conflict_detail:
        raise HTTPException(status_code=409, detail=conflict_detail)
    if config_error is not None:
        raise HTTPException(status_code=503, detail=str(config_error))

    job = scm_sync_jobs.process_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="同步任务不存在")
    if job["status"] != "succeeded":
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=job.get("last_error_message") or "供应链平台同步失败，请稍后重试",
        )
    return {
        "ok": True,
        "scm_contract": job.get("scm_contract", {}),
        "scm_sync": job,
    }


@app.get("/api/permission-modules")
def list_permission_modules(
    scope: str = "enabled",
    user: dict = Depends(get_current_user),
):
    if scope == "all" and not has_role(user, "admin"):
        raise HTTPException(status_code=403, detail="仅管理员可查看全部模块")
    try:
        items = user_permissions.list_permission_modules(
            include_disabled=scope == "all"
        )
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"items": items}


@app.post("/api/permission-modules", status_code=status.HTTP_201_CREATED)
def create_permission_module(
    payload: PermissionModulePayload,
    _user: dict = Depends(require_roles("admin")),
):
    try:
        item = user_permissions.create_permission_module(payload.model_dump())
    except user_permissions.UserPermissionValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except user_permissions.UserPermissionConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return item


@app.put("/api/permission-modules/{module_key}")
def update_permission_module(
    module_key: str,
    payload: PermissionModulePayload,
    _user: dict = Depends(require_roles("admin")),
):
    try:
        item = user_permissions.update_permission_module(
            module_key, payload.model_dump()
        )
    except user_permissions.UserPermissionNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except user_permissions.UserPermissionValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return item


@app.delete("/api/permission-modules/{module_key}")
def disable_permission_module(
    module_key: str,
    _user: dict = Depends(require_roles("admin")),
):
    try:
        item = user_permissions.disable_permission_module(module_key)
    except user_permissions.UserPermissionNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": True, "item": item}


@app.post("/api/admin/permissions/sync-employees")
def sync_employee_permissions(
    _user: dict = Depends(require_roles("admin")),
):
    try:
        result = user_permissions.sync_employee_permissions()
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": True, **result}


@app.get("/api/admin/permissions")
def list_permission_records(_user: dict = Depends(require_roles("admin"))):
    try:
        items = user_permissions.list_user_permissions()
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    with db_cursor() as conn:
        approval_groups = _approval_item_groups(conn)
        access = _approval_access_map(conn)
    for item in items:
        oa_user_id = item.get("oa_user_id")
        item.update(
            access.get(
                int(oa_user_id) if oa_user_id is not None else -1,
                {
                    "approval_enabled": True,
                    "approval_scope": "all",
                    "approval_items": [],
                },
            )
        )
    return {
        "modules": user_permissions.configurable_modules(),
        "items": items,
        "roles": user_permissions.list_roles(),
        "approval_groups": approval_groups,
    }


@app.get("/api/permission-requests")
def list_permission_requests(user: dict = Depends(get_current_user)):
    try:
        items = user_permissions.list_permission_requests(user)
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    with db_cursor() as conn:
        approval_groups = _approval_item_groups(conn)
        access = _approval_access_for_user(conn, user["id"], user)
    return {
        "items": items,
        "modules": user_permissions.configurable_modules(),
        "can_approve": has_role(user, "admin"),
        "approval_groups": approval_groups,
        "my_approval_access": {
            "can_use": bool(access["approval_enabled"]),
            "item_scope": access["approval_scope"],
            "items": access["approval_items"],
        },
    }


@app.post("/api/permission-requests", status_code=status.HTTP_201_CREATED)
def create_permission_request(
    payload: PermissionRequestCreate,
    user: dict = Depends(get_current_user),
):
    with db_cursor() as conn:
        if payload.request_type == "approval":
            access = _approval_access_for_user(
                conn, user["id"], user
            )
            if access["approval_scope"] == "all":
                granted_approval_items = {
                    item["key"]
                    for group in _approval_item_groups(conn)
                    for item in group["items"]
                }
            else:
                granted_approval_items = set(access["approval_items"])
            valid_keys = {
                item["key"]
                for group in _approval_item_groups(conn)
                for item in group["items"]
            }
            unknown = set(payload.approval_items) - valid_keys
            if unknown:
                raise HTTPException(status_code=422, detail="审批权限项不正确")
        else:
            granted_approval_items = set()
    try:
        return user_permissions.create_permission_request(
            user,
            permissions=payload.permissions,
            approval_items=payload.approval_items,
            request_type=payload.request_type,
            granted_approval_items=granted_approval_items,
            reason=payload.reason,
        )
    except user_permissions.UserPermissionValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except user_permissions.UserPermissionConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/api/permission-requests/{request_id}/review")
def review_permission_request(
    request_id: int,
    payload: PermissionRequestReview,
    reviewer: dict = Depends(require_roles("admin")),
):
    try:
        result = user_permissions.review_permission_request(
            request_id,
            reviewer,
            decision=payload.decision,
            comment=payload.comment,
        )
        if (
            payload.decision == "approve"
            and result.get("request_type") == "approval"
        ):
            with db_cursor(commit=True) as conn:
                _grant_approval_items(
                    conn,
                    int(result["oa_user_id"]),
                    list(result.get("approval_items") or []),
                )
        return result
    except user_permissions.UserPermissionValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except user_permissions.UserPermissionNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except user_permissions.UserPermissionConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.put("/api/admin/permissions/{union_id}")
def update_permission_record(
    union_id: str,
    payload: PermissionUpdate,
    _user: dict = Depends(require_roles("admin")),
):
    try:
        item = user_permissions.update_user_permission(
            union_id,
            permissions=payload.permissions,
            union_id=payload.union_id,
            roles=payload.roles,
        )
    except user_permissions.UserPermissionNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except user_permissions.UserPermissionConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except user_permissions.UserPermissionValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except user_permissions.UserPermissionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    oa_user_id = item.get("oa_user_id")
    with db_cursor(commit=True) as conn:
        existing = (
            _approval_access_for_user(conn, int(oa_user_id))
            if oa_user_id is not None
            else {
                "approval_enabled": True,
                "approval_scope": "all",
                "approval_items": [],
            }
        )
        if oa_user_id is not None and (
            payload.approval_enabled is not None
            or payload.approval_scope is not None
            or payload.approval_items is not None
        ):
            valid_keys = {
                approval_item["key"]
                for group in _approval_item_groups(conn)
                for approval_item in group["items"]
            }
            existing = _save_approval_access(
                conn,
                int(oa_user_id),
                enabled=(
                    payload.approval_enabled
                    if payload.approval_enabled is not None
                    else bool(existing["approval_enabled"])
                ),
                scope=(
                    payload.approval_scope
                    if payload.approval_scope is not None
                    else str(existing["approval_scope"])
                ),
                item_keys=(
                    payload.approval_items
                    if payload.approval_items is not None
                    else list(existing["approval_items"])
                ),
                valid_keys=valid_keys,
            )
    return {**item, **existing}


@app.get("/{full_path:path}", include_in_schema=False)
def serve_frontend(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="接口不存在")
    index_file = FRONTEND_DIST / "index.html"
    if not index_file.exists():
        return HTMLResponse(
            """
            <html lang="zh-CN"><body style="font-family: sans-serif; padding: 48px; color: #1f2937">
              <h2>绵绵聚道后端已启动</h2>
              <p>前端尚未构建。请执行 <code>cd frontend; npm install; npm run build</code>，然后重启服务。</p>
              <p>接口文档：<a href="/docs">/docs</a></p>
            </body></html>
            """,
            status_code=200,
        )
    candidate = (FRONTEND_DIST / full_path).resolve()
    if full_path and candidate.is_file() and FRONTEND_DIST in candidate.parents:
        return FileResponse(candidate)
    return FileResponse(index_file, headers={"Cache-Control": "no-cache"})
