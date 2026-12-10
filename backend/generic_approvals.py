from __future__ import annotations

import json
from datetime import datetime
from typing import Any

from . import approval_flows
from .db import db_cursor, utcnow
from .roles import has_role
from .user_permissions import department_text


class GenericApprovalError(RuntimeError):
    pass


class GenericApprovalTaskError(GenericApprovalError):
    pass


def _json(raw: Any, default: Any) -> Any:
    if raw is None or str(raw).strip() == "":
        return default
    try:
        return json.loads(str(raw))
    except (TypeError, ValueError, json.JSONDecodeError):
        return default


def _catalog_row(conn, catalog_id: int):
    return conn.execute(
        """
        SELECT id, name, category, description, form_schema_json,
               settings_json, status
          FROM oa_approval_catalog
         WHERE id = ?
        """,
        (catalog_id,),
    ).fetchone()


def _flow_version(conn, catalog_id: int):
    flow = conn.execute(
        """
        SELECT id, current_version, status
          FROM approval_flows
         WHERE catalog_id = ?
         LIMIT 1
        """,
        (catalog_id,),
    ).fetchone()
    if not flow or flow["status"] != "active" or not flow["current_version"]:
        return None, None
    version = conn.execute(
        """
        SELECT id, definition_json
          FROM approval_flow_versions
         WHERE flow_id = ? AND version = ? AND status = 'published'
         LIMIT 1
        """,
        (int(flow["id"]), str(flow["current_version"])),
    ).fetchone()
    return flow, version


def catalog_definition(catalog_id: int) -> dict:
    with db_cursor() as conn:
        catalog = _catalog_row(conn, catalog_id)
        if not catalog or catalog["status"] != "active":
            raise GenericApprovalError("审批不存在或已停用")
        flow, version = _flow_version(conn, catalog_id)
        return {
            "id": int(catalog["id"]),
            "name": str(catalog["name"]),
            "category": str(catalog["category"]),
            "description": str(catalog["description"] or ""),
            "form_schema": _json(catalog["form_schema_json"], []),
            "flow_ready": bool(flow and version),
            "flow_id": int(flow["id"]) if flow else None,
        }


def _subject(catalog, user: dict, values: dict, request_no: str = "") -> dict:
    return {
        "id": 0,
        "creator_id": int(user["id"]),
        "title": str(catalog["name"]),
        "contract_no": request_no,
        "template_id": None,
        "template_category": str(catalog["category"]),
        "template_content": "",
        "fields_schema_json": str(catalog["form_schema_json"] or "[]"),
        "field_values_json": json.dumps(values, ensure_ascii=False),
        "form_values_json": json.dumps(values, ensure_ascii=False),
        "table_adjustments_json": "{}",
    }


def _active_nodes(conn, catalog, user: dict, values: dict) -> tuple[list, list, list]:
    flow, version = _flow_version(conn, int(catalog["id"]))
    if not flow or not version:
        raise GenericApprovalError("审批流程尚未配置或未发布")
    definition = _json(version["definition_json"], {"nodes": []})
    trace: list[dict] = []
    active_nodes: list[dict] = []
    cc_nodes: list[dict] = []
    approval_flows._collect_active_nodes(
        _subject(catalog, user, values),
        definition.get("nodes") or [],
        trace,
        active_nodes,
        cc_nodes,
    )
    return definition, active_nodes, cc_nodes


def approver_requirements(
    catalog_id: int,
    form_values: dict[str, Any],
    user: dict,
) -> list[dict]:
    with db_cursor() as conn:
        catalog = _catalog_row(conn, catalog_id)
        if not catalog or catalog["status"] != "active":
            raise GenericApprovalError("审批不存在或已停用")
        _, active_nodes, _ = _active_nodes(
            conn, catalog, user, form_values or {}
        )
        requirements = []
        for node in active_nodes:
            if (
                str(node.get("type") or "approval") != "approval"
                or str(node.get("approver_type") or "") != "submitter_select"
            ):
                continue
            mode = str(node.get("submitter_select_mode") or "single")
            requirements.append(
                {
                    "node_key": str(node.get("key")),
                    "node_name": str(node.get("name") or "审批节点"),
                    "mode": mode,
                    "scope": str(node.get("submitter_select_scope") or "all"),
                    "min_count": 1,
                    "max_count": 1 if mode == "single" else 25,
                    "candidates": approval_flows._submitter_candidates(
                        conn, node
                    ),
                }
            )
        return requirements


