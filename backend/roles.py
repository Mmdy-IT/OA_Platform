from __future__ import annotations

import json
from typing import Any, Iterable


ROLE_ADMIN = "系统管理员"
ROLE_LEGAL = "法务人员"
ROLE_BUSINESS = "业务人员"
ROLE_DEPARTMENT_HEAD = "部门负责人"

DEFAULT_ROLE_NAMES: tuple[str, ...] = (
    ROLE_ADMIN,
    ROLE_LEGAL,
    ROLE_BUSINESS,
    ROLE_DEPARTMENT_HEAD,
)

LEGACY_ROLE_ALIASES: dict[str, str] = {
    "admin": ROLE_ADMIN,
    "legal": ROLE_LEGAL,
    "business": ROLE_BUSINESS,
    "department_head": ROLE_DEPARTMENT_HEAD,
}

ROLE_PRIORITY: dict[str, int] = {
    ROLE_ADMIN: 0,
    ROLE_LEGAL: 1,
    ROLE_DEPARTMENT_HEAD: 2,
    ROLE_BUSINESS: 3,
}


def normalize_role(value: Any, default: str = ROLE_BUSINESS) -> str:
    text = str(value or "").strip()
    if not text:
        return default
    return LEGACY_ROLE_ALIASES.get(text, text)[:40]


def normalize_roles(
    values: Iterable[Any] | None,
    *,
    default: str | None = None,
) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for value in values or ():
        role = normalize_role(value, default="")
        if not role or role in seen:
            continue
        seen.add(role)
        result.append(role)
    if not result and default:
        result.append(normalize_role(default))
    return result


def parse_roles_json(raw: Any) -> list[str]:
    if isinstance(raw, (list, tuple, set)):
        return normalize_roles(raw)
    if raw is None or str(raw).strip() == "":
        return []
    try:
        values = json.loads(str(raw))
    except (TypeError, ValueError, json.JSONDecodeError):
        return []
    if not isinstance(values, list):
        return []
    return normalize_roles(values)


def roles_from_values(role: Any = "", roles_json: Any = None) -> list[str]:
    roles = parse_roles_json(roles_json)
    if roles:
        return roles
    return normalize_roles([role], default=ROLE_BUSINESS)


def primary_role(roles: Iterable[Any] | None) -> str:
    normalized = normalize_roles(roles, default=ROLE_BUSINESS)
    return min(normalized, key=lambda role: ROLE_PRIORITY.get(role, 100))


def roles_for_user(user: dict | None) -> list[str]:
    if not user:
        return []
    return roles_from_values(
        user.get("role"),
        user.get("roles_json") if "roles_json" in user else user.get("roles"),
    )


def has_role(user: dict | None, role: str) -> bool:
    target = normalize_role(role, default="")
    if not target:
        return False
    return target in roles_for_user(user)


def has_any_role(user: dict | None, *roles: str) -> bool:
    targets = {normalize_role(role, default="") for role in roles}
    targets.discard("")
    if not targets:
        return False
    return bool(targets.intersection(roles_for_user(user)))


def legacy_role_key(role: Any) -> str:
    name = normalize_role(role)
    for key, value in LEGACY_ROLE_ALIASES.items():
        if value == name:
            return key
    return name
