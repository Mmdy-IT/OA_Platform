import type { ApprovalFieldType, ApprovalFormField } from "./types";

export interface ApprovalFieldGroup {
  name: string;
  items: { type: ApprovalFieldType; label: string }[];
}

// 飞书云文档「文档」控件暂时下线；待接入飞书文档选择器与 Drive API 后再启用。
export const APPROVAL_FIELD_GROUPS: ApprovalFieldGroup[] = [
  {
    name: "文本",
    items: [
      { type: "text", label: "单行文本" },
      { type: "textarea", label: "多行文本" },
      { type: "description", label: "说明" },
    ],
  },
  {
    name: "数值",
    items: [
      { type: "number", label: "数字" },
      { type: "amount", label: "金额" },
      { type: "formula", label: "计算公式" },
    ],
  },
  {
    name: "选项",
    items: [
      { type: "select", label: "单选" },
      { type: "multi_select", label: "多选" },
    ],
  },
  {
    name: "日期",
    items: [
      { type: "date", label: "日期" },
      { type: "date_range", label: "日期区间" },
    ],
  },
  {
    name: "其他",
    items: [
      { type: "table", label: "明细/表格" },
      { type: "bitable", label: "引用多维表格" },
      { type: "image", label: "图片/视频" },
      { type: "attachment", label: "附件" },
      { type: "department", label: "部门" },
      { type: "contact", label: "联系人" },
      { type: "related_approval", label: "关联审批" },
      { type: "address", label: "地址" },
      { type: "location", label: "定位" },
      { type: "bank_account", label: "收款账户" },
      { type: "phone", label: "电话" },
      { type: "serial_number", label: "流水号" },
    ],
  },
];

export const APPROVAL_FIELD_TYPES = APPROVAL_FIELD_GROUPS.flatMap(
  (group) => group.items,
);

export function approvalFieldLabel(type: ApprovalFieldType): string {
  return (
    APPROVAL_FIELD_TYPES.find((item) => item.type === type)?.label || "控件"
  );
}

const OPTION_TYPES: ApprovalFieldType[] = ["select", "multi_select"];

// 关联审批的「展示字段」只列可平铺成文本的控件。
export const RELATED_HIDDEN_FIELD_TYPES: ApprovalFieldType[] = [
  "description",
  "attachment",
  "image",
  "table",
  "bitable",
  "related_approval",
];
const NON_REQUIRED_TYPES: ApprovalFieldType[] = [
  "description",
  "formula",
  "serial_number",
];

function defaultApprovalPlaceholder(type: ApprovalFieldType): string {
  if (type === "description") return "填写说明文字";
  if (type === "serial_number") return "系统自动生成";
  if (type === "formula") return "自动计算";
  if (type === "department" || type === "contact") return "请选择";
  if (type === "bank_account") return "请选择收款账户";
  if (type === "related_approval") return "请选择关联审批";
  if (OPTION_TYPES.includes(type)) return "请选择";
  return "请输入";
}

export function normalizeApprovalFieldPlaceholder(
  field: ApprovalFormField,
): ApprovalFormField {
  if (
    (field.type === "select" || field.type === "multi_select") &&
    (!field.placeholder || field.placeholder === "请输入")
  ) {
    return { ...field, placeholder: "请选择" };
  }
  return field;
}

export function createApprovalField(type: ApprovalFieldType): ApprovalFormField {
  const label = approvalFieldLabel(type);
  return {
    key: `field_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    label,
    type,
    required: !NON_REQUIRED_TYPES.includes(type),
    placeholder: defaultApprovalPlaceholder(type),
    options: OPTION_TYPES.includes(type) ? ["选项一", "选项二"] : [],
    default_value: "",
    settings: {},
    visibility: null,
  };
}
