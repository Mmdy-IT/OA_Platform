from __future__ import annotations

import os
import re
import threading
import time

import pymysql
from pymysql.cursors import DictCursor

from .config import get_database_name, get_database_settings, get_table_name


class PartyDatabaseError(RuntimeError):
    """Raised when the external party directory cannot be queried."""


class PartyConflictError(PartyDatabaseError):
    """Raised when a party with the same name or credit code already exists."""


class PartyNotFoundError(PartyDatabaseError):
    """Raised when a party record does not exist."""


PARTY_COLUMNS = (
    "party_type",
    "party_code",
    "entity_name",
    "unified_social_credit_code",
    "account_name",
    "bank_name",
    "bank_branch_code",
    "tax_number",
    "contact_address",
    "contact_phone",
)

_IDENTIFIER_RE = re.compile(r"^[A-Za-z0-9_]+$")
_CACHE_TTL_SECONDS = float(os.getenv("OA_PARTY_CACHE_SECONDS", "120"))
_CACHE_LOCK = threading.Lock()
_CACHE_ITEMS: list[dict[str, str]] = []
_CACHE_EXPIRES_AT = 0.0
_SCHEMA_READY = False


def _identifier(value: str, label: str) -> str:
    if not _IDENTIFIER_RE.fullmatch(value):
        raise PartyDatabaseError(f"{label}配置不正确")
    return f"`{value}`"


def connection_config() -> dict[str, object]:
    database_settings = get_database_settings()
    return {
        **database_settings,
        "charset": "utf8mb4",
        "cursorclass": DictCursor,
        "connect_timeout": 5,
        "read_timeout": 8,
        "write_timeout": 8,
        "autocommit": True,
    }


def _ensure_schema(cursor, full_table: str) -> None:
    global _SCHEMA_READY
    if _SCHEMA_READY:
        return
    cursor.execute(f"SHOW COLUMNS FROM {full_table}")
    column_rows = list(cursor.fetchall())
    columns = {str(row.get("Field") or "") for row in column_rows}
    if "party_type" not in columns:
        cursor.execute(
            f"ALTER TABLE {full_table} "
            "ADD COLUMN `party_type` VARCHAR(10) NOT NULL DEFAULT '乙方' "
            "COMMENT '主体类型：甲方/乙方' AFTER `entity_name`"
        )
        cursor.execute(f"UPDATE {full_table} SET `party_type` = '甲方'")
        columns.add("party_type")
    if "party_code" not in columns:
        if "party_no" in columns:
            cursor.execute(
                f"ALTER TABLE {full_table} "
                "CHANGE COLUMN `party_no` `party_code` VARCHAR(20) "
                "NOT NULL DEFAULT '' COMMENT '主体编码'"
            )
        elif "contract_code" in columns:
            cursor.execute(
                f"ALTER TABLE {full_table} "
                "CHANGE COLUMN `contract_code` `party_code` VARCHAR(20) "
                "NOT NULL DEFAULT '' COMMENT '主体编码'"
            )
        else:
            cursor.execute(
                f"ALTER TABLE {full_table} "
                "ADD COLUMN `party_code` VARCHAR(20) NOT NULL DEFAULT '' "
                "COMMENT '主体编码' AFTER `party_type`"
            )
        columns.add("party_code")
    else:
        if "party_no" in columns:
            cursor.execute(
                f"UPDATE {full_table} SET `party_code` = `party_no` "
                "WHERE (`party_code` IS NULL OR `party_code` = '') "
                "AND `party_no` <> ''"
            )
        if "contract_code" in columns:
            cursor.execute(
                f"UPDATE {full_table} SET `party_code` = `contract_code` "
                "WHERE (`party_code` IS NULL OR `party_code` = '') "
                "AND `contract_code` <> ''"
            )
    _ensure_credit_code_primary_key(cursor, full_table, columns)
    _SCHEMA_READY = True


