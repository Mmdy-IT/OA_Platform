from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from .db import active_backend, db_cursor, utcnow


SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS oa_purchase_requirement (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    req_no TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT '',
    applicant_id INTEGER,
    applicant_name TEXT NOT NULL DEFAULT '',
    budget_amount REAL NOT NULL DEFAULT 0,
    needed_date TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'canceled')),
    reviewer_name TEXT NOT NULL DEFAULT '',
    review_comment TEXT NOT NULL DEFAULT '',
    submitted_at TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_purchase_requirement_status
    ON oa_purchase_requirement(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS oa_purchase_order (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    po_no TEXT NOT NULL UNIQUE,
    kingdee_bill_no TEXT NOT NULL DEFAULT '',
    supplier_name TEXT NOT NULL,
    supplier_code TEXT NOT NULL DEFAULT '',
    contract_no TEXT NOT NULL DEFAULT '',
    total_amount REAL NOT NULL DEFAULT 0,
    delivery_date TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'pending', 'approved', 'executing', 'completed', 'canceled')),
    sync_status TEXT NOT NULL DEFAULT 'not_connected'
        CHECK (sync_status IN ('not_connected', 'pending', 'synced', 'failed')),
    sync_message TEXT NOT NULL DEFAULT '',
    creator_id INTEGER,
    creator_name TEXT NOT NULL DEFAULT '',
    remark TEXT NOT NULL DEFAULT '',
    submitted_at TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_purchase_order_status
    ON oa_purchase_order(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS oa_purchase_order_line (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES oa_purchase_order(id) ON DELETE CASCADE,
    material_name TEXT NOT NULL,
    spec TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT '',
    quantity REAL NOT NULL DEFAULT 0,
    unit_price REAL NOT NULL DEFAULT 0,
    amount REAL NOT NULL DEFAULT 0,
    delivery_date TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_oa_purchase_order_line_order
    ON oa_purchase_order_line(order_id, sort_order);

CREATE TABLE IF NOT EXISTS oa_supplier_admission (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admission_no TEXT NOT NULL UNIQUE,
    supplier_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    credit_code TEXT NOT NULL DEFAULT '',
    contact_name TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    qualification TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'canceled')),
    creator_id INTEGER,
    creator_name TEXT NOT NULL DEFAULT '',
    reviewer_name TEXT NOT NULL DEFAULT '',
    review_comment TEXT NOT NULL DEFAULT '',
    submitted_at TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_supplier_admission_status
    ON oa_supplier_admission(status, updated_at DESC);
"""


MYSQL_SCHEMA: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS oa_purchase_requirement (
        id BIGINT NOT NULL AUTO_INCREMENT,
        req_no VARCHAR(60) NOT NULL,
        title VARCHAR(255) NOT NULL,
        department VARCHAR(255) NOT NULL DEFAULT '',
        applicant_id BIGINT NULL,
        applicant_name VARCHAR(150) NOT NULL DEFAULT '',
        budget_amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
        needed_date VARCHAR(40) NOT NULL DEFAULT '',
        reason TEXT NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'draft',
        reviewer_name VARCHAR(150) NOT NULL DEFAULT '',
        review_comment TEXT NOT NULL,
        submitted_at VARCHAR(40) NULL,
        reviewed_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_purchase_requirement_no (req_no),
        KEY idx_oa_purchase_requirement_status (status, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS oa_purchase_order (
        id BIGINT NOT NULL AUTO_INCREMENT,
        po_no VARCHAR(60) NOT NULL,
        kingdee_bill_no VARCHAR(100) NOT NULL DEFAULT '',
        supplier_name VARCHAR(255) NOT NULL,
        supplier_code VARCHAR(100) NOT NULL DEFAULT '',
        contract_no VARCHAR(100) NOT NULL DEFAULT '',
        total_amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
        delivery_date VARCHAR(40) NOT NULL DEFAULT '',
        status VARCHAR(20) NOT NULL DEFAULT 'draft',
        sync_status VARCHAR(20) NOT NULL DEFAULT 'not_connected',
        sync_message VARCHAR(500) NOT NULL DEFAULT '',
        creator_id BIGINT NULL,
        creator_name VARCHAR(150) NOT NULL DEFAULT '',
        remark TEXT NOT NULL,
        submitted_at VARCHAR(40) NULL,
        reviewed_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_purchase_order_no (po_no),
        KEY idx_oa_purchase_order_status (status, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS oa_purchase_order_line (
        id BIGINT NOT NULL AUTO_INCREMENT,
        order_id BIGINT NOT NULL,
        material_name VARCHAR(255) NOT NULL,
        spec VARCHAR(255) NOT NULL DEFAULT '',
        unit VARCHAR(40) NOT NULL DEFAULT '',
        quantity DECIMAL(18, 4) NOT NULL DEFAULT 0,
        unit_price DECIMAL(18, 4) NOT NULL DEFAULT 0,
        amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
        delivery_date VARCHAR(40) NOT NULL DEFAULT '',
        sort_order INT NOT NULL DEFAULT 0,
        PRIMARY KEY (id),
        KEY idx_oa_purchase_order_line_order (order_id, sort_order),
        CONSTRAINT fk_oa_purchase_order_line_order
            FOREIGN KEY (order_id) REFERENCES oa_purchase_order(id)
            ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS oa_supplier_admission (
        id BIGINT NOT NULL AUTO_INCREMENT,
        admission_no VARCHAR(60) NOT NULL,
        supplier_name VARCHAR(255) NOT NULL,
        category VARCHAR(100) NOT NULL DEFAULT '',
        credit_code VARCHAR(60) NOT NULL DEFAULT '',
        contact_name VARCHAR(120) NOT NULL DEFAULT '',
        contact_phone VARCHAR(60) NOT NULL DEFAULT '',
        qualification TEXT NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'draft',
        creator_id BIGINT NULL,
        creator_name VARCHAR(150) NOT NULL DEFAULT '',
        reviewer_name VARCHAR(150) NOT NULL DEFAULT '',
        review_comment TEXT NOT NULL,
        submitted_at VARCHAR(40) NULL,
        reviewed_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_supplier_admission_no (admission_no),
        KEY idx_oa_supplier_admission_status (status, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
)


def ensure_tables() -> None:
    with db_cursor(commit=True) as conn:
        if active_backend() == "sqlite":
            conn.executescript(SQLITE_SCHEMA)
            return
        for statement in MYSQL_SCHEMA:
            conn.execute(statement)


def _to_float(value: Any) -> float:
    if isinstance(value, Decimal):
        return float(value)
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _row(row) -> dict[str, Any] | None:
    if not row:
        return None
    data = dict(row)
    for key in ("budget_amount", "total_amount", "quantity", "unit_price", "amount"):
        if key in data:
            data[key] = _to_float(data[key])
    return data


def _rows(rows) -> list[dict[str, Any]]:
    return [item for item in (_row(row) for row in rows) if item]


def _next_no(conn, table: str, column: str, prefix: str) -> str:
    row = conn.execute(
        f"SELECT {column} FROM {table} WHERE {column} LIKE ? ORDER BY id DESC LIMIT 1",
        (f"{prefix}%",),
    ).fetchone()
    sequence = 1
    if row:
        value = str(row[column] if not isinstance(row, dict) else row.get(column) or "")
        tail = value.rsplit("-", 1)[-1]
        if tail.isdigit():
            sequence = int(tail) + 1
    return f"{prefix}{sequence:04d}"


def _prefix(code: str) -> str:
    return f"{code}-{date.today().strftime('%Y%m%d')}-"


def list_requirements(
    user_id: int | None = None,
    status: str = "",
    query: str = "",
    all_scope: bool = False,
) -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if user_id is not None and not all_scope:
        clauses.append("applicant_id = ?")
        params.append(user_id)
    if status:
        clauses.append("status = ?")
        params.append(status)
    if query.strip():
        clauses.append("(title LIKE ? OR req_no LIKE ? OR applicant_name LIKE ?)")
        like = f"%{query.strip()}%"
        params.extend([like, like, like])
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_purchase_requirement {where} ORDER BY updated_at DESC, id DESC",
            params,
        ).fetchall()
    return _rows(rows)


def get_requirement(requirement_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _row(
            conn.execute(
                "SELECT * FROM oa_purchase_requirement WHERE id = ?",
                (requirement_id,),
            ).fetchone()
        )


def create_requirement(payload: dict[str, Any], user: dict) -> dict[str, Any]:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        req_no = _next_no(
            conn,
            "oa_purchase_requirement",
            "req_no",
            _prefix("PR"),
        )
        cursor = conn.execute(
            """
            INSERT INTO oa_purchase_requirement(
                req_no, title, department, applicant_id, applicant_name,
                budget_amount, needed_date, reason, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)
            """,
            (
                req_no,
                payload["title"].strip(),
                payload.get("department") or "",
                user["id"],
                user.get("display_name") or user.get("username") or "",
                round(float(payload.get("budget_amount") or 0), 2),
                payload.get("needed_date") or "",
                payload.get("reason") or "",
                now,
                now,
            ),
        )
        requirement_id = int(cursor.lastrowid)
    return get_requirement(requirement_id) or {}


def update_requirement(requirement_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE oa_purchase_requirement
               SET title = ?, department = ?, budget_amount = ?, needed_date = ?,
                   reason = ?, updated_at = ?
             WHERE id = ? AND status IN ('draft', 'rejected')
            """,
            (
                payload["title"].strip(),
                payload.get("department") or "",
                round(float(payload.get("budget_amount") or 0), 2),
                payload.get("needed_date") or "",
                payload.get("reason") or "",
                utcnow(),
                requirement_id,
            ),
        )
    return get_requirement(requirement_id)


