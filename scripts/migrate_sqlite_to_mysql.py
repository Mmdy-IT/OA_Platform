from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault("OA_DB_BACKEND", "mysql")

from backend import db  # noqa: E402


TABLE_ORDER = (
    "users",
    "approval_flows",
    "approval_flow_versions",
    "templates",
    "contract_bundles",
    "contract_bundle_rules",
    "contracts",
    "contract_events",
    "contract_attachments",
    "contract_approvals",
    "contract_approval_tasks",
    "oa_approval_catalog",
    "oa_approval_groups",
    "oa_app_settings",
    "oa_approval_handover_history",
    "oa_approval_access",
    "oa_approval_item_access",
)

PRIMARY_KEYS = {
    "oa_app_settings": ("setting_key",),
    "oa_approval_item_access": ("oa_user_id", "item_type", "item_id"),
}

COLUMN_MAP = {
    "oa_app_settings": {"key": "setting_key"},
}


def _target_table(source_table: str) -> str:
    return db.TABLE_MAP.get(source_table, source_table)


def _target_columns(source_table: str) -> list[str]:
    with db.db_cursor() as conn:
        rows = conn.execute(
            """
            SELECT column_name
              FROM information_schema.columns
             WHERE table_schema = DATABASE() AND table_name = ?
             ORDER BY ordinal_position
            """,
            (_target_table(source_table),),
        ).fetchall()
    return [
        str(row.get("column_name") or row.get("COLUMN_NAME"))
        for row in rows
    ]


def _source_columns(conn: sqlite3.Connection, table: str) -> list[str]:
    return [str(row[1]) for row in conn.execute(f"PRAGMA table_info({table})")]


def _migrate_table(
    source: sqlite3.Connection,
    table: str,
    *,
    dry_run: bool,
) -> tuple[int, int]:
    if not source.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)
    ).fetchone():
        return 0, 0

    source_columns = _source_columns(source, table)
    targets = _target_columns(table)
    if not targets:
        return 0, 0

    mapping = COLUMN_MAP.get(_target_table(table), {})
    pairs = []
    for column in source_columns:
        target = mapping.get(column, column)
        if target in targets:
            pairs.append((column, target))
    if not pairs:
        return 0, 0

    source_rows = source.execute(f"SELECT * FROM {table}").fetchall()
    if not source_rows:
        return 0, 0

    target_table = _target_table(table)
    target_columns = [target for _, target in pairs]
    source_fields = [source_column for source_column, _ in pairs]
    placeholders = ", ".join(["?"] * len(target_columns))
    columns_sql = ", ".join(f"`{column}`" for column in target_columns)

    primary_keys = PRIMARY_KEYS.get(target_table, ("id",))
    update_columns = [
        column for column in target_columns if column not in primary_keys
    ]
    if update_columns:
        update_sql = ", ".join(
            f"`{column}` = VALUES(`{column}`)" for column in update_columns
        )
        suffix = f"ON DUPLICATE KEY UPDATE {update_sql}"
    else:
        suffix = ""

    sql = (
        f"INSERT INTO `{target_table}` ({columns_sql}) "
        f"VALUES ({placeholders}) {suffix}"
    )
    params = [
        tuple(row[source_column] for source_column in source_fields)
        for row in source_rows
    ]
    if dry_run:
        return len(params), len(source_rows)

    with db.db_cursor(commit=True) as conn:
        conn.executemany(sql, params)
    return len(params), len(source_rows)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Migrate OA SQLite data into MySQL mmdy_db."
    )
    parser.add_argument(
        "--source",
        default=str(ROOT / "data" / "oa.db"),
        help="SQLite source database path",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Create the MySQL schema and report rows without writing data",
    )
    args = parser.parse_args()

    source_path = Path(args.source)
    if not source_path.exists():
        raise SystemExit(f"找不到 SQLite 数据文件：{source_path}")

    source = sqlite3.connect(f"file:{source_path.as_posix()}?mode=ro", uri=True)
    source.row_factory = sqlite3.Row
    try:
        db.init_db(seed=False)
        print(f"MySQL schema ready: {_target_table('users')} ...")
        total = 0
        for table in TABLE_ORDER:
            written, source_count = _migrate_table(
                source, table, dry_run=args.dry_run
            )
            total += written
            print(
                f"  {table:<32} source={source_count:<6} "
                f"{'would write' if args.dry_run else 'written'}={written}"
            )
        print(f"Done. {'Planned' if args.dry_run else 'Migrated'} rows: {total}")
    finally:
        source.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