def _validate_selections(
    requirements: list[dict],
    selections: dict[str, list[int]] | None,
) -> dict[str, list[int]]:
    submitted = selections or {}
    validated: dict[str, list[int]] = {}
    for requirement in requirements:
        node_key = requirement["node_key"]
        node_name = requirement["node_name"]
        ids: list[int] = []
        for value in submitted.get(node_key, []):
            user_id = int(value)
            if user_id > 0 and user_id not in ids:
                ids.append(user_id)
        if not ids:
            raise GenericApprovalError(f"请选择「{node_name}」的审批人")
        allowed = {int(item["id"]) for item in requirement["candidates"]}
        if not allowed:
            raise GenericApprovalError(f"「{node_name}」没有可选择的审批人")
        if any(user_id not in allowed for user_id in ids):
            raise GenericApprovalError(f"「{node_name}」选择了范围外的审批人")
        if requirement["mode"] == "single" and len(ids) != 1:
            raise GenericApprovalError(f"「{node_name}」只能选择一名审批人")
        if len(ids) > int(requirement["max_count"]):
            raise GenericApprovalError(
                f"「{node_name}」最多选择 {requirement['max_count']} 名审批人"
            )
        validated[node_key] = ids
    return validated


def _request_no(conn) -> str:
    prefix = f"AP{datetime.now().strftime('%Y%m%d')}"
    row = conn.execute(
        """
        SELECT request_no
          FROM approval_requests
         WHERE request_no LIKE ?
         ORDER BY request_no DESC
         LIMIT 1
        """,
        (f"{prefix}%",),
    ).fetchone()
    sequence = 1
    if row:
        try:
            sequence = int(str(row["request_no"])[-4:]) + 1
        except ValueError:
            sequence = 1
    return f"{prefix}{sequence:04d}"


def _create_tasks(
    conn,
    request_id: int,
    subject: dict,
    node: dict,
    duplicate_policy: str,
) -> list[dict]:
    approvers = approval_flows._resolve_approvers(conn, node, subject)
    if duplicate_policy == "skip" and approvers:
        approved = conn.execute(
            """
            SELECT DISTINCT approver_id
              FROM approval_request_tasks
             WHERE request_id = ? AND status = 'approved'
            """,
            (request_id,),
        ).fetchall()
        approved_ids = {int(row["approver_id"]) for row in approved}
        approvers = [
            item for item in approvers if int(item["id"]) not in approved_ids
        ]
    mode = str(node.get("mode") or "any")
    now = utcnow()
    for index, approver in enumerate(approvers):
        conn.execute(
            """
            INSERT OR IGNORE INTO approval_request_tasks(
                request_id, node_key, node_name, approver_id, approver_name,
                status, is_active, created_at
            ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
            """,
            (
                request_id,
                str(node["key"]),
                str(node["name"]),
                int(approver["id"]),
                str(approver["name"]),
                1 if mode != "sequential" or index == 0 else 0,
                now,
            ),
        )
    return approvers