def delete_requirement(requirement_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        result = conn.execute(
            "DELETE FROM oa_purchase_requirement WHERE id = ?",
            (requirement_id,),
        )
        return bool(result.rowcount)


def set_requirement_status(
    requirement_id: int,
    status: str,
    reviewer_name: str = "",
    comment: str = "",
) -> dict[str, Any] | None:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        if status == "pending":
            conn.execute(
                """
                UPDATE oa_purchase_requirement
                   SET status = 'pending', submitted_at = ?, updated_at = ?,
                       reviewer_name = '', review_comment = '', reviewed_at = NULL
                 WHERE id = ? AND status IN ('draft', 'rejected')
                """,
                (now, now, requirement_id),
            )
        else:
            conn.execute(
                """
                UPDATE oa_purchase_requirement
                   SET status = ?, reviewer_name = ?, review_comment = ?,
                       reviewed_at = ?, updated_at = ?
                 WHERE id = ? AND status = 'pending'
                """,
                (status, reviewer_name, comment, now, now, requirement_id),
            )
    return get_requirement(requirement_id)


def _order_lines(conn, order_id: int) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM oa_purchase_order_line WHERE order_id = ? ORDER BY sort_order, id",
        (order_id,),
    ).fetchall()
    return _rows(rows)


def _order_with_lines(conn, row) -> dict[str, Any] | None:
    data = _row(row)
    if not data:
        return None
    data["lines"] = _order_lines(conn, int(data["id"]))
    return data


