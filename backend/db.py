from __future__ import annotations

import json
import os
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

import pymysql
from pymysql.cursors import DictCursor

from .config import get_database_settings, get_db_backend
from .roles import primary_role, roles_from_values


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("OA_DATA_DIR", str(BASE_DIR / "data"))).resolve()
DB_PATH = DATA_DIR / "oa.db"
BACKEND = get_db_backend()

IntegrityError = (sqlite3.IntegrityError, pymysql.err.IntegrityError)

TABLE_MAP = {
    "users": "oa_users",
    "sessions": "oa_sessions",
    "templates": "oa_templates",
    "contract_bundles": "oa_contract_bundles",
    "contract_bundle_rules": "oa_contract_bundle_rules",
    "contracts": "oa_contracts",
    "contract_events": "oa_contract_events",
    "contract_attachments": "oa_contract_attachments",
    "contract_scm_sync_jobs": "oa_contract_scm_sync_jobs",
    "approval_flows": "oa_approval_flows",
    "approval_flow_versions": "oa_approval_flow_versions",
    "contract_approvals": "oa_contract_approvals",
    "contract_approval_tasks": "oa_contract_approval_tasks",
    "contract_approval_cc": "oa_contract_approval_cc",
    "approval_requests": "oa_approval_requests",
    "approval_request_tasks": "oa_approval_request_tasks",
    "approval_request_cc": "oa_approval_request_cc",
}


SCHEMA = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    union_id TEXT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    supervisor TEXT,
    role TEXT NOT NULL DEFAULT '业务人员',
    roles_json TEXT,
    dept_level1 TEXT NOT NULL DEFAULT '',
    dept_level2 TEXT NOT NULL DEFAULT '',
    dept_level3 TEXT NOT NULL DEFAULT '',
    dept_level4 TEXT NOT NULL DEFAULT '',
    job_title TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    permissions_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT '',
    last_login_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_users_union ON users(union_id)
    WHERE union_id IS NOT NULL AND union_id <> '';

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    contract_code TEXT NOT NULL DEFAULT 'HT',
    category TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    fields_json TEXT NOT NULL DEFAULT '[]',
    approval_flow_id INTEGER REFERENCES approval_flows(id) ON DELETE SET NULL,
    version TEXT NOT NULL DEFAULT 'V1.0',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    is_published INTEGER NOT NULL DEFAULT 0,
    sync_scm INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_templates_status ON templates(status);

CREATE TABLE IF NOT EXISTS contract_bundles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bundle_no TEXT NOT NULL UNIQUE,
    creator_id INTEGER NOT NULL REFERENCES users(id),
    creator_name TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contract_bundle_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL DEFAULT '',
    trigger_template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
    required_template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(trigger_template_id, required_template_id)
);

CREATE INDEX IF NOT EXISTS idx_bundle_rules_trigger
    ON contract_bundle_rules(trigger_template_id, enabled);

CREATE TABLE IF NOT EXISTS contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_no TEXT NOT NULL UNIQUE,
    contract_code TEXT NOT NULL DEFAULT 'HT',
    template_id INTEGER REFERENCES templates(id) ON DELETE SET NULL,
    template_name TEXT NOT NULL,
    template_version TEXT NOT NULL,
    template_category TEXT NOT NULL DEFAULT '',
    template_content TEXT NOT NULL,
    fields_schema_json TEXT NOT NULL DEFAULT '[]',
    title TEXT NOT NULL,
    field_values_json TEXT NOT NULL DEFAULT '{}',
    table_adjustments_json TEXT NOT NULL DEFAULT '{}',
    bundle_id INTEGER REFERENCES contract_bundles(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'pending', 'approved', 'rejected')),
    creator_id INTEGER NOT NULL REFERENCES users(id),
    creator_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    submitted_at TEXT,
    reviewed_at TEXT,
    reviewer_id INTEGER REFERENCES users(id),
    reviewer_name TEXT,
    review_comment TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_contracts_creator ON contracts(creator_id);
CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);
CREATE INDEX IF NOT EXISTS idx_contracts_updated ON contracts(updated_at DESC);

