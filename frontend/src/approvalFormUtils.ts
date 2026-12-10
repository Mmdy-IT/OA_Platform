import dayjs from "dayjs";
import type { ApprovalFormField } from "./types";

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
  | null;

export function defaultValueForField(
  field: ApprovalFormField,
  currentUserName: string,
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
  if (field.type === "multi_select") return [];
  if (field.type === "attachment" || field.type === "image") return [];
  return field.default_value || "";
}

export function isEmptyApprovalValue(
  value: ApprovalFormValue | undefined,
): boolean {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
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
  if (Array.isArray(value)) return value.map(String).join("、");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
