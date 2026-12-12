import dayjs from "dayjs";
import type {
  ApprovalBankAccountValue,
  ApprovalFormField,
  ApprovalRelatedFieldDisplay,
  ApprovalRelatedValue,
  BankAccountType,
  RelatedApprovalScope,
} from "./types";

export interface ApprovalOptionMapping {
  option: string;
  target_options: string[];
}

export interface ApprovalOptionLinkage {
  target_field_key: string;
  mappings: ApprovalOptionMapping[];
}

export interface UploadedApprovalFile {
  name: string;
  stored_name: string;
  size: number;
  content_type: string;
}

export type ApprovalFormValue =
  | string
  | number
  | string[]
  | UploadedApprovalFile[]
  | ApprovalBankAccountValue
  | ApprovalRelatedValue
  | null;

export function defaultValueForField(
  field: ApprovalFormField,
  currentUserName: string,
  currentDepartment = "",
): ApprovalFormValue {
  const settings = field.settings || {};
  if (field.type === "date" && settings.default_type === "today") {
    return dayjs().format("YYYY-MM-DD");
  }
  if (
    settings.default_type === "specified" &&
    Array.isArray(settings.default_user_ids) &&
    settings.default_user_ids.length
  ) {
    return String(settings.default_user_ids[0]);
  }
  if (settings.default_type === "initiator") return currentUserName;
  if (field.type === "contact") {
    return field.default_value || currentUserName;
  }
  if (field.type === "department") {
    if (
      settings.default_type === "initiator_department" &&
      currentDepartment.trim()
    ) {
      return toDepartmentValue(
        settings.multiple === true ? [currentDepartment] : currentDepartment,
        settings.multiple === true,
      );
    }
    return toDepartmentValue(
      settings.default_selection ?? null,
      settings.multiple === true,
    );
  }
  if (field.type === "multi_select") return [];
  if (field.type === "related_approval") return null;
  if (field.type === "attachment" || field.type === "image") return [];
  return field.default_value || "";
}

export function isEmptyApprovalValue(
  value: ApprovalFormValue | undefined,
): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") {
    return !Object.values(value).some((item) => String(item ?? "").trim());
  }
  return false;
}

export function isApprovalValueMissing(
  field: ApprovalFormField,
  value: unknown,
): boolean {
  if (field.type === "department") {
    return !toDepartmentValue(value, field.settings?.multiple === true);
  }
  if (field.type === "bank_account") {
    return !toApprovalBankAccountValue(value);
  }
  if (field.type === "related_approval") {
    // 历史表单里可能是手填的文本，按非空即已填写处理。
    if (typeof value === "string") return !value.trim();
    return !toApprovalRelatedValue(value);
  }
  return isEmptyApprovalValue(value as ApprovalFormValue | undefined);
}

export const BANK_ACCOUNT_TYPE_LABELS: Record<BankAccountType, string> = {
  personal: "个人账户",
  corporate: "对公账户",
};

export function bankAccountTail(accountNumber: string): string {
  const digits = String(accountNumber || "").replace(/\D/g, "");
  return digits.slice(-4);
}

export function toApprovalBankAccountValue(
  value: unknown,
): ApprovalBankAccountValue | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const accountType = String(raw.account_type || "");
  const accountNumber = String(raw.account_number || "").trim();
  if (!accountNumber) return null;
  return {
    account_type: accountType === "corporate" ? "corporate" : "personal",
    account_name: String(raw.account_name || "").trim(),
    account_number: accountNumber,
    bank_name: String(raw.bank_name || "").trim(),
    region: String(raw.region || "").trim(),
    branch_name: String(raw.branch_name || "").trim(),
    remark: String(raw.remark || "").trim(),
    account_id:
      raw.account_id === undefined || raw.account_id === null
        ? undefined
        : Number(raw.account_id),
  };
}

export function formatBankAccountValue(
  value: ApprovalBankAccountValue,
): string {
  const parts = [
    BANK_ACCOUNT_TYPE_LABELS[value.account_type],
    `户名：${value.account_name}`,
    `账号：${value.account_number}`,
    `开户银行：${value.bank_name}`,
  ];
  if (value.region) parts.push(`开户地区：${value.region}`);
  if (value.branch_name) parts.push(`开户支行：${value.branch_name}`);
  if (value.remark) parts.push(`备注：${value.remark}`);
  return parts.filter(Boolean).join(" ｜ ");
}

export const RELATED_APPROVAL_STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  pending: "审批中",
  approved: "已通过",
  rejected: "已驳回",
  canceled: "已撤销",
};

