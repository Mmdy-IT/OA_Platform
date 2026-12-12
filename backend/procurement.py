from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from typing import Any

from .db import active_backend, db_cursor, utcnow


# 「更多（贸易与结算）」折叠区的字段，存 trade_json。
TRADE_KEYS = (
    "init_bill",
    "internal_trade",
    "subcontract",
    "trade_route",
    "tail_bill",
    "import_flag",
    "trade_summary_code",
    "trade_summary_name",
    "commodity_type",
    "settle_price_basis",
    "upstream_price_date",
    "upstream_premium",
    "contract_month",
    "settle_qty_basis",
    "settle_rate_basis",
    "arrival_window",
    "tax_service",
)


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
    org_name TEXT NOT NULL DEFAULT '',
    bill_type TEXT NOT NULL DEFAULT '标准采购订单',
    biz_type TEXT NOT NULL DEFAULT '物料类采购',
    order_date TEXT NOT NULL DEFAULT '',
    close_status TEXT NOT NULL DEFAULT 'normal'
        CHECK (close_status IN ('normal', 'closed')),
    demand_org TEXT NOT NULL DEFAULT '',
    settle_org TEXT NOT NULL DEFAULT '',
    payment_terms TEXT NOT NULL DEFAULT '',
    price_list TEXT NOT NULL DEFAULT '',
    pay_plan_scheme TEXT NOT NULL DEFAULT '',
    pay_by_rate INTEGER NOT NULL DEFAULT 1,
    purchase_dept TEXT NOT NULL DEFAULT '',
    purchase_group TEXT NOT NULL DEFAULT '',
    buyer TEXT NOT NULL DEFAULT '',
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
    reviewer_name TEXT NOT NULL DEFAULT '',
    review_comment TEXT NOT NULL DEFAULT '',
    remark TEXT NOT NULL DEFAULT '',
    trade_json TEXT NOT NULL DEFAULT '{}',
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
    line_type TEXT NOT NULL DEFAULT '物资',
    material_code TEXT NOT NULL DEFAULT '',
    material_name TEXT NOT NULL,
    supplier_material_code TEXT NOT NULL DEFAULT '',
    supplier_material_name TEXT NOT NULL DEFAULT '',
    spec TEXT NOT NULL DEFAULT '',
    aux_property TEXT NOT NULL DEFAULT '',
    material_version TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT '',
    quantity REAL NOT NULL DEFAULT 0,
    unit_price REAL NOT NULL DEFAULT 0,
    amount REAL NOT NULL DEFAULT 0,
    warehouse TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    base_unit TEXT NOT NULL DEFAULT '',
    base_qty REAL NOT NULL DEFAULT 0,
    aux_unit TEXT NOT NULL DEFAULT '',
    aux_qty REAL NOT NULL DEFAULT 0,
    tax_rate TEXT NOT NULL DEFAULT '',
    tax_rate_pct REAL NOT NULL DEFAULT 0,
    delivery_date TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_oa_purchase_order_line_order
    ON oa_purchase_order_line(order_id, sort_order);