def _ensure_credit_code_primary_key(
    cursor, full_table: str, columns: set[str]
) -> None:
    if "unified_social_credit_code" not in columns:
        raise PartyDatabaseError("主体信息表缺少统一社会信用代码字段")

    cursor.execute(f"SHOW COLUMNS FROM {full_table}")
    column_rows = list(cursor.fetchall())
    column_info = {
        str(row.get("Field") or ""): row for row in column_rows
    }
    cursor.execute(f"SHOW INDEX FROM {full_table}")
    index_rows = list(cursor.fetchall())
    primary_columns = [
        str(row.get("Column_name") or "")
        for row in sorted(
            (
                row
                for row in index_rows
                if str(row.get("Key_name") or "") == "PRIMARY"
            ),
            key=lambda row: int(row.get("Seq_in_index") or 0),
        )
    ]
    if primary_columns == ["unified_social_credit_code"]:
        return

    cursor.execute(
        f"SELECT 1 FROM {full_table} "
        "WHERE `unified_social_credit_code` IS NULL "
        "OR TRIM(`unified_social_credit_code`) = '' LIMIT 1"
    )
    if cursor.fetchone():
        raise PartyDatabaseError(
            "主体信息表存在空的统一社会信用代码，无法将其设为主键"
        )
    cursor.execute(
        f"SELECT 1 FROM {full_table} "
        "GROUP BY `unified_social_credit_code` "
        "HAVING COUNT(*) > 1 LIMIT 1"
    )
    if cursor.fetchone():
        raise PartyDatabaseError(
            "主体信息表存在重复的统一社会信用代码，无法将其设为主键"
        )

    auto_increment_columns = {
        field
        for field, row in column_info.items()
        if "auto_increment" in str(row.get("Extra") or "").lower()
    }
    dropped_auto_increment = [
        column for column in primary_columns if column in auto_increment_columns
    ]
    if dropped_auto_increment:
        indexed_leading_columns = {
            str(row.get("Column_name") or "")
            for row in index_rows
            if str(row.get("Key_name") or "") != "PRIMARY"
            and int(row.get("Seq_in_index") or 0) == 1
        }
        for column in dropped_auto_increment:
            if column not in indexed_leading_columns:
                index_name = f"idx_auto_{column}"[:64]
                cursor.execute(
                    f"ALTER TABLE {full_table} "
                    f"ADD INDEX `{index_name}` (`{column}`)"
                )

    if primary_columns:
        cursor.execute(
            f"ALTER TABLE {full_table} DROP PRIMARY KEY, "
            "ADD PRIMARY KEY (`unified_social_credit_code`)"
        )
    else:
        cursor.execute(
            f"ALTER TABLE {full_table} "
            "ADD PRIMARY KEY (`unified_social_credit_code`)"
        )


def _fetch_parties() -> list[dict[str, str]]:
    database = get_database_name()
    table = get_table_name("party", "OA_PARTY_DB_TABLE", "mmdy_party_info")
    full_table = f"{_identifier(database, '主体库数据库')}.{_identifier(table, '主体库数据表')}"
    columns = ", ".join(f"`{column}`" for column in PARTY_COLUMNS)
    sql = f"SELECT {columns} FROM {full_table} ORDER BY `entity_name` ASC LIMIT 1000"
    connection = None
    try:
        connection = pymysql.connect(**connection_config())
        with connection.cursor() as cursor:
            _ensure_schema(cursor, full_table)
            cursor.execute(sql)
            rows = cursor.fetchall()
    except pymysql.MySQLError as exc:
        raise PartyDatabaseError("主体信息库连接失败") from exc
    finally:
        if connection is not None:
            connection.close()

    items: list[dict[str, str]] = []
    seen: set[str] = set()
    for row in rows:
        credit_code = str(
            row.get("unified_social_credit_code") or ""
        ).strip()
        name = str(row.get("entity_name") or "").strip()
        dedupe_key = credit_code or name
        if not name or not dedupe_key or dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        items.append({column: str(row.get(column) or "").strip() for column in PARTY_COLUMNS})
    return items


def list_parties(
    force_refresh: bool = False,
    query: str = "",
    party_type: str = "",
) -> list[dict[str, str]]:
    global _CACHE_EXPIRES_AT, _CACHE_ITEMS
    now = time.monotonic()
    with _CACHE_LOCK:
        if not force_refresh and now < _CACHE_EXPIRES_AT:
            items = list(_CACHE_ITEMS)
            keyword = query.strip().lower()
            return [
                item
                for item in items
                if (not party_type or item.get("party_type") == party_type)
                and (not keyword or keyword in item["entity_name"].lower())
            ]
        try:
            items = _fetch_parties()
        except PartyDatabaseError:
            if _CACHE_ITEMS:
                return list(_CACHE_ITEMS)
            raise
        _CACHE_ITEMS = items
        _CACHE_EXPIRES_AT = now + _CACHE_TTL_SECONDS
        keyword = query.strip().lower()
        return [
            item
            for item in items
            if (not party_type or item.get("party_type") == party_type)
            and (not keyword or keyword in item["entity_name"].lower())
        ]