def _create_cc(
    conn,
    request_id: int,
    subject: dict,
    node: dict,
) -> None:
    recipients = approval_flows._resolve_cc_users(conn, node, subject)
    now = utcnow()
    for user in recipients:
        conn.execute(
            """
            INSERT OR IGNORE INTO approval_request_cc(
                request_id, node_key, node_name, user_id, user_name, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                request_id,
                str(node["key"]),
                str(node["name"]),
                int(user["id"]),
                str(user["name"]),
                now,
            ),
        )


def _condition_matches(value: Any, operator: str, target: str) -> bool:
    values = (
        [str(item) for item in value]
        if isinstance(value, list)
        else []
    )
    text = "" if value is None else str(value)
    empty = len(values) == 0 if isinstance(value, list) else not text.strip()
    if operator == "empty":
        return empty
    if operator == "not_empty":
        return not empty
    if operator == "eq":
        return target in values if isinstance(value, list) else text.strip() == target.strip()
    if operator == "ne":
        return target not in values if isinstance(value, list) else text.strip() != target.strip()
    if operator == "contains":
        return target in values if isinstance(value, list) else target in text
    try:
        left = float(text)
        right = float(target)
    except (TypeError, ValueError):
        return False
    if operator == "gt":
        return left > right
    if operator == "gte":
        return left >= right
    if operator == "lt":
        return left < right
    if operator == "lte":
        return left <= right
    return False


def _field_visible(
    field: dict,
    values: dict[str, Any],
) -> bool:
    visibility = field.get("visibility") or {}
    if isinstance(visibility, dict) and visibility.get("field_key"):
        matched = _condition_matches(
            values.get(str(visibility.get("field_key"))),
            str(visibility.get("operator") or "eq"),
            str(visibility.get("value") or ""),
        )
        if str(visibility.get("action") or "show") == "hide":
            if matched:
                return False
        elif not matched:
            return False
    return True


def _is_blank_value(value: Any) -> bool:
    if value is None or value == "" or value == []:
        return True
    if isinstance(value, dict):
        return not any(str(item or "").strip() for item in value.values())
    return False


def _bank_account_selected(value: Any) -> bool:
    return isinstance(value, dict) and bool(
        str(value.get("account_number") or "").strip()
    )


def _required_missing(
    form_schema: list[dict], values: dict[str, Any]
) -> list[str]:
    missing = []
    for field in form_schema:
        field_type = str(field.get("type") or "text")
        if field_type in {"description", "formula", "serial_number"}:
            continue
        if not field.get("required", True):
            continue
        if not _field_visible(field, values):
            continue
        key = str(field.get("key") or "")
        value = values.get(key)
        label = str(field.get("label") or key)
        if field_type == "bank_account":
            if not _bank_account_selected(value):
                missing.append(label)
            continue
        if _is_blank_value(value):
            missing.append(label)
    return missing


def create_request(
    catalog_id: int,
    form_values: dict[str, Any],
    approver_selections: dict[str, list[int]] | None,
    user: dict,
) -> dict:
    with db_cursor(commit=True) as conn:
        catalog = _catalog_row(conn, catalog_id)
        if not catalog or catalog["status"] != "active":
            raise GenericApprovalError("审批不存在或已停用")
        definition, active_nodes, cc_nodes = _active_nodes(
            conn, catalog, user, form_values or {}
        )
        form_schema = _json(catalog["form_schema_json"], [])
        missing = _required_missing(form_schema, form_values or {})
        if missing:
            raise GenericApprovalError(
                f"请补充必填内容：{'、'.join(missing)}"
            )
        requirements = approver_requirements(
            catalog_id, form_values or {}, user
        )
        validated = _validate_selections(requirements, approver_selections)
        for node in active_nodes:
            if str(node.get("approver_type") or "") == "submitter_select":
                node["selected_user_ids"] = validated.get(
                    str(node.get("key")), []
                )
        if not active_nodes:
            raise GenericApprovalError("审批流程没有可执行节点")
        request_no = _request_no(conn)
        subject = _subject(catalog, user, form_values or {}, request_no)
        first = None
        for node in active_nodes:
            if approval_flows._resolve_approvers(conn, node, subject):
                first = node
                break
        if first is None:
            raise GenericApprovalError("审批流程没有可用审批人")
        now = utcnow()
        flow, version = _flow_version(conn, catalog_id)
        cursor = conn.execute(
            """
            INSERT INTO approval_requests(
                request_no, catalog_id, approval_name, category,
                form_schema_json, form_values_json, status,
                flow_id, flow_version_id, current_node_key,
                condition_trace_json, definition_snapshot_json,
                creator_id, creator_name, creator_department,
                submitted_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                request_no,
                catalog_id,
                str(catalog["name"]),
                str(catalog["category"]),
                json.dumps(form_schema, ensure_ascii=False),
                json.dumps(form_values or {}, ensure_ascii=False),
                int(flow["id"]) if flow else None,
                int(version["id"]) if version else None,
                str(first["key"]),
                json.dumps(
                    {
                        "nodes": [],
                        "active_node_keys": [
                            node.get("key") for node in active_nodes
                        ],
                    },
                    ensure_ascii=False,
                ),
                json.dumps(definition, ensure_ascii=False),
                int(user["id"]),
                str(user.get("display_name") or ""),
                str(user.get("department") or ""),
                now,
                now,
                now,
            ),
        )
        request_id = int(cursor.lastrowid)
        subject["id"] = request_id
        duplicate_policy = str(
            definition.get("duplicate_approver_policy") or "skip"
        )
        _create_tasks(
            conn, request_id, subject, first, duplicate_policy
        )
        for node in cc_nodes:
            _create_cc(conn, request_id, subject, node)
    return get_request(request_id)


