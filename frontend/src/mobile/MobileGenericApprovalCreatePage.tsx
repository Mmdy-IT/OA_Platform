import {
  ArrowLeftOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  SaveOutlined,
  SendOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  DatePicker,
  Input,
  InputNumber,
  Modal,
  Select,
  Skeleton,
  Tag,
  Upload,
  message,
} from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  approvalOptionsForField,
  buildApprovalFieldVisibility,
  defaultValueForField,
  isApprovalValueMissing,
  relatedApprovalConfig,
  type ApprovalFormValue,
  type UploadedApprovalFile,
} from "../approvalFormUtils";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { ApprovalMemberTreePicker } from "../components/ApprovalMemberTreePicker";
import { BankAccountField } from "../components/BankAccountField";
import { DepartmentTreePicker } from "../components/DepartmentTreePicker";
import { RelatedApprovalField } from "../components/RelatedApprovalField";
import type {
  ApprovalDepartmentNode,
  ApprovalFormField,
  ContractApproverRequirement,
  GenericApprovalDefinition,
} from "../types";

export function MobileGenericApprovalCreatePage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const catalogId = Number(searchParams.get("catalog"));
  const draftId = Number(searchParams.get("draft")) || null;
  const [definition, setDefinition] =
    useState<GenericApprovalDefinition | null>(null);
  const [departments, setDepartments] = useState<ApprovalDepartmentNode[]>([]);
  const [values, setValues] = useState<Record<string, ApprovalFormValue>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<number | null>(null);
  const [requirements, setRequirements] = useState<
    ContractApproverRequirement[]
  >([]);
  const [selections, setSelections] = useState<Record<string, number[]>>({});
  const [approverModalOpen, setApproverModalOpen] = useState(false);

  useEffect(() => {
    if (!catalogId && !draftId) {
      setLoading(false);
      setError("请先从发起审批选择审批类型");
      return;
    }
    let active = true;
    const load = async () => {
      const draft = draftId
        ? await api.genericApproval(draftId)
        : null;
      if (
        draft &&
        draft.status !== "draft" &&
        draft.status !== "canceled" &&
        draft.status !== "rejected"
      ) {
        throw new ApiError("该审批已提交，不能继续编辑草稿", 409);
      }
      const definitionResult = await api.genericApprovalDefinition(
        catalogId || draft?.catalog_id || 0,
      );
      const departmentResult = await api.orgDepartments();
      return { draft, definitionResult, departmentResult };
    };
    load()
      .then(({ draft, definitionResult, departmentResult }) => {
        if (!active) return;
        setDefinition(definitionResult);
        setDepartments(departmentResult.items);
        setEditingDraftId(draft?.id ?? null);
        const initial: Record<string, ApprovalFormValue> = {};
        const memberNames = new Map<number, string>();
        const walk = (nodes: ApprovalDepartmentNode[]) => {
          for (const node of nodes) {
            for (const member of node.members) {
              memberNames.set(member.id, member.display_name);
            }
            walk(node.children);
          }
        };
        walk(departmentResult.items);
        for (const field of definitionResult.form_schema) {
          initial[field.key] = defaultValueForField(
            field,
            user?.display_name || "",
            user?.department || "",
          );
          if (draft && field.key in draft.form_values) {
            initial[field.key] = draft.form_values[
              field.key
            ] as ApprovalFormValue;
            continue;
          }
          const settings = field.settings || {};
          if (
            settings.default_type === "specified" &&
            Array.isArray(settings.default_user_ids) &&
            settings.default_user_ids.length
          ) {
            const defaultId = Number(settings.default_user_ids[0]);
            initial[field.key] =
              memberNames.get(defaultId) || String(defaultId);
          }
        }
        setValues(initial);
      })
      .catch((caught) => {
        if (active) {
          setError(
            caught instanceof ApiError
              ? caught.message
              : "审批定义加载失败",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [catalogId, draftId, user?.display_name]);

  const memberById = useMemo(() => {
    const result = new Map<number, string>();
    const walk = (nodes: ApprovalDepartmentNode[]) => {
      for (const node of nodes) {
        for (const member of node.members) {
          result.set(member.id, member.display_name);
        }
        walk(node.children);
      }
    };
    walk(departments);
    return result;
  }, [departments]);

  const fieldVisibility = useMemo(
    () =>
      buildApprovalFieldVisibility(
        definition?.form_schema || [],
        values,
      ),
    [definition, values],
  );

  const selectedIdForName = (name: string): number | null => {
    for (const [id, displayName] of memberById.entries()) {
      if (displayName === name) return id;
    }
    return null;
  };

  const updateValue = (key: string, value: ApprovalFormValue) => {
    setValues((current) => ({ ...current, [key]: value }));
  };

  const validate = (): boolean => {
    if (!definition) return false;
    const missing = definition.form_schema.filter((field) => {
      if (["description", "formula", "serial_number"].includes(field.type)) {
        return false;
      }
      if (fieldVisibility.get(field.key) === false) return false;
      return field.required && isApprovalValueMissing(field, values[field.key]);
    });
    if (missing.length) {
      message.warning(
        `请填写：${missing
          .map((field) => field.label || field.key)
          .join("、")}`,
      );
      return false;
    }
    return true;
  };

  const createRequest = async (
    approverSelections: Record<string, number[]>,
  ) => {
    if (!definition) return;
    setSubmitting(true);
    try {
      const created = editingDraftId
        ? await api.submitGenericApprovalDraft(editingDraftId, {
            form_values: values,
            approver_selections: approverSelections,
          })
        : await api.createGenericApproval({
            catalog_id: definition.id,
            form_values: values,
            approver_selections: approverSelections,
          });
      message.success("审批已提交");
      navigate(`/approval-requests/${created.id}`, { replace: true });
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "提交失败",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const saveDraft = async () => {
    if (!definition) return;
    setSavingDraft(true);
    try {
      const draft = editingDraftId
        ? await api.updateGenericApprovalDraft(editingDraftId, {
            form_values: values,
          })
        : await api.createGenericApproval({
            catalog_id: definition.id,
            form_values: values,
            approver_selections: {},
            status: "draft",
          });
      setEditingDraftId(draft.id);
      message.success("审批草稿已保存");
      navigate(`/approval-requests/${draft.id}`, { replace: true });
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "草稿保存失败",
      );
    } finally {
      setSavingDraft(false);
    }
  };

  const submit = async () => {
    if (!definition || !validate()) return;
    setSubmitting(true);
    try {
      const requirementResult = await api.genericApprovalRequirements(
        definition.id,
        values,
      );
      if (requirementResult.items.length) {
        setRequirements(requirementResult.items);
        setSelections({});
        setApproverModalOpen(true);
        return;
      }
      await createRequest({});
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "提交失败",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const confirmApprovers = async () => {
    const missing = requirements.find(
      (item) => !(selections[item.node_key] || []).length,
    );
    if (missing) {
      message.warning(`请选择「${missing.node_name}」的审批人`);
      return;
    }
    setApproverModalOpen(false);
    await createRequest(selections);
  };

  const renderField = (field: ApprovalFormField) => {
    const value = values[field.key];
    if (field.type === "description") {
      return (
        <div className="mobile-generic-description">
          {field.placeholder || field.label}
        </div>
      );
    }
    if (field.type === "date") {
      return (
        <DatePicker
          value={value ? dayjs(String(value)) : null}
          format="YYYY年MM月DD日"
          style={{ width: "100%" }}
          onChange={(date) =>
            updateValue(field.key, date ? date.format("YYYY-MM-DD") : "")
          }
        />
      );
    }
    if (field.type === "date_range") {
      const range = Array.isArray(value) ? value : [];
      return (
        <DatePicker.RangePicker
          value={
            range.length === 2
              ? [dayjs(String(range[0])), dayjs(String(range[1]))]
              : null
          }
          style={{ width: "100%" }}
          onChange={(dates) =>
            updateValue(
              field.key,
              dates?.[0] && dates?.[1]
                ? [
                    dates[0].format("YYYY-MM-DD"),
                    dates[1].format("YYYY-MM-DD"),
                  ]
                : [],
            )
          }
        />
      );
    }
    if (field.type === "number" || field.type === "amount") {
      return (
        <InputNumber
          value={typeof value === "number" ? value : Number(value) || undefined}
          style={{ width: "100%" }}
          min={0}
          precision={field.type === "amount" ? 2 : undefined}
          onChange={(next) => updateValue(field.key, next ?? null)}
        />
      );
    }
    if (field.type === "select") {
      const options = approvalOptionsForField(
        field,
        definition?.form_schema || [],
        values,
      );
      return (
        <Select
          value={value ? String(value) : undefined}
          options={options.map((item) => ({
            label: item,
            value: item,
          }))}
          style={{ width: "100%" }}
          placeholder="请选择"
          onChange={(next) => updateValue(field.key, next)}
        />
      );
    }
    if (field.type === "multi_select") {
      const options = approvalOptionsForField(
        field,
        definition?.form_schema || [],
        values,
      );
      return (
        <Select
          mode="multiple"
          value={Array.isArray(value) ? (value as string[]) : []}
          options={options.map((item) => ({
            label: item,
            value: item,
          }))}
          style={{ width: "100%" }}
          placeholder="请选择"
          onChange={(next) => updateValue(field.key, next)}
        />
      );
    }
    if (field.type === "department") {
      return (
        <DepartmentTreePicker
          value={value}
          departments={departments}
          multiple={field.settings?.multiple === true}
          leafOnly={field.settings?.level !== "all"}
          onChange={(next) => updateValue(field.key, next)}
        />
      );
    }
    if (field.type === "contact") {
      const selectedId = value ? selectedIdForName(String(value)) : null;
      return (
        <ApprovalMemberTreePicker
          value={selectedId ? [selectedId] : []}
          departments={departments}
          maxCount={1}
          selectedLabels={
            value
              ? [
                  selectedId
                    ? memberById.get(selectedId) || String(value)
                    : String(value),
                ]
              : []
          }
          placeholder="请选择联系人"
          onChange={(ids) =>
            updateValue(field.key, ids[0] ? memberById.get(ids[0]) || "" : "")
          }
        />
      );
    }
    if (field.type === "attachment" || field.type === "image") {
      const files = Array.isArray(value)
        ? (value as UploadedApprovalFile[])
        : [];
      return (
        <div className="mobile-generic-upload">
          <Upload
            multiple
            showUploadList={false}
            beforeUpload={async (file) => {
              try {
                const result = await api.uploadGenericApprovalFiles([
                  file as File,
                ]);
                updateValue(field.key, [...files, ...result.items]);
              } catch (caught) {
                message.error(
                  caught instanceof ApiError
                    ? caught.message
                    : "附件上传失败",
                );
              }
              return Upload.LIST_IGNORE;
            }}
          >
            <Button icon={<CloudUploadOutlined />}>上传附件</Button>
          </Upload>
          {files.length > 0 && (
            <div className="mobile-generic-files">
              {files.map((file) => (
                <Tag
                  key={file.stored_name}
                  closable
                  closeIcon={<DeleteOutlined />}
                  onClose={() =>
                    updateValue(
                      field.key,
                      files.filter(
                        (item) => item.stored_name !== file.stored_name,
                      ),
                    )
                  }
                >
                  {file.name}
                </Tag>
              ))}
            </div>
          )}
        </div>
      );
    }
    if (field.type === "bank_account") {
      return (
        <BankAccountField
          value={value}
          requireBranch={field.settings?.require_branch === true}
          onChange={(next) => updateValue(field.key, next)}
        />
      );
    }
    if (field.type === "related_approval") {
      const config = relatedApprovalConfig(field);
      return (
        <RelatedApprovalField
          value={value}
          scopes={config.scopes}
          scopeEnabled={config.scopeEnabled}
          onlyApproved={config.onlyApproved}
          onChange={(next) => updateValue(field.key, next)}
        />
      );
    }
    if (field.type === "textarea") {
      return (
        <Input.TextArea
          rows={4}
          value={String(value || "")}
          onChange={(event) => updateValue(field.key, event.target.value)}
        />
      );
    }
    return (
      <Input
        value={String(value || "")}
        placeholder={field.placeholder || `请输入${field.label}`}
        onChange={(event) => updateValue(field.key, event.target.value)}
      />
    );
  };

  if (loading) {
    return (
      <div className="mobile-page-body">
        <Skeleton active paragraph={{ rows: 7 }} />
      </div>
    );
  }
  if (error || !definition) {
    return (
      <div className="mobile-page-body">
        <div className="mobile-empty-note">{error || "审批不存在"}</div>
        <button
          type="button"
          className="mobile-generic-back"
          onClick={() => navigate("/approvals/launch")}
        >
          <ArrowLeftOutlined /> 返回发起审批
        </button>
      </div>
    );
  }

  return (
    <div className="mobile-page-body mobile-generic-create">
      <section className="mobile-generic-hero">
        <button
          type="button"
          className="mobile-generic-hero-back"
          onClick={() => navigate("/approvals/launch")}
        >
          <ArrowLeftOutlined /> 发起审批
        </button>
        <span>NEW APPROVAL</span>
        <h2>发起{definition.name}</h2>
        <p>{definition.description || "请填写审批表单并提交。"}</p>
        <div className="mobile-detail-tags">
          <span>{definition.category}</span>
          <span>{definition.flow_ready ? "流程已发布" : "流程待配置"}</span>
        </div>
      </section>

      {!definition.flow_ready && (
        <Alert
          type="warning"
          showIcon
          message="审批流程尚未发布"
          description="请先在审批管理中完成并发布审批流程。"
        />
      )}
      {editingDraftId && (
        <Alert
          type="info"
          showIcon
          message="正在编辑审批草稿"
          description="保存草稿不会提交审批；完善表单后可点击“提交审批”。"
        />
      )}

      <section className="mobile-detail-card mobile-generic-form-card">
        <div className="mobile-card-title">
          <span>FORM</span>
          <h3>审批表单</h3>
        </div>
        <div className="mobile-generic-fields">
          {definition.form_schema
            .filter((field) => fieldVisibility.get(field.key) !== false)
            .map((field) => (
            <div
              key={field.key}
              className={`mobile-generic-field ${
                field.type === "textarea" ||
                field.type === "attachment" ||
                field.type === "image"
                  ? "is-wide"
                  : ""
              }`}
            >
              <span className="mobile-generic-label">
                {field.label || field.key}
                {field.required &&
                  !["description", "formula", "serial_number"].includes(
                    field.type,
                  ) && <em>*</em>}
              </span>
              {renderField(field)}
            </div>
            ))}
          {!definition.form_schema.length && (
            <div className="mobile-empty-note">该审批暂未配置表单字段</div>
          )}
        </div>
        <div className="mobile-generic-actions is-three">
          <button
            type="button"
            className="ghost"
            onClick={() => navigate("/approvals/launch")}
          >
            取消
          </button>
          <button
            type="button"
            className="ghost"
            disabled={savingDraft || submitting}
            onClick={() => void saveDraft()}
          >
            <SaveOutlined /> 保存草稿
          </button>
          <button
            type="button"
            className="primary"
            disabled={!definition.flow_ready || submitting || savingDraft}
            onClick={() => void submit()}
          >
            <SendOutlined /> 提交审批
          </button>
        </div>
      </section>

      <Modal
        open={approverModalOpen}
        title="选择审批人"
        width={340}
        centered
        okText="确认提交"
        cancelText="取消"
        confirmLoading={submitting}
        onOk={() => void confirmApprovers()}
        onCancel={() => {
          if (submitting) return;
          setApproverModalOpen(false);
        }}
      >
        <div className="mobile-generic-approvers">
          {requirements.map((requirement) => {
            const selected = selections[requirement.node_key] || [];
            const options = requirement.candidates.map((candidate) => ({
              value: candidate.id,
              label: `${candidate.display_name}${
                candidate.job_title ? ` · ${candidate.job_title}` : ""
              }`,
            }));
            return (
              <div key={requirement.node_key}>
                <div>
                  <strong>{requirement.node_name}</strong>
                  <span>
                    {requirement.mode === "single"
                      ? "单选 1 人"
                      : `最多 ${requirement.max_count} 人`}
                  </span>
                </div>
                {requirement.mode === "single" ? (
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={selected[0]}
                    options={options}
                    style={{ width: "100%" }}
                    onChange={(value: number) =>
                      setSelections((current) => ({
                        ...current,
                        [requirement.node_key]: [value],
                      }))
                    }
                  />
                ) : (
                  <Select
                    mode="multiple"
                    showSearch
                    optionFilterProp="label"
                    value={selected}
                    options={options}
                    style={{ width: "100%" }}
                    onChange={(value: number[]) =>
                      setSelections((current) => ({
                        ...current,
                        [requirement.node_key]: value,
                      }))
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      </Modal>
    </div>
  );
}