CREATE TABLE IF NOT EXISTS contract_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    actor_id INTEGER REFERENCES users(id),
    actor_name TEXT NOT NULL,
    from_status TEXT,
    to_status TEXT,
    comment TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_contract ON contract_events(contract_id, id);

CREATE TABLE IF NOT EXISTS contract_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    content_type TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contract_attachments_contract
    ON contract_attachments(contract_id, id);

CREATE TABLE IF NOT EXISTS contract_scm_sync_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    target_contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    sync_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending', 'processing', 'retry_wait', 'succeeded',
            'failed', 'blocked', 'canceled'
        )),
    attempt_count INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 8,
    next_retry_at TEXT,
    locked_until TEXT,
    worker_id TEXT NOT NULL DEFAULT '',
    last_error_code TEXT NOT NULL DEFAULT '',
    last_error_message TEXT NOT NULL DEFAULT '',
    last_http_status INTEGER,
    scm_contract_id INTEGER,
    result_json TEXT NOT NULL DEFAULT '{}',
    snapshot_json TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    pdf_path TEXT NOT NULL DEFAULT '',
    pdf_sha256 TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contract_scm_sync_jobs_contract
    ON contract_scm_sync_jobs(contract_id, id);
CREATE INDEX IF NOT EXISTS idx_contract_scm_sync_jobs_target
    ON contract_scm_sync_jobs(target_contract_id, id);
CREATE INDEX IF NOT EXISTS idx_contract_scm_sync_jobs_due
    ON contract_scm_sync_jobs(status, next_retry_at);

CREATE TABLE IF NOT EXISTS approval_flows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    code TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    catalog_id INTEGER,
    applicable_template_ids_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'active', 'disabled')),
    current_version TEXT NOT NULL DEFAULT '',
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_approval_flows_status ON approval_flows(status);

CREATE TABLE IF NOT EXISTS approval_flow_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    flow_id INTEGER NOT NULL REFERENCES approval_flows(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    definition_json TEXT NOT NULL DEFAULT '{"nodes": []}',
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'published', 'archived')),
    published_at TEXT,
    published_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(flow_id, version)
);

CREATE INDEX IF NOT EXISTS idx_approval_flow_versions_flow
    ON approval_flow_versions(flow_id, status);

CREATE TABLE IF NOT EXISTS contract_approvals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    flow_id INTEGER REFERENCES approval_flows(id) ON DELETE SET NULL,
    flow_version_id INTEGER REFERENCES approval_flow_versions(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'canceled')),
    current_node_key TEXT NOT NULL DEFAULT '',
    condition_trace_json TEXT NOT NULL DEFAULT '{}',
    definition_snapshot_json TEXT NOT NULL DEFAULT '{"nodes": []}',
    started_at TEXT NOT NULL,
    finished_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contract_approvals_contract
    ON contract_approvals(contract_id, status);

CREATE TABLE IF NOT EXISTS contract_approval_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    approval_id INTEGER NOT NULL REFERENCES contract_approvals(id) ON DELETE CASCADE,
    contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    node_key TEXT NOT NULL,
    node_name TEXT NOT NULL,
    approver_id INTEGER NOT NULL REFERENCES users(id),
    approver_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'skipped')),
    is_active INTEGER NOT NULL DEFAULT 1,
    comment TEXT NOT NULL DEFAULT '',
    acted_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(approval_id, node_key, approver_id)
);

CREATE INDEX IF NOT EXISTS idx_contract_approval_tasks_contract
    ON contract_approval_tasks(contract_id, status);
CREATE INDEX IF NOT EXISTS idx_contract_approval_tasks_approver
    ON contract_approval_tasks(approver_id, status);

CREATE TABLE IF NOT EXISTS contract_approval_cc (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    approval_id INTEGER NOT NULL
        REFERENCES contract_approvals(id) ON DELETE CASCADE,
    contract_id INTEGER NOT NULL
        REFERENCES contracts(id) ON DELETE CASCADE,
    node_key TEXT NOT NULL,
    node_name TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id),
    user_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(approval_id, node_key, user_id)
);

CREATE INDEX IF NOT EXISTS idx_contract_approval_cc_user
    ON contract_approval_cc(user_id, contract_id);