def save_draft(
    catalog_id: int,
    form_values: dict[str, Any],
    user: dict,
) -> dict:
    with db_cursor(commit=True) as conn:
        catalog = _catalog_row(conn, catalog_id)
        if not catalog or catalog["status"] != "active":
            raise GenericApprovalError("审批不存在或已停用")
        flow, version = _flow_version(conn, catalog_id)
        definition = (
            _json(version["definition_json"], {"nodes": []})
            if version
            else {"nodes": []}
        )
        now = utcnow()
        cursor = conn.execute(
            """
            INSERT INTO approval_requests(
                request_no, catalog_id, approval_name, category,
                form_schema_json, form_values_json, status,
                flow_id, flow_version_id, current_node_key,
                condition_trace_json, definition_snapshot_json,
                creator_id, creator_name, creator_department,
                submitted_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, '', ?, ?, ?, ?, ?, '', ?, ?)
            """,
            (
                _request_no(conn),
                catalog_id,
                str(catalog["name"]),
                str(catalog["category"]),
                str(catalog["form_schema_json"] or "[]"),
                json.dumps(form_values or {}, ensure_ascii=False),
                int(flow["id"]) if flow else None,
                int(version["id"]) if version else None,
                json.dumps(
                    {"nodes": [], "active_node_keys": []},
                    ensure_ascii=False,
                ),
                json.dumps(definition, ensure_ascii=False),
                int(user["id"]),
                str(user.get("display_name") or ""),
                str(user.get("department") or ""),
                now,
                now,
            ),
        )
        request_id = int(cursor.lastrowid)
    return get_request(request_id)


def update_draft(
    request_id: int,
    form_values: dict[str, Any],
    user: dict,
) -> dict:
    with db_cursor(commit=True) as conn:
        row = _request_row(conn, request_id)
        if not row:
            raise GenericApprovalError("审批不存在")
        if int(row["creator_id"]) != int(user["id"]):
            raise GenericApprovalError("仅发起人可以编辑该审批草稿")
        if str(row["status"]) not in {"draft", "canceled", "rejected"}:
            raise GenericApprovalError("该审批已提交，不能再保存为草稿")
        conn.execute(
            """
            UPDATE approval_requests
               SET form_values_json = ?, updated_at = ?
             WHERE id = ?
            """,
            (
                json.dumps(form_values or {}, ensure_ascii=False),
                utcnow(),
                request_id,
            ),
        )
    return get_request(request_id)


def submit_draft(
    request_id: int,
    form_values: dict[str, Any],
    approver_selections: dict[str, list[int]] | None,
    user: dict,
) -> dict:
    with db_cursor(commit=True) as conn:
        row = _request_row(conn, request_id)
        if not row:
            raise GenericApprovalError("审批不存在")
        if int(row["creator_id"]) != int(user["id"]):
            raise GenericApprovalError("仅发起人可以提交该审批草稿")
        if str(row["status"]) not in {"draft", "canceled", "rejected"}:
            raise GenericApprovalError("该审批已提交，请勿重复操作")
        catalog_id = int(row["catalog_id"])
        catalog = _catalog_row(conn, catalog_id)
        if not catalog or catalog["status"] != "active":
            raise GenericApprovalError("审批不存在或已停用")
        values = form_values or {}
        definition, active_nodes, cc_nodes = _active_nodes(
            conn, catalog, user, values
        )
        form_schema = _json(catalog["form_schema_json"], [])
        missing = _required_missing(form_schema, values)
        if missing:
            raise GenericApprovalError(
                f"请补充必填内容：{'、'.join(missing)}"
            )
        requirements = approver_requirements(catalog_id, values, user)
        validated = _validate_selections(requirements, approver_selections)
        for node in active_nodes:
            if str(node.get("approver_type") or "") == "submitter_select":
                node["selected_user_ids"] = validated.get(
                    str(node.get("key")), []
                )
        if not active_nodes:
            raise GenericApprovalError("审批流程没有可执行节点")
        subject = _subject(catalog, user, values, str(row["request_no"]))
        first = None
        for node in active_nodes:
            if approval_flows._resolve_approvers(conn, node, subject):
                first = node
                break
        if first is None:
            raise GenericApprovalError("审批流程没有可用审批人")
        flow, version = _flow_version(conn, catalog_id)
        now = utcnow()
        conn.execute(
            """
            UPDATE approval_requests
               SET form_schema_json = ?, form_values_json = ?,
                   status = 'pending', flow_id = ?, flow_version_id = ?,
                   current_node_key = ?, condition_trace_json = ?,
                   definition_snapshot_json = ?, submitted_at = ?,
                   finished_at = NULL, updated_at = ?
             WHERE id = ?
            """,
            (
                json.dumps(form_schema, ensure_ascii=False),
                json.dumps(values, ensure_ascii=False),
                int(flow["id"]) if flow else None,
                int(version["id"]) if version else None,
                str(first["key"]),
                json.dumps(
                    {
                        "nodes": [],
                        "active_node_keys": [
                            node.get("key") for node in active_nodes
                        ],
                    },
                    ensure_ascii=False,
                ),
                json.dumps(definition, ensure_ascii=False),
                now,
                now,
                request_id,
            ),
        )
        subject["id"] = request_id
        conn.execute(
            "DELETE FROM approval_request_tasks WHERE request_id = ?",
            (request_id,),
        )
        conn.execute(
            "DELETE FROM approval_request_cc WHERE request_id = ?",
            (request_id,),
        )
        duplicate_policy = str(
            definition.get("duplicate_approver_policy") or "skip"
        )
        _create_tasks(
            conn, request_id, subject, first, duplicate_policy
        )
        for node in cc_nodes:
            _create_cc(conn, request_id, subject, node)
    return get_request(request_id)


