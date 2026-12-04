import {
  ApartmentOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Switch,
  Table,
  Tag,
  Tabs,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { PageHeader } from "../components/PageHeader";
import type {
  ApprovalCatalogItem,
  ApprovalCatalogPayload,
  ApprovalFieldType,
  ApprovalFormField,
  ApprovalFlowSummary,
  ApprovalGroup,
} from "../types";

const EMPTY_FORM: ApprovalCatalogPayload = {
  name: "",
  category: "采购与供应链",
  description: "",
  form_schema: [],
  settings: {
    allow_withdraw: true,
    allow_edit: true,
    notify_approver: true,
    submitter_scope: "all",
  },
  status: "disabled",
  sort_order: 0,
};

const FIELD_TYPES: { type: ApprovalFieldType; label: string }[] = [
  { type: "text", label: "单行文本" },
  { type: "textarea", label: "多行文本" },
  { type: "number", label: "数字" },
  { type: "amount", label: "金额" },
  { type: "date", label: "日期" },
  { type: "select", label: "单选" },
  { type: "multi_select", label: "多选" },
  { type: "attachment", label: "附件" },
  { type: "description", label: "说明" },
];

export function ApprovalCatalogPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<ApprovalCatalogItem[]>([]);
  const [flows, setFlows] = useState<ApprovalFlowSummary[]>([]);
  const [groups, setGroups] = useState<ApprovalGroup[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ApprovalCatalogItem | null>(null);
  const [form, setForm] = useState<ApprovalCatalogPayload>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState("basic");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [groupSaving, setGroupSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [result, groupResult] = await Promise.all([
        api.approvalCatalog("all"),
        api.approvalGroups(),
      ]);
      setItems(result.items);
      setGroups(groupResult.items);
      setCategories(groupResult.items.map((group) => group.name));
      try {
        const flowResult = await api.approvalFlows();
        setFlows(flowResult.items);
      } catch {
        setFlows([]);
      }
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "审批目录加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, category: categories[0] || EMPTY_FORM.category });
    setActiveTab("basic");
    setOpen(true);
  };

  const openEdit = (item: ApprovalCatalogItem) => {
    setEditing(item);
    setForm({
      name: item.name,
      category: item.category,
      description: item.description,
      form_schema: item.form_schema || [],
      settings: item.settings || EMPTY_FORM.settings,
      status: item.status,
      sort_order: item.sort_order,
    });
    setActiveTab("basic");
    setOpen(true);
  };

  const save = async (publish = false) => {
    if (!form.name.trim()) {
      message.error("请填写审批名称");
      return;
    }
    const payload: ApprovalCatalogPayload = {
      ...form,
      status: publish ? "active" : form.status,
    };
    setSaving(true);
    try {
      if (editing) {
        await api.updateApprovalCatalog(editing.id, payload);
        message.success(publish ? "审批已发布" : "审批已保存");
      } else {
        await api.createApprovalCatalog(payload);
        message.success(publish ? "审批已创建并发布" : "审批已创建");
      }
      setForm(payload);
      setOpen(false);
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const remove = (item: ApprovalCatalogItem) => {
    Modal.confirm({
      title: "删除审批？",
      content: `删除后「${item.name}」将不再出现在发起审批页面。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          await api.deleteApprovalCatalog(item.id);
          message.success("审批已删除");
          await load();
        } catch (caught) {
          message.error(caught instanceof ApiError ? caught.message : "删除失败");
        }
      },
    });
  };

  const copyItem = async (item: ApprovalCatalogItem) => {
    try {
      await api.copyApprovalCatalog(item.id);
      message.success("审批已复制，请修改副本配置");
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "复制失败");
    }
  };

  const toggleStatus = async (item: ApprovalCatalogItem) => {
    const nextStatus = item.status === "active" ? "disabled" : "active";
    try {
      await api.updateApprovalCatalog(item.id, {
        name: item.name,
        category: item.category,
        description: item.description,
        form_schema: item.form_schema || [],
        settings: item.settings || EMPTY_FORM.settings,
        status: nextStatus,
        sort_order: item.sort_order,
      });
      message.success(nextStatus === "active" ? "审批已启用" : "审批已停用");
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "状态更新失败");
    }
  };

  const moveItem = async (item: ApprovalCatalogItem, direction: -1 | 1) => {
    const siblings = items
      .filter((row) => row.category === item.category)
      .sort((left, right) => left.sort_order - right.sort_order || left.id - right.id);
    const index = siblings.findIndex((row) => row.id === item.id);
    const targetIndex = index + direction;
    if (index < 0 || targetIndex < 0 || targetIndex >= siblings.length) return;
    const ordered = [...siblings];
    [ordered[index], ordered[targetIndex]] = [ordered[targetIndex], ordered[index]];
    try {
      await api.reorderApprovalCatalog(ordered.map((row) => row.id));
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "排序失败");
    }
  };

  const startCreateGroup = () => {
    setEditingGroupId(null);
    setGroupName("");
    setGroupOpen(true);
  };

  const startEditGroup = (group: ApprovalGroup) => {
    setEditingGroupId(group.id);
    setGroupName(group.name);
  };

  const saveGroup = async () => {
    if (!groupName.trim()) {
      message.warning("请填写分组名称");
      return;
    }
    setGroupSaving(true);
    try {
      if (editingGroupId) {
        await api.updateApprovalGroup(editingGroupId, groupName.trim());
        message.success("分组已更新");
      } else {
        await api.createApprovalGroup(groupName.trim());
        message.success("分组已新增");
      }
      setEditingGroupId(null);
      setGroupName("");
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "分组保存失败");
    } finally {
      setGroupSaving(false);
    }
  };

  const moveGroup = async (group: ApprovalGroup, direction: -1 | 1) => {
    const index = groups.findIndex((row) => row.id === group.id);
    const targetIndex = index + direction;
    if (index < 0 || targetIndex < 0 || targetIndex >= groups.length) return;
    const ordered = [...groups];
    [ordered[index], ordered[targetIndex]] = [ordered[targetIndex], ordered[index]];
    try {
      await api.reorderApprovalGroups(ordered.map((row) => row.id));
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "分组排序失败");
    }
  };

  const removeGroup = (group: ApprovalGroup) => {
    Modal.confirm({
      title: "删除审批分组？",
      content: `仅空分组可以删除。「${group.name}」当前有 ${group.item_count} 个审批。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          await api.deleteApprovalGroup(group.id);
          message.success("分组已删除");
          await load();
        } catch (caught) {
          message.error(caught instanceof ApiError ? caught.message : "删除失败");
        }
      },
    });
  };

  const addField = (type: ApprovalFieldType) => {
    const label = FIELD_TYPES.find((item) => item.type === type)?.label || "字段";
    const field: ApprovalFormField = {
      key: `field_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      type,
      required: type !== "description",
      placeholder: type === "description" ? "填写说明文字" : "请输入",
      options: type === "select" || type === "multi_select" ? ["选项一", "选项二"] : [],
    };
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
      form_schema: current.form_schema.filter((_, fieldIndex) => fieldIndex !== index),
    }));
  };

  const moveField = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= form.form_schema.length) return;
    const fields = [...form.form_schema];
    [fields[index], fields[target]] = [fields[target], fields[index]];
    setForm((current) => ({ ...current, form_schema: fields }));
  };

  const filtered = items.filter((item) => {
    if (category && item.category !== category) return false;
    const keyword = query.trim().toLowerCase();
    return !keyword || `${item.name} ${item.category} ${item.description}`.toLowerCase().includes(keyword);
  });

  const flowByCatalog = new Map(
    flows
      .filter((flow) => flow.catalog_id)
      .map((flow) => [flow.catalog_id as number, flow]),
  );

  const columns: ColumnsType<ApprovalCatalogItem> = [
    {
      title: "审批名称",
      key: "name",
      render: (_, item) => (
        <div className="approval-flow-name">
          <strong>{item.name}</strong>
          <span>{item.description || "—"}</span>
        </div>
      ),
    },
    { title: "所属分类", dataIndex: "category", key: "category", width: 160 },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      width: 100,
      render: (status: ApprovalCatalogItem["status"]) => (
        <Tag color={status === "active" ? "success" : "default"}>
          {status === "active" ? "启用" : "停用"}
        </Tag>
      ),
    },
    { title: "排序", dataIndex: "sort_order", key: "sort_order", width: 80 },
    {
      title: "审批流程",
      key: "flow",
      width: 150,
      render: (_, item) => {
        const flow = flowByCatalog.get(item.id);
        if (!flow) return <span className="muted-text">未配置</span>;
        return (
          <Tag color={flow.status === "active" ? "success" : "default"} bordered={false}>
            {flow.status === "active" ? "已发布" : "草稿"}
            {flow.current_version ? ` · ${flow.current_version}` : ""}
          </Tag>
        );
      },
    },
    {
      title: "操作",
      key: "action",
      width: 180,
      render: (_, item) => (
        <div
          className="approval-flow-actions"
          onClick={(event) => event.stopPropagation()}
        >
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(item)}>编辑</Button>
          <Dropdown
            trigger={["click"]}
            menu={{
              items: [
                {
                  key: "view-flow",
                  icon: <EyeOutlined />,
                  label: "查看流程",
                  onClick: () =>
                    navigate(
                      `/approvals/flows?catalog_id=${item.id}&mode=view`,
                    ),
                },
                {
                  key: "edit-flow",
                  icon: <ApartmentOutlined />,
                  label: "编辑流程",
                  onClick: () =>
                    navigate(
                      `/approvals/flows?catalog_id=${item.id}&mode=edit`,
                    ),
                },
                {
                  key: "copy",
                  icon: <CopyOutlined />,
                  label: "复制审批",
                  onClick: () => void copyItem(item),
                },
                {
                  key: "toggle",
                  icon:
                    item.status === "active" ? (
                      <PauseCircleOutlined />
                    ) : (
                      <PlayCircleOutlined />
                    ),
                  label: item.status === "active" ? "停用" : "启用",
                  onClick: () => void toggleStatus(item),
                },
                {
                  key: "move-up",
                  icon: <ArrowUpOutlined />,
                  label: "上移",
                  onClick: () => void moveItem(item, -1),
                },
                {
                  key: "move-down",
                  icon: <ArrowDownOutlined />,
                  label: "下移",
                  onClick: () => void moveItem(item, 1),
                },
                {
                  key: "delete",
                  danger: true,
                  icon: <DeleteOutlined />,
                  label: "删除",
                  onClick: () => remove(item),
                },
              ],
            }}
          >
            <Button type="link" size="small">
              更多
            </Button>
          </Dropdown>
        </div>
      ),
    },
  ];

  const currentFlow = editing ? flowByCatalog.get(editing.id) : undefined;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="APPROVAL CATALOG"
        title="审批管理"
        description="维护可发起的审批类型和所属分类。合同模板会自动归入「合同及用章」，无需在这里重复新增。"
        actions={
          <>
            <Button
              icon={<SettingOutlined />}
              onClick={() => {
                setGroupOpen(true);
                setEditingGroupId(null);
                setGroupName("");
              }}
            >
              分组管理
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新增审批
            </Button>
          </>
        }
      />

      <div className="panel approval-flow-panel">
        <div className="approval-catalog-toolbar">
          <Input.Search
            allowClear
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索审批名称或说明"
            style={{ width: 280 }}
          />
          <Select
            allowClear
            value={category || undefined}
            onChange={(value) => setCategory(value || "")}
            placeholder="全部分类"
            options={categories.map((item) => ({ label: item, value: item }))}
            style={{ width: 190 }}
          />
        </div>
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={filtered}
          onRow={(record) => ({
            onClick: () => openEdit(record),
          })}
          pagination={false}
          locale={{ emptyText: "暂无审批" }}
        />
      </div>

      <Modal
        open={open}
        title={editing ? "编辑审批" : "新增审批"}
        onCancel={() => setOpen(false)}
        width={980}
        footer={
          <div className="approval-editor-footer">
            <Button onClick={() => setPreviewOpen(true)}>预览</Button>
            <Button onClick={() => setOpen(false)}>取消</Button>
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
                <div className="approval-catalog-form">
                  <label>
                    审批名称 <em>*</em>
                    <Input
                      value={form.name}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                      maxLength={120}
                    />
                  </label>
                  <label>
                    所属分类 <em>*</em>
                    <Select
                      value={form.category}
                      onChange={(value) =>
                        setForm((current) => ({ ...current, category: value }))
                      }
                      options={categories.map((item) => ({
                        label: item,
                        value: item,
                      }))}
                    />
                  </label>
                  <label>
                    说明
                    <Input.TextArea
                      rows={3}
                      value={form.description}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          description: event.target.value,
                        }))
                      }
                      maxLength={500}
                    />
                  </label>
                  <label>
                    排序
                    <InputNumber
                      min={0}
                      value={form.sort_order}
                      onChange={(value) =>
                        setForm((current) => ({
                          ...current,
                          sort_order: Number(value || 0),
                        }))
                      }
                      style={{ width: "100%" }}
                    />
                  </label>
                  <label className="approval-catalog-switch">
                    启用审批
                    <Switch
                      checked={form.status === "active"}
                      onChange={(checked) =>
                        setForm((current) => ({
                          ...current,
                          status: checked ? "active" : "disabled",
                        }))
                      }
                    />
                  </label>
                </div>
              ),
            },
            {
              key: "form",
              label: "表单设计",
              children:
                form.category === "合同及用章" ? (
                  <Alert
                    type="info"
                    showIcon
                    message="合同审批无需在此设计表单"
                    description="合同审批的表单字段由合同模板自动同步，编辑审批时只维护基础信息和审批流程即可。"
                  />
                ) : (
                <div className="approval-form-designer">
                  <aside className="approval-field-palette">
                    <span className="panel-eyebrow">FIELD TYPES</span>
                    <h4>控件</h4>
                    {FIELD_TYPES.map((item) => (
                      <button
                        type="button"
                        key={item.type}
                        onClick={() => addField(item.type)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </aside>
                  <div className="approval-field-canvas">
                    <div className="approval-field-canvas-head">
                      <strong>{form.name || "未命名审批"}</strong>
                      <span>{form.form_schema.length} 个字段</span>
                    </div>
                    {form.form_schema.length ? (
                      form.form_schema.map((field, index) => (
                        <div className="approval-field-card" key={field.key}>
                          <div className="approval-field-card-head">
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
                          <div className="approval-field-grid">
                            <label>
                              字段名称
                              <Input
                                value={field.label}
                                onChange={(event) =>
                                  updateField(index, {
                                    label: event.target.value,
                                  })
                                }
                              />
                            </label>
                            <label>
                              控件类型
                              <Select
                                value={field.type}
                                onChange={(value) =>
                                  updateField(index, {
                                    type: value as ApprovalFieldType,
                                  })
                                }
                                options={FIELD_TYPES.map((item) => ({
                                  label: item.label,
                                  value: item.type,
                                }))}
                              />
                            </label>
                            <label>
                              占位提示
                              <Input
                                value={field.placeholder}
                                onChange={(event) =>
                                  updateField(index, {
                                    placeholder: event.target.value,
                                  })
                                }
                              />
                            </label>
                            <label className="approval-field-required">
                              必填
                              <Switch
                                checked={field.required}
                                onChange={(checked) =>
                                  updateField(index, { required: checked })
                                }
                              />
                            </label>
                          </div>
                          {(field.type === "select" ||
                            field.type === "multi_select") && (
                            <label className="approval-field-options">
                              选项（用顿号或换行分隔）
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
                              />
                            </label>
                          )}
                        </div>
                      ))
                    ) : (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="从左侧添加控件开始设计表单"
                      />
                    )}
                  </div>
                </div>
                ),
            },
            {
              key: "flow",
              label: "流程设计",
              children: (
                <div className="approval-editor-flow">
                  <div>
                    <span className="panel-eyebrow">APPROVAL FLOW</span>
                    <h3>{currentFlow?.name || "尚未配置审批流程"}</h3>
                    <p>
                      {currentFlow
                        ? `当前版本 ${currentFlow.current_version || "未发布"}，状态：${
                            currentFlow.status === "active" ? "已发布" : "草稿"
                          }`
                        : "配置审批节点和审批人后，审批才能进入审批中心流转。"}
                    </p>
                  </div>
                  <div className="approval-editor-flow-actions">
                    {currentFlow && (
                      <Button
                        icon={<EyeOutlined />}
                        onClick={() =>
                          navigate(
                            `/approvals/flows?catalog_id=${editing?.id}&mode=view`,
                          )
                        }
                      >
                        查看流程
                      </Button>
                    )}
                    <Button
                      type="primary"
                      icon={<ApartmentOutlined />}
                      onClick={() =>
                        editing
                          ? navigate(
                              `/approvals/flows?catalog_id=${editing.id}&mode=edit`,
                            )
                          : message.info("请先保存审批后再配置流程")
                      }
                    >
                      {currentFlow ? "编辑流程" : "配置流程"}
                    </Button>
                  </div>
                </div>
              ),
            },
            {
              key: "settings",
              label: "更多设置",
              children: (
                <div className="approval-editor-settings">
                  <label>
                    可提交范围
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
                        { label: "全员可提交", value: "all" },
                        { label: "按审批权限申请", value: "permission" },
                      ]}
                    />
                  </label>
                  <label className="approval-catalog-switch">
                    允许撤回
                    <Switch
                      checked={form.settings.allow_withdraw}
                      onChange={(checked) =>
                        setForm((current) => ({
                          ...current,
                          settings: {
                            ...current.settings,
                            allow_withdraw: checked,
                          },
                        }))
                      }
                    />
                  </label>
                  <label className="approval-catalog-switch">
                    允许修改
                    <Switch
                      checked={form.settings.allow_edit}
                      onChange={(checked) =>
                        setForm((current) => ({
                          ...current,
                          settings: {
                            ...current.settings,
                            allow_edit: checked,
                          },
                        }))
                      }
                    />
                  </label>
                  <label className="approval-catalog-switch">
                    通知审批人
                    <Switch
                      checked={form.settings.notify_approver}
                      onChange={(checked) =>
                        setForm((current) => ({
                          ...current,
                          settings: {
                            ...current.settings,
                            notify_approver: checked,
                          },
                        }))
                      }
                    />
                  </label>
                </div>
              ),
            },
          ]}
        />
      </Modal>

      <Modal
        open={previewOpen}
        title={`预览 · ${form.name || "未命名审批"}`}
        footer={null}
        width={560}
        onCancel={() => setPreviewOpen(false)}
      >
        <div className="approval-preview-form">
          <h3>{form.name || "未命名审批"}</h3>
          <p>{form.description || "暂无审批说明"}</p>
          {form.form_schema.length ? (
            form.form_schema.map((field) => (
              <label key={field.key}>
                <span>
                  {field.label}
                  {field.required && <em>*</em>}
                </span>
                {field.type === "description" ? (
                  <small>{field.placeholder}</small>
                ) : field.type === "textarea" ? (
                  <Input.TextArea rows={3} placeholder={field.placeholder} />
                ) : field.type === "select" ||
                  field.type === "multi_select" ? (
                  <Select
                    mode={field.type === "multi_select" ? "multiple" : undefined}
                    placeholder={field.placeholder}
                    options={field.options.map((option) => ({
                      label: option,
                      value: option,
                    }))}
                  />
                ) : (
                  <Input placeholder={field.placeholder} />
                )}
              </label>
            ))
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="尚未设计表单字段"
            />
          )}
        </div>
      </Modal>

      <Modal
        open={groupOpen}
        title="审批分组管理"
        footer={null}
        width={620}
        onCancel={() => {
          setGroupOpen(false);
          setEditingGroupId(null);
          setGroupName("");
        }}
      >
        <div className="approval-group-manager">
          <div className="approval-group-editor">
            <Input
              value={groupName}
              onChange={(event) => setGroupName(event.target.value)}
              placeholder="输入分组名称"
              maxLength={40}
            />
            <Button
              type="primary"
              loading={groupSaving}
              onClick={() => void saveGroup()}
            >
              {editingGroupId ? "保存分组" : "新建分组"}
            </Button>
            {editingGroupId && (
              <Button
                onClick={() => {
                  setEditingGroupId(null);
                  setGroupName("");
                }}
              >
                取消编辑
              </Button>
            )}
          </div>
          <div className="approval-group-list">
            {groups.map((group, index) => (
              <div className="approval-group-row" key={group.id}>
                <div>
                  <strong>{group.name}</strong>
                  <span>{group.item_count} 个审批</span>
                </div>
                <div className="approval-group-actions">
                  <Button
                    type="text"
                    size="small"
                    icon={<ArrowUpOutlined />}
                    disabled={index === 0}
                    onClick={() => void moveGroup(group, -1)}
                  />
                  <Button
                    type="text"
                    size="small"
                    icon={<ArrowDownOutlined />}
                    disabled={index === groups.length - 1}
                    onClick={() => void moveGroup(group, 1)}
                  />
                  <Button
                    type="text"
                    size="small"
                    icon={<EditOutlined />}
                    onClick={() => startEditGroup(group)}
                  />
                  <Button
                    type="text"
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    disabled={group.item_count > 0}
                    onClick={() => removeGroup(group)}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
}
