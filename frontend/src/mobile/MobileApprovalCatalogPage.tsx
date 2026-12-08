import {
  ApartmentOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Drawer,
  Empty,
  Input,
  Select,
  Switch,
  Tabs,
  message,
} from "antd";
import { useEffect, useState } from "react";
import {
  APPROVAL_FIELD_TYPES,
  createApprovalField,
  normalizeApprovalFieldPlaceholder,
} from "../approvalFields";
import { api, ApiError } from "../api";
import type {
  ApprovalCatalogItem,
  ApprovalCatalogPayload,
  ApprovalFieldType,
  ApprovalFormField,
  ApprovalFlowSummary,
} from "../types";

const EMPTY: ApprovalCatalogPayload = {
  name: "",
  category: "采购与供应链",
  description: "",
  form_schema: [],
  settings: {
    allow_withdraw: true,
    allow_edit: true,
    notify_approver: true,
    submitter_scope: "all",
    submitter_departments: [],
    submitter_user_ids: [],
  },
  status: "disabled",
  sort_order: 0,
};

function normalizeSettings(
  settings?: Partial<ApprovalCatalogPayload["settings"]> | null,
) {
  return {
    ...EMPTY.settings,
    ...(settings || {}),
    submitter_departments: settings?.submitter_departments || [],
    submitter_user_ids: settings?.submitter_user_ids || [],
  };
}