export function relatedApprovalStatusLabel(status: string): string {
  return RELATED_APPROVAL_STATUS_LABELS[String(status || "")] || String(status || "");
}

export function toApprovalRelatedValue(value: unknown): ApprovalRelatedValue | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const requestId = Number(raw.request_id || 0);
  const title = String(raw.title || "").trim();
  if (!requestId || !title) return null;
  const fields: ApprovalRelatedFieldDisplay[] = Array.isArray(raw.fields)
    ? raw.fields
        .map((item) => {
          const field = (item || {}) as Record<string, unknown>;
          return {
            label: String(field.label || "").trim(),
            value: String(field.value ?? "").trim(),
          };
        })
        .filter((item) => item.label && item.value)
    : [];
  return {
    request_id: requestId,
    request_no: String(raw.request_no || "").trim(),
    title,
    catalog_id: Number(raw.catalog_id || 0),
    catalog_name: String(raw.catalog_name || "").trim(),
    status: String(raw.status || "").trim(),
    submitter_name: String(raw.submitter_name || "").trim(),
    submitter_department: String(raw.submitter_department || "").trim(),
    submitted_at: String(raw.submitted_at || "").trim(),
    fields,
  };
}

export function relatedApprovalMeta(value: ApprovalRelatedValue): string {
  const parts = [value.catalog_name, value.request_no, value.submitter_name].filter(
    Boolean,
  );
  const date = dayjs(value.submitted_at);
  parts.push(date.isValid() ? date.format("YYYY-MM-DD") : "");
  return parts.filter(Boolean).join(" · ");
}

export interface RelatedApprovalConfig {
  scopes: RelatedApprovalScope[];
  scopeEnabled: boolean;
  onlyApproved: boolean;
}

export function relatedApprovalConfig(
  field: ApprovalFormField,
): RelatedApprovalConfig {
  const settings = field.settings || {};
  const rawScopes = Array.isArray(settings.related_scopes)
    ? (settings.related_scopes as unknown[])
    : [];
  const scopes: RelatedApprovalScope[] = [];
  const seen = new Set<number>();
  rawScopes.forEach((item) => {
    if (!item || typeof item !== "object") return;
    const raw = item as Record<string, unknown>;
    const catalogId = Number(raw.catalog_id || 0);
    if (!catalogId || seen.has(catalogId)) return;
    seen.add(catalogId);
    scopes.push({
      catalog_id: catalogId,
      fields: Array.isArray(raw.fields) ? raw.fields.map(String) : [],
    });
  });
  return {
    scopes,
    scopeEnabled: settings.scope_enabled !== false,
    onlyApproved: settings.only_approved === true,
  };
}

export function formatRelatedApprovalValue(
  value: ApprovalRelatedValue,
): string {
  const parts = [
    value.title,
    value.request_no ? `单号：${value.request_no}` : "",
    value.submitter_name ? `提交人：${value.submitter_name}` : "",
    value.status ? `状态：${relatedApprovalStatusLabel(value.status)}` : "",
    ...value.fields.map((item) => `${item.label}：${item.value}`),
  ];
  return parts.filter(Boolean).join(" ｜ ");
}

export function toDepartmentValue(
  value: unknown,
  multiple: boolean,
): string | string[] | null {
  const list = Array.isArray(value)
    ? value.map((item) => String(item ?? "").trim()).filter(Boolean)
    : String(value ?? "").trim()
      ? [String(value).trim()]
      : [];
  const unique = Array.from(new Set(list));
  if (!unique.length) return null;
  return multiple ? unique : unique[0];
}

export function departmentLeafLabel(path: string): string {
  const parts = String(path || "").split("/").filter(Boolean);
  return parts[parts.length - 1] || String(path || "");
}

export function formatDepartmentValue(value: unknown): string {
  const list = Array.isArray(value)
    ? value.map((item) => String(item ?? "").trim()).filter(Boolean)
    : [String(value ?? "").trim()].filter(Boolean);
  return list.join("、");
}

export function optionLinkagesFor(
  field: ApprovalFormField,
): ApprovalOptionLinkage[] {
  const raw = field.settings?.option_linkages;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const targetFieldKey = String(
        (item as { target_field_key?: unknown }).target_field_key || "",
      ).trim();
      const rawMappings = (item as { mappings?: unknown }).mappings;
      const mappings = Array.isArray(rawMappings)
        ? rawMappings
            .map((mapping) => {
              if (!mapping || typeof mapping !== "object") return null;
              const option = String(
                (mapping as { option?: unknown }).option || "",
              ).trim();
              const rawTargetOptions = (
                mapping as { target_options?: unknown }
              ).target_options;
              const targetOptions = Array.isArray(rawTargetOptions)
                ? (rawTargetOptions
                    .map((value) => String(value || "").trim())
                    .filter(Boolean) as string[])
                : [];
              if (!option) return null;
              return {
                option,
                target_options: Array.from(new Set(targetOptions)),
              };
            })
            .filter((mapping): mapping is ApprovalOptionMapping =>
              Boolean(mapping),
            )
        : [];
      if (!targetFieldKey) return null;
      return { target_field_key: targetFieldKey, mappings };
    })
    .filter((item): item is ApprovalOptionLinkage => Boolean(item));
}

