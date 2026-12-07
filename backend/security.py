from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import secrets

from fastapi import Depends, HTTPException, Request, status

from . import session_store
from .db import db_cursor, utcnow
from .user_permissions import resolve_access_profile


SESSION_COOKIE = "oa_session"
PASSWORD_ITERATIONS = 310_000
logger = logging.getLogger(__name__)


def hash_password(password: str) -> str:
    if len(password) < 8:
        raise ValueError("密码至少需要 8 位")
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PASSWORD_ITERATIONS
    )
    return "pbkdf2_sha256${}${}${}".format(
        PASSWORD_ITERATIONS,
        base64.b64encode(salt).decode("ascii"),
        base64.b64encode(digest).decode("ascii"),
    )


def verify_password(password: str, encoded: str) -> bool:
    try:
        algorithm, iterations, salt_b64, digest_b64 = encoded.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(digest_b64)
        actual = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt, int(iterations)
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def create_session(user_id: int) -> tuple[str, int]:
    try:
        token, max_age = session_store.create_session(user_id)
    except session_store.SessionStoreError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="会话服务不可用，请联系管理员检查 Redis",
        ) from exc
    with db_cursor(commit=True) as conn:
        conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (utcnow(), user_id))
    return token, max_age


def delete_session(token: str | None) -> None:
    if not token:
        return
    try:
        session_store.delete_session(token)
    except session_store.SessionStoreError:
        logger.warning("Redis 会话删除失败，客户端 Cookie 仍会被清除")


def _token_from_request(request: Request) -> str | None:
    authorization = request.headers.get("Authorization", "")
    if authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return request.cookies.get(SESSION_COOKIE)


def get_current_user(request: Request) -> dict:
    token = _token_from_request(request)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="请先登录")

    try:
        user_id = session_store.get_session_user_id(token)
    except session_store.SessionStoreError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="会话服务不可用，请联系管理员检查 Redis",
        ) from exc
    if user_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="登录已失效，请重新登录",
        )

    with db_cursor() as conn:
        row = conn.execute(
            """
            SELECT id, username, display_name, role, department
              FROM users
             WHERE id = ?
            """,
            (user_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录已失效，请重新登录")
    user = {
        "id": row["id"],
        "username": row["username"],
        "display_name": row["display_name"],
        "role": row["role"],
        "department": row["department"],
    }
    profile = resolve_access_profile(user)
    user.update(
        {
            "role": profile["role"],
            "department": profile["department"],
            "job_title": profile["job_title"],
            "avatar_url": profile.get("avatar_url", ""),
            "permissions": profile["permissions"],
        }
    )
    return user


def require_roles(*roles: str):
    def dependency(user: dict = Depends(get_current_user)) -> dict:
        if user["role"] not in roles:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="没有权限执行此操作")
        return user

    return dependency


def require_permission(*permissions: str):
    def dependency(user: dict = Depends(get_current_user)) -> dict:
        granted = set(user.get("permissions") or [])
        if not granted.intersection(permissions):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="没有权限访问该子模块",
            )
        return user

    return dependency
