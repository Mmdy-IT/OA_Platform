import {
  ArrowLeftOutlined,
  DownOutlined,
  MoreOutlined,
  PlusOutlined,
  RightOutlined,
  TeamOutlined,
  UserAddOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { optionLinkagesFor } from "../approvalFormUtils";
import type { ApprovalFieldType, ApprovalFormField } from "../types";

interface ApprovalPhonePreviewProps {
  name: string;
  description?: string;
  category?: string;
  fields: ApprovalFormField[];
  variant?: "phone" | "embedded";
  interactive?: boolean;
  selectedKey?: string | null;
  onSelectField?: (key: string) => void;
}

const PLACEHOLDERS: Record<ApprovalFieldType, string> = {
  text: "请输入",
  textarea: "请输入",
  number: "请输入数字",
  amount: "请输入金额",
  formula: "自动计算",
  date: "请选择日期",
  date_range: "请选择日期区间",
  select: "请选择",
  multi_select: "请选择",
  attachment: "上传附件",
  description: "",
  table: "填写明细",
  image: "上传图片/视频",
  department: "请选择",
  contact: "请选择",
  related_approval: "请选择关联审批",
  address: "请选择地址",
  location: "获取定位",
  bank_account: "请选择收款账户",
  phone: "请输入电话",
  serial_number: "系统自动生成",
  bitable: "选择多维表格",
};

const CHEVRON_TYPES: ApprovalFieldType[] = [
  "date",
  "date_range",
  "address",
  "location",
  "bitable",
];

const DOWN_TYPES: ApprovalFieldType[] = [
  "select",
  "multi_select",
  "department",
  "contact",
  "related_approval",
  "bank_account",
];

function FieldLabel({
  field,
  linkageSources = [],
}: {
  field: ApprovalFormField;
  linkageSources?: string[];
}) {
  return (
    <span className="approval-phone-label">
      {field.label}
      {field.required && <em>*</em>}
      {linkageSources.length > 0 && (
        <span
          className="approval-phone-linkage-badge"
          title={`选项关联：${linkageSources.join("；")}`}
        >
          选项关联
        </span>
      )}
    </span>
  );
}

function VisibilityBadge({ field }: { field: ApprovalFormField }) {
  if (!field.visibility?.field_key) return null;
  return (
    <span
      className={`approval-phone-field-badge ${
        field.visibility.action === "hide" ? "is-hide" : ""
      }`}
    >
      {field.visibility.action === "hide" ? "隐藏" : "显示"}
    </span>
  );
}

function PhoneField({
  field,
  interactive,
  selected,
  onSelectField,
  linkageSources,
}: {
  field: ApprovalFormField;
  interactive?: boolean;
  selected?: boolean;
  onSelectField?: (key: string) => void;
  linkageSources?: string[];
}) {
  const rawPlaceholder = field.placeholder?.trim() || "";
  const placeholderHint =
    (["department", "contact", "select", "multi_select", "bank_account", "related_approval"].includes(
      field.type,
    ) &&
    rawPlaceholder === "请输入"
      ? ""
      : rawPlaceholder);
  const dateDefault =
    field.type === "date" && field.settings?.default_type === "today"
      ? dayjs().format("YYYY-MM-DD")
      : "";
  const placeholder = (
    (field.type === "contact" ? "" : field.default_value?.trim() || dateDefault) ||
    placeholderHint ||
    PLACEHOLDERS[field.type]
  ).trim();
  const className = [
    "approval-phone-field",
    interactive ? "is-selectable" : "",
    selected ? "is-selected" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const handleClick = interactive ? () => onSelectField?.(field.key) : undefined;

  if (field.type === "description") {
    return (
      <div className={className} onClick={handleClick}>
        <VisibilityBadge field={field} />
        {linkageSources?.length ? (
          <span
            className="approval-phone-linkage-badge"
            title={`选项关联：${linkageSources.join("；")}`}
          >
            选项关联
          </span>
        ) : null}
        <div className="approval-phone-description">
          {placeholder || "填写说明"}
        </div>
      </div>
    );
  }

  if (field.type === "textarea") {
    return (
      <div className={`${className} is-block`} onClick={handleClick}>
        <VisibilityBadge field={field} />
        <FieldLabel field={field} linkageSources={linkageSources} />
        <div className="approval-phone-textarea">{placeholder}</div>
      </div>
    );
  }

  if (field.type === "attachment" || field.type === "image") {
    return (
      <div className={`${className} is-block`} onClick={handleClick}>
        <VisibilityBadge field={field} />
        <FieldLabel field={field} linkageSources={linkageSources} />
        <div className="approval-phone-upload">
          <PlusOutlined />
          <span>{field.type === "image" ? "上传图片/视频" : "上传附件"}</span>
        </div>
      </div>
    );
  }

  if (field.type === "table") {
    const storedColumns = field.settings?.columns_data;
    const columns = Array.isArray(storedColumns)
      ? storedColumns
          .map((column) =>
            typeof column === "object" && column
              ? String((column as { title?: string }).title || "")
              : "",
          )
          .filter(Boolean)
          .slice(0, 3)
      : String(field.settings?.columns || "名称、数量、金额")
          .split(/[、,]/)
          .map((item) => item.trim())
          .filter(Boolean)
          .slice(0, 3);
    return (
      <div className={`${className} is-block`} onClick={handleClick}>
        <VisibilityBadge field={field} />
        <FieldLabel field={field} linkageSources={linkageSources} />
        <div className="approval-phone-table">
          <div className="approval-phone-table-row is-head">
            {columns.map((column) => (
              <span key={column}>{column}</span>
            ))}
          </div>
          <div className="approval-phone-table-row">
            {columns.map((column) => (
              <span key={column}>—</span>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (field.type === "location") {
    return (
      <div className={className} onClick={handleClick}>
        <VisibilityBadge field={field} />
        <FieldLabel field={field} linkageSources={linkageSources} />
        <span className="approval-phone-location">
          <span className="approval-phone-location-dot" />
          获取定位
        </span>
      </div>
    );
  }

  return (
    <div className={className} onClick={handleClick}>
      <VisibilityBadge field={field} />
      <FieldLabel field={field} linkageSources={linkageSources} />
      <span className="approval-phone-value">
        {field.type === "department" ? (
          <span className="approval-phone-picker-icon">
            <TeamOutlined />
          </span>
        ) : field.type === "contact" ? (
          <span className="approval-phone-picker-icon">
            <UserAddOutlined />
          </span>
        ) : null}
        <span>{placeholder}</span>
        {DOWN_TYPES.includes(field.type) ? (
          <DownOutlined />
        ) : CHEVRON_TYPES.includes(field.type) ? (
          <RightOutlined />
        ) : null}
      </span>
    </div>
  );
}

export function ApprovalPhonePreview({
  name,
  description,
  category,
  fields,
  variant = "phone",
  interactive,
  selectedKey,
  onSelectField,
}: ApprovalPhonePreviewProps) {
  const linkageSources = new Map<string, string[]>();
  for (const controller of fields) {
    for (const linkage of optionLinkagesFor(controller)) {
      const list = linkageSources.get(linkage.target_field_key) || [];
      list.push(controller.label || controller.key);
      linkageSources.set(linkage.target_field_key, list);
    }
  }
  return (
    <div
      className={`approval-phone-preview ${
        variant === "embedded" ? "is-embedded" : ""
      }`}
    >
      <div className="approval-phone-screen">
        <div className="approval-phone-status">
          <span className="approval-phone-time">9:41</span>
          <span className="approval-phone-status-icons">
            <span className="approval-phone-signal">
              <i />
              <i />
              <i />
            </span>
            <span className="approval-phone-wifi" />
            <span className="approval-phone-battery" />
          </span>
        </div>

        <div className="approval-phone-nav">
          <ArrowLeftOutlined />
          <strong>审批</strong>
          <MoreOutlined />
        </div>

        <div className="approval-phone-scroll">
          <section className="approval-phone-hero">
            <span className="approval-phone-kicker">
              {category || "审批申请"}
            </span>
            <h3>{name || "未命名审批"}</h3>
            <p>{description || "填写以下信息后提交审批"}</p>
            <div className="approval-phone-submitter">
              <span className="approval-phone-avatar">我</span>
              <div>
                <small>发起人</small>
                <strong>当前用户</strong>
              </div>
              <span className="approval-phone-submit-time">刚刚</span>
            </div>
          </section>

          <section className="approval-phone-form-card">
            <div className="approval-phone-card-title">
              <span>表单信息</span>
              <small>{fields.length} 项</small>
            </div>
            {fields.length ? (
              fields.map((field) => (
                <PhoneField
                  key={field.key}
                  field={field}
                  interactive={interactive}
                  selected={selectedKey === field.key}
                  onSelectField={onSelectField}
                  linkageSources={linkageSources.get(field.key)}
                />
              ))
            ) : (
              <div className="approval-phone-empty">
                点击左侧控件添加到表单
              </div>
            )}
          </section>

          <div className="approval-phone-tip">提交后将进入审批流程</div>
        </div>

        <div className="approval-phone-footer">
          <button type="button" className="approval-phone-draft">
            存草稿
          </button>
          <button type="button" className="approval-phone-submit">
            提交
          </button>
        </div>
      </div>
    </div>
  );
}
