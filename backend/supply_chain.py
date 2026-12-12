from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from .db import active_backend, db_cursor, utcnow


SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS oa_supplier_profile (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_code TEXT NOT NULL UNIQUE,
    supplier_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    level TEXT NOT NULL DEFAULT 'B',
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'paused', 'exited')),
    contact_name TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    qualification_expiry TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_supplier_profile_status
    ON oa_supplier_profile(status, supplier_name);

CREATE TABLE IF NOT EXISTS oa_delivery_monitor (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    po_no TEXT NOT NULL,
    supplier_name TEXT NOT NULL,
    material_name TEXT NOT NULL DEFAULT '',
    quantity REAL NOT NULL DEFAULT 0,
    delivered_qty REAL NOT NULL DEFAULT 0,
    promised_date TEXT NOT NULL DEFAULT '',
    actual_date TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'on_track'
        CHECK (status IN ('on_track', 'delayed', 'completed')),
    risk_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_delivery_monitor_status
    ON oa_delivery_monitor(status, promised_date);

CREATE TABLE IF NOT EXISTS oa_quality_record (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_no TEXT NOT NULL,
    supplier_name TEXT NOT NULL,
    material_name TEXT NOT NULL DEFAULT '',
    inspection_type TEXT NOT NULL DEFAULT '来料检验',
    result TEXT NOT NULL DEFAULT 'pass'
        CHECK (result IN ('pass', 'fail', 'conditional')),
    defect_rate REAL NOT NULL DEFAULT 0,
    inspected_at TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_quality_record_result
    ON oa_quality_record(result, inspected_at);

CREATE TABLE IF NOT EXISTS oa_supply_exception (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exception_no TEXT NOT NULL UNIQUE,
    exception_type TEXT NOT NULL DEFAULT 'delivery'
        CHECK (exception_type IN ('delivery', 'quality', 'other')),
    title TEXT NOT NULL,
    supplier_name TEXT NOT NULL DEFAULT '',
    severity TEXT NOT NULL DEFAULT 'medium'
        CHECK (severity IN ('low', 'medium', 'high')),
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'processing', 'closed')),
    owner TEXT NOT NULL DEFAULT '',
    due_date TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_supply_exception_status
    ON oa_supply_exception(status, severity);

CREATE TABLE IF NOT EXISTS oa_supplier_scorecard (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_name TEXT NOT NULL,
    period TEXT NOT NULL,
    otif REAL NOT NULL DEFAULT 0,
    pass_rate REAL NOT NULL DEFAULT 0,
    response_rate REAL NOT NULL DEFAULT 0,
    score REAL NOT NULL DEFAULT 0,
    level TEXT NOT NULL DEFAULT 'B',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_supplier_scorecard_period
    ON oa_supplier_scorecard(period, supplier_name);
"""


MYSQL_SCHEMA: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS oa_supplier_profile (
        id BIGINT NOT NULL AUTO_INCREMENT,
        supplier_code VARCHAR(100) NOT NULL,
        supplier_name VARCHAR(255) NOT NULL,
        category VARCHAR(100) NOT NULL DEFAULT '',
        level VARCHAR(10) NOT NULL DEFAULT 'B',
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        contact_name VARCHAR(120) NOT NULL DEFAULT '',
        contact_phone VARCHAR(60) NOT NULL DEFAULT '',
        qualification_expiry VARCHAR(40) NOT NULL DEFAULT '',
        note TEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_supplier_profile_code (supplier_code),
        KEY idx_oa_supplier_profile_status (status, supplier_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS oa_delivery_monitor (
        id BIGINT NOT NULL AUTO_INCREMENT,
        po_no VARCHAR(60) NOT NULL,
        supplier_name VARCHAR(255) NOT NULL,
        material_name VARCHAR(255) NOT NULL DEFAULT '',
        quantity DECIMAL(18, 4) NOT NULL DEFAULT 0,
        delivered_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
        promised_date VARCHAR(40) NOT NULL DEFAULT '',
        actual_date VARCHAR(40) NOT NULL DEFAULT '',
        status VARCHAR(20) NOT NULL DEFAULT 'on_track',
        risk_note TEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        KEY idx_oa_delivery_monitor_status (status, promised_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS oa_quality_record (
        id BIGINT NOT NULL AUTO_INCREMENT,
        batch_no VARCHAR(100) NOT NULL,
        supplier_name VARCHAR(255) NOT NULL,
        material_name VARCHAR(255) NOT NULL DEFAULT '',
        inspection_type VARCHAR(60) NOT NULL DEFAULT '来料检验',
        result VARCHAR(20) NOT NULL DEFAULT 'pass',
        defect_rate DECIMAL(8, 4) NOT NULL DEFAULT 0,
        inspected_at VARCHAR(40) NOT NULL DEFAULT '',
        note TEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        KEY idx_oa_quality_record_result (result, inspected_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS oa_supply_exception (
        id BIGINT NOT NULL AUTO_INCREMENT,
        exception_no VARCHAR(60) NOT NULL,
        exception_type VARCHAR(20) NOT NULL DEFAULT 'delivery',
        title VARCHAR(255) NOT NULL,
        supplier_name VARCHAR(255) NOT NULL DEFAULT '',
        severity VARCHAR(20) NOT NULL DEFAULT 'medium',
        status VARCHAR(20) NOT NULL DEFAULT 'open',
        owner VARCHAR(150) NOT NULL DEFAULT '',
        due_date VARCHAR(40) NOT NULL DEFAULT '',
        description TEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_supply_exception_no (exception_no),
        KEY idx_oa_supply_exception_status (status, severity)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """,
    """
    CREATE TABLE IF NOT EXISTS oa_supplier_scorecard (
        id BIGINT NOT NULL AUTO_INCREMENT,
        supplier_name VARCHAR(255) NOT NULL,
        period VARCHAR(20) NOT NULL,
        otif DECIMAL(8, 2) NOT NULL DEFAULT 0,
        pass_rate DECIMAL(8, 2) NOT NULL DEFAULT 0,
        response_rate DECIMAL(8, 2) NOT NULL DEFAULT 0,
        score DECIMAL(8, 2) NOT NULL DEFAULT 0,
        level VARCHAR(10) NOT NULL DEFAULT 'B',
        note TEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        KEY idx_oa_supplier_scorecard_period (period, supplier_name)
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
    for key in ("quantity", "delivered_qty", "defect_rate", "otif", "pass_rate", "response_rate", "score"):
        if key in data:
            data[key] = _to_float(data[key])
    return data


def _rows(rows) -> list[dict[str, Any]]:
    return [item for item in (_row(row) for row in rows) if item]


def _exception_no(conn) -> str:
    prefix = f"EX-{date.today().strftime('%Y%m%d')}-"
    row = conn.execute(
        "SELECT exception_no FROM oa_supply_exception WHERE exception_no LIKE ? "
        "ORDER BY id DESC LIMIT 1",
        (f"{prefix}%",),
    ).fetchone()
    sequence = 1
    if row:
        value = str(row["exception_no"] if not isinstance(row, dict) else row.get("exception_no") or "")
        tail = value.rsplit("-", 1)[-1]
        if tail.isdigit():
            sequence = int(tail) + 1
    return f"{prefix}{sequence:04d}"


def list_suppliers(query: str = "", status: str = "") -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if query.strip():
        clauses.append("(supplier_name LIKE ? OR supplier_code LIKE ? OR category LIKE ?)")
        like = f"%{query.strip()}%"
        params.extend([like, like, like])
    if status:
        clauses.append("status = ?")
        params.append(status)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_supplier_profile {where} ORDER BY supplier_name",
            params,
        ).fetchall()
    return _rows(rows)


def get_supplier(supplier_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _row(
            conn.execute(
                "SELECT * FROM oa_supplier_profile WHERE id = ?",
                (supplier_id,),
            ).fetchone()
        )


def create_supplier(payload: dict[str, Any]) -> dict[str, Any]:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            """
            INSERT INTO oa_supplier_profile(
                supplier_code, supplier_name, category, level, status,
                contact_name, contact_phone, qualification_expiry, note,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload["supplier_code"].strip(),
                payload["supplier_name"].strip(),
                payload.get("category") or "",
                payload.get("level") or "B",
                payload.get("status") or "active",
                payload.get("contact_name") or "",
                payload.get("contact_phone") or "",
                payload.get("qualification_expiry") or "",
                payload.get("note") or "",
                now,
                now,
            ),
        )
        supplier_id = int(cursor.lastrowid)
    return get_supplier(supplier_id) or {}


def update_supplier(supplier_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE oa_supplier_profile
               SET supplier_code = ?, supplier_name = ?, category = ?, level = ?,
                   status = ?, contact_name = ?, contact_phone = ?,
                   qualification_expiry = ?, note = ?, updated_at = ?
             WHERE id = ?
            """,
            (
                payload["supplier_code"].strip(),
                payload["supplier_name"].strip(),
                payload.get("category") or "",
                payload.get("level") or "B",
                payload.get("status") or "active",
                payload.get("contact_name") or "",
                payload.get("contact_phone") or "",
                payload.get("qualification_expiry") or "",
                payload.get("note") or "",
                utcnow(),
                supplier_id,
            ),
        )
    return get_supplier(supplier_id)


def delete_supplier(supplier_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        result = conn.execute(
            "DELETE FROM oa_supplier_profile WHERE id = ?",
            (supplier_id,),
        )
        return bool(result.rowcount)


def list_deliveries(query: str = "", status: str = "") -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if query.strip():
        clauses.append("(po_no LIKE ? OR supplier_name LIKE ? OR material_name LIKE ?)")
        like = f"%{query.strip()}%"
        params.extend([like, like, like])
    if status:
        clauses.append("status = ?")
        params.append(status)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_delivery_monitor {where} ORDER BY promised_date DESC, id DESC",
            params,
        ).fetchall()
    return _rows(rows)


def get_delivery(delivery_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _row(
            conn.execute(
                "SELECT * FROM oa_delivery_monitor WHERE id = ?",
                (delivery_id,),
            ).fetchone()
        )


def create_delivery(payload: dict[str, Any]) -> dict[str, Any]:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            """
            INSERT INTO oa_delivery_monitor(
                po_no, supplier_name, material_name, quantity, delivered_qty,
                promised_date, actual_date, status, risk_note, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload["po_no"].strip(),
                payload["supplier_name"].strip(),
                payload.get("material_name") or "",
                round(float(payload.get("quantity") or 0), 4),
                round(float(payload.get("delivered_qty") or 0), 4),
                payload.get("promised_date") or "",
                payload.get("actual_date") or "",
                payload.get("status") or "on_track",
                payload.get("risk_note") or "",
                now,
                now,
            ),
        )
        delivery_id = int(cursor.lastrowid)
    return get_delivery(delivery_id) or {}


def update_delivery(delivery_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE oa_delivery_monitor
               SET po_no = ?, supplier_name = ?, material_name = ?, quantity = ?,
                   delivered_qty = ?, promised_date = ?, actual_date = ?,
                   status = ?, risk_note = ?, updated_at = ?
             WHERE id = ?
            """,
            (
                payload["po_no"].strip(),
                payload["supplier_name"].strip(),
                payload.get("material_name") or "",
                round(float(payload.get("quantity") or 0), 4),
                round(float(payload.get("delivered_qty") or 0), 4),
                payload.get("promised_date") or "",
                payload.get("actual_date") or "",
                payload.get("status") or "on_track",
                payload.get("risk_note") or "",
                utcnow(),
                delivery_id,
            ),
        )
    return get_delivery(delivery_id)


def delete_delivery(delivery_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        result = conn.execute(
            "DELETE FROM oa_delivery_monitor WHERE id = ?",
            (delivery_id,),
        )
        return bool(result.rowcount)


def list_quality(query: str = "", result: str = "") -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if query.strip():
        clauses.append("(batch_no LIKE ? OR supplier_name LIKE ? OR material_name LIKE ?)")
        like = f"%{query.strip()}%"
        params.extend([like, like, like])
    if result:
        clauses.append("result = ?")
        params.append(result)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_quality_record {where} ORDER BY inspected_at DESC, id DESC",
            params,
        ).fetchall()
    return _rows(rows)


def get_quality(record_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _row(
            conn.execute(
                "SELECT * FROM oa_quality_record WHERE id = ?",
                (record_id,),
            ).fetchone()
        )


def create_quality(payload: dict[str, Any]) -> dict[str, Any]:
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            """
            INSERT INTO oa_quality_record(
                batch_no, supplier_name, material_name, inspection_type,
                result, defect_rate, inspected_at, note, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload["batch_no"].strip(),
                payload["supplier_name"].strip(),
                payload.get("material_name") or "",
                payload.get("inspection_type") or "来料检验",
                payload.get("result") or "pass",
                round(float(payload.get("defect_rate") or 0), 4),
                payload.get("inspected_at") or "",
                payload.get("note") or "",
                utcnow(),
            ),
        )
        record_id = int(cursor.lastrowid)
    return get_quality(record_id) or {}


def update_quality(record_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE oa_quality_record
               SET batch_no = ?, supplier_name = ?, material_name = ?,
                   inspection_type = ?, result = ?, defect_rate = ?,
                   inspected_at = ?, note = ?
             WHERE id = ?
            """,
            (
                payload["batch_no"].strip(),
                payload["supplier_name"].strip(),
                payload.get("material_name") or "",
                payload.get("inspection_type") or "来料检验",
                payload.get("result") or "pass",
                round(float(payload.get("defect_rate") or 0), 4),
                payload.get("inspected_at") or "",
                payload.get("note") or "",
                record_id,
            ),
        )
    return get_quality(record_id)


def delete_quality(record_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        result = conn.execute(
            "DELETE FROM oa_quality_record WHERE id = ?",
            (record_id,),
        )
        return bool(result.rowcount)


def list_exceptions(query: str = "", status: str = "") -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if query.strip():
        clauses.append("(exception_no LIKE ? OR title LIKE ? OR supplier_name LIKE ?)")
        like = f"%{query.strip()}%"
        params.extend([like, like, like])
    if status:
        clauses.append("status = ?")
        params.append(status)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_supply_exception {where} ORDER BY updated_at DESC, id DESC",
            params,
        ).fetchall()
    return _rows(rows)


def get_exception(exception_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _row(
            conn.execute(
                "SELECT * FROM oa_supply_exception WHERE id = ?",
                (exception_id,),
            ).fetchone()
        )


def create_exception(payload: dict[str, Any]) -> dict[str, Any]:
    now = utcnow()
    with db_cursor(commit=True) as conn:
        exception_no = _exception_no(conn)
        cursor = conn.execute(
            """
            INSERT INTO oa_supply_exception(
                exception_no, exception_type, title, supplier_name, severity,
                status, owner, due_date, description, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                exception_no,
                payload.get("exception_type") or "delivery",
                payload["title"].strip(),
                payload.get("supplier_name") or "",
                payload.get("severity") or "medium",
                payload.get("status") or "open",
                payload.get("owner") or "",
                payload.get("due_date") or "",
                payload.get("description") or "",
                now,
                now,
            ),
        )
        exception_id = int(cursor.lastrowid)
    return get_exception(exception_id) or {}


def update_exception(exception_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE oa_supply_exception
               SET exception_type = ?, title = ?, supplier_name = ?, severity = ?,
                   status = ?, owner = ?, due_date = ?, description = ?,
                   updated_at = ?
             WHERE id = ?
            """,
            (
                payload.get("exception_type") or "delivery",
                payload["title"].strip(),
                payload.get("supplier_name") or "",
                payload.get("severity") or "medium",
                payload.get("status") or "open",
                payload.get("owner") or "",
                payload.get("due_date") or "",
                payload.get("description") or "",
                utcnow(),
                exception_id,
            ),
        )
    return get_exception(exception_id)


def delete_exception(exception_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        result = conn.execute(
            "DELETE FROM oa_supply_exception WHERE id = ?",
            (exception_id,),
        )
        return bool(result.rowcount)


def list_scorecards(query: str = "", period: str = "") -> list[dict[str, Any]]:
    clauses = []
    params: list[Any] = []
    if query.strip():
        clauses.append("supplier_name LIKE ?")
        params.append(f"%{query.strip()}%")
    if period:
        clauses.append("period = ?")
        params.append(period)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT * FROM oa_supplier_scorecard {where} ORDER BY period DESC, score DESC",
            params,
        ).fetchall()
    return _rows(rows)


def get_scorecard(scorecard_id: int) -> dict[str, Any] | None:
    with db_cursor() as conn:
        return _row(
            conn.execute(
                "SELECT * FROM oa_supplier_scorecard WHERE id = ?",
                (scorecard_id,),
            ).fetchone()
        )


def _score(payload: dict[str, Any]) -> tuple[float, str]:
    otif = max(0.0, min(100.0, float(payload.get("otif") or 0)))
    pass_rate = max(0.0, min(100.0, float(payload.get("pass_rate") or 0)))
    response_rate = max(0.0, min(100.0, float(payload.get("response_rate") or 0)))
    score = round(otif * 0.4 + pass_rate * 0.4 + response_rate * 0.2, 2)
    if score >= 90:
        level = "A"
    elif score >= 75:
        level = "B"
    elif score >= 60:
        level = "C"
    else:
        level = "D"
    return score, level


def create_scorecard(payload: dict[str, Any]) -> dict[str, Any]:
    now = utcnow()
    score, level = _score(payload)
    with db_cursor(commit=True) as conn:
        cursor = conn.execute(
            """
            INSERT INTO oa_supplier_scorecard(
                supplier_name, period, otif, pass_rate, response_rate,
                score, level, note, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload["supplier_name"].strip(),
                payload["period"].strip(),
                round(float(payload.get("otif") or 0), 2),
                round(float(payload.get("pass_rate") or 0), 2),
                round(float(payload.get("response_rate") or 0), 2),
                score,
                level,
                payload.get("note") or "",
                now,
                now,
            ),
        )
        scorecard_id = int(cursor.lastrowid)
    return get_scorecard(scorecard_id) or {}


def update_scorecard(scorecard_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    score, level = _score(payload)
    with db_cursor(commit=True) as conn:
        conn.execute(
            """
            UPDATE oa_supplier_scorecard
               SET supplier_name = ?, period = ?, otif = ?, pass_rate = ?,
                   response_rate = ?, score = ?, level = ?, note = ?,
                   updated_at = ?
             WHERE id = ?
            """,
            (
                payload["supplier_name"].strip(),
                payload["period"].strip(),
                round(float(payload.get("otif") or 0), 2),
                round(float(payload.get("pass_rate") or 0), 2),
                round(float(payload.get("response_rate") or 0), 2),
                score,
                level,
                payload.get("note") or "",
                utcnow(),
                scorecard_id,
            ),
        )
    return get_scorecard(scorecard_id)


def delete_scorecard(scorecard_id: int) -> bool:
    with db_cursor(commit=True) as conn:
        result = conn.execute(
            "DELETE FROM oa_supplier_scorecard WHERE id = ?",
            (scorecard_id,),
        )
        return bool(result.rowcount)


def overview() -> dict[str, Any]:
    with db_cursor() as conn:
        supplier_rows = conn.execute(
            "SELECT status, COUNT(*) AS total FROM oa_supplier_profile GROUP BY status"
        ).fetchall()
        delivery_rows = conn.execute(
            "SELECT status, COUNT(*) AS total FROM oa_delivery_monitor GROUP BY status"
        ).fetchall()
        quality_rows = conn.execute(
            "SELECT result, COUNT(*) AS total FROM oa_quality_record GROUP BY result"
        ).fetchall()
        exception_rows = conn.execute(
            "SELECT status, COUNT(*) AS total FROM oa_supply_exception GROUP BY status"
        ).fetchall()
        score_rows = conn.execute(
            "SELECT level, COUNT(*) AS total FROM oa_supplier_scorecard "
            "WHERE period = (SELECT MAX(period) FROM oa_supplier_scorecard) GROUP BY level"
        ).fetchall()
    suppliers = {row["status"]: int(row["total"] or 0) for row in supplier_rows}
    deliveries = {row["status"]: int(row["total"] or 0) for row in delivery_rows}
    quality = {row["result"]: int(row["total"] or 0) for row in quality_rows}
    exceptions = {row["status"]: int(row["total"] or 0) for row in exception_rows}
    scores = {row["level"]: int(row["total"] or 0) for row in score_rows}
    total_quality = sum(quality.values())
    pass_count = quality.get("pass", 0) + quality.get("conditional", 0)
    return {
        "supplier_total": sum(suppliers.values()),
        "supplier_active": suppliers.get("active", 0),
        "delivery_total": sum(deliveries.values()),
        "delivery_delayed": deliveries.get("delayed", 0),
        "quality_total": total_quality,
        "quality_pass_rate": round(pass_count / total_quality * 100, 1)
        if total_quality
        else 0,
        "exception_open": exceptions.get("open", 0),
        "exception_processing": exceptions.get("processing", 0),
        "score_a": scores.get("A", 0),
    }
