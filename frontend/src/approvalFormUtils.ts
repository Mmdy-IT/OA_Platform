import dayjs from "dayjs";
import type { ApprovalFormField } from "./types";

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