CREATE TABLE IF NOT EXISTS approval_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_no TEXT NOT NULL UNIQUE,
    catalog_id INTEGER NOT NULL,
    approval_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    form_schema_json TEXT NOT NULL DEFAULT '[]',
    form_values_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'canceled')),
    flow_id INTEGER,
    flow_version_id INTEGER,
    current_node_key TEXT NOT NULL DEFAULT '',
    condition_trace_json TEXT NOT NULL DEFAULT '{}',
    definition_snapshot_json TEXT NOT NULL DEFAULT '{"nodes": []}',
    creator_id INTEGER NOT NULL REFERENCES users(id),
    creator_name TEXT NOT NULL,
    creator_department TEXT NOT NULL DEFAULT '',
    submitted_at TEXT NOT NULL,
    finished_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_approval_requests_creator
    ON approval_requests(creator_id, status);
CREATE INDEX IF NOT EXISTS idx_approval_requests_catalog
    ON approval_requests(catalog_id, status);

CREATE TABLE IF NOT EXISTS approval_request_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL
        REFERENCES approval_requests(id) ON DELETE CASCADE,
    node_key TEXT NOT NULL,
    node_name TEXT NOT NULL,
    approver_id INTEGER NOT NULL REFERENCES users(id),
    approver_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'skipped')),
    is_active INTEGER NOT NULL DEFAULT 1,
    comment TEXT NOT NULL DEFAULT '',
    acted_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(request_id, node_key, approver_id)
);

CREATE INDEX IF NOT EXISTS idx_approval_request_tasks_user
    ON approval_request_tasks(approver_id, status, is_active);

CREATE TABLE IF NOT EXISTS approval_request_cc (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL
        REFERENCES approval_requests(id) ON DELETE CASCADE,
    node_key TEXT NOT NULL,
    node_name TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id),
    user_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(request_id, node_key, user_id)
);

CREATE INDEX IF NOT EXISTS idx_approval_request_cc_user
    ON approval_request_cc(user_id, request_id);