export function selectedApprovalOptions(
  field: ApprovalFormField,
  value: unknown,
): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }
  const text = value == null ? "" : String(value).trim();
  if (!text) return [];
  if (field.type === "multi_select") {
    return text
      .split("、")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [text];
}

function conditionMatches(
  value: unknown,
  operator: string,
  target: string,
): boolean {
  const values = Array.isArray(value)
    ? value.map((item) => String(item ?? ""))
    : [];
  const text = value == null ? "" : String(value);
  const empty = Array.isArray(value)
    ? value.length === 0
    : text.trim() === "";
  if (operator === "empty") return empty;
  if (operator === "not_empty") return !empty;
  if (operator === "eq") {
    return Array.isArray(value)
      ? values.includes(target)
      : text.trim() === target.trim();
  }
  if (operator === "ne") {
    return Array.isArray(value)
      ? !values.includes(target)
      : text.trim() !== target.trim();
  }
  if (operator === "contains") {
    return Array.isArray(value)
      ? values.includes(target)
      : text.includes(target);
  }
  const left = Number(text);
  const right = Number(target);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
  if (operator === "gt") return left > right;
  if (operator === "gte") return left >= right;
  if (operator === "lt") return left < right;
  if (operator === "lte") return left <= right;
  return false;
}

export function buildApprovalFieldVisibility(
  fields: ApprovalFormField[],
  values: Record<string, unknown>,
): Map<string, boolean> {
  const result = new Map<string, boolean>();
  for (const field of fields) {
    let visible = true;
    if (field.visibility?.field_key) {
      const matched = conditionMatches(
        values[field.visibility.field_key],
        field.visibility.operator,
        field.visibility.value,
      );
      visible =
        field.visibility.action === "hide" ? !matched : matched;
    }
    result.set(field.key, visible);
  }
  return result;
}

export function isApprovalFieldVisible(
  field: ApprovalFormField,
  fields: ApprovalFormField[],
  values: Record<string, unknown>,
): boolean {
  return buildApprovalFieldVisibility(fields, values).get(field.key) ?? true;
}

export function approvalOptionsForField(
  field: ApprovalFormField,
  fields: ApprovalFormField[],
  values: Record<string, unknown>,
): string[] {
  if (field.type !== "select" && field.type !== "multi_select") {
    return field.options;
  }
  const controllers = fields.filter(
    (controller) =>
      controller.key !== field.key &&
      optionLinkagesFor(controller).some(
        (linkage) => linkage.target_field_key === field.key,
      ),
  );
  for (const controller of controllers) {
    const selected = selectedApprovalOptions(
      controller,
      values[controller.key],
    );
    if (!selected.length) continue;
    const linkage = optionLinkagesFor(controller).find(
      (item) => item.target_field_key === field.key,
    );
    if (!linkage) continue;
    const matched = linkage.mappings.filter((mapping) =>
      selected.includes(mapping.option),
    );
    if (!matched.length) return field.options;
    const allowed = Array.from(
      new Set(matched.flatMap((mapping) => mapping.target_options)),
    );
    const allowedSet = new Set(allowed);
    return [
      ...field.options.filter((option) => allowedSet.has(option)),
      ...allowed.filter((option) => !field.options.includes(option)),
    ];
  }
  return field.options;
}

export function displayApprovalValue(
  field: ApprovalFormField,
  value: unknown,
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (field.type === "attachment" || field.type === "image") {
    if (Array.isArray(value)) {
      return value
        .map((item) =>
          typeof item === "object" && item
            ? String((item as { name?: string }).name || "")
            : String(item),
        )
        .filter(Boolean)
        .join("、");
    }
  }
  if (field.type === "bank_account") {
    const account = toApprovalBankAccountValue(value);
    if (account) return formatBankAccountValue(account);
  }
  if (field.type === "related_approval") {
    const related = toApprovalRelatedValue(value);
    if (related) return formatRelatedApprovalValue(related);
  }
  if (Array.isArray(value)) return value.map(String).join("、");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