def _request_row(conn, request_id: int):
    return conn.execute(
        "SELECT * FROM approval_requests WHERE id = ?",
        (request_id,),
    ).fetchone()


def _allow_withdraw(conn, catalog_id: int) -> bool:
    catalog = _catalog_row(conn, catalog_id)
    if not catalog:
        return False
    settings = _json(catalog["settings_json"], {})
    return bool(settings.get("allow_withdraw", True))


def _tasks(conn, request_id: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT * FROM approval_request_tasks
         WHERE request_id = ?
         ORDER BY id ASC
        """,
        (request_id,),
    ).fetchall()
    return [
        {
            "id": int(row["id"]),
            "node_key": str(row["node_key"]),
            "node_name": str(row["node_name"]),
            "approver_id": int(row["approver_id"]),
            "approver_name": str(row["approver_name"]),
            "status": str(row["status"]),
            "is_active": bool(row["is_active"]),
            "comment": str(row["comment"] or ""),
            "acted_at": row["acted_at"],
        }
        for row in rows
    ]


def _cc_rows(conn, request_id: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT * FROM approval_request_cc
         WHERE request_id = ?
         ORDER BY id ASC
        """,
        (request_id,),
    ).fetchall()
    return [
        {
            "id": int(row["id"]),
            "node_key": str(row["node_key"]),
            "node_name": str(row["node_name"]),
            "user_id": int(row["user_id"]),
            "user_name": str(row["user_name"]),
            "created_at": row["created_at"],
        }
        for row in rows
    ]


def _current_handlers(conn, request_id: int) -> str:
    rows = conn.execute(
        """
        SELECT DISTINCT approver_name
          FROM approval_request_tasks
         WHERE request_id = ? AND status = 'pending' AND is_active = 1
         ORDER BY approver_name ASC
        """,
        (request_id,),
    ).fetchall()
    return "、".join(str(row["approver_name"]) for row in rows)


