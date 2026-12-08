import type { Role, User } from "./types";

export const ROLE_ADMIN = "系统管理员";
export const ROLE_LEGAL = "法务人员";
export const ROLE_BUSINESS = "业务人员";
export const ROLE_DEPARTMENT_HEAD = "部门负责人";

export const DEFAULT_ROLE_NAMES: Role[] = [
  ROLE_ADMIN,
  ROLE_LEGAL,
  ROLE_BUSINESS,
  ROLE_DEPARTMENT_HEAD,
];

const LEGACY_ROLE_ALIASES: Record<string, string> = {
  admin: ROLE_ADMIN,
  legal: ROLE_LEGAL,
  business: ROLE_BUSINESS,
  department_head: ROLE_DEPARTMENT_HEAD,
};

const ROLE_SHORT_NAMES: Record<string, string> = {
  [ROLE_ADMIN]: "管理员",
  [ROLE_LEGAL]: "法务",
  [ROLE_BUSINESS]: "业务",
  [ROLE_DEPARTMENT_HEAD]: "负责人",
};

const ROLE_TONES: Record<string, string> = {
  [ROLE_ADMIN]: "admin",
  [ROLE_LEGAL]: "legal",
  [ROLE_BUSINESS]: "business",
  [ROLE_DEPARTMENT_HEAD]: "department_head",
};

export function normalizeRole(value: string | null | undefined): string {
  const text = String(value || "").trim();
  return LEGACY_ROLE_ALIASES[text] || text;
}

export function normalizeRoles(values: Array<string | null | undefined> | null | undefined): Role[] {
  const seen = new Set<string>();
  const result: Role[] = [];
  for (const value of values || []) {
    const role = normalizeRole(value);
    if (!role || seen.has(role)) continue;
    seen.add(role);
    result.push(role);
  }
  return result;
}

export function userRoles(user: Pick<User, "role" | "roles"> | null | undefined): Role[] {
  if (!user) return [];
  const roles = normalizeRoles(user.roles);
  return roles.length ? roles : normalizeRoles([user.role]);
}

export function hasRole(
  user: Pick<User, "role" | "roles"> | null | undefined,
  role: string,
): boolean {
  const target = normalizeRole(role);
  return Boolean(target) && userRoles(user).includes(target);
}

export function hasAnyRole(
  user: Pick<User, "role" | "roles"> | null | undefined,
  roles: string[],
): boolean {
  const targets = new Set(roles.map(normalizeRole).filter(Boolean));
  return userRoles(user).some((role) => targets.has(role));
}

export function roleLabel(role: string | null | undefined): string {
  const normalized = normalizeRole(role);
  return normalized || ROLE_BUSINESS;
}

export function roleShort(role: string | null | undefined): string {
  const normalized = normalizeRole(role);
  return ROLE_SHORT_NAMES[normalized] || normalized;
}

export function roleTone(role: string | null | undefined): string {
  const normalized = normalizeRole(role);
  return ROLE_TONES[normalized] || "custom";
}

export function roleOptions(extraRoles: string[] = []): { value: string; label: string }[] {
  return normalizeRoles([...DEFAULT_ROLE_NAMES, ...extraRoles]).map((role) => ({
    value: role,
    label: role,
  }));
}
