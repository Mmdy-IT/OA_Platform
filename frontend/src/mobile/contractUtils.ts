import type { ContractStatus } from "../types";

export type MobileTone = "pending" | "running" | "done" | "warning" | "muted";

export const STATUS_LABEL: Record<ContractStatus, string> = {
  draft: "草稿",
  pending: "待审核",
  approved: "已通过",
  rejected: "已驳回",
  canceled: "已撤销",
};

export function statusTone(status: ContractStatus): MobileTone {
  if (status === "pending") return "pending";
  if (status === "approved") return "done";
  if (status === "rejected") return "warning";
  return "muted";
}

export function statusLabel(status: string): string {
  return STATUS_LABEL[status as ContractStatus] || status || "—";
}

export function compactDate(value: string | null | undefined): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return `${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")} ${String(parsed.getHours()).padStart(2, "0")}:${String(parsed.getMinutes()).padStart(2, "0")}`;
}
