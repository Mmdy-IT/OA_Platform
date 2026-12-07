from __future__ import annotations

import hashlib
import logging
import secrets
import threading
import time
from collections.abc import Callable
from typing import Any

from .config import get_redis_settings, get_session_settings


logger = logging.getLogger(__name__)


class SessionStoreError(RuntimeError):
    """Raised when the session store cannot be reached."""


_MEMORY_LOCK = threading.Lock()
_MEMORY_SESSIONS: dict[str, tuple[str, float]] = {}
_REDIS_CLIENT: Any = None
_FALLBACK_ACTIVE = False
_FALLBACK_LOGGED = False


def _redis_module():
    try:
        import redis  # type: ignore
    except ImportError as exc:  # pragma: no cover - dependency is declared
        raise SessionStoreError(
            "缺少 redis 依赖，请执行 pip install -r requirements.txt"
        ) from exc
    return redis


def _get_redis_client():
    global _REDIS_CLIENT
    if _REDIS_CLIENT is None:
        redis = _redis_module()
        settings = get_redis_settings()
        _REDIS_CLIENT = redis.Redis(
            host=str(settings["host"]),
            port=int(settings["port"]),
            password=str(settings["password"]) or None,
            db=int(settings["db"]),
            decode_responses=True,
            socket_connect_timeout=3,
            socket_timeout=3,
            health_check_interval=30,
        )
    return _REDIS_CLIENT


def _session_key(token: str) -> str:
    settings = get_redis_settings()
    digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
    return f"{settings['session_prefix']}{digest}"


def _ttl_seconds() -> int:
    hours = int(get_session_settings()["ttl_hours"])
    return max(hours, 1) * 3600


def _memory_set(key: str, value: str, ttl: int) -> None:
    with _MEMORY_LOCK:
        _MEMORY_SESSIONS[key] = (value, time.time() + ttl)


def _memory_get(key: str) -> str | None:
    now = time.time()
    with _MEMORY_LOCK:
        item = _MEMORY_SESSIONS.get(key)
        if item is None:
            return None
        value, expires_at = item
        if expires_at <= now:
            _MEMORY_SESSIONS.pop(key, None)
            return None
        return value


def _memory_delete(key: str) -> None:
    with _MEMORY_LOCK:
        _MEMORY_SESSIONS.pop(key, None)


def _memory_touch(key: str, ttl: int) -> None:
    with _MEMORY_LOCK:
        item = _MEMORY_SESSIONS.get(key)
        if item is not None:
            _MEMORY_SESSIONS[key] = (item[0], time.time() + ttl)


def _mark_fallback(reason: Exception) -> None:
    global _FALLBACK_ACTIVE, _FALLBACK_LOGGED
    _FALLBACK_ACTIVE = True
    if not _FALLBACK_LOGGED:
        _FALLBACK_LOGGED = True
        logger.warning(
            "Redis 会话存储不可用，已降级为进程内会话存储（仅限本地开发）：%s",
            reason,
        )


def _run(operation: str, redis_call: Callable[[Any], Any], fallback: Callable[[], Any]):
    settings = get_session_settings()
    if settings["backend"] == "memory":
        return fallback()

    if _FALLBACK_ACTIVE:
        return fallback()

    redis = _redis_module()
    try:
        return redis_call(_get_redis_client())
    except (redis.RedisError, OSError, ValueError) as exc:
        if settings["allow_memory_fallback"]:
            _mark_fallback(exc)
            return fallback()
        raise SessionStoreError(f"会话服务不可用（{operation}）") from exc


def create_session(user_id: int) -> tuple[str, int]:
    token = secrets.token_urlsafe(40)
    ttl = _ttl_seconds()
    key = _session_key(token)
    _run(
        "create_session",
        lambda client: client.set(key, str(user_id), ex=ttl),
        lambda: _memory_set(key, str(user_id), ttl),
    )
    return token, ttl


def get_session_user_id(token: str | None) -> int | None:
    if not token:
        return None
    key = _session_key(token)
    ttl = _ttl_seconds()

    def redis_get(client):
        value = client.get(key)
        if value is not None:
            client.expire(key, ttl)
        return value

    def memory_get():
        value = _memory_get(key)
        if value is not None:
            _memory_touch(key, ttl)
        return value

    value = _run("get_session", redis_get, memory_get)
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        delete_session(token)
        return None


def delete_session(token: str | None) -> None:
    if not token:
        return
    key = _session_key(token)
    _run(
        "delete_session",
        lambda client: client.delete(key),
        lambda: _memory_delete(key),
    )


def reset_for_tests() -> None:
    global _REDIS_CLIENT, _FALLBACK_ACTIVE, _FALLBACK_LOGGED
    with _MEMORY_LOCK:
        _MEMORY_SESSIONS.clear()
    _REDIS_CLIENT = None
    _FALLBACK_ACTIVE = False
    _FALLBACK_LOGGED = False
