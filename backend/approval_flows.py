from __future__ import annotations

import json
import re
from decimal import Decimal, InvalidOperation
from typing import Any

from .amounts import resolve_payment_base_amount
from .db import db_cursor, utcnow
from .roles import has_any_role, has_role
from .user_permissions import department_text, employee_status_map


class ApprovalFlowError(RuntimeError):
    pass


class ApprovalTaskError(ApprovalFlowError):
    pass


def _json(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return default


def _flow_dict(row) -> dict:
    return {
        "id": int(row["id"]),
        "name": str(row["name"]),
        "code": str(row["code"] or ""),
        "description": str(row["description"] or ""),
        "catalog_id": int(row["catalog_id"]) if row["catalog_id"] is not None else None,
        "applicable_template_ids": _json(row["applicable_template_ids_json"], []),
        "status": str(row["status"]),
        "current_version": str(row["current_version"] or ""),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _version_dict(row) -> dict:
    return {
        "id": int(row["id"]),
        "flow_id": int(row["flow_id"]),
        "version": str(row["version"]),
        "definition": _json(row["definition_json"], {"nodes": []}),
        "status": str(row["status"]),
        "published_at": row["published_at"],
        "published_by": row["published_by"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _next_version(conn, flow_id: int) -> str:
    rows = conn.execute(
        "SELECT version FROM approval_flow_versions WHERE flow_id = ?",
        (flow_id,),
    ).fetchall()
    numbers = []
    for row in rows:
        match = re.fullmatch(r"V(\d+)", str(row["version"] or ""))
        if match:
            numbers.append(int(match.group(1)))
    return f"V{max(numbers, default=0) + 1}"


def _get_flow_row(conn, flow_id: int):
    return conn.execute(
        "SELECT * FROM approval_flows WHERE id = ?", (flow_id,)
    ).fetchone()


def _get_draft_version(conn, flow_id: int):
    return conn.execute(
        """
        SELECT * FROM approval_flow_versions
         WHERE flow_id = ? AND status = 'draft'
         ORDER BY id DESC
         LIMIT 1
        """,
        (flow_id,),
    ).fetchone()


def _get_published_version(conn, flow_id: int):
    flow = _get_flow_row(conn, flow_id)
    if not flow:
        return None
    if flow["current_version"]:
        row = conn.execute(
            """
            SELECT * FROM approval_flow_versions
             WHERE flow_id = ? AND version = ? AND status = 'published'
             LIMIT 1
            """,
            (flow_id, flow["current_version"]),
        ).fetchone()
        if row:
            return row
    return conn.execute(
        """
        SELECT * FROM approval_flow_versions
         WHERE flow_id = ? AND status = 'published'
         ORDER BY id DESC
         LIMIT 1
        """,
        (flow_id,),
    ).fetchone()


def _catalog_template_id(conn, catalog_id: int | None) -> int | None:
    if not catalog_id:
        return None
    row = conn.execute(
        "SELECT template_id FROM oa_approval_catalog WHERE id = ?",
        (int(catalog_id),),
    ).fetchone()
    if not row or row["template_id"] is None:
        return None
    return int(row["template_id"])


def _effective_template_ids(conn, flow) -> list[int]:
    ids = {
        int(template_id)
        for template_id in _json(flow["applicable_template_ids_json"], [])
        if int(template_id) > 0
    }
    catalog_template_id = _catalog_template_id(conn, flow["catalog_id"])
    if catalog_template_id:
        ids.add(catalog_template_id)
    return sorted(ids)


def _sync_flow_template_bindings(conn, flow_id: int) -> None:
    flow = _get_flow_row(conn, flow_id)
    if not flow:
        return
    template_ids = _effective_template_ids(conn, flow)
    existing_ids = sorted(
        {
            int(template_id)
            for template_id in _json(flow["applicable_template_ids_json"], [])
            if int(template_id) > 0
        }
    )
    if existing_ids != template_ids:
        conn.execute(
            "UPDATE approval_flows SET applicable_template_ids_json = ? WHERE id = ?",
            (json.dumps(template_ids, ensure_ascii=False), flow_id),
        )
    if not template_ids:
        return
    placeholders = ", ".join(["?"] * len(template_ids))
    conn.execute(
        f"UPDATE templates SET approval_flow_id = ? WHERE id IN ({placeholders})",
        [flow_id, *template_ids],
    )
    conn.execute(
        f"""
        UPDATE templates
           SET approval_flow_id = NULL
         WHERE approval_flow_id = ? AND id NOT IN ({placeholders})
        """,
        [flow_id, *template_ids],
    )


def sync_template_flow_binding(conn, template_id: int) -> int | None:
    row = conn.execute(
        """
        SELECT f.id
          FROM oa_approval_catalog c
          JOIN approval_flows f ON f.catalog_id = c.id
         WHERE c.template_id = ?
         ORDER BY CASE WHEN f.status = 'active' THEN 0 ELSE 1 END, f.id DESC
         LIMIT 1
        """,
        (template_id,),
    ).fetchone()
    if not row:
        return None
    flow_id = int(row["id"])
    conn.execute(
        "UPDATE templates SET approval_flow_id = ? WHERE id = ?",
        (flow_id, template_id),
    )
    return flow_id


def _resolve_template_flow_id(conn, template_id: int) -> int | None:
    template = conn.execute(
        "SELECT approval_flow_id FROM templates WHERE id = ?",
        (template_id,),
    ).fetchone()
    if not template:
        return None
    if template["approval_flow_id"]:
        return int(template["approval_flow_id"])
    row = conn.execute(
        """
        SELECT f.id
          FROM oa_approval_catalog c
          JOIN approval_flows f ON f.catalog_id = c.id
         WHERE c.template_id = ?
         ORDER BY CASE WHEN f.status = 'active' THEN 0 ELSE 1 END, f.id DESC
         LIMIT 1
        """,
        (template_id,),
    ).fetchone()
    return int(row["id"]) if row else None


def list_flows() -> list[dict]:
    with db_cursor() as conn:
        rows = conn.execute(
            """
            SELECT f.*,
                   (SELECT COUNT(*) FROM approval_flow_versions v
                     WHERE v.flow_id = f.id AND v.status = 'published') AS published_count,
                   (SELECT COUNT(*) FROM approval_flow_versions v
                     WHERE v.flow_id = f.id AND v.status = 'draft') AS draft_count
              FROM approval_flows f
             ORDER BY f.updated_at DESC, f.id DESC
            """
        ).fetchall()
        return [
            {
                **_flow_dict(row),
                "published_count": int(row["published_count"] or 0),
                "draft_count": int(row["draft_count"] or 0),
            }
            for row in rows
        ]


def get_flow(flow_id: int) -> dict:
    with db_cursor() as conn:
        flow = _get_flow_row(conn, flow_id)
        if not flow:
            raise ApprovalFlowError("审批流程不存在")
        versions = conn.execute(
            """
            SELECT * FROM approval_flow_versions
             WHERE flow_id = ?
             ORDER BY id DESC
            """,
            (flow_id,),
        ).fetchall()
        data = _flow_dict(flow)
        data["versions"] = [_version_dict(row) for row in versions]
        data["draft"] = next(
            (item for item in data["versions"] if item["status"] == "draft"),
            None,
        )
        data["published"] = next(
            (
                item
                for item in data["versions"]
                if item["status"] == "published"
                and item["version"] == data["current_version"]
            ),
            None,
        )
        return data


def get_flow_by_catalog(catalog_id: int) -> dict:
    with db_cursor() as conn:
        row = conn.execute(
            """
            SELECT id FROM approval_flows
             WHERE catalog_id = ?
             LIMIT 1
            """,
            (catalog_id,),
        ).fetchone()
    if not row:
        raise ApprovalFlowError("审批流程不存在")
    return get_flow(int(row["id"]))


def flow_options() -> list[dict]:
    with db_cursor() as conn:
        rows = conn.execute(
            """
            SELECT f.id, f.name, f.code, f.description, f.current_version,
                   v.id AS version_id
              FROM approval_flows f
              JOIN approval_flow_versions v
                ON v.flow_id = f.id
               AND v.version = f.current_version
               AND v.status = 'published'
             WHERE f.status = 'active'
             ORDER BY f.name ASC
            """
        ).fetchall()
        return [
            {
                "id": int(row["id"]),
                "name": str(row["name"]),
                "code": str(row["code"] or ""),
                "description": str(row["description"] or ""),
                "version": str(row["current_version"]),
                "version_id": int(row["version_id"]),
            }
            for row in rows
        ]


def save_flow(payload: dict, user: dict, flow_id: int | None = None) -> dict:
    definition_json = json.dumps(payload["definition"], ensure_ascii=False)
    now = utcnow()
    with db_cursor(commit=True) as conn:
        if flow_id is None:
            cursor = conn.execute(
                """
                INSERT INTO approval_flows(
                    name, code, description, catalog_id, applicable_template_ids_json, status, current_version,
                    created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 'draft', '', ?, ?, ?)
                """,
                (
                    payload["name"],
                    payload.get("code") or "",
                    payload.get("description") or "",
                    payload.get("catalog_id"),
                    json.dumps(payload.get("applicable_template_ids") or [], ensure_ascii=False),
                    user["id"],
                    now,
                    now,
                ),
            )
            flow_id = int(cursor.lastrowid)
            version = "V1"
            conn.execute(
                """
                INSERT INTO approval_flow_versions(
                    flow_id, version, definition_json, status, created_at, updated_at
                ) VALUES (?, ?, ?, 'draft', ?, ?)
                """,
                (flow_id, version, definition_json, now, now),
            )
        else:
            flow = _get_flow_row(conn, flow_id)
            if not flow:
                raise ApprovalFlowError("审批流程不存在")
            conn.execute(
                """
                UPDATE approval_flows
                   SET name = ?, code = ?, description = ?, catalog_id = ?,
                       applicable_template_ids_json = ?, updated_at = ?
                 WHERE id = ?
                """,
                (
                    payload["name"],
                    payload.get("code") or "",
                    payload.get("description") or "",
                    payload.get("catalog_id"),
                    json.dumps(payload.get("applicable_template_ids") or [], ensure_ascii=False),
                    now,
                    flow_id,
                ),
            )
            draft = _get_draft_version(conn, flow_id)
            if draft:
                conn.execute(
                    """
                    UPDATE approval_flow_versions
                       SET definition_json = ?, updated_at = ?
                     WHERE id = ?
                    """,
                    (definition_json, now, draft["id"]),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO approval_flow_versions(
                        flow_id, version, definition_json, status, created_at, updated_at
                    ) VALUES (?, ?, ?, 'draft', ?, ?)
                    """,
                    (flow_id, _next_version(conn, flow_id), definition_json, now, now),
                )
        _sync_flow_template_bindings(conn, flow_id)
    return get_flow(flow_id)


def publish_flow(flow_id: int, user: dict) -> dict:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        flow = _get_flow_row(conn, flow_id)
        if not flow:
            raise ApprovalFlowError("审批流程不存在")
        draft = _get_draft_version(conn, flow_id)
        if not draft:
            raise ApprovalFlowError("没有可发布的草稿版本")
        conn.execute(
            """
            UPDATE approval_flow_versions
               SET status = 'archived'
             WHERE flow_id = ? AND status = 'published'
            """,
            (flow_id,),
        )
        conn.execute(
            """
            UPDATE approval_flow_versions
               SET status = 'published', published_at = ?, published_by = ?, updated_at = ?
             WHERE id = ?
            """,
            (now, user["id"], now, draft["id"]),
        )
        conn.execute(
            """
            UPDATE approval_flows
               SET status = 'active', current_version = ?, updated_at = ?
             WHERE id = ?
            """,
            (draft["version"], now, flow_id),
        )
        _sync_flow_template_bindings(conn, flow_id)
    return get_flow(flow_id)


def disable_flow(flow_id: int) -> dict:
    with db_cursor(commit=True) as conn:
        flow = _get_flow_row(conn, flow_id)
        if not flow:
            raise ApprovalFlowError("审批流程不存在")
        conn.execute(
            "UPDATE approval_flows SET status = 'disabled', updated_at = ? WHERE id = ?",
            (utcnow(), flow_id),
        )
    return get_flow(flow_id)


def _contract_values(contract) -> tuple[list[dict], dict[str, str], dict]:
    fields = _json(contract["fields_schema_json"], [])
    values = _json(contract["field_values_json"], {})
    adjustments = _json(contract["table_adjustments_json"], {})
    return fields, values, adjustments


def _contract_amount(contract) -> Decimal | None:
    fields, values, adjustments = _contract_values(contract)
    try:
        return resolve_payment_base_amount(
            contract["template_content"], adjustments, fields, values
        )
    except Exception:
        return None


def _condition_value(contract, field: str) -> str:
    if field == "contract_amount":
        amount = _contract_amount(contract)
        return str(amount) if amount is not None else ""
    if field == "template_category":
        return str(contract["template_category"] or "")
    if field == "template_id":
        return str(contract["template_id"] or "")
    if field == "creator_department":
        with db_cursor() as conn:
            row = conn.execute(
                "SELECT dept_level1, dept_level2, dept_level3, dept_level4 "
                "FROM users WHERE id = ?",
                (contract["creator_id"],),
            ).fetchone()
        if not row:
            return ""
        levels = [
            str(row[f"dept_level{index}"] or "").strip()
            for index in range(1, 5)
        ]
        return "/".join(level for level in levels if level)
    if field == "creator_id":
        return str(contract["creator_id"] or "")
    if field == "title":
        return str(contract["title"] or "")
    if field == "contract_no":
        return str(contract["contract_no"] or "")
    try:
        form_values = _json(contract["form_values_json"], {})
    except (KeyError, IndexError, TypeError):
        form_values = {}
    if field in form_values:
        value = form_values.get(field)
        if isinstance(value, (list, dict)):
            return json.dumps(value, ensure_ascii=False)
        return str(value or "")
    return ""


def _as_decimal(value: Any) -> Decimal | None:
    cleaned = re.sub(r"[\s,，¥￥]", "", str(value or ""))
    cleaned = re.sub(r"元$", "", cleaned)
    if not re.fullmatch(r"[+-]?\d+(?:\.\d+)?", cleaned):
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _evaluate_condition(contract, condition: dict | None) -> tuple[bool, str]:
    if not condition:
        return True, "无条件"
    field = str(condition.get("field") or "")
    operator = str(condition.get("operator") or "eq")
    expected = str(condition.get("value") or "")
    actual = _condition_value(contract, field)
    if operator in {"gt", "gte", "lt", "lte"}:
        left = _as_decimal(actual)
        right = _as_decimal(expected)
        if left is None or right is None:
            return False, f"{field} 无法比较"
        passed = {
            "gt": left > right,
            "gte": left >= right,
            "lt": left < right,
            "lte": left <= right,
        }[operator]
    elif operator == "contains":
        passed = expected in actual
    elif operator == "in":
        options = {
            item.strip()
            for item in re.split(r"[,，、]", expected)
            if item.strip()
        }
        passed = actual in options
    elif operator == "ne":
        passed = actual != expected
    else:
        passed = actual == expected
    return passed, f"{field}={actual} {operator} {expected}"


def _supervisor_approvers(conn, contract) -> list:
    creator = conn.execute(
        "SELECT supervisor FROM users WHERE id = ?",
        (contract["creator_id"],),
    ).fetchone()
    if not creator:
        return []
    supervisor = str(creator["supervisor"] or "").strip()
    if not supervisor:
        return []
    return conn.execute(
        """
        SELECT id, display_name, supervisor, union_id, role, roles_json
          FROM users
         WHERE TRIM(display_name) = ?
            OR display_name LIKE ?
         ORDER BY id ASC
        """,
        (supervisor, f"{supervisor} ·%"),
    ).fetchall()


def _department_head_approvers(conn, contract) -> list:
    creator = conn.execute(
        """
        SELECT id, dept_level1, dept_level2, dept_level3, dept_level4
          FROM users
         WHERE id = ?
        """,
        (contract["creator_id"],),
    ).fetchone()
    if not creator:
        return []
    for level in range(4, 0, -1):
        department = str(creator[f"dept_level{level}"] or "").strip()
        if not department:
            continue
        rows = conn.execute(
            f"""
            SELECT id, display_name, supervisor, union_id, role, roles_json
              FROM users
             WHERE TRIM(`dept_level{level}`) = ?
               AND id <> ?
             ORDER BY id ASC
            """,
            (department, contract["creator_id"]),
        ).fetchall()
        rows = [row for row in rows if has_role(dict(row), "department_head")]
        if rows:
            return rows
    return []


def _dedupe_people(rows: list[dict]) -> list[dict]:
    result: list[dict] = []
    seen: set[int] = set()
    for row in rows:
        user_id = int(row["id"])
        if user_id in seen:
            continue
        seen.add(user_id)
        result.append({"id": user_id, "name": str(row["display_name"])})
    return result


def _system_admin_approvers(conn) -> list[dict]:
    rows = conn.execute(
        """
        SELECT id, display_name, supervisor, union_id, role, roles_json
          FROM users
         ORDER BY id ASC
        """
    ).fetchall()
    return [
        {"id": int(row["id"]), "name": str(row["display_name"])}
        for row in rows
        if has_role(dict(row), "admin")
    ]


def _transfer_departed_approvers(conn, rows: list[dict]) -> list[dict]:
    """Replace approvers no longer employed with their configured supervisor."""
    union_ids = [
        str(row.get("union_id") or "").strip()
        for row in rows
        if str(row.get("union_id") or "").strip()
    ]
    statuses = employee_status_map(union_ids)
    result: list[dict] = []
    for row in rows:
        union_id = str(row.get("union_id") or "").strip()
        status = statuses.get(union_id)
        if not status or status == "在职":
            result.append(dict(row))
            continue
        supervisor = str(row.get("supervisor") or "").strip()
        replacements: list = []
        if supervisor:
            replacements = conn.execute(
                """
                SELECT id, display_name, supervisor, union_id, role, roles_json
                  FROM users
                 WHERE TRIM(display_name) = ?
                    OR display_name LIKE ?
                 ORDER BY id ASC
                """,
                (supervisor, f"{supervisor} ·%"),
            ).fetchall()
        if replacements:
            result.extend(dict(item) for item in replacements)
        else:
            result.extend(
                {
                    "id": item["id"],
                    "display_name": item["name"],
                    "supervisor": "",
                    "union_id": "",
                    "role": "系统管理员",
                    "roles_json": '["系统管理员"]',
                }
                for item in _system_admin_approvers(conn)
            )
    return result


def _empty_approver_fallback(conn, node: dict) -> list[dict]:
    action = str(node.get("empty_approver_action") or "transfer_admin")
    if action == "auto_pass":
        return []
    if action == "assign_user":
        try:
            user_id = int(node.get("empty_approver_user_id") or 0)
        except (TypeError, ValueError):
            user_id = 0
        if user_id <= 0:
            return []
        rows = conn.execute(
            """
            SELECT id, display_name, supervisor, union_id, role, roles_json
              FROM users
             WHERE id = ?
            """,
            (user_id,),
        ).fetchall()
        return _dedupe_people(_transfer_departed_approvers(conn, [dict(row) for row in rows]))
    return _system_admin_approvers(conn)


def _resolve_approvers(conn, node: dict, contract) -> list[dict]:
    approver_type = str(node.get("approver_type") or "role")
    rows = []
    if approver_type == "creator":
        rows = conn.execute(
            """
            SELECT id, display_name, supervisor, union_id, role, roles_json
              FROM users
             WHERE id = ?
            """,
            (contract["creator_id"],),
        ).fetchall()
    elif approver_type == "supervisor":
        rows = _supervisor_approvers(conn, contract)
    elif approver_type == "department_head":
        rows = _department_head_approvers(conn, contract)
    elif approver_type == "submitter_select":
        ids = [
            int(item)
            for item in node.get("selected_user_ids") or []
            if int(item) > 0
        ]
        if ids:
            placeholders = ", ".join(["?"] * len(ids))
            found = conn.execute(
                f"""
                SELECT id, display_name, supervisor, union_id, role, roles_json
                  FROM users
                 WHERE id IN ({placeholders})
                """,
                ids,
            ).fetchall()
            by_id = {int(row["id"]): row for row in found}
            rows = [by_id[user_id] for user_id in ids if user_id in by_id]
    elif approver_type == "user":
        ids = [int(item) for item in node.get("user_ids") or []]
        if ids:
            placeholders = ", ".join(["?"] * len(ids))
            found = conn.execute(
                f"""
                SELECT id, display_name, supervisor, union_id, role, roles_json
                  FROM users
                 WHERE id IN ({placeholders})
                """,
                ids,
            ).fetchall()
            by_id = {int(row["id"]): row for row in found}
            rows = [by_id[user_id] for user_id in ids if user_id in by_id]
    else:
        roles = [str(item) for item in node.get("roles") or []]
        if roles:
            rows = [
                row
                for row in conn.execute(
                    """
                    SELECT id, display_name, supervisor, union_id, role, roles_json
                      FROM users
                    """
                ).fetchall()
                if has_any_role(dict(row), *roles)
            ]
    rows = _transfer_departed_approvers(conn, [dict(row) for row in rows])
    if not rows:
        return _empty_approver_fallback(conn, node)
    same_action = str(node.get("same_submitter_action") or "skip")
    creator_id = int(contract["creator_id"])
    resolved: list[dict] = []
    for row in rows:
        if int(row["id"]) != creator_id:
            resolved.append(row)
            continue
        if same_action == "self":
            resolved.append(row)
        elif same_action == "supervisor":
            resolved.extend(dict(item) for item in _supervisor_approvers(conn, contract))
        elif same_action == "department_head":
            resolved.extend(
                dict(item)
                for item in _department_head_approvers(conn, contract)
            )
    resolved = _transfer_departed_approvers(conn, resolved)
    return _dedupe_people(resolved)


def _create_node_tasks(
    conn,
    approval_id: int,
    contract,
    node: dict,
    duplicate_policy: str = "skip",
) -> list[dict]:
    approvers = _resolve_approvers(conn, node, contract)
    if duplicate_policy == "skip" and approvers:
        approved_rows = conn.execute(
            """
            SELECT DISTINCT approver_id
              FROM contract_approval_tasks
             WHERE approval_id = ? AND status = 'approved'
            """,
            (approval_id,),
        ).fetchall()
        approved_ids = {int(row["approver_id"]) for row in approved_rows}
        approvers = [
            approver for approver in approvers if approver["id"] not in approved_ids
        ]
    now = utcnow()
    mode = str(node.get("mode") or "any")
    for index, approver in enumerate(approvers):
        is_active = 1 if mode != "sequential" or index == 0 else 0
        conn.execute(
            """
            INSERT OR IGNORE INTO contract_approval_tasks(
                approval_id, contract_id, node_key, node_name,
                approver_id, approver_name, status, is_active, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
            """,
            (
                approval_id,
                contract["id"],
                node["key"],
                node["name"],
                approver["id"],
                approver["name"],
                is_active,
                now,
            ),
        )
    return approvers


def _resolve_cc_users(conn, node: dict, contract) -> list[dict]:
    cc_type = str(node.get("cc_type") or "user")
    rows = []
    if cc_type == "creator":
        rows = conn.execute(
            """
            SELECT id, display_name, supervisor, union_id, role, roles_json
              FROM users
             WHERE id = ?
            """,
            (contract["creator_id"],),
        ).fetchall()
    elif cc_type == "supervisor":
        rows = _supervisor_approvers(conn, contract)
    elif cc_type == "department_head":
        rows = _department_head_approvers(conn, contract)
    elif cc_type == "role":
        roles = [str(item) for item in node.get("cc_roles") or []]
        if roles:
            rows = [
                row
                for row in conn.execute(
                    """
                    SELECT id, display_name, supervisor, union_id, role, roles_json
                      FROM users
                    """
                ).fetchall()
                if has_any_role(dict(row), *roles)
            ]
    else:
        ids = [int(item) for item in node.get("cc_user_ids") or []]
        if ids:
            placeholders = ", ".join(["?"] * len(ids))
            rows = conn.execute(
                f"""
                SELECT id, display_name, supervisor, union_id, role, roles_json
                  FROM users
                 WHERE id IN ({placeholders})
                """,
                ids,
            ).fetchall()
    return _dedupe_people(_transfer_departed_approvers(conn, [dict(row) for row in rows]))


def _create_node_cc(
    conn,
    approval_id: int,
    contract,
    node: dict,
) -> list[dict]:
    recipients = _resolve_cc_users(conn, node, contract)
    now = utcnow()
    for user in recipients:
        conn.execute(
            """
            INSERT OR IGNORE INTO contract_approval_cc(
                approval_id, contract_id, node_key, node_name,
                user_id, user_name, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                approval_id,
                contract["id"],
                node["key"],
                node["name"],
                user["id"],
                user["name"],
                now,
            ),
        )
    return recipients


def _approval_dict(conn, row) -> dict:
    tasks = conn.execute(
        """
        SELECT * FROM contract_approval_tasks
         WHERE approval_id = ?
         ORDER BY id ASC
        """,
        (row["id"],),
    ).fetchall()
    cc_rows = conn.execute(
        """
        SELECT * FROM contract_approval_cc
         WHERE approval_id = ?
         ORDER BY id ASC
        """,
        (row["id"],),
    ).fetchall()
    return {
        "id": int(row["id"]),
        "contract_id": int(row["contract_id"]),
        "flow_id": row["flow_id"],
        "flow_version_id": row["flow_version_id"],
        "status": str(row["status"]),
        "current_node_key": str(row["current_node_key"] or ""),
        "definition": _json(row["definition_snapshot_json"], {"nodes": []}),
        "condition_trace": _json(row["condition_trace_json"], {}),
        "tasks": [
            {
                "id": int(task["id"]),
                "node_key": str(task["node_key"]),
                "node_name": str(task["node_name"]),
                "approver_id": int(task["approver_id"]),
                "approver_name": str(task["approver_name"]),
                "status": str(task["status"]),
                "is_active": bool(task["is_active"]),
                "comment": str(task["comment"] or ""),
                "acted_at": task["acted_at"],
            }
            for task in tasks
        ],
        "cc": [
            {
                "id": int(item["id"]),
                "node_key": str(item["node_key"]),
                "node_name": str(item["node_name"]),
                "user_id": int(item["user_id"]),
                "user_name": str(item["user_name"]),
                "created_at": item["created_at"],
            }
            for item in cc_rows
        ],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
    }


def contract_approval_detail(conn, contract_id: int) -> dict | None:
    row = conn.execute(
        """
        SELECT * FROM contract_approvals
         WHERE contract_id = ?
         ORDER BY id DESC
         LIMIT 1
        """,
        (contract_id,),
    ).fetchone()
    return _approval_dict(conn, row) if row else None


def _active_approval(conn, contract_id: int):
    return conn.execute(
        """
        SELECT * FROM contract_approvals
         WHERE contract_id = ? AND status = 'pending'
         ORDER BY id DESC
         LIMIT 1
        """,
        (contract_id,),
    ).fetchone()


def _collect_active_nodes(
    contract,
    nodes: list[dict],
    trace: list[dict],
    active_nodes: list[dict],
    cc_nodes: list[dict],
) -> None:
    for node in nodes:
        passed, reason = _evaluate_condition(contract, node.get("condition"))
        trace.append(
            {
                "node_key": node.get("key"),
                "node_name": node.get("name"),
                "node_type": node.get("type") or "approval",
                "passed": passed,
                "reason": reason,
            }
        )
        if not passed:
            continue
        node_type = str(node.get("type") or "approval")
        if node_type == "cc":
            cc_nodes.append(node)
            continue
        if node_type in {"approval", "handler"}:
            active_nodes.append(node)
            if (
                node.get("cc_user_ids")
                or node.get("cc_roles")
                or str(node.get("cc_type") or "")
                in {"creator", "supervisor", "department_head"}
            ):
                cc_nodes.append(node)
            continue
        for branch in node.get("branches") or []:
            branch_passed, branch_reason = _evaluate_condition(
                contract, branch.get("condition")
            )
            trace.append(
                {
                    "node_key": branch.get("key"),
                    "parent_node_key": node.get("key"),
                    "node_name": branch.get("name"),
                    "node_type": "branch",
                    "passed": branch_passed,
                    "reason": branch_reason,
                }
            )
            if not branch_passed:
                continue
            _collect_active_nodes(
                contract,
                branch.get("nodes") or [],
                trace,
                active_nodes,
                cc_nodes,
            )
            if node_type == "condition":
                break


def _submitter_candidates(conn, node: dict) -> list[dict]:
    scope = str(node.get("submitter_select_scope") or "all")
    rows = []
    if scope == "users":
        ids = [
            int(item)
            for item in node.get("submitter_select_user_ids") or []
            if int(item) > 0
        ]
        if ids:
            placeholders = ", ".join(["?"] * len(ids))
            found = conn.execute(
                f"""
                SELECT id, display_name, union_id, role, roles_json, job_title,
                       dept_level1, dept_level2, dept_level3, dept_level4
                  FROM users
                 WHERE id IN ({placeholders})
                """,
                ids,
            ).fetchall()
            by_id = {int(row["id"]): row for row in found}
            rows = [by_id[user_id] for user_id in ids if user_id in by_id]
    elif scope == "roles":
        roles = [
            str(item).strip()
            for item in node.get("submitter_select_roles") or []
            if str(item).strip()
        ]
        if roles:
            rows = [
                row
                for row in conn.execute(
                    """
                    SELECT id, display_name, union_id, role, roles_json, job_title,
                           dept_level1, dept_level2, dept_level3, dept_level4
                      FROM users
                    """
                ).fetchall()
                if has_any_role(dict(row), *roles)
            ]
    else:
        rows = conn.execute(
            """
            SELECT id, display_name, union_id, role, roles_json, job_title,
                   dept_level1, dept_level2, dept_level3, dept_level4
              FROM users
            """
        ).fetchall()

    rows = [dict(row) for row in rows]
    statuses = employee_status_map(
        [
            str(row.get("union_id") or "").strip()
            for row in rows
            if str(row.get("union_id") or "").strip()
        ]
    )
    candidates = []
    for row in rows:
        union_id = str(row.get("union_id") or "").strip()
        status = statuses.get(union_id)
        if status and status != "在职":
            continue
        candidates.append(
            {
                "id": int(row["id"]),
                "display_name": str(row["display_name"]),
                "job_title": str(row.get("job_title") or ""),
                "department": department_text(row),
            }
        )
    return sorted(
        candidates,
        key=lambda item: (item["display_name"], item["id"]),
    )


def submitter_approver_requirements(conn, contract) -> list[dict]:
    try:
        template_id = contract["template_id"]
    except (KeyError, IndexError, TypeError):
        template_id = None
    if not template_id:
        return []
    flow_id = _resolve_template_flow_id(conn, int(template_id))
    if not flow_id:
        return []
    flow = _get_flow_row(conn, flow_id)
    if not flow or flow["status"] != "active":
        return []
    version = _get_published_version(conn, int(flow["id"]))
    if not version:
        return []
    definition = _json(version["definition_json"], {"nodes": []})
    trace: list[dict] = []
    active_nodes: list[dict] = []
    cc_nodes: list[dict] = []
    _collect_active_nodes(
        contract,
        definition.get("nodes") or [],
        trace,
        active_nodes,
        cc_nodes,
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
                "candidates": _submitter_candidates(conn, node),
            }
        )
    return requirements


def validate_approver_selections(
    conn,
    contract,
    selections: dict[str, list[int]] | None,
) -> dict[str, list[int]]:
    requirements = submitter_approver_requirements(conn, contract)
    if not requirements:
        return {}
    submitted = selections or {}
    validated: dict[str, list[int]] = {}
    for requirement in requirements:
        node_key = requirement["node_key"]
        node_name = requirement["node_name"]
        ids = []
        for value in submitted.get(node_key, []):
            user_id = int(value)
            if user_id > 0 and user_id not in ids:
                ids.append(user_id)
        if not ids:
            raise ApprovalFlowError(f"请选择「{node_name}」的审批人")
        candidates = requirement["candidates"]
        if not candidates:
            raise ApprovalFlowError(f"「{node_name}」没有可选择的审批人")
        allowed = {int(item["id"]) for item in candidates}
        if any(user_id not in allowed for user_id in ids):
            raise ApprovalFlowError(f"「{node_name}」包含不在选择范围内的审批人")
        if requirement["mode"] == "single" and len(ids) != 1:
            raise ApprovalFlowError(f"「{node_name}」只能选择一名审批人")
        if len(ids) > int(requirement["max_count"]):
            raise ApprovalFlowError(
                f"「{node_name}」最多选择 {requirement['max_count']} 名审批人"
            )
        validated[node_key] = ids
    return validated


def start_contract_approval(
    conn,
    contract,
    user: dict,
    approver_selections: dict[str, list[int]] | None = None,
) -> dict | None:
    if not contract["template_id"]:
        return None
    flow_id = _resolve_template_flow_id(conn, int(contract["template_id"]))
    if not flow_id:
        return None
    existing = _active_approval(conn, contract["id"])
    if existing:
        return _approval_dict(conn, existing)

    flow = _get_flow_row(conn, flow_id)
    if not flow or flow["status"] != "active":
        raise ApprovalFlowError("合同模板绑定的审批流程尚未发布或已停用")
    version = _get_published_version(conn, int(flow["id"]))
    if not version:
        raise ApprovalFlowError("审批流程尚未发布")
    definition = _json(version["definition_json"], {"nodes": []})
    trace = []
    active_nodes = []
    cc_nodes = []
    _collect_active_nodes(
        contract,
        definition.get("nodes") or [],
        trace,
        active_nodes,
        cc_nodes,
    )
    if not active_nodes:
        raise ApprovalFlowError("审批流程没有可执行的节点")
    validated_selections = validate_approver_selections(
        conn, contract, approver_selections
    )
    for candidate in active_nodes:
        if str(candidate.get("approver_type") or "") == "submitter_select":
            candidate["selected_user_ids"] = validated_selections.get(
                str(candidate.get("key")), []
            )

    now = utcnow()
    first = None
    for candidate in active_nodes:
        if _resolve_approvers(conn, candidate, contract):
            first = candidate
            break
    if first is None:
        raise ApprovalFlowError("审批流程没有可用审批人")
    cursor = conn.execute(
        """
        INSERT INTO contract_approvals(
            contract_id, flow_id, flow_version_id, status, current_node_key,
            condition_trace_json, definition_snapshot_json,
            started_at, created_at, updated_at
        ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
        """,
        (
            contract["id"],
            flow["id"],
            version["id"],
            first["key"],
            json.dumps({"nodes": trace, "active_node_keys": [n["key"] for n in active_nodes]}, ensure_ascii=False),
            json.dumps(definition, ensure_ascii=False),
            now,
            now,
            now,
        ),
    )
    approval_id = int(cursor.lastrowid)
    duplicate_policy = str(definition.get("duplicate_approver_policy") or "skip")
    _create_node_tasks(conn, approval_id, contract, first, duplicate_policy)
    for cc_node in cc_nodes:
        _create_node_cc(conn, approval_id, contract, cc_node)
    row = conn.execute(
        "SELECT * FROM contract_approvals WHERE id = ?", (approval_id,)
    ).fetchone()
    return _approval_dict(conn, row)


def _iter_definition_nodes(nodes: list[dict]):
    for node in nodes:
        yield node
        for branch in node.get("branches") or []:
            yield from _iter_definition_nodes(branch.get("nodes") or [])


def _approval_node(definition: dict, node_key: str) -> dict | None:
    for node in _iter_definition_nodes(definition.get("nodes") or []):
        if str(node.get("key")) == node_key:
            return node
    return None


def _next_active_node(definition: dict, condition_trace: dict, current_key: str) -> dict | None:
    active_keys = condition_trace.get("active_node_keys") or []
    if current_key in active_keys:
        next_index = active_keys.index(current_key) + 1
        if next_index < len(active_keys):
            return _approval_node(definition, str(active_keys[next_index]))
        return None
    nodes = definition.get("nodes") or []
    started = False
    for node in _iter_definition_nodes(nodes):
        key = str(node.get("key"))
        if key == current_key:
            started = True
            continue
        if (
            started
            and key in active_keys
            and str(node.get("type") or "approval") in {"approval", "handler"}
        ):
            return node
    return None


def act_on_approval(
    conn,
    contract_id: int,
    user: dict,
    *,
    decision: str,
    comment: str,
) -> dict | None:
    approval = _active_approval(conn, contract_id)
    if not approval:
        return None
    definition = _json(approval["definition_snapshot_json"], {"nodes": []})
    current_key = str(approval["current_node_key"])
    node = _approval_node(definition, current_key)
    if not node:
        raise ApprovalFlowError("审批节点配置不存在")
    task = conn.execute(
        """
        SELECT * FROM contract_approval_tasks
         WHERE approval_id = ? AND node_key = ? AND approver_id = ?
           AND status = 'pending' AND is_active = 1
         LIMIT 1
        """,
        (approval["id"], current_key, user["id"]),
    ).fetchone()
    if not task:
        raise ApprovalTaskError("当前没有你的审批任务")
    now = utcnow()
    conn.execute(
        """
        UPDATE contract_approval_tasks
           SET status = ?, is_active = 0, comment = ?, acted_at = ?
         WHERE id = ?
        """,
        ("approved" if decision == "approve" else "rejected", comment, now, task["id"]),
    )
    if decision != "approve":
        conn.execute(
            """
            UPDATE contract_approval_tasks
               SET status = 'skipped', is_active = 0
             WHERE approval_id = ? AND status = 'pending'
            """,
            (approval["id"],),
        )
        conn.execute(
            """
            UPDATE contract_approvals
               SET status = 'rejected', finished_at = ?, updated_at = ?
             WHERE id = ?
            """,
            (now, now, approval["id"]),
        )
        return {"status": "rejected", "current_node_key": current_key}

    remaining = conn.execute(
        """
        SELECT COUNT(*) AS total FROM contract_approval_tasks
         WHERE approval_id = ? AND node_key = ? AND status = 'pending'
        """,
        (approval["id"], current_key),
    ).fetchone()
    node_tasks = conn.execute(
        """
        SELECT status FROM contract_approval_tasks
         WHERE approval_id = ? AND node_key = ?
        """,
        (approval["id"], current_key),
    ).fetchall()
    mode = str(node.get("mode") or "any")
    if mode == "sequential" and int(remaining["total"] or 0) > 0:
        next_task = conn.execute(
            """
            SELECT id FROM contract_approval_tasks
             WHERE approval_id = ? AND node_key = ?
               AND status = 'pending' AND is_active = 0
             ORDER BY id ASC
             LIMIT 1
            """,
            (approval["id"], current_key),
        ).fetchone()
        if next_task:
            conn.execute(
                """
                UPDATE contract_approval_tasks
                   SET is_active = 1
                 WHERE id = ?
                """,
                (next_task["id"],),
            )
        return {
            "status": "pending",
            "current_node_key": current_key,
        }
    node_complete = (
        mode == "any"
        or int(remaining["total"] or 0) == 0
        or all(str(row["status"]) in {"approved", "skipped"} for row in node_tasks)
    )
    if not node_complete:
        return {
            "status": "pending",
            "current_node_key": current_key,
        }
    if mode == "any":
        conn.execute(
            """
            UPDATE contract_approval_tasks
               SET status = 'skipped', is_active = 0
             WHERE approval_id = ? AND node_key = ? AND status = 'pending'
            """,
            (approval["id"], current_key),
        )
    next_node = _next_active_node(
        definition,
        _json(approval["condition_trace_json"], {}),
        current_key,
    )
    while next_node:
        duplicate_policy = str(
            definition.get("duplicate_approver_policy") or "skip"
        )
        approvers = _create_node_tasks(
            conn,
            int(approval["id"]),
            {
                "id": contract_id,
                "creator_id": conn.execute(
                    "SELECT creator_id FROM contracts WHERE id = ?", (contract_id,)
                ).fetchone()["creator_id"],
            },
            next_node,
            duplicate_policy,
        )
        if approvers:
            conn.execute(
                """
                UPDATE contract_approvals
                   SET current_node_key = ?, updated_at = ?
                 WHERE id = ?
                """,
                (next_node.get("key"), now, approval["id"]),
            )
            return {
                "status": "pending",
                "current_node_key": str(next_node.get("key")),
            }
        next_node = _next_active_node(
            definition,
            _json(approval["condition_trace_json"], {}),
            str(next_node.get("key")),
        )
    conn.execute(
        """
        UPDATE contract_approvals
           SET status = 'approved', current_node_key = '', finished_at = ?, updated_at = ?
         WHERE id = ?
        """,
        (now, now, approval["id"]),
    )
    return {"status": "approved", "current_node_key": ""}