def list_orders(
    user_id: int | None = None,
    status: str = "",
    query: str = "",
    all_scope: bool = False,
) -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if user_id is not None and not all_scope:
        clauses.append("creator_id = ?")
        params.append(user_id)
    if status:
        clauses.append("status = ?")
        params.append(status)
    if query.strip():
        clauses.append("(po_no LIKE ? OR supplier_name LIKE ? OR contract_no LIKE ?)")
        like = f"%{query.strip()}%"
        params.extend([like, like, like])
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_purchase_order {where} ORDER BY updated_at DESC, id DESC",
            params,
        ).fetchall()
        return [item for item in (_order_with_lines(conn, row) for row in rows) if item]


def get_order(order_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _order_with_lines(
            conn,
            conn.execute(
                "SELECT * FROM oa_purchase_order WHERE id = ?",
                (order_id,),
            ).fetchone(),
        )


def _normalize_lines(lines: list[dict[str, Any]]) -> list[dict[str, Any]]:
    normalized = []
    for index, line in enumerate(lines or []):
        quantity = round(float(line.get("quantity") or 0), 4)
        unit_price = round(float(line.get("unit_price") or 0), 4)
        normalized.append(
            {
                "material_name": str(line.get("material_name") or "").strip(),
                "spec": str(line.get("spec") or "").strip(),
                "unit": str(line.get("unit") or "").strip(),
                "quantity": quantity,
                "unit_price": unit_price,
                "amount": round(quantity * unit_price, 2),
                "delivery_date": str(line.get("delivery_date") or "").strip(),
                "sort_order": index,
            }
        )
    return normalized


def create_order(payload: dict[str, Any], user: dict) -> dict[str, Any]:
    now = utcnow()
    lines = _normalize_lines(payload.get("lines") or [])
    total = round(sum(item["amount"] for item in lines), 2)
    with db_cursor(commit=True) as conn:
        po_no = _next_no(conn, "oa_purchase_order", "po_no", _prefix("PO"))
        cursor = conn.execute(
            """
            INSERT INTO oa_purchase_order(
                po_no, supplier_name, supplier_code, contract_no, total_amount,
                delivery_date, status, sync_status, creator_id, creator_name,
                remark, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'draft', 'not_connected', ?, ?, ?, ?, ?)
            """,
            (
                po_no,
                payload["supplier_name"].strip(),
                payload.get("supplier_code") or "",
                payload.get("contract_no") or "",
                total,
                payload.get("delivery_date") or "",
                user["id"],
                user.get("display_name") or user.get("username") or "",
                payload.get("remark") or "",
                now,
                now,
            ),
        )
        order_id = int(cursor.lastrowid)
        _replace_lines(conn, order_id, lines)
    return get_order(order_id) or {}


def _replace_lines(conn, order_id: int, lines: list[dict[str, Any]]) -> None:
    conn.execute("DELETE FROM oa_purchase_order_line WHERE order_id = ?", (order_id,))
    for line in lines:
        conn.execute(
            """
            INSERT INTO oa_purchase_order_line(
                order_id, material_name, spec, unit, quantity, unit_price,
                amount, delivery_date, sort_order
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                order_id,
                line["material_name"],
                line["spec"],
                line["unit"],
                line["quantity"],
                line["unit_price"],
                line["amount"],
                line["delivery_date"],
                line["sort_order"],
            ),
        )


def update_order(order_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    lines = _normalize_lines(payload.get("lines") or [])
    total = round(sum(item["amount"] for item in lines), 2)
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE oa_purchase_order
               SET supplier_name = ?, supplier_code = ?, contract_no = ?,
                   total_amount = ?, delivery_date = ?, remark = ?, updated_at = ?
             WHERE id = ? AND status IN ('draft', 'rejected')
            """,
            (
                payload["supplier_name"].strip(),
                payload.get("supplier_code") or "",
                payload.get("contract_no") or "",
                total,
                payload.get("delivery_date") or "",
                payload.get("remark") or "",
                utcnow(),
                order_id,
            ),
        )
        _replace_lines(conn, order_id, lines)
    return get_order(order_id)


def delete_order(order_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        conn.execute(
            "DELETE FROM oa_purchase_order_line WHERE order_id = ?",
            (order_id,),
        )
        result = conn.execute(
            "DELETE FROM oa_purchase_order WHERE id = ?",
            (order_id,),
        )
        return bool(result.rowcount)


def set_order_status(
    order_id: int,
    status: str,
    reviewer_name: str = "",
    comment: str = "",
) -> dict[str, Any] | None:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        if status == "pending":
            conn.execute(
                """
                UPDATE oa_purchase_order
                   SET status = 'pending', submitted_at = ?, updated_at = ?,
                       reviewed_at = NULL
                 WHERE id = ? AND status IN ('draft', 'rejected')
                """,
                (now, now, order_id),
            )
        elif status in {"approved", "rejected"}:
            conn.execute(
                """
                UPDATE oa_purchase_order
                   SET status = ?, reviewed_at = ?, updated_at = ?
                 WHERE id = ? AND status = 'pending'
                """,
                (status, now, now, order_id),
            )
        else:
            conn.execute(
                "UPDATE oa_purchase_order SET status = ?, updated_at = ? WHERE id = ?",
                (status, now, order_id),
            )
    return get_order(order_id)


def sync_order_to_kingdee(order_id: int) -> dict[str, Any] | None:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        row = conn.execute(
            "SELECT * FROM oa_purchase_order WHERE id = ?",
            (order_id,),
        ).fetchone()
        if not row:
            return None
        data = _row(row) or {}
        if data.get("status") not in {"approved", "executing", "completed"}:
            return data
        if data.get("sync_status") == "synced":
            return data
        bill_no = f"KD-{data['po_no']}"
        conn.execute(
            """
            UPDATE oa_purchase_order
               SET sync_status = 'synced', sync_message = ?,
                   kingdee_bill_no = ?, status = CASE
                       WHEN status = 'approved' THEN 'executing' ELSE status END,
                   updated_at = ?
             WHERE id = ?
            """,
            ("模拟同步成功：金蝶接口尚未接入，当前仅写入模拟单号。", bill_no, now, order_id),
        )
    return get_order(order_id)


def list_admissions(
    user_id: int | None = None,
    status: str = "",
    query: str = "",
    all_scope: bool = False,
) -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if user_id is not None and not all_scope:
        clauses.append("creator_id = ?")
        params.append(user_id)
    if status:
        clauses.append("status = ?")
        params.append(status)
    if query.strip():
        clauses.append("(supplier_name LIKE ? OR admission_no LIKE ? OR credit_code LIKE ?)")
        like = f"%{query.strip()}%"
        params.extend([like, like, like])
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_supplier_admission {where} ORDER BY updated_at DESC, id DESC",
            params,
        ).fetchall()
    return _rows(rows)


def get_admission(admission_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _row(
            conn.execute(
                "SELECT * FROM oa_supplier_admission WHERE id = ?",
                (admission_id,),
            ).fetchone()
        )


def create_admission(payload: dict[str, Any], user: dict) -> dict[str, Any]:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        admission_no = _next_no(
            conn,
            "oa_supplier_admission",
            "admission_no",
            _prefix("SA"),
        )
        cursor = conn.execute(
            """
            INSERT INTO oa_supplier_admission(
                admission_no, supplier_name, category, credit_code,
                contact_name, contact_phone, qualification, status,
                creator_id, creator_name, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)
            """,
            (
                admission_no,
                payload["supplier_name"].strip(),
                payload.get("category") or "",
                payload.get("credit_code") or "",
                payload.get("contact_name") or "",
                payload.get("contact_phone") or "",
                payload.get("qualification") or "",
                user["id"],
                user.get("display_name") or user.get("username") or "",
                now,
                now,
            ),
        )
        admission_id = int(cursor.lastrowid)
    return get_admission(admission_id) or {}


def update_admission(admission_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE oa_supplier_admission
               SET supplier_name = ?, category = ?, credit_code = ?,
                   contact_name = ?, contact_phone = ?, qualification = ?,
                   updated_at = ?
             WHERE id = ? AND status IN ('draft', 'rejected')
            """,
            (
                payload["supplier_name"].strip(),
                payload.get("category") or "",
                payload.get("credit_code") or "",
                payload.get("contact_name") or "",
                payload.get("contact_phone") or "",
                payload.get("qualification") or "",
                utcnow(),
                admission_id,
            ),
        )
    return get_admission(admission_id)


def delete_admission(admission_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        result = conn.execute(
            "DELETE FROM oa_supplier_admission WHERE id = ?",
            (admission_id,),
        )
        return bool(result.rowcount)


def set_admission_status(
    admission_id: int,
    status: str,
    reviewer_name: str = "",
    comment: str = "",
) -> dict[str, Any] | None:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        if status == "pending":
            conn.execute(
                """
                UPDATE oa_supplier_admission
                   SET status = 'pending', submitted_at = ?, updated_at = ?,
                       reviewer_name = '', review_comment = '', reviewed_at = NULL
                 WHERE id = ? AND status IN ('draft', 'rejected')
                """,
                (now, now, admission_id),
            )
        else:
            conn.execute(
                """
                UPDATE oa_supplier_admission
                   SET status = ?, reviewer_name = ?, review_comment = ?,
                       reviewed_at = ?, updated_at = ?
                 WHERE id = ? AND status = 'pending'
                """,
                (status, reviewer_name, comment, now, now, admission_id),
            )
    return get_admission(admission_id)


def overview(user_id: int | None = None, all_scope: bool = False) -> dict[str, Any]:
    user_clause = ""
    params: list[Any] = []
    if user_id is not None and not all_scope:
        user_clause = " WHERE applicant_id = ?"
        params.append(user_id)
    with db_cursor() as conn:
        requirement_rows = conn.execute(
            f"SELECT status, COUNT(*) AS total, COALESCE(SUM(budget_amount), 0) AS amount "
            f"FROM oa_purchase_requirement{user_clause} GROUP BY status",
            params,
        ).fetchall()
        order_clause = ""
        order_params: list[Any] = []
        if user_id is not None and not all_scope:
            order_clause = " WHERE creator_id = ?"
            order_params.append(user_id)
        order_rows = conn.execute(
            f"SELECT status, COUNT(*) AS total, COALESCE(SUM(total_amount), 0) AS amount "
            f"FROM oa_purchase_order{order_clause} GROUP BY status",
            order_params,
        ).fetchall()
        admission_clause = ""
        admission_params: list[Any] = []
        if user_id is not None and not all_scope:
            admission_clause = " WHERE creator_id = ?"
            admission_params.append(user_id)
        admission_rows = conn.execute(
            f"SELECT status, COUNT(*) AS total FROM oa_supplier_admission"
            f"{admission_clause} GROUP BY status",
            admission_params,
        ).fetchall()
    requirements = {row["status"]: dict(row) for row in requirement_rows}
    orders = {row["status"]: dict(row) for row in order_rows}
    admissions = {row["status"]: dict(row) for row in admission_rows}
    return {
        "requirement_total": sum(int(row["total"] or 0) for row in requirement_rows),
        "requirement_pending": int((requirements.get("pending") or {}).get("total") or 0),
        "requirement_budget": round(
            sum(_to_float(row["amount"]) for row in requirement_rows), 2
        ),
        "order_total": sum(int(row["total"] or 0) for row in order_rows),
        "order_pending": int((orders.get("pending") or {}).get("total") or 0),
        "order_executing": int((orders.get("executing") or {}).get("total") or 0),
        "order_amount": round(sum(_to_float(row["amount"]) for row in order_rows), 2),
        "admission_total": sum(int(row["total"] or 0) for row in admission_rows),
        "admission_pending": int((admissions.get("pending") or {}).get("total") or 0),
    }


def analysis(user_id: int | None = None, all_scope: bool = False) -> dict[str, Any]:
    order_clause = ""
    params: list[Any] = []
    if user_id is not None and not all_scope:
        order_clause = " WHERE creator_id = ?"
        params.append(user_id)
    with db_cursor() as conn:
        by_supplier = conn.execute(
            f"SELECT supplier_name, COUNT(*) AS total, COALESCE(SUM(total_amount), 0) AS amount "
            f"FROM oa_purchase_order{order_clause} "
            "GROUP BY supplier_name ORDER BY amount DESC LIMIT 10",
            params,
        ).fetchall()
        by_month = conn.execute(
            f"SELECT SUBSTR(created_at, 1, 7) AS month, COUNT(*) AS total, "
            f"COALESCE(SUM(total_amount), 0) AS amount "
            f"FROM oa_purchase_order{order_clause} "
            "GROUP BY SUBSTR(created_at, 1, 7) ORDER BY month DESC LIMIT 12",
            params,
        ).fetchall()
    return {
        "by_supplier": [
            {
                "supplier_name": row["supplier_name"],
                "total": int(row["total"] or 0),
                "amount": round(_to_float(row["amount"]), 2),
            }
            for row in by_supplier
        ],
        "by_month": [
            {
                "month": row["month"],
                "total": int(row["total"] or 0),
                "amount": round(_to_float(row["amount"]), 2),
            }
            for row in by_month
        ],
    }