CREATE TABLE IF NOT EXISTS oa_approval_catalog (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id INTEGER REFERENCES templates(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    form_schema_json TEXT NOT NULL DEFAULT '[]',
    settings_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'disabled')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_approval_catalog_category
    ON oa_approval_catalog(category, status, sort_order);

CREATE TABLE IF NOT EXISTS oa_approval_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oa_app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oa_approval_handover_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_user_id INTEGER NOT NULL,
    source_user_name TEXT NOT NULL DEFAULT '',
    target_user_id INTEGER NOT NULL,
    target_user_name TEXT NOT NULL DEFAULT '',
    approval_names_json TEXT NOT NULL DEFAULT '[]',
    scopes_json TEXT NOT NULL DEFAULT '[]',
    pending_count INTEGER NOT NULL DEFAULT 0,
    started_count INTEGER NOT NULL DEFAULT 0,
    operator_id INTEGER,
    operator_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'completed',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oa_approval_access (
    oa_user_id INTEGER PRIMARY KEY,
    can_use INTEGER NOT NULL DEFAULT 1,
    item_scope TEXT NOT NULL DEFAULT 'all'
        CHECK (item_scope IN ('all', 'custom')),
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oa_approval_item_access (
    oa_user_id INTEGER NOT NULL,
    item_type TEXT NOT NULL CHECK (item_type IN ('catalog', 'template')),
    item_id INTEGER NOT NULL,
    PRIMARY KEY (oa_user_id, item_type, item_id)
);

CREATE INDEX IF NOT EXISTS idx_oa_approval_item_access_user
    ON oa_approval_item_access(oa_user_id);

CREATE TABLE IF NOT EXISTS oa_notification_reads (
    user_id INTEGER NOT NULL,
    message_key TEXT NOT NULL,
    read_at TEXT NOT NULL,
    PRIMARY KEY (user_id, message_key)
);

CREATE INDEX IF NOT EXISTS idx_oa_notification_reads_user
    ON oa_notification_reads(user_id);

CREATE TABLE IF NOT EXISTS oa_bank_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    account_type TEXT NOT NULL
        CHECK (account_type IN ('personal', 'corporate')),
    account_name TEXT NOT NULL,
    account_number TEXT NOT NULL,
    bank_name TEXT NOT NULL,
    region TEXT NOT NULL DEFAULT '',
    branch_name TEXT NOT NULL DEFAULT '',
    remark TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oa_bank_accounts_user
    ON oa_bank_accounts(user_id);
"""


def active_backend() -> str:
    return (os.getenv("OA_DB_BACKEND") or BACKEND).strip().lower()


def _rewrite_table_names(sql: str) -> str:
    """Prefix local OA tables without touching string literals."""
    output: list[str] = []
    index = 0
    length = len(sql)
    while index < length:
        char = sql[index]
        if char in {"'", '"', "`"}:
            quote = char
            end = index + 1
            while end < length:
                if sql[end] == quote:
                    if quote == "'" and end + 1 < length and sql[end + 1] == "'":
                        end += 2
                        continue
                    break
                end += 1
            output.append(sql[index : end + 1])
            index = end + 1
            continue
        if char.isalpha() or char == "_":
            end = index + 1
            while end < length and (sql[end].isalnum() or sql[end] == "_"):
                end += 1
            token = sql[index:end]
            output.append(TABLE_MAP.get(token.lower(), token))
            index = end
            continue
        output.append(char)
        index += 1
    return "".join(output)


_ON_CONFLICT_RE = re.compile(
    r"ON\s+CONFLICT\s*\([^)]*\)\s+DO\s+UPDATE\s+SET\s+(.*)$",
    re.IGNORECASE | re.DOTALL,
)


def _translate_mysql(sql: str, has_params: bool = False) -> str:
    sql = _rewrite_table_names(sql)
    sql = re.sub(r"\bINSERT\s+OR\s+IGNORE\b", "INSERT IGNORE", sql, flags=re.IGNORECASE)
    sql = re.sub(r"\bINSERT\s+OR\s+REPLACE\b", "REPLACE", sql, flags=re.IGNORECASE)

    def replace_conflict(match: re.Match[str]) -> str:
        assignments = re.sub(
            r"\bexcluded\.(\w+)",
            r"VALUES(\1)",
            match.group(1),
            flags=re.IGNORECASE,
        )
        return "ON DUPLICATE KEY UPDATE " + assignments

    sql = _ON_CONFLICT_RE.sub(replace_conflict, sql)
    if "oa_app_settings" in sql:
        sql = re.sub(r"\bkey\b", "setting_key", sql)
    if has_params and "%" in sql:
        sql = sql.replace("%", "%%")
    return sql.replace("?", "%s")


class MySQLConnection:
    """Small sqlite3-style facade over a PyMySQL connection."""

    def __init__(self, connection: pymysql.connections.Connection):
        self._connection = connection

    def execute(self, sql: str, params=None):
        cursor = self._connection.cursor()
        if params is None:
            cursor.execute(_translate_mysql(sql, has_params=False))
        else:
            cursor.execute(_translate_mysql(sql, has_params=True), params)
        return cursor

    def executemany(self, sql: str, seq_of_params):
        cursor = self._connection.cursor()
        cursor.executemany(_translate_mysql(sql, has_params=True), seq_of_params)
        return cursor

    def commit(self) -> None:
        self._connection.commit()

    def rollback(self) -> None:
        self._connection.rollback()

    def close(self) -> None:
        self._connection.close()


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _get_sqlite_connection() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def _get_mysql_connection() -> MySQLConnection:
    settings = get_database_settings()
    connection = pymysql.connect(
        host=str(settings["host"]),
        port=int(settings["port"]),
        user=str(settings["user"]),
        password=str(settings["password"]),
        database=str(settings["database"]),
        charset="utf8mb4",
        cursorclass=DictCursor,
        autocommit=False,
        connect_timeout=8,
        read_timeout=20,
        write_timeout=20,
    )
    return MySQLConnection(connection)


def get_connection():
    if active_backend() == "sqlite":
        return _get_sqlite_connection()
    return _get_mysql_connection()


@contextmanager
def db_cursor(commit: bool = False):
    conn = get_connection()
    try:
        yield conn
        if commit:
            conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _init_sqlite() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with db_cursor(commit=True) as conn:
        conn.executescript(SCHEMA)
        user_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(users)").fetchall()
        }
        for column, definition in (
            ("union_id", "TEXT"),
            ("supervisor", "TEXT"),
            ("roles_json", "TEXT"),
            ("dept_level1", "TEXT NOT NULL DEFAULT ''"),
            ("dept_level2", "TEXT NOT NULL DEFAULT ''"),
            ("dept_level3", "TEXT NOT NULL DEFAULT ''"),
            ("dept_level4", "TEXT NOT NULL DEFAULT ''"),
            ("job_title", "TEXT NOT NULL DEFAULT ''"),
            ("avatar_url", "TEXT NOT NULL DEFAULT ''"),
            ("permissions_json", "TEXT"),
            ("updated_at", "TEXT NOT NULL DEFAULT ''"),
        ):
            if column not in user_columns:
                conn.execute(f"ALTER TABLE users ADD COLUMN {column} {definition}")
        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS uk_users_union ON users(union_id)
                WHERE union_id IS NOT NULL AND union_id <> ''
            """
        )
        role_rows = conn.execute(
            "SELECT id, role, roles_json FROM users"
        ).fetchall()
        role_updates: list[tuple[str, str, int]] = []
        for row in role_rows:
            roles = roles_from_values(row["role"], row["roles_json"])
            primary = primary_role(roles)
            roles_json = json.dumps(roles or [primary], ensure_ascii=False)
            if row["role"] == primary and row["roles_json"] == roles_json:
                continue
            role_updates.append((primary, roles_json, int(row["id"])))
        if role_updates:
            conn.executemany(
                "UPDATE users SET role = ?, roles_json = ? WHERE id = ?",
                role_updates,
            )
        access_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(oa_approval_access)").fetchall()
        }
        if "item_scope" not in access_columns:
            conn.execute(
                "ALTER TABLE oa_approval_access "
                "ADD COLUMN item_scope TEXT NOT NULL DEFAULT 'all'"
            )
        approval_catalog_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(oa_approval_catalog)").fetchall()
        }
        if "form_schema_json" not in approval_catalog_columns:
            conn.execute(
                "ALTER TABLE oa_approval_catalog "
                "ADD COLUMN form_schema_json TEXT NOT NULL DEFAULT '[]'"
            )
        if "settings_json" not in approval_catalog_columns:
            conn.execute(
                "ALTER TABLE oa_approval_catalog "
                "ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}'"
            )
        if "template_id" not in approval_catalog_columns:
            conn.execute(
                "ALTER TABLE oa_approval_catalog "
                "ADD COLUMN template_id INTEGER REFERENCES templates(id) ON DELETE CASCADE"
            )
        template_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(templates)").fetchall()
        }
        if "approval_flow_id" not in template_columns:
            conn.execute(
                "ALTER TABLE templates ADD COLUMN approval_flow_id INTEGER REFERENCES approval_flows(id) ON DELETE SET NULL"
            )
        if "is_published" not in template_columns:
            conn.execute(
                "ALTER TABLE templates "
                "ADD COLUMN is_published INTEGER NOT NULL DEFAULT 1"
            )
        if "sync_scm" not in template_columns:
            conn.execute(
                "ALTER TABLE templates "
                "ADD COLUMN sync_scm INTEGER NOT NULL DEFAULT 0"
            )
        flow_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(approval_flows)").fetchall()
        }
        if "applicable_template_ids_json" not in flow_columns:
            conn.execute(
                "ALTER TABLE approval_flows ADD COLUMN applicable_template_ids_json TEXT NOT NULL DEFAULT '[]'"
            )
        if "catalog_id" not in flow_columns:
            conn.execute(
                "ALTER TABLE approval_flows ADD COLUMN catalog_id INTEGER"
            )
        task_columns = {
            row["name"]
            for row in conn.execute(
                "PRAGMA table_info(contract_approval_tasks)"
            ).fetchall()
        }
        if "is_active" not in task_columns:
            conn.execute(
                "ALTER TABLE contract_approval_tasks "
                "ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1"
            )
        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_approval_flows_catalog
                ON approval_flows(catalog_id) WHERE catalog_id IS NOT NULL
            """
        )
        template_code_added = "contract_code" not in template_columns
        if template_code_added:
            conn.execute(
                "ALTER TABLE templates ADD COLUMN contract_code TEXT NOT NULL DEFAULT 'HT'"
            )
            from .seed_data import TEMPLATE_SEEDS

            for item in TEMPLATE_SEEDS:
                conn.execute(
                    "UPDATE templates SET contract_code = ? WHERE name = ?",
                    (item["contract_code"], item["name"]),
                )
        contract_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(contracts)").fetchall()
        }
        if "table_adjustments_json" not in contract_columns:
            conn.execute(
                "ALTER TABLE contracts ADD COLUMN table_adjustments_json TEXT NOT NULL DEFAULT '{}'"
            )
        if "contract_code" not in contract_columns:
            conn.execute(
                "ALTER TABLE contracts ADD COLUMN contract_code TEXT NOT NULL DEFAULT ''"
            )
        if "bundle_id" not in contract_columns:
            conn.execute(
                "ALTER TABLE contracts ADD COLUMN bundle_id INTEGER REFERENCES contract_bundles(id)"
            )
        if "template_category" not in contract_columns:
            conn.execute(
                "ALTER TABLE contracts ADD COLUMN template_category TEXT NOT NULL DEFAULT ''"
            )
        conn.execute(
            """
            UPDATE contracts
               SET template_category = COALESCE(
                   (SELECT t.category FROM templates t WHERE t.id = contracts.template_id),
                   template_category,
                   ''
               )
             WHERE template_category = ''
            """
        )
        bundle_rule_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(contract_bundle_rules)").fetchall()
        }
        if "trigger_department" in bundle_rule_columns:
            conn.execute(
                "ALTER TABLE contract_bundle_rules RENAME TO contract_bundle_rules_legacy"
            )
            conn.execute(
                """
                CREATE TABLE contract_bundle_rules_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL DEFAULT '',
                    trigger_template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
                    required_template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    UNIQUE(trigger_template_id, required_template_id)
                )
                """
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO contract_bundle_rules_new(
                    id, name, trigger_template_id, required_template_id,
                    enabled, created_at, updated_at
                )
                SELECT id, name, trigger_template_id, required_template_id,
                       enabled, created_at, updated_at
                  FROM contract_bundle_rules_legacy
                 ORDER BY id ASC
                """
            )
            conn.execute("DROP TABLE contract_bundle_rules_legacy")
            conn.execute(
                "ALTER TABLE contract_bundle_rules_new RENAME TO contract_bundle_rules"
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_bundle_rules_trigger
                    ON contract_bundle_rules(trigger_template_id, enabled)
                """
            )
        conn.execute(
            """
            UPDATE contracts
               SET contract_code = COALESCE(
                   NULLIF(contract_code, ''),
                   (SELECT t.contract_code FROM templates t WHERE t.id = contracts.template_id),
                   'HT'
               )
             WHERE contract_code = '' OR contract_code IS NULL
            """
        )


def _init_mysql() -> None:
    from .mysql_schema import MYSQL_SCHEMA_STATEMENTS

    with db_cursor(commit=True) as conn:
        for statement in MYSQL_SCHEMA_STATEMENTS:
            conn.execute(statement)
        catalog_column = conn.execute(
            """
            SELECT COUNT(*) AS total
              FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'oa_approval_catalog'
               AND COLUMN_NAME = 'template_id'
            """
        ).fetchone()
        if not int(catalog_column["total"] or 0):
            conn.execute(
                "ALTER TABLE oa_approval_catalog ADD COLUMN template_id BIGINT NULL"
            )
            conn.execute(
                "ALTER TABLE oa_approval_catalog "
                "ADD KEY idx_oa_approval_catalog_template (template_id)"
            )
        task_active_column = conn.execute(
            """
            SELECT COUNT(*) AS total
              FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'oa_contract_approval_tasks'
               AND COLUMN_NAME = 'is_active'
            """
        ).fetchone()
        if not int(task_active_column["total"] or 0):
            conn.execute(
                "ALTER TABLE oa_contract_approval_tasks "
                "ADD COLUMN is_active TINYINT NOT NULL DEFAULT 1"
            )
        template_published_column = conn.execute(
            """
            SELECT COUNT(*) AS total
              FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'oa_templates'
               AND COLUMN_NAME = 'is_published'
            """
        ).fetchone()
        if not int(template_published_column["total"] or 0):
            conn.execute(
                "ALTER TABLE oa_templates "
                "ADD COLUMN is_published TINYINT NOT NULL DEFAULT 1"
            )
        template_sync_scm_column = conn.execute(
            """
            SELECT COUNT(*) AS total
              FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'oa_templates'
               AND COLUMN_NAME = 'sync_scm'
            """
        ).fetchone()
        if not int(template_sync_scm_column["total"] or 0):
            conn.execute(
                "ALTER TABLE oa_templates "
                "ADD COLUMN sync_scm TINYINT NOT NULL DEFAULT 0"
            )


def init_db(seed: bool = True) -> None:
    if active_backend() == "sqlite":
        _init_sqlite()
    else:
        _init_mysql()
    if not seed:
        return

    from .seed import seed_database

    seed_database()
    _seed_approval_catalog(include_examples=active_backend() == "sqlite")
    _seed_approval_groups()


APPROVAL_CATALOG_SEEDS = [
    ("采购申请", "采购与供应链", "采购需求申请与比价审批", 10),
    ("供应商准入", "采购与供应链", "新增供应商准入审批", 20),
    ("付款申请", "财务与资金", "合同付款、预付款和尾款申请", 10),
    ("费用报销", "财务与资金", "日常费用报销审批", 20),
    ("用章申请", "合同及用章", "合同章、公章等用章申请", 10),
    ("产品立项", "产品信息与设计", "新产品或改版项目立项", 10),
    ("包装设计确认", "产品信息与设计", "包装、视觉和打样确认", 20),
    ("账号开通", "账号与权限", "系统账号和工具账号开通", 10),
    ("权限变更", "账号与权限", "业务系统权限变更申请", 20),
    ("入职申请", "人事与绩效", "人员入职审批", 10),
    ("转正申请", "人事与绩效", "试用期转正审批", 20),
    ("资产领用", "行政与资产", "办公资产和用品领用", 10),
    ("证照借用", "行政与资产", "公司证照和资质借用", 20),
]

APPROVAL_GROUP_SEEDS = [
    "采购与供应链",
    "财务与资金",
    "合同及用章",
    "产品信息与设计",
    "账号与权限",
    "人事与绩效",
    "行政与资产",
]


def _seed_approval_catalog(include_examples: bool = True) -> None:
    with db_cursor(commit=True) as conn:
        seeded = conn.execute(
            "SELECT value FROM oa_app_settings WHERE key = 'approval_catalog_seeded'"
        ).fetchone()
        if seeded and str(seeded["value"]) == "1":
            return
        count = conn.execute("SELECT COUNT(*) AS total FROM oa_approval_catalog").fetchone()["total"]
        now = utcnow()
        if count or not include_examples:
            conn.execute(
                """
                INSERT INTO oa_app_settings(key, value, updated_at)
                VALUES ('approval_catalog_seeded', '1', ?)
                ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at
                """,
                (now,),
            )
            return
        for name, category, description, sort_order in APPROVAL_CATALOG_SEEDS:
            conn.execute(
                """
                INSERT INTO oa_approval_catalog(
                    name, category, description, status, sort_order,
                    created_by, created_at, updated_at
                ) VALUES (?, ?, ?, 'active', ?, NULL, ?, ?)
                """,
                (name, category, description, sort_order, now, now),
            )
        conn.execute(
            """
            INSERT INTO oa_app_settings(key, value, updated_at)
            VALUES ('approval_catalog_seeded', '1', ?)
            ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at
            """,
            (now,),
        )


def _seed_approval_groups() -> None:
    with db_cursor(commit=True) as conn:
        count = conn.execute(
            "SELECT COUNT(*) AS total FROM oa_approval_groups"
        ).fetchone()["total"]
        if count:
            return
        now = utcnow()
        for index, name in enumerate(APPROVAL_GROUP_SEEDS):
            conn.execute(
                """
                INSERT OR IGNORE INTO oa_approval_groups(
                    name, sort_order, created_at, updated_at
                ) VALUES (?, ?, ?, ?)
                """,
                (name, index * 10, now, now),
            )
