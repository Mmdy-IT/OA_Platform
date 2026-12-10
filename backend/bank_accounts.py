"""发起人个人收款账户簿：账户信息仅本人可见，发起审批时可复用。"""

from __future__ import annotations

from typing import Any

from .db import db_cursor, utcnow

MAX_ACCOUNTS_PER_USER = 50

ACCOUNT_TYPES = ("personal", "corporate")

_COLUMNS = (
    "id, account_type, account_name, account_number, bank_name, "
    "region, branch_name, remark"
)


class BankAccountError(RuntimeError):
    pass


class BankAccountNotFound(BankAccountError):
    pass


class BankAccountConflict(BankAccountError):
    pass


class BankAccountLimit(BankAccountError):
    pass


def _item(row: Any) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "account_type": str(row["account_type"]),
        "account_name": str(row["account_name"] or ""),
        "account_number": str(row["account_number"] or ""),
        "bank_name": str(row["bank_name"] or ""),
        "region": str(row["region"] or ""),
        "branch_name": str(row["branch_name"] or ""),
        "remark": str(row["remark"] or ""),
    }


def _fetch(conn, account_id: int, user_id: int):
    return conn.execute(
        f"SELECT {_COLUMNS} FROM oa_bank_accounts "
        "WHERE id = ? AND user_id = ?",
        (account_id, user_id),
    ).fetchone()


def _assert_number_free(conn, account_number: str, user_id: int, keep_id: int = 0):
    row = conn.execute(
        "SELECT id FROM oa_bank_accounts "
        "WHERE user_id = ? AND account_number = ?",
        (user_id, account_number),
    ).fetchone()
    if row and int(row["id"]) != keep_id:
        raise BankAccountConflict("该银行账号已保存过，请直接在列表中选择")


def list_accounts(user_id: int) -> list[dict[str, Any]]:
    with db_cursor() as conn:
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM oa_bank_accounts "
            "WHERE user_id = ? ORDER BY updated_at DESC, id DESC",
            (user_id,),
        ).fetchall()
    return [_item(row) for row in rows]


def create_account(payload: dict[str, Any], user_id: int) -> dict[str, Any]:
    with db_cursor(commit=True) as conn:
        total = conn.execute(
            "SELECT COUNT(*) AS total FROM oa_bank_accounts WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        if int(total["total"]) >= MAX_ACCOUNTS_PER_USER:
            raise BankAccountLimit(
                f"最多保存 {MAX_ACCOUNTS_PER_USER} 个收款账户，请先删除不用的账户"
            )
        _assert_number_free(
            conn, str(payload["account_number"]).strip(), user_id
        )
        now = utcnow()
        cursor = conn.execute(
            """
            INSERT INTO oa_bank_accounts (
                user_id, account_type, account_name, account_number, bank_name,
                region, branch_name, remark, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                payload["account_type"],
                payload["account_name"],
                payload["account_number"],
                payload["bank_name"],
                payload.get("region") or "",
                payload.get("branch_name") or "",
                payload.get("remark") or "",
                now,
                now,
            ),
        )
        row = _fetch(conn, int(cursor.lastrowid), user_id)
    if not row:
        raise BankAccountError("收款账户保存失败，请重试")
    return _item(row)


def update_account(
    account_id: int,
    payload: dict[str, Any],
    user_id: int,
) -> dict[str, Any]:
    with db_cursor(commit=True) as conn:
        if not _fetch(conn, account_id, user_id):
            raise BankAccountNotFound("收款账户不存在")
        _assert_number_free(
            conn, str(payload["account_number"]).strip(), user_id, account_id
        )
        conn.execute(
            """
            UPDATE oa_bank_accounts
               SET account_type = ?, account_name = ?, account_number = ?,
                   bank_name = ?, region = ?, branch_name = ?, remark = ?,
                   updated_at = ?
             WHERE id = ? AND user_id = ?
            """,
            (
                payload["account_type"],
                payload["account_name"],
                payload["account_number"],
                payload["bank_name"],
                payload.get("region") or "",
                payload.get("branch_name") or "",
                payload.get("remark") or "",
                utcnow(),
                account_id,
                user_id,
            ),
        )
        row = _fetch(conn, account_id, user_id)
    if not row:
        raise BankAccountError("收款账户更新失败，请重试")
    return _item(row)


def delete_account(account_id: int, user_id: int) -> None:
    with db_cursor(commit=True) as conn:
        if not _fetch(conn, account_id, user_id):
            raise BankAccountNotFound("收款账户不存在")
        conn.execute(
            "DELETE FROM oa_bank_accounts WHERE id = ? AND user_id = ?",
            (account_id, user_id),
        )
