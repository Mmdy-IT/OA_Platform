import {
  ArrowLeftOutlined,
  DownOutlined,
  MoreOutlined,
  PlusOutlined,
  RightOutlined,
} from "@ant-design/icons";
import type { ApprovalFormField } from "../types";

interface ApprovalPhonePreviewProps {
  name: string;
  description?: string;
  category?: string;
  fields: ApprovalFormField[];
  variant?: "phone" | "embedded";
}

const PLACEHOLDERS: Record<ApprovalFormField["type"], string> = {
  text: "请输入",
  textarea: "请输入",
  number: "请输入数字",
  amount: "请输入金额",
  date: "请选择日期",
  select: "请选择",
  multi_select: "请选择（可多选）",
  attachment: "上传附件",
  description: "",
};

function FieldLabel({ field }: { field: ApprovalFormField }) {
  return (
    <span className="approval-phone-label">
      {field.label}
      {field.required && <em>*</em>}
    </span>
  );
}

function PhoneField({ field }: { field: ApprovalFormField }) {
  const placeholder = field.placeholder || PLACEHOLDERS[field.type];

  if (field.type === "description") {
    return (
      <div className="approval-phone-description">
        {placeholder || "填写说明"}
      </div>
    );
  }

  if (field.type === "textarea") {
    return (
      <div className="approval-phone-field is-block">
        <FieldLabel field={field} />
        <div className="approval-phone-textarea">{placeholder}</div>
      </div>
    );
  }

  if (field.type === "attachment") {
    return (
      <div className="approval-phone-field is-block">
        <FieldLabel field={field} />
        <div className="approval-phone-upload">
          <PlusOutlined />
          <span>上传附件</span>
        </div>
      </div>
    );
  }

  const isSelect = field.type === "select" || field.type === "multi_select";
  const isDate = field.type === "date";

  return (
    <div className="approval-phone-field">
      <FieldLabel field={field} />
      <span className={`approval-phone-value ${isSelect ? "is-select" : ""}`}>
        <span>{placeholder}</span>
        {isSelect ? <DownOutlined /> : isDate ? <RightOutlined /> : null}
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
}: ApprovalPhonePreviewProps) {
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
              fields.map((field) => <PhoneField key={field.key} field={field} />)
            ) : (
              <div className="approval-phone-empty">暂无表单字段</div>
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