export function MobileApprovalCatalogPage() {
  const [items, setItems] = useState<ApprovalCatalogItem[]>([]);
  const [flows, setFlows] = useState<ApprovalFlowSummary[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ApprovalCatalogItem | null>(null);
  const [form, setForm] = useState<ApprovalCatalogPayload>(EMPTY);
  const [activeTab, setActiveTab] = useState("basic");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const result = await api.approvalCatalog("all");
      setItems(result.items);
      setCategories(result.categories);
      try {
        const flowResult = await api.approvalFlows();
        setFlows(flowResult.items);
      } catch {
        setFlows([]);
      }
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "审批管理加载失败",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const flowByCatalog = new Map(
    flows
      .filter((flow) => flow.catalog_id)
      .map((flow) => [flow.catalog_id as number, flow]),
  );

  const openCreate = () => {
    setEditing(null);
    setForm({
      ...EMPTY,
      category: categories[0] || EMPTY.category,
      settings: normalizeSettings(),
    });
    setActiveTab("basic");
    setEditorOpen(true);
  };

  const openEdit = (item: ApprovalCatalogItem) => {
    setEditing(item);
    setForm({
      name: item.name,
      category: item.category,
      description: item.description,
      form_schema: (item.form_schema || []).map(
        normalizeApprovalFieldPlaceholder,
      ),
      settings: normalizeSettings(item.settings),
      status: item.status,
      sort_order: item.sort_order,
    });
    setActiveTab("basic");
    setEditorOpen(true);
  };

  const save = async (publish = false) => {
    if (!form.name.trim()) {
      message.warning("请填写审批名称");
      return;
    }
    const payload = {
      ...form,
      status: (publish ? "active" : form.status) as "active" | "disabled",
    };
    setSaving(true);
    try {
      if (editing) {
        await api.updateApprovalCatalog(editing.id, payload);
      } else {
        await api.createApprovalCatalog(payload);
      }
      message.success(publish ? "审批已发布" : "审批已保存");
      setEditorOpen(false);
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const addField = (type: ApprovalFieldType) => {
    const field = createApprovalField(type);
    setForm((current) => ({
      ...current,
      form_schema: [...current.form_schema, field],
    }));
  };

  const updateField = (index: number, patch: Partial<ApprovalFormField>) => {
    setForm((current) => ({
      ...current,
      form_schema: current.form_schema.map((field, fieldIndex) =>
        fieldIndex === index ? { ...field, ...patch } : field,
      ),
    }));
  };

  const removeField = (index: number) => {
    setForm((current) => ({
      ...current,
      form_schema: current.form_schema.filter((_, i) => i !== index),
    }));
  };

  const moveField = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= form.form_schema.length) return;
    const fields = [...form.form_schema];
    [fields[index], fields[target]] = [fields[target], fields[index]];
    setForm((current) => ({ ...current, form_schema: fields }));
  };

  const currentFlow = editing ? flowByCatalog.get(editing.id) : undefined;
  const isContractApproval =
    form.category === "合同及用章" &&
    (form.name.includes("合同") ||
      form.name.includes("用章") ||
      form.name.includes("盖章"));

  return (
    <div className="mobile-page-body">
      <section className="mobile-permission-hero">
        <div>
          <span>APPROVAL MANAGEMENT</span>
          <strong>{loading ? "…" : items.length}</strong>
          <small>个审批定义</small>
        </div>
        <button type="button" onClick={openCreate}>
          <PlusOutlined /> 新增审批
        </button>
      </section>

      <div className="mobile-section-head mobile-list-head">
        <div>
          <span>APPROVAL CATALOG</span>
          <h3>审批管理</h3>
        </div>
        <span className="mobile-muted-count">{items.length} 项</span>
      </div>

      <div className="mobile-permission-list">
        {items.map((item) => {
          const flow = flowByCatalog.get(item.id);
          return (
            <article
              className="mobile-permission-card"
              key={item.id}
              onClick={() => openEdit(item)}
            >
              <div className="mobile-permission-card-head">
                <div>
                  <strong>{item.name}</strong>
                  <small>{item.category}</small>
                </div>
                <span
                  className={`mobile-status mobile-status-${item.status === "active" ? "done" : "warning"}`}
                >
                  {item.status === "active" ? "启用" : "停用"}
                </span>
              </div>
              <p>{item.description || "暂无说明"}</p>
              <div className="mobile-permission-tags">
                <span>
                  流程：
                  {flow
                    ? flow.status === "active"
                      ? "已发布"
                      : "草稿"
                    : "未配置"}
                </span>
                <span>{item.form_schema?.length || 0} 个表单字段</span>
              </div>
              <div className="mobile-permission-actions">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    message.info("流程查看请在桌面端操作");
                  }}
                >
                  <EyeOutlined /> 查看流程
                </button>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    openEdit(item);
                  }}
                >
                  <EditOutlined /> 编辑审批
                </button>
              </div>
            </article>
          );
        })}
        {!loading && items.length === 0 && (
          <div className="mobile-empty-note">暂无审批定义</div>
        )}
      </div>

      <Drawer
        open={editorOpen}
        placement="right"
        width="100%"
        title={editing ? "编辑审批" : "新增审批"}
        onClose={() => setEditorOpen(false)}
        className="mobile-approval-editor"
        footer={
          <div className="mobile-approval-editor-footer">
            <Button onClick={() => setEditorOpen(false)}>取消</Button>
            <Button loading={saving} onClick={() => void save(false)}>
              保存
            </Button>
            <Button
              type="primary"
              loading={saving}
              onClick={() => void save(true)}
            >
              发布
            </Button>
          </div>
        }
      >
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: "basic",
              label: "基础信息",
              children: (
                <div className="mobile-permission-form">
                  <label className="mobile-permission-reason">
                    <span>审批名称</span>
                    <Input
                      value={form.name}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="mobile-permission-reason">
                    <span>所属分类</span>
                    <Select
                      value={form.category}
                      onChange={(value) =>
                        setForm((current) => ({
                          ...current,
                          category: value,
                        }))
                      }
                      options={categories.map((category) => ({
                        label: category,
                        value: category,
                      }))}
                    />
                  </label>
                  <label className="mobile-permission-reason">
                    <span>说明</span>
                    <Input.TextArea
                      rows={3}
                      value={form.description}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          description: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="mobile-permission-reason">
                    <span>谁可以提交该审批</span>
                    <Select
                      value={form.settings.submitter_scope}
                      onChange={(value) =>
                        setForm((current) => ({
                          ...current,
                          settings: {
                            ...current.settings,
                            submitter_scope: value,
                          },
                        }))
                      }
                      options={[
                        { label: "全员", value: "all" },
                        { label: "指定人员", value: "custom" },
                        { label: "均不可提交", value: "none" },
                      ]}
                    />
                    {form.settings.submitter_scope === "custom" && (
                      <small>
                        已选 {form.settings.submitter_departments.length} 个部门、
                        {form.settings.submitter_user_ids.length} 名人员；部门树请在桌面端配置。
                      </small>
                    )}
                  </label>
                </div>
              ),
            },
            {
              key: "form",
              label: "表单设计",
              children: isContractApproval ? (
                <Alert
                  type="info"
                  showIcon
                  message="合同审批无需在此设计表单"
                  description="合同审批的表单字段由合同模板自动同步。"
                />
              ) : (
                <div className="mobile-form-designer">
                  <div className="mobile-field-palette">
                    {APPROVAL_FIELD_TYPES.map((item) => (
                      <button
                        type="button"
                        key={item.type}
                        onClick={() => addField(item.type)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  {form.form_schema.length ? (
                    form.form_schema.map((field, index) => (
                      <div className="mobile-field-card" key={field.key}>
                        <div className="mobile-field-card-head">
                          <span>字段 {index + 1}</span>
                          <div>
                            <Button
                              type="text"
                              size="small"
                              icon={<ArrowUpOutlined />}
                              disabled={index === 0}
                              onClick={() => moveField(index, -1)}
                            />
                            <Button
                              type="text"
                              size="small"
                              icon={<ArrowDownOutlined />}
                              disabled={index === form.form_schema.length - 1}
                              onClick={() => moveField(index, 1)}
                            />
                            <Button
                              type="text"
                              size="small"
                              danger
                              icon={<DeleteOutlined />}
                              onClick={() => removeField(index)}
                            />
                          </div>
                        </div>
                        <Input
                          value={field.label}
                          onChange={(event) =>
                            updateField(index, { label: event.target.value })
                          }
                          placeholder="字段名称"
                        />
                        <div className="mobile-field-row">
                          <Select
                            value={field.type}
                            onChange={(value) => {
                              const fresh = createApprovalField(
                                value as ApprovalFieldType,
                              );
                              updateField(index, {
                                ...fresh,
                                key: field.key,
                                label: field.label,
                                required: field.required,
                              });
                            }}
                            options={APPROVAL_FIELD_TYPES.map((item) => ({
                              label: item.label,
                              value: item.type,
                            }))}
                          />
                          <label>
                            必填
                            <Switch
                              checked={field.required}
                              onChange={(checked) =>
                                updateField(index, { required: checked })
                              }
                            />
                          </label>
                        </div>
                        <Input
                          value={field.placeholder}
                          onChange={(event) =>
                            updateField(index, {
                              placeholder: event.target.value,
                            })
                          }
                          placeholder="占位提示"
                        />
                        {(field.type === "select" ||
                          field.type === "multi_select") && (
                          <Input.TextArea
                            rows={2}
                            value={field.options.join("、")}
                            onChange={(event) =>
                              updateField(index, {
                                options: event.target.value
                                  .split(/[、,\n]/)
                                  .map((item) => item.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="选项一、选项二"
                          />
                        )}
                      </div>
                    ))
                  ) : (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="添加控件开始设计表单"
                    />
                  )}

                  <div className="mobile-form-preview-card">
                    <div className="mobile-form-preview-head">
                      <span>实时预览</span>
                      <strong>{form.name || "未命名审批"}</strong>
                    </div>
                    {form.form_schema.map((field) => (
                      <label key={field.key}>
                        <span>
                          {field.label}
                          {field.required && <em>*</em>}
                        </span>
                        {field.type === "description" ? (
                          <small>{field.placeholder}</small>
                        ) : field.type === "textarea" ? (
                          <Input.TextArea rows={2} placeholder={field.placeholder} />
                        ) : field.type === "select" ||
                          field.type === "multi_select" ? (
                          <Select
                            mode={
                              field.type === "multi_select"
                                ? "multiple"
                                : undefined
                            }
                            placeholder={
                              (field.type === "select" ||
                                field.type === "multi_select") &&
                              (!field.placeholder ||
                                field.placeholder === "请输入")
                                ? "请选择"
                                : field.placeholder
                            }
                            options={field.options.map((option) => ({
                              label: option,
                              value: option,
                            }))}
                          />
                        ) : (
                          <Input placeholder={field.placeholder} />
                        )}
                      </label>
                    ))}
                    {!form.form_schema.length && (
                      <div className="mobile-empty-note">暂无表单字段</div>
                    )}
                  </div>
                </div>
              ),
            },
            {
              key: "flow",
              label: "流程设计",
              children: (
                <div className="mobile-permission-form">
                  <div className="mobile-permission-card">
                    <div className="mobile-permission-card-head">
                      <div>
                        <strong>
                          {currentFlow?.name || "尚未配置审批流程"}
                        </strong>
                        <small>
                          {currentFlow
                            ? `版本 ${currentFlow.current_version || "未发布"}`
                            : "请使用桌面端配置流程节点"}
                        </small>
                      </div>
                      <ApartmentOutlined />
                    </div>
                    <p>
                      移动端支持查看流程状态，复杂节点和条件配置请在桌面端完成。
                    </p>
                  </div>
                </div>
              ),
            },
            {
              key: "settings",
              label: "更多设置",
              children: (
                <div className="mobile-permission-form">
                  {[
                    ["allow_withdraw", "允许撤回"],
                    ["allow_edit", "允许修改"],
                    ["notify_approver", "通知审批人"],
                  ].map(([key, label]) => (
                    <label className="mobile-permission-option" key={key}>
                      <Switch
                        checked={Boolean(
                          form.settings[
                            key as keyof typeof form.settings
                          ],
                        )}
                        onChange={(checked) =>
                          setForm((current) => ({
                            ...current,
                            settings: {
                              ...current.settings,
                              [key]: checked,
                            },
                          }))
                        }
                      />
                      <span>
                        <strong>{label}</strong>
                      </span>
                    </label>
                  ))}
                </div>
              ),
            },
          ]}
        />
      </Drawer>
    </div>
  );
}