def get_request(request_id: int) -> dict:
    with db_cursor() as conn:
        row = _request_row(conn, request_id)
        if not row:
            raise GenericApprovalError("审批不存在")
        return {
            "id": int(row["id"]),
            "source": "generic",
            "request_no": str(row["request_no"]),
            "catalog_id": int(row["catalog_id"]),
            "approval_name": str(row["approval_name"]),
            "category": str(row["category"]),
            "form_schema": _json(row["form_schema_json"], []),
            "form_values": _json(row["form_values_json"], {}),
            "status": str(row["status"]),
            "creator_id": int(row["creator_id"]),
            "creator_name": str(row["creator_name"]),
            "creator_department": str(row["creator_department"] or ""),
            "current_node_key": str(row["current_node_key"] or ""),
            "current_handler": _current_handlers(conn, request_id),
            "allow_withdraw": _allow_withdraw(conn, int(row["catalog_id"])),
            "definition": _json(
                row["definition_snapshot_json"], {"nodes": []}
            ),
            "tasks": _tasks(conn, request_id),
            "cc": _cc_rows(conn, request_id),
            "submitted_at": row["submitted_at"],
            "finished_at": row["finished_at"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }


def _next_node(definition: dict, trace: dict, current_key: str):
    active_keys = trace.get("active_node_keys") or []
    if current_key in active_keys:
        index = active_keys.index(current_key) + 1
        if index < len(active_keys):
            return approval_flows._approval_node(
                definition, str(active_keys[index])
            )
        return None
    return None


def review_request(
    request_id: int,
    user: dict,
    *,
    decision: str,
    comment: str,
) -> dict:
    if decision not in {"approve", "reject"}:
        raise GenericApprovalError("审批结果不正确")
    with db_cursor(commit=True) as conn:
        row = _request_row(conn, request_id)
        if not row:
            raise GenericApprovalError("审批不存在")
        if str(row["status"]) != "pending":
            raise GenericApprovalError("该审批已处理")
        current_key = str(row["current_node_key"] or "")
        task = conn.execute(
            """
            SELECT * FROM approval_request_tasks
             WHERE request_id = ? AND node_key = ? AND approver_id = ?
               AND status = 'pending' AND is_active = 1
             LIMIT 1
            """,
            (request_id, current_key, int(user["id"])),
        ).fetchone()
        if not task:
            raise GenericApprovalTaskError("当前没有你的审批任务")
        now = utcnow()
        conn.execute(
            """
            UPDATE approval_request_tasks
               SET status = ?, is_active = 0, comment = ?, acted_at = ?
             WHERE id = ?
            """,
            (
                "approved" if decision == "approve" else "rejected",
                comment,
                now,
                int(task["id"]),
            ),
        )
        if decision == "reject":
            conn.execute(
                """
                UPDATE approval_request_tasks
                   SET status = 'skipped', is_active = 0
                 WHERE request_id = ? AND status = 'pending'
                """,
                (request_id,),
            )
            conn.execute(
                """
                UPDATE approval_requests
                   SET status = 'rejected', current_node_key = '',
                       finished_at = ?, updated_at = ?
                 WHERE id = ?
                """,
                (now, now, request_id),
            )
            return get_request(request_id)

        definition = _json(
            row["definition_snapshot_json"], {"nodes": []}
        )
        node = approval_flows._approval_node(definition, current_key) or {}
        mode = str(node.get("mode") or "any")
        remaining = conn.execute(
            """
            SELECT COUNT(*) AS total FROM approval_request_tasks
             WHERE request_id = ? AND node_key = ? AND status = 'pending'
            """,
            (request_id, current_key),
        ).fetchone()
        if mode == "sequential" and int(remaining["total"] or 0) > 0:
            next_task = conn.execute(
                """
                SELECT id FROM approval_request_tasks
                 WHERE request_id = ? AND node_key = ?
                   AND status = 'pending' AND is_active = 0
                 ORDER BY id ASC
                 LIMIT 1
                """,
                (request_id, current_key),
            ).fetchone()
            if next_task:
                conn.execute(
                    "UPDATE approval_request_tasks SET is_active = 1 WHERE id = ?",
                    (int(next_task["id"]),),
                )
            conn.execute(
                "UPDATE approval_requests SET updated_at = ? WHERE id = ?",
                (now, request_id),
            )
            return get_request(request_id)
        if mode == "any":
            conn.execute(
                """
                UPDATE approval_request_tasks
                   SET status = 'skipped', is_active = 0
                 WHERE request_id = ? AND node_key = ?
                   AND status = 'pending'
                """,
                (request_id, current_key),
            )
        trace = _json(row["condition_trace_json"], {})
        next_node = _next_node(definition, trace, current_key)
        while next_node:
            subject = {
                "id": request_id,
                "creator_id": int(row["creator_id"]),
                "title": str(row["approval_name"]),
                "contract_no": str(row["request_no"]),
                "template_id": None,
                "template_category": str(row["category"]),
                "template_content": "",
                "fields_schema_json": str(row["form_schema_json"] or "[]"),
                "field_values_json": str(row["form_values_json"] or "{}"),
                "form_values_json": str(row["form_values_json"] or "{}"),
                "table_adjustments_json": "{}",
            }
            duplicate_policy = str(
                definition.get("duplicate_approver_policy") or "skip"
            )
            approvers = _create_tasks(
                conn, request_id, subject, next_node, duplicate_policy
            )
            if approvers:
                conn.execute(
                    """
                    UPDATE approval_requests
                       SET current_node_key = ?, updated_at = ?
                     WHERE id = ?
                    """,
                    (str(next_node.get("key")), now, request_id),
                )
                return get_request(request_id)
            next_node = _next_node(
                definition, trace, str(next_node.get("key"))
            )
        conn.execute(
            """
            UPDATE approval_requests
               SET status = 'approved', current_node_key = '',
                   finished_at = ?, updated_at = ?
             WHERE id = ?
            """,
            (now, now, request_id),
        )
    return get_request(request_id)


def withdraw_request(request_id: int, user: dict) -> dict:
    with db_cursor(commit=True) as conn:
        row = _request_row(conn, request_id)
        if not row:
            raise GenericApprovalError("审批不存在")
        if int(row["creator_id"]) != int(user["id"]):
            raise GenericApprovalError("仅发起人可以撤回该审批")
        if str(row["status"]) != "pending":
            raise GenericApprovalError("仅审批中的审批可以撤回")
        if not _allow_withdraw(conn, int(row["catalog_id"])):
            raise GenericApprovalError("该审批不允许撤回")
        now = utcnow()
        conn.execute(
            """
            UPDATE approval_request_tasks
               SET status = 'skipped', is_active = 0
             WHERE request_id = ? AND status = 'pending'
            """,
            (request_id,),
        )
        conn.execute(
            """
            UPDATE approval_requests
               SET status = 'canceled', current_node_key = '',
                   finished_at = ?, updated_at = ?
             WHERE id = ?
            """,
            (now, now, request_id),
        )
    return get_request(request_id)


def _summary(conn, row) -> dict:
    return {
        "id": int(row["id"]),
        "source": "generic",
        "contract_no": str(row["request_no"]),
        "contract_code": "",
        "title": str(row["approval_name"]),
        "template_name": str(row["category"]),
        "template_version": "",
        "template_category": str(row["category"]),
        "bundle_id": None,
        "status": str(row["status"]),
        "creator_id": int(row["creator_id"]),
        "creator_name": str(row["creator_name"]),
        "creator_department": str(row["creator_department"] or ""),
        "reviewer_id": None,
        "reviewer_name": None,
        "current_handler": _current_handlers(conn, int(row["id"])),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "submitted_at": row["submitted_at"],
        "reviewed_at": row["finished_at"],
        "review_comment": "",
    }


def _query_requests(
    conn,
    *,
    where: str,
    params: list[Any],
    limit: int = 300,
) -> list[dict]:
    rows = conn.execute(
        f"""
        SELECT * FROM approval_requests
        {where}
        ORDER BY updated_at DESC, id DESC
        LIMIT {limit}
        """,
        params,
    ).fetchall()
    return [_summary(conn, row) for row in rows]


def center_requests(user: dict) -> dict:
    uid = int(user["id"])
    with db_cursor() as conn:
        todo = _query_requests(
            conn,
            where="""
            WHERE status = 'pending'
              AND EXISTS (
                SELECT 1 FROM approval_request_tasks t
                 WHERE t.request_id = approval_requests.id
                   AND t.approver_id = ?
                   AND t.status = 'pending'
                   AND t.is_active = 1
              )
            """,
            params=[uid],
        )
        done = _query_requests(
            conn,
            where="""
            WHERE EXISTS (
                SELECT 1 FROM approval_request_tasks t
                 WHERE t.request_id = approval_requests.id
                   AND t.approver_id = ?
                   AND t.status IN ('approved', 'rejected')
            )
            """,
            params=[uid],
        )
        cc = _query_requests(
            conn,
            where="""
            WHERE EXISTS (
                SELECT 1 FROM approval_request_cc c
                 WHERE c.request_id = approval_requests.id
                   AND c.user_id = ?
            )
            """,
            params=[uid],
        )
        mine = _query_requests(
            conn,
            where="WHERE creator_id = ?",
            params=[uid],
        )
        other = (
            _query_requests(
                conn,
                where="WHERE status <> 'draft'",
                params=[],
            )
            if has_role(user, "admin")
            else []
        )
    return {
        "todo": todo,
        "done": done,
        "cc": cc,
        "mine": mine,
        "other": other,
    }


def list_requests(
    user: dict,
    *,
    scope: str = "mine",
    status: str = "",
    query: str = "",
) -> list[dict]:
    where = []
    params: list[Any] = []
    if scope != "all":
        where.append("creator_id = ?")
        params.append(int(user["id"]))
    elif not has_role(user, "admin"):
        raise GenericApprovalError("仅管理员可查看全部审批")
    else:
        where.append("(status <> 'draft' OR creator_id = ?)")
        params.append(int(user["id"]))
    if status:
        where.append("status = ?")
        params.append(status)
    if query.strip():
        keyword = f"%{query.strip()}%"
        where.append(
            "(approval_name LIKE ? OR request_no LIKE ? OR creator_name LIKE ?)"
        )
        params.extend([keyword, keyword, keyword])
    with db_cursor() as conn:
        return _query_requests(
            conn,
            where=("WHERE " + " AND ".join(where)) if where else "",
            params=params,
        )


_BANK_TYPE_LABELS = {"personal": "个人账户", "corporate": "对公账户"}


def _related_field_text(field: dict, value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "是" if value else "否"
    if isinstance(value, (int, float)):
        text = str(value)
    elif isinstance(value, str):
        text = value.strip()
    elif isinstance(value, list):
        parts = []
        for item in value:
            if isinstance(item, dict):
                parts.append(
                    str(
                        item.get("name")
                        or item.get("title")
                        or item.get("label")
                        or ""
                    ).strip()
                )
            else:
                parts.append(str(item).strip())
        text = "、".join(part for part in parts if part)
    elif isinstance(value, dict):
        if str(field.get("type") or "") == "bank_account" and value.get(
            "account_number"
        ):
            tail = str(value.get("account_number"))[-4:]
            text = "%s %s（尾号 %s）" % (
                str(value.get("account_name") or ""),
                str(value.get("bank_name") or ""),
                tail,
            )
        else:
            text = " ".join(
                str(item).strip()
                for item in value.values()
                if isinstance(item, (str, int, float))
                and str(item or "").strip()
            )
    else:
        text = str(value)
    return text.strip()[:200]


def _scope_map(scopes: list[dict] | None) -> dict[int, list[str]]:
    result: dict[int, list[str]] = {}
    for item in scopes or []:
        if not isinstance(item, dict):
            continue
        try:
            catalog_id = int(item.get("catalog_id") or 0)
        except (TypeError, ValueError):
            continue
        if catalog_id <= 0:
            continue
        keys = result.setdefault(catalog_id, [])
        for key in item.get("fields") or []:
            name = str(key or "")
            if name and name not in keys:
                keys.append(name)
    return result


def related_options(
    user: dict,
    *,
    scopes: list[dict] | None = None,
    only_approved: bool = False,
    query: str = "",
    limit: int = 50,
) -> list[dict]:
    """可被「关联审批」控件选中的审批单：按范围过滤，仅本人发起或参与过的可见。"""
    uid = int(user["id"])
    scope_by_catalog = _scope_map(scopes)
    where = ["status <> 'draft'"]
    params: list[Any] = []
    if scope_by_catalog:
        placeholders = ", ".join("?" for _ in scope_by_catalog)
        where.append(f"catalog_id IN ({placeholders})")
        params.extend(scope_by_catalog.keys())
    if only_approved:
        where.append("status = 'approved'")
    if not has_role(user, "admin"):
        where.append(
            """(creator_id = ?
              OR EXISTS (SELECT 1 FROM approval_request_tasks t
                          WHERE t.request_id = approval_requests.id
                            AND t.approver_id = ?)
              OR EXISTS (SELECT 1 FROM approval_request_cc c
                          WHERE c.request_id = approval_requests.id
                            AND c.user_id = ?))"""
        )
        params.extend([uid, uid, uid])
    keyword = str(query or "").strip()
    if keyword:
        like = f"%{keyword}%"
        where.append(
            "(approval_name LIKE ? OR request_no LIKE ? OR creator_name LIKE ?)"
        )
        params.extend([like, like, like])
    with db_cursor() as conn:
        rows = conn.execute(
            f"""
            SELECT * FROM approval_requests
             WHERE {' AND '.join(where)}
             ORDER BY submitted_at DESC, id DESC
             LIMIT {int(limit)}
            """,
            params,
        ).fetchall()
        catalog_names: dict[int, str] = {}
        items: list[dict] = []
        for row in rows:
            catalog_id = int(row["catalog_id"])
            if catalog_id not in catalog_names:
                catalog = _catalog_row(conn, catalog_id)
                catalog_names[catalog_id] = (
                    str(catalog["name"]) if catalog else str(row["category"] or "")
                )
            schema = _json(row["form_schema_json"], [])
            values = _json(row["form_values_json"], {})
            wanted = scope_by_catalog.get(catalog_id, [])
            display: list[dict] = []
            for field in schema if isinstance(schema, list) else []:
                if not isinstance(field, dict):
                    continue
                key = str(field.get("key") or "")
                if key not in wanted:
                    continue
                text = _related_field_text(
                    field, values.get(key) if isinstance(values, dict) else None
                )
                if text:
                    display.append(
                        {"label": str(field.get("label") or key), "value": text}
                    )
            items.append(
                {
                    "request_id": int(row["id"]),
                    "request_no": str(row["request_no"]),
                    "title": str(row["approval_name"]),
                    "catalog_id": catalog_id,
                    "catalog_name": catalog_names[catalog_id],
                    "status": str(row["status"]),
                    "submitter_name": str(row["creator_name"] or ""),
                    "submitter_department": str(row["creator_department"] or ""),
                    "submitted_at": str(row["submitted_at"] or ""),
                    "fields": display,
                }
            )
    return items


def delete_request(request_id: int, user: dict) -> None:
    with db_cursor(commit=True) as conn:
        row = _request_row(conn, request_id)
        if not row:
            raise GenericApprovalError("审批不存在")
        if str(row["status"]) not in {"draft", "canceled", "rejected"}:
            raise GenericApprovalError("仅草稿、已撤回或已驳回的审批可以删除")
        if int(row["creator_id"]) != int(user["id"]) and not has_role(
            user, "admin"
        ):
            raise GenericApprovalError("无权删除该审批")
        conn.execute("DELETE FROM approval_requests WHERE id = ?", (request_id,))