def create_party(values: dict[str, str]) -> dict[str, str]:
    database = get_database_name()
    table = get_table_name("party", "OA_PARTY_DB_TABLE", "mmdy_party_info")
    full_table = f"{_identifier(database, '主体库数据库')}.{_identifier(table, '主体库数据表')}"
    cleaned = {
        column: str(values.get(column) or "").strip()
        for column in PARTY_COLUMNS
    }
    cleaned["party_type"] = (
        "甲方" if cleaned["party_type"] == "甲方" else "乙方"
    )
    connection = None
    try:
        connection = pymysql.connect(**connection_config())
        with connection.cursor() as cursor:
            _ensure_schema(cursor, full_table)
            cursor.execute(
                f"""
                SELECT 1
                  FROM {full_table}
                 WHERE `entity_name` = %s
                    OR `unified_social_credit_code` = %s
                 LIMIT 1
                """,
                (
                    cleaned["entity_name"],
                    cleaned["unified_social_credit_code"],
                ),
            )
            if cursor.fetchone():
                raise PartyConflictError("该主体名称或统一社会信用代码已存在")
            placeholders = ", ".join(["%s"] * len(PARTY_COLUMNS))
            columns = ", ".join(f"`{column}`" for column in PARTY_COLUMNS)
            cursor.execute(
                f"INSERT INTO {full_table} ({columns}) VALUES ({placeholders})",
                tuple(cleaned[column] for column in PARTY_COLUMNS),
            )
        connection.commit()
    except PartyConflictError:
        raise
    except pymysql.MySQLError as exc:
        raise PartyDatabaseError("主体信息保存失败") from exc
    finally:
        if connection is not None:
            connection.close()
    clear_cache()
    return cleaned


def update_party(original_credit_code: str, values: dict[str, str]) -> dict[str, str]:
    database = get_database_name()
    table = get_table_name("party", "OA_PARTY_DB_TABLE", "mmdy_party_info")
    full_table = f"{_identifier(database, '主体库数据库')}.{_identifier(table, '主体库数据表')}"
    original_code = (original_credit_code or "").strip()
    if not original_code:
        raise PartyDatabaseError("主体统一社会信用代码不能为空")
    cleaned = {
        column: str(values.get(column) or "").strip()
        for column in PARTY_COLUMNS
    }
    cleaned["party_type"] = "甲方" if cleaned["party_type"] == "甲方" else "乙方"
    connection = None
    try:
        connection = pymysql.connect(**connection_config())
        with connection.cursor() as cursor:
            _ensure_schema(cursor, full_table)
            cursor.execute(
                f"SELECT 1 FROM {full_table} "
                "WHERE `unified_social_credit_code` = %s LIMIT 1",
                (original_code,),
            )
            if not cursor.fetchone():
                raise PartyNotFoundError("主体信息不存在")
            cursor.execute(
                f"""
                SELECT 1
                  FROM {full_table}
                 WHERE (`entity_name` = %s OR `unified_social_credit_code` = %s)
                   AND `unified_social_credit_code` <> %s
                 LIMIT 1
                """,
                (
                    cleaned["entity_name"],
                    cleaned["unified_social_credit_code"],
                    original_code,
                ),
            )
            if cursor.fetchone():
                raise PartyConflictError("该主体名称或统一社会信用代码已存在")
            assignments = ", ".join(f"`{column}` = %s" for column in PARTY_COLUMNS)
            cursor.execute(
                f"UPDATE {full_table} SET {assignments} "
                "WHERE `unified_social_credit_code` = %s",
                (
                    *(cleaned[column] for column in PARTY_COLUMNS),
                    original_code,
                ),
            )
        connection.commit()
    except (PartyConflictError, PartyDatabaseError):
        raise
    except pymysql.MySQLError as exc:
        raise PartyDatabaseError("主体信息保存失败") from exc
    finally:
        if connection is not None:
            connection.close()
    clear_cache()
    return cleaned


def party_code_for_party(entity_name: str, party_type: str = "甲方") -> str:
    name = (entity_name or "").strip()
    if not name:
        return ""
    for item in list_parties(query=name, party_type=party_type):
        if item.get("entity_name") == name:
            return str(item.get("party_code") or "").strip()
    return ""


def clear_cache() -> None:
    global _CACHE_EXPIRES_AT, _CACHE_ITEMS
    with _CACHE_LOCK:
        _CACHE_ITEMS = []
        _CACHE_EXPIRES_AT = 0.0