CREATE TABLE IF NOT EXISTS oa_purchase_order_delivery (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES oa_purchase_order(id) ON DELETE CASCADE,
    line_index INTEGER NOT NULL DEFAULT 0,
    plan_date TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT '',
    plan_qty REAL NOT NULL DEFAULT 0,
    plan_base_qty REAL NOT NULL DEFAULT 0,
    delivered_qty REAL NOT NULL DEFAULT 0,
    undelivered_qty REAL NOT NULL DEFAULT 0,
    latest_delivery_date TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    place TEXT NOT NULL DEFAULT '',
    remark TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_oa_purchase_order_delivery_order
    ON oa_purchase_order_delivery(order_id, sort_order);

CREATE TABLE IF NOT EXISTS oa_purchase_order_payment (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES oa_purchase_order(id) ON DELETE CASCADE,
    settle_org TEXT NOT NULL DEFAULT '',
    is_prepay INTEGER NOT NULL DEFAULT 0,
    pay_date TEXT NOT NULL DEFAULT '',
    pay_rate REAL NOT NULL DEFAULT 0,
    pay_amount REAL NOT NULL DEFAULT 0,
    remark TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_oa_purchase_order_payment_order
    ON oa_purchase_order_payment(order_id, sort_order);

CREATE TABLE IF NOT EXISTS oa_material (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    material_code TEXT NOT NULL UNIQUE,
    material_name TEXT NOT NULL,
    spec TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'inactive')),
    remark TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_material_status
    ON oa_material(status, material_name);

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
        org_name VARCHAR(150) NOT NULL DEFAULT '',
        bill_type VARCHAR(60) NOT NULL DEFAULT '标准采购订单',
        biz_type VARCHAR(60) NOT NULL DEFAULT '物料类采购',
        order_date VARCHAR(40) NOT NULL DEFAULT '',
        close_status VARCHAR(20) NOT NULL DEFAULT 'normal',
        demand_org VARCHAR(150) NOT NULL DEFAULT '',
        settle_org VARCHAR(150) NOT NULL DEFAULT '',
        payment_terms VARCHAR(150) NOT NULL DEFAULT '',
        price_list VARCHAR(150) NOT NULL DEFAULT '',
        pay_plan_scheme VARCHAR(150) NOT NULL DEFAULT '',
        pay_by_rate TINYINT NOT NULL DEFAULT 1,
        purchase_dept VARCHAR(150) NOT NULL DEFAULT '',
        purchase_group VARCHAR(150) NOT NULL DEFAULT '',
        buyer VARCHAR(150) NOT NULL DEFAULT '',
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
        reviewer_name VARCHAR(150) NOT NULL DEFAULT '',
        review_comment TEXT NOT NULL,
        remark TEXT NOT NULL,
        trade_json TEXT NOT NULL,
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
        line_type VARCHAR(40) NOT NULL DEFAULT '物资',
        material_code VARCHAR(100) NOT NULL DEFAULT '',
        material_name VARCHAR(255) NOT NULL,
        supplier_material_code VARCHAR(100) NOT NULL DEFAULT '',
        supplier_material_name VARCHAR(255) NOT NULL DEFAULT '',
        spec VARCHAR(255) NOT NULL DEFAULT '',
        aux_property VARCHAR(255) NOT NULL DEFAULT '',
        material_version VARCHAR(60) NOT NULL DEFAULT '',
        unit VARCHAR(40) NOT NULL DEFAULT '',
        quantity DECIMAL(18, 4) NOT NULL DEFAULT 0,
        unit_price DECIMAL(18, 4) NOT NULL DEFAULT 0,
        amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
        warehouse VARCHAR(100) NOT NULL DEFAULT '',
        location VARCHAR(100) NOT NULL DEFAULT '',
        base_unit VARCHAR(40) NOT NULL DEFAULT '',
        base_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
        aux_unit VARCHAR(40) NOT NULL DEFAULT '',
        aux_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
        tax_rate VARCHAR(40) NOT NULL DEFAULT '',
        tax_rate_pct DECIMAL(18, 4) NOT NULL DEFAULT 0,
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
    CREATE TABLE IF NOT EXISTS oa_purchase_order_delivery (
        id BIGINT NOT NULL AUTO_INCREMENT,
        order_id BIGINT NOT NULL,
        line_index INT NOT NULL DEFAULT 0,
        plan_date VARCHAR(40) NOT NULL DEFAULT '',
        unit VARCHAR(40) NOT NULL DEFAULT '',
        plan_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
        plan_base_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
        delivered_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
        undelivered_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
        latest_delivery_date VARCHAR(40) NOT NULL DEFAULT '',
        address VARCHAR(255) NOT NULL DEFAULT '',
        place VARCHAR(255) NOT NULL DEFAULT '',
        remark TEXT NOT NULL,
        sort_order INT NOT NULL DEFAULT 0,
        PRIMARY KEY (id),
        KEY idx_oa_purchase_order_delivery_order (order_id, sort_order),
        CONSTRAINT fk_oa_purchase_order_delivery_order
            FOREIGN KEY (order_id) REFERENCES oa_purchase_order(id)
            ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS oa_purchase_order_payment (
        id BIGINT NOT NULL AUTO_INCREMENT,
        order_id BIGINT NOT NULL,
        settle_org VARCHAR(150) NOT NULL DEFAULT '',
        is_prepay TINYINT NOT NULL DEFAULT 0,
        pay_date VARCHAR(40) NOT NULL DEFAULT '',
        pay_rate DECIMAL(18, 4) NOT NULL DEFAULT 0,
        pay_amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
        remark TEXT NOT NULL,
        sort_order INT NOT NULL DEFAULT 0,
        PRIMARY KEY (id),
        KEY idx_oa_purchase_order_payment_order (order_id, sort_order),
        CONSTRAINT fk_oa_purchase_order_payment_order
            FOREIGN KEY (order_id) REFERENCES oa_purchase_order(id)
            ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS oa_material (
        id BIGINT NOT NULL AUTO_INCREMENT,
        material_code VARCHAR(100) NOT NULL,
        material_name VARCHAR(255) NOT NULL,
        spec VARCHAR(255) NOT NULL DEFAULT '',
        unit VARCHAR(40) NOT NULL DEFAULT '',
        category VARCHAR(100) NOT NULL DEFAULT '',
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        remark TEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_material_code (material_code),
        KEY idx_oa_material_status (status, material_name)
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


def _table_columns(conn, table: str) -> set[str]:
    if active_backend() == "sqlite":
        rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
        return {str(row["name"]) for row in rows}
    rows = conn.execute(
        """
        SELECT COLUMN_NAME AS name
          FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
        """,
        (table,),
    ).fetchall()
    return {str(row["name"]) for row in rows}


# CREATE TABLE IF NOT EXISTS 不会给已存在的表补列，历史库靠这里幂等补齐。
_ADDED_COLUMNS: dict[str, tuple[tuple[str, str, str], ...]] = {
    "oa_purchase_order": (
        ("org_name", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("bill_type", "TEXT NOT NULL DEFAULT '标准采购订单'", "VARCHAR(60) NOT NULL DEFAULT '标准采购订单'"),
        ("biz_type", "TEXT NOT NULL DEFAULT '物料类采购'", "VARCHAR(60) NOT NULL DEFAULT '物料类采购'"),
        ("order_date", "TEXT NOT NULL DEFAULT ''", "VARCHAR(40) NOT NULL DEFAULT ''"),
        ("close_status", "TEXT NOT NULL DEFAULT 'normal'", "VARCHAR(20) NOT NULL DEFAULT 'normal'"),
        ("demand_org", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("settle_org", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("payment_terms", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("price_list", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("pay_plan_scheme", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("pay_by_rate", "INTEGER NOT NULL DEFAULT 1", "TINYINT NOT NULL DEFAULT 1"),
        ("purchase_dept", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("purchase_group", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("buyer", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("reviewer_name", "TEXT NOT NULL DEFAULT ''", "VARCHAR(150) NOT NULL DEFAULT ''"),
        ("review_comment", "TEXT NOT NULL DEFAULT ''", "TEXT NOT NULL"),
        ("trade_json", "TEXT NOT NULL DEFAULT '{}'", "TEXT NOT NULL"),
    ),
    "oa_purchase_order_line": (
        ("line_type", "TEXT NOT NULL DEFAULT '物资'", "VARCHAR(40) NOT NULL DEFAULT '物资'"),
        ("material_code", "TEXT NOT NULL DEFAULT ''", "VARCHAR(100) NOT NULL DEFAULT ''"),
        ("supplier_material_code", "TEXT NOT NULL DEFAULT ''", "VARCHAR(100) NOT NULL DEFAULT ''"),
        ("supplier_material_name", "TEXT NOT NULL DEFAULT ''", "VARCHAR(255) NOT NULL DEFAULT ''"),
        ("aux_property", "TEXT NOT NULL DEFAULT ''", "VARCHAR(255) NOT NULL DEFAULT ''"),
        ("material_version", "TEXT NOT NULL DEFAULT ''", "VARCHAR(60) NOT NULL DEFAULT ''"),
        ("warehouse", "TEXT NOT NULL DEFAULT ''", "VARCHAR(100) NOT NULL DEFAULT ''"),
        ("location", "TEXT NOT NULL DEFAULT ''", "VARCHAR(100) NOT NULL DEFAULT ''"),
        ("base_unit", "TEXT NOT NULL DEFAULT ''", "VARCHAR(40) NOT NULL DEFAULT ''"),
        ("base_qty", "REAL NOT NULL DEFAULT 0", "DECIMAL(18, 4) NOT NULL DEFAULT 0"),
        ("aux_unit", "TEXT NOT NULL DEFAULT ''", "VARCHAR(40) NOT NULL DEFAULT ''"),
        ("aux_qty", "REAL NOT NULL DEFAULT 0", "DECIMAL(18, 4) NOT NULL DEFAULT 0"),
        ("tax_rate", "TEXT NOT NULL DEFAULT ''", "VARCHAR(40) NOT NULL DEFAULT ''"),
        ("tax_rate_pct", "REAL NOT NULL DEFAULT 0", "DECIMAL(18, 4) NOT NULL DEFAULT 0"),
    ),
}


def _ensure_added_columns(conn) -> None:
    sqlite = active_backend() == "sqlite"
    for table, columns in _ADDED_COLUMNS.items():
        existing = _table_columns(conn, table)
        for name, sqlite_ddl, mysql_ddl in columns:
            if name in existing:
                continue
            ddl = sqlite_ddl if sqlite else mysql_ddl
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")


def ensure_tables() -> None:
    with db_cursor(commit=True) as conn:
        if active_backend() == "sqlite":
            conn.executescript(SQLITE_SCHEMA)
        else:
            for statement in MYSQL_SCHEMA:
                conn.execute(statement)
        _ensure_added_columns(conn)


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
    for key in (
        "budget_amount",
        "total_amount",
        "quantity",
        "unit_price",
        "amount",
        "base_qty",
        "aux_qty",
        "tax_rate_pct",
        "plan_qty",
        "plan_base_qty",
        "delivered_qty",
        "undelivered_qty",
        "pay_rate",
        "pay_amount",
    ):
        if key in data:
            data[key] = _to_float(data[key])
    for key in ("is_prepay", "pay_by_rate"):
        if key in data:
            data[key] = 1 if int(data[key] or 0) else 0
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


def _order_deliveries(conn, order_id: int) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM oa_purchase_order_delivery WHERE order_id = ? ORDER BY sort_order, id",
        (order_id,),
    ).fetchall()
    return _rows(rows)


def _order_payments(conn, order_id: int) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM oa_purchase_order_payment WHERE order_id = ? ORDER BY sort_order, id",
        (order_id,),
    ).fetchall()
    return _rows(rows)


def _order_with_lines(conn, row) -> dict[str, Any] | None:
    data = _row(row)
    if not data:
        return None
    order_id = int(data["id"])
    data["lines"] = _order_lines(conn, order_id)
    data["deliveries"] = _order_deliveries(conn, order_id)
    data["payments"] = _order_payments(conn, order_id)
    try:
        trade = json.loads(data.pop("trade_json", "") or "{}")
    except (TypeError, ValueError):
        trade = {}
    data["trade"] = trade if isinstance(trade, dict) else {}
    return data


def list_orders(
    user_id: int | None = None,
    status: str = "",
    query: str = "",
    all_scope: bool = False,
    org: str = "",
    close_status: str = "",
    date_from: str = "",
    date_to: str = "",
) -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if user_id is not None and not all_scope:
        clauses.append("creator_id = ?")
        params.append(user_id)
    if status:
        clauses.append("status = ?")
        params.append(status)
    if org.strip():
        clauses.append("org_name = ?")
        params.append(org.strip())
    if close_status:
        clauses.append("close_status = ?")
        params.append(close_status)
    if date_from.strip():
        clauses.append("order_date >= ?")
        params.append(date_from.strip())
    if date_to.strip():
        clauses.append("order_date <= ?")
        params.append(date_to.strip())
    if query.strip():
        like = f"%{query.strip()}%"
        clauses.append(
            "(po_no LIKE ? OR supplier_name LIKE ? OR contract_no LIKE ? OR EXISTS ("
            "SELECT 1 FROM oa_purchase_order_line l "
            "WHERE l.order_id = oa_purchase_order.id "
            "AND (l.material_code LIKE ? OR l.material_name LIKE ?)))"
        )
        params.extend([like, like, like, like, like])
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_purchase_order {where} "
            "ORDER BY COALESCE(NULLIF(order_date, ''), created_at) DESC, id DESC",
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


def _text(value: Any) -> str:
    if isinstance(value, bool):
        return "是" if value else ""
    return str(value or "").strip()


def _normalize_lines(lines: list[dict[str, Any]]) -> list[dict[str, Any]]:
    normalized = []
    for index, line in enumerate(lines or []):
        quantity = round(float(line.get("quantity") or 0), 4)
        unit_price = round(float(line.get("unit_price") or 0), 4)
        normalized.append(
            {
                "line_type": _text(line.get("line_type")) or "物资",
                "material_code": _text(line.get("material_code")),
                "material_name": _text(line.get("material_name")),
                "supplier_material_code": _text(line.get("supplier_material_code")),
                "supplier_material_name": _text(line.get("supplier_material_name")),
                "spec": _text(line.get("spec")),
                "aux_property": _text(line.get("aux_property")),
                "material_version": _text(line.get("material_version")),
                "unit": _text(line.get("unit")),
                "quantity": quantity,
                "unit_price": unit_price,
                "amount": round(quantity * unit_price, 2),
                "warehouse": _text(line.get("warehouse")),
                "location": _text(line.get("location")),
                "base_unit": _text(line.get("base_unit")),
                "base_qty": round(float(line.get("base_qty") or 0), 4),
                "aux_unit": _text(line.get("aux_unit")),
                "aux_qty": round(float(line.get("aux_qty") or 0), 4),
                "tax_rate": _text(line.get("tax_rate")),
                "tax_rate_pct": round(float(line.get("tax_rate_pct") or 0), 4),
                "delivery_date": _text(line.get("delivery_date")),
                "sort_order": index,
            }
        )
    return normalized


def _normalize_deliveries(
    deliveries: list[dict[str, Any]],
    line_count: int,
) -> list[dict[str, Any]]:
    if not line_count:
        return []
    normalized = []
    for index, item in enumerate(deliveries or []):
        line_index = int(item.get("line_index") or 0)
        if line_index < 0 or line_index >= line_count:
            line_index = 0
        plan_qty = round(float(item.get("plan_qty") or 0), 4)
        delivered_qty = round(float(item.get("delivered_qty") or 0), 4)
        undelivered = item.get("undelivered_qty")
        undelivered_qty = (
            round(float(undelivered), 4)
            if undelivered not in (None, "")
            else round(plan_qty - delivered_qty, 4)
        )
        normalized.append(
            {
                "line_index": line_index,
                "plan_date": _text(item.get("plan_date")),
                "unit": _text(item.get("unit")),
                "plan_qty": plan_qty,
                "plan_base_qty": round(float(item.get("plan_base_qty") or 0), 4),
                "delivered_qty": delivered_qty,
                "undelivered_qty": undelivered_qty,
                "latest_delivery_date": _text(item.get("latest_delivery_date")),
                "address": _text(item.get("address")),
                "place": _text(item.get("place")),
                "remark": _text(item.get("remark")),
                "sort_order": index,
            }
        )
    return normalized


def _pay_by_rate_value(value: Any) -> int:
    if value is None or value == "":
        return 1
    return 1 if value in (True, 1, "1", "是") else 0


def _normalize_payments(
    payments: list[dict[str, Any]],
    total_amount: float,
    pay_by_rate: bool,
) -> list[dict[str, Any]]:
    normalized = []
    for index, item in enumerate(payments or []):
        pay_rate = round(float(item.get("pay_rate") or 0), 4)
        if pay_by_rate:
            pay_amount = round(total_amount * pay_rate / 100, 2)
        else:
            pay_amount = round(float(item.get("pay_amount") or 0), 2)
        normalized.append(
            {
                "settle_org": _text(item.get("settle_org")),
                "is_prepay": 1 if item.get("is_prepay") in (True, 1, "1", "是") else 0,
                "pay_date": _text(item.get("pay_date")),
                "pay_rate": pay_rate,
                "pay_amount": pay_amount,
                "remark": _text(item.get("remark")),
                "sort_order": index,
            }
        )
    return normalized


def _normalize_trade(value: Any) -> dict[str, str]:
    if not isinstance(value, dict):
        return {}
    trade = {}
    for key in TRADE_KEYS:
        text = _text(value.get(key))
        if text:
            trade[key] = text
    return trade


def _header_values(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "org_name": _text(payload.get("org_name")),
        "bill_type": _text(payload.get("bill_type")) or "标准采购订单",
        "biz_type": _text(payload.get("biz_type")) or "物料类采购",
        "order_date": _text(payload.get("order_date")) or date.today().isoformat(),
        "demand_org": _text(payload.get("demand_org")),
        "settle_org": _text(payload.get("settle_org")),
        "payment_terms": _text(payload.get("payment_terms")),
        "price_list": _text(payload.get("price_list")),
        "pay_plan_scheme": _text(payload.get("pay_plan_scheme")),
        "pay_by_rate": _pay_by_rate_value(payload.get("pay_by_rate")),
        "purchase_dept": _text(payload.get("purchase_dept")),
        "purchase_group": _text(payload.get("purchase_group")),
        "buyer": _text(payload.get("buyer")),
        "supplier_name": _text(payload.get("supplier_name")),
        "supplier_code": _text(payload.get("supplier_code")),
        "contract_no": _text(payload.get("contract_no")),
        "delivery_date": _text(payload.get("delivery_date")),
        "remark": _text(payload.get("remark")),
    }


def create_order(payload: dict[str, Any], user: dict) -> dict[str, Any]:
    now = utcnow()
    lines = _normalize_lines(payload.get("lines") or [])
    deliveries = _normalize_deliveries(payload.get("deliveries") or [], len(lines))
    total = round(sum(item["amount"] for item in lines), 2)
    header = _header_values(payload)
    payments = _normalize_payments(
        payload.get("payments") or [], total, bool(header["pay_by_rate"])
    )
    trade_json = json.dumps(_normalize_trade(payload.get("trade")), ensure_ascii=False)
    with db_cursor(commit=True) as conn:
        po_no = _next_no(conn, "oa_purchase_order", "po_no", _prefix("PO"))
        cursor = conn.execute(
            """
            INSERT INTO oa_purchase_order(
                po_no, org_name, bill_type, biz_type, order_date, demand_org,
                settle_org, payment_terms, price_list, pay_plan_scheme, pay_by_rate,
                purchase_dept, purchase_group, buyer, supplier_name, supplier_code,
                contract_no, total_amount, delivery_date, status, sync_status,
                creator_id, creator_name, remark, trade_json, created_at, updated_at
            ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                'draft', 'not_connected', ?, ?, ?, ?, ?, ?
            )
            """,
            (
                po_no,
                header["org_name"],
                header["bill_type"],
                header["biz_type"],
                header["order_date"],
                header["demand_org"],
                header["settle_org"],
                header["payment_terms"],
                header["price_list"],
                header["pay_plan_scheme"],
                header["pay_by_rate"],
                header["purchase_dept"],
                header["purchase_group"],
                header["buyer"],
                header["supplier_name"],
                header["supplier_code"],
                header["contract_no"],
                total,
                header["delivery_date"],
                user["id"],
                user.get("display_name") or user.get("username") or "",
                header["remark"],
                trade_json,
                now,
                now,
            ),
        )
        order_id = int(cursor.lastrowid)
        _replace_lines(conn, order_id, lines)
        _replace_deliveries(conn, order_id, deliveries)
        _replace_payments(conn, order_id, payments)
    return get_order(order_id) or {}


def _replace_lines(conn, order_id: int, lines: list[dict[str, Any]]) -> None:
    conn.execute("DELETE FROM oa_purchase_order_line WHERE order_id = ?", (order_id,))
    for line in lines:
        conn.execute(
            """
            INSERT INTO oa_purchase_order_line(
                order_id, line_type, material_code, material_name,
                supplier_material_code, supplier_material_name, spec, aux_property,
                material_version, unit, quantity, unit_price, amount,
                warehouse, location, base_unit, base_qty, aux_unit, aux_qty,
                tax_rate, tax_rate_pct, delivery_date, sort_order
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                order_id,
                line["line_type"],
                line["material_code"],
                line["material_name"],
                line["supplier_material_code"],
                line["supplier_material_name"],
                line["spec"],
                line["aux_property"],
                line["material_version"],
                line["unit"],
                line["quantity"],
                line["unit_price"],
                line["amount"],
                line["warehouse"],
                line["location"],
                line["base_unit"],
                line["base_qty"],
                line["aux_unit"],
                line["aux_qty"],
                line["tax_rate"],
                line["tax_rate_pct"],
                line["delivery_date"],
                line["sort_order"],
            ),
        )


def _replace_deliveries(
    conn,
    order_id: int,
    deliveries: list[dict[str, Any]],
) -> None:
    conn.execute(
        "DELETE FROM oa_purchase_order_delivery WHERE order_id = ?",
        (order_id,),
    )
    for item in deliveries:
        conn.execute(
            """
            INSERT INTO oa_purchase_order_delivery(
                order_id, line_index, plan_date, unit, plan_qty, plan_base_qty,
                delivered_qty, undelivered_qty, latest_delivery_date, address,
                place, remark, sort_order
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                order_id,
                item["line_index"],
                item["plan_date"],
                item["unit"],
                item["plan_qty"],
                item["plan_base_qty"],
                item["delivered_qty"],
                item["undelivered_qty"],
                item["latest_delivery_date"],
                item["address"],
                item["place"],
                item["remark"],
                item["sort_order"],
            ),
        )


def _replace_payments(
    conn,
    order_id: int,
    payments: list[dict[str, Any]],
) -> None:
    conn.execute(
        "DELETE FROM oa_purchase_order_payment WHERE order_id = ?",
        (order_id,),
    )
    for item in payments:
        conn.execute(
            """
            INSERT INTO oa_purchase_order_payment(
                order_id, settle_org, is_prepay, pay_date, pay_rate,
                pay_amount, remark, sort_order
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                order_id,
                item["settle_org"],
                item["is_prepay"],
                item["pay_date"],
                item["pay_rate"],
                item["pay_amount"],
                item["remark"],
                item["sort_order"],
            ),
        )


def update_order(order_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    lines = _normalize_lines(payload.get("lines") or [])
    deliveries = _normalize_deliveries(payload.get("deliveries") or [], len(lines))
    total = round(sum(item["amount"] for item in lines), 2)
    header = _header_values(payload)
    payments = _normalize_payments(
        payload.get("payments") or [], total, bool(header["pay_by_rate"])
    )
    trade_json = json.dumps(_normalize_trade(payload.get("trade")), ensure_ascii=False)
    with db_cursor(commit=True) as conn:
        row = conn.execute(
            "SELECT status FROM oa_purchase_order WHERE id = ?",
            (order_id,),
        ).fetchone()
        if not row:
            return None
        if str(row["status"]) not in {"draft", "rejected"}:
            return get_order(order_id)
        conn.execute(
            """
            UPDATE oa_purchase_order
               SET org_name = ?, bill_type = ?, biz_type = ?, order_date = ?,
                   demand_org = ?, settle_org = ?, payment_terms = ?, price_list = ?,
                   pay_plan_scheme = ?, pay_by_rate = ?,
                   purchase_dept = ?, purchase_group = ?, buyer = ?,
                   supplier_name = ?, supplier_code = ?, contract_no = ?,
                   total_amount = ?, delivery_date = ?, remark = ?, trade_json = ?,
                   updated_at = ?
             WHERE id = ?
            """,
            (
                header["org_name"],
                header["bill_type"],
                header["biz_type"],
                header["order_date"],
                header["demand_org"],
                header["settle_org"],
                header["payment_terms"],
                header["price_list"],
                header["pay_plan_scheme"],
                header["pay_by_rate"],
                header["purchase_dept"],
                header["purchase_group"],
                header["buyer"],
                header["supplier_name"],
                header["supplier_code"],
                header["contract_no"],
                total,
                header["delivery_date"],
                header["remark"],
                trade_json,
                utcnow(),
                order_id,
            ),
        )
        _replace_lines(conn, order_id, lines)
        _replace_deliveries(conn, order_id, deliveries)
        _replace_payments(conn, order_id, payments)
    return get_order(order_id)


def delete_order(order_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        conn.execute(
            "DELETE FROM oa_purchase_order_payment WHERE order_id = ?",
            (order_id,),
        )
        conn.execute(
            "DELETE FROM oa_purchase_order_delivery WHERE order_id = ?",
            (order_id,),
        )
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
                       reviewer_name = '', review_comment = '', reviewed_at = NULL
                 WHERE id = ? AND status IN ('draft', 'rejected')
                """,
                (now, now, order_id),
            )
        elif status in {"approved", "rejected"}:
            conn.execute(
                """
                UPDATE oa_purchase_order
                   SET status = ?, reviewer_name = ?, review_comment = ?,
                       reviewed_at = ?, updated_at = ?
                 WHERE id = ? AND status = 'pending'
                """,
                (status, reviewer_name, comment, now, now, order_id),
            )
        else:
            conn.execute(
                "UPDATE oa_purchase_order SET status = ?, updated_at = ? WHERE id = ?",
                (status, now, order_id),
            )
    return get_order(order_id)


def set_order_close_status(
    order_id: int,
    close_status: str,
) -> dict[str, Any] | None:
    with db_cursor(commit=True) as conn:
        conn.execute(
            "UPDATE oa_purchase_order SET close_status = ?, updated_at = ? WHERE id = ?",
            (close_status, utcnow(), order_id),
        )
    return get_order(order_id)


def list_materials(
    query: str = "",
    status: str = "",
) -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if status:
        clauses.append("status = ?")
        params.append(status)
    if query.strip():
        like = f"%{query.strip()}%"
        clauses.append("(material_code LIKE ? OR material_name LIKE ? OR spec LIKE ?)")
        params.extend([like, like, like])
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_material {where} ORDER BY material_code",
            params,
        ).fetchall()
    return _rows(rows)


def get_material(material_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _row(
            conn.execute(
                "SELECT * FROM oa_material WHERE id = ?",
                (material_id,),
            ).fetchone()
        )


def find_material_by_code(material_code: str) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _row(
            conn.execute(
                "SELECT * FROM oa_material WHERE material_code = ?",
                (material_code,),
            ).fetchone()
        )


def create_material(payload: dict[str, Any]) -> dict[str, Any]:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            """
            INSERT INTO oa_material(
                material_code, material_name, spec, unit, category, status,
                remark, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                _text(payload.get("material_code")),
                _text(payload.get("material_name")),
                _text(payload.get("spec")),
                _text(payload.get("unit")),
                _text(payload.get("category")),
                _text(payload.get("status")) or "active",
                _text(payload.get("remark")),
                now,
                now,
            ),
        )
        material_id = int(cursor.lastrowid)
    return get_material(material_id) or {}


def update_material(material_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE oa_material
               SET material_code = ?, material_name = ?, spec = ?, unit = ?,
                   category = ?, status = ?, remark = ?, updated_at = ?
             WHERE id = ?
            """,
            (
                _text(payload.get("material_code")),
                _text(payload.get("material_name")),
                _text(payload.get("spec")),
                _text(payload.get("unit")),
                _text(payload.get("category")),
                _text(payload.get("status")) or "active",
                _text(payload.get("remark")),
                utcnow(),
                material_id,
            ),
        )
    return get_material(material_id)


def delete_material(material_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        result = conn.execute("DELETE FROM oa_material WHERE id = ?", (material_id,))
        return bool(result.rowcount)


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
            "SELECT SUBSTR(COALESCE(NULLIF(order_date, ''), created_at), 1, 7) AS month, "
            "COUNT(*) AS total, "
            f"COALESCE(SUM(total_amount), 0) AS amount "
            f"FROM oa_purchase_order{order_clause} "
            "GROUP BY SUBSTR(COALESCE(NULLIF(order_date, ''), created_at), 1, 7) "
            "ORDER BY month DESC LIMIT 12",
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
