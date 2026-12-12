import {
  ApartmentOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  CloseOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  InfoCircleOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import {
  Alert,
  AutoComplete,
  Button,
  DatePicker,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Switch,
  Table,
  Tag,
  Tabs,
  Tooltip,
  Tree,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import type { DataNode } from "antd/es/tree";
import dayjs from "dayjs";
import { useEffect, useRef, useState } from "react";
import {
  APPROVAL_FIELD_GROUPS,
  APPROVAL_FIELD_TYPES,
  createApprovalField,
  normalizeApprovalFieldPlaceholder,
  RELATED_HIDDEN_FIELD_TYPES,
} from "../approvalFields";
import {
  optionLinkagesFor,
  type ApprovalOptionLinkage,
} from "../approvalFormUtils";
import { api, ApiError } from "../api";
import { ApprovalFlowDesigner } from "../components/ApprovalFlowDesigner";
import type { ApprovalFlowDesignerHandle } from "../components/ApprovalFlowDesigner";
import { ApprovalPhonePreview } from "../components/ApprovalPhonePreview";
import { PageHeader } from "../components/PageHeader";
import type {
  ApprovalCatalogItem,
  ApprovalCatalogPayload,
  ApprovalDepartmentNode,
  ApprovalDepartmentMember,
  ApprovalFieldType,
  ApprovalFormField,
  ApprovalFlowSummary,
  ApprovalGroup,
  ApprovalSettings,
  ApprovalVisibility,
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
    submitter_departments: [],
    submitter_user_ids: [],
  },
  status: "disabled",
  sort_order: 0,
};

const VISIBILITY_OPERATORS = [
  { value: "eq", label: "等于" },
  { value: "ne", label: "不等于" },
  { value: "contains", label: "包含" },
  { value: "not_empty", label: "不为空" },
  { value: "empty", label: "为空" },
  { value: "gt", label: "大于" },
  { value: "gte", label: "大于等于" },
  { value: "lt", label: "小于" },
  { value: "lte", label: "小于等于" },
];

const DEFAULT_VALUE_TYPES: ApprovalFieldType[] = [
  "text",
  "textarea",
  "number",
  "amount",
  "select",
  "multi_select",
  "date",
  "date_range",
  "phone",
];

type DateDefaultMode = "none" | "today" | "custom";

// 历史配置只存 default_value，未写 default_type 时按已选日期回显。
function dateDefaultMode(field: ApprovalFormField): DateDefaultMode {
  const stored = String(field.settings?.default_type || "");
  if (stored === "today") return "today";
  if (stored === "custom") return "custom";
  return field.default_value ? "custom" : "none";
}

const DATE_DEFAULT_OPTIONS: { value: DateDefaultMode; label: string }[] = [
  { value: "none", label: "不设置" },
  { value: "today", label: "当天" },
  { value: "custom", label: "指定日期" },
];

function isOptionField(field: ApprovalFormField): boolean {
  return field.type === "select" || field.type === "multi_select";
}

// 联动弹窗按控件名称匹配已有控件，未命中时在保存阶段新建单选控件。
function findOptionFieldByLabel(
  fields: ApprovalFormField[],
  label: string,
  excludeKey: string,
): ApprovalFormField | null {
  const text = label.trim();
  if (!text) return null;
  return (
    fields.find(
      (item) =>
        item.key !== excludeKey &&
        isOptionField(item) &&
        (item.label || item.key).trim() === text,
    ) || null
  );
}

function normalizeTargetOptions(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return Array.from(
    new Set(values.map((value) => String(value || "").trim()).filter(Boolean)),
  );
}

function normalizeApprovalSettings(
  settings?: Partial<ApprovalSettings> | null,
): ApprovalSettings {
  return {
    ...EMPTY_FORM.settings,
    ...(settings || {}),
    submitter_departments: settings?.submitter_departments || [],
    submitter_user_ids: settings?.submitter_user_ids || [],
  };
}

function departmentNodesToTree(nodes: ApprovalDepartmentNode[]): DataNode[] {
  return nodes.map((node) => ({
    key: node.key,
    title: node.title,
    children: [
      ...departmentNodesToTree(node.children),
      ...node.members.map((member) => ({
        key: `user:${member.id}`,
        title: member.job_title
          ? `${member.display_name} · ${member.job_title}`
          : member.display_name,
        isLeaf: true,
      })),
    ],
  }));
}

function filterDepartmentTree(
  nodes: ApprovalDepartmentNode[],
  keyword: string,
): ApprovalDepartmentNode[] {
  const query = keyword.trim().toLowerCase();
  if (!query) return nodes;

  const filterNode = (
    node: ApprovalDepartmentNode,
  ): ApprovalDepartmentNode | null => {
    const children = node.children
      .map(filterNode)
      .filter((item): item is ApprovalDepartmentNode => Boolean(item));
    const members = node.members.filter((member: ApprovalDepartmentMember) => {
      const text = `${member.display_name} ${member.job_title} ${member.department}`.toLowerCase();
      return text.includes(query);
    });
    if (
      node.title.toLowerCase().includes(query) ||
      children.length > 0 ||
      members.length > 0
    ) {
      return { ...node, children, members };
    }
    return null;
  };

  return nodes
    .map(filterNode)
    .filter((item): item is ApprovalDepartmentNode => Boolean(item));
}

export function ApprovalCatalogPage() {
  const [items, setItems] = useState<ApprovalCatalogItem[]>([]);
  const [flows, setFlows] = useState<ApprovalFlowSummary[]>([]);
  const [groups, setGroups] = useState<ApprovalGroup[]>([]);
  const [departmentTree, setDepartmentTree] = useState<ApprovalDepartmentNode[]>([]);
  const [departmentLoading, setDepartmentLoading] = useState(false);
  const [departmentSearch, setDepartmentSearch] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ApprovalCatalogItem | null>(null);
  const [form, setForm] = useState<ApprovalCatalogPayload>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState("basic");
  const [selectedFieldKey, setSelectedFieldKey] = useState<string | null>(null);
  const [linkageEditor, setLinkageEditor] = useState<{
    fieldIndex: number;
    targetFieldKey: string;
    targetInput: string;
    mappings: Record<string, string[]>;
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [groupSaving, setGroupSaving] = useState(false);
  const flowDesignerRef = useRef<ApprovalFlowDesignerHandle>(null);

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
      setDepartmentLoading(true);
      try {
        const departmentResult = await api.approvalCatalogDepartments();
        setDepartmentTree(departmentResult.items);
      } catch {
        setDepartmentTree([]);
      } finally {
        setDepartmentLoading(false);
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
    setForm({
      ...EMPTY_FORM,
      category: categories[0] || EMPTY_FORM.category,
      settings: normalizeApprovalSettings(),
    });
    setActiveTab("basic");
    setSelectedFieldKey(null);
    setOpen(true);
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
      settings: normalizeApprovalSettings(item.settings),
      status: item.status,
      sort_order: item.sort_order,
    });
    setActiveTab("basic");
    setSelectedFieldKey(null);
    setOpen(true);
  };

  const save = async (publish = false) => {
    if (!form.name.trim()) {
      message.error("请填写审批名称");
      return;
    }
    if (
      form.settings.submitter_scope === "custom" &&
      !form.settings.submitter_departments.length &&
      !form.settings.submitter_user_ids.length
    ) {
      message.error("请选择可提交该审批的部门或人员");
      return;
    }
    const payload: ApprovalCatalogPayload = {
      ...form,
      status: publish ? "active" : form.status,
    };
    setSaving(true);
    try {
      if (editing) {
        const flowStatus = publish
          ? await flowDesignerRef.current?.publishIfLoaded()
          : await flowDesignerRef.current?.persistIfLoaded();
        if (flowStatus === "failed") return;
      }
      if (editing) {
        await api.updateApprovalCatalog(editing.id, payload);
        message.success(publish ? "审批已发布" : "审批已保存");
      } else {
        await api.createApprovalCatalog(payload);
        message.success(publish ? "审批已创建并发布" : "审批已创建");
      }
      setForm(payload);
      // 编辑时点「保存」保持弹窗打开，方便接着调整表单与流程；发布后回到列表。
      if (!editing || publish) setOpen(false);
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
      message.success("审批已复制（不含审批流程），请完善副本配置");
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
        settings: normalizeApprovalSettings(item.settings),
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
    const field = createApprovalField(type);
    setForm((current) => ({
      ...current,
      form_schema: [...current.form_schema, field],
    }));
    setSelectedFieldKey(field.key);
  };

  const updateField = (index: number, patch: Partial<ApprovalFormField>) => {
    setForm((current) => ({
      ...current,
      form_schema: current.form_schema.map((field, fieldIndex) =>
        fieldIndex === index ? { ...field, ...patch } : field,
      ),
    }));
  };

  const setFieldOptionLinkages = (
    index: number,
    linkages: ApprovalOptionLinkage[],
  ) => {
    if (index < 0 || index >= form.form_schema.length) return;
    const field = form.form_schema[index];
    updateField(index, {
      settings: {
        ...(field.settings || {}),
        option_linkages: linkages,
      },
    });
  };

  // 联动显示可以输入目标控件选项之外的值，目标控件增删改选项时需要一并同步，避免已删除的选项仍在发起页出现。
  const syncLinkagesForTargetOptions = (
    targetKey: string,
    transform: (value: string) => string | null,
  ) => {
    setForm((current) => ({
      ...current,
      form_schema: current.form_schema.map((item) => {
        const linkages = optionLinkagesFor(item);
        if (
          !linkages.some((linkage) => linkage.target_field_key === targetKey)
        ) {
          return item;
        }
        return {
          ...item,
          settings: {
            ...(item.settings || {}),
            option_linkages: linkages.map((linkage) =>
              linkage.target_field_key === targetKey
                ? {
                    ...linkage,
                    mappings: linkage.mappings
                      .map((mapping) => ({
                        ...mapping,
                        target_options: normalizeTargetOptions(
                          mapping.target_options
                            .map((value) => transform(value))
                            .filter((value): value is string => Boolean(value)),
                        ),
                      }))
                      .filter((mapping) => mapping.target_options.length),
                  }
                : linkage,
            ),
          },
        };
      }),
    }));
  };

  const openLinkageEditor = (
    fieldIndex: number,
    editIndex: number | null = null,
  ) => {
    const field = form.form_schema[fieldIndex];
    if (!field) return;
    const linkages = optionLinkagesFor(field);
    const current = editIndex === null ? null : linkages[editIndex];
    const targetField = current
      ? form.form_schema.find((item) => item.key === current.target_field_key)
      : undefined;
    const mappings: Record<string, string[]> = {};
    for (const option of field.options) {
      const existing = current?.mappings.find(
        (mapping) => mapping.option === option,
      );
      mappings[option] = normalizeTargetOptions(existing?.target_options);
    }
    setLinkageEditor({
      fieldIndex,
      targetFieldKey: targetField?.key || "",
      targetInput: targetField
        ? targetField.label || targetField.key
        : current?.target_field_key || "",
      mappings,
    });
  };

  const saveLinkageEditor = () => {
    if (!linkageEditor) return;
    const field = form.form_schema[linkageEditor.fieldIndex];
    if (!field) return;
    const targetName = linkageEditor.targetInput.trim();
    if (!targetName) {
      message.warning("请选择或输入联动控件");
      return;
    }
    if (targetName === (field.label || field.key).trim()) {
      message.warning("联动控件不能与当前控件相同");
      return;
    }
    const mappings = field.options.map((option) => ({
      option,
      target_options: normalizeTargetOptions(linkageEditor.mappings[option]),
    }));
    if (!mappings.some((mapping) => mapping.target_options.length)) {
      message.warning("请至少为一个选项设置要显示的内容");
      return;
    }
    const targetField =
      (linkageEditor.targetFieldKey
        ? form.form_schema.find(
            (item) => item.key === linkageEditor.targetFieldKey,
          )
        : undefined) ||
      findOptionFieldByLabel(form.form_schema, targetName, field.key);
    if (targetField) {
      setFieldOptionLinkages(linkageEditor.fieldIndex, [
        ...optionLinkagesFor(field).filter(
          (item) => item.target_field_key !== targetField.key,
        ),
        { target_field_key: targetField.key, mappings },
      ]);
      setLinkageEditor(null);
      return;
    }
    const seeded = Array.from(
      new Set(mappings.flatMap((mapping) => mapping.target_options)),
    );
    const created: ApprovalFormField = {
      ...createApprovalField("select"),
      label: targetName.slice(0, 120),
      options: seeded.slice(0, 100),
      required: false,
    };
    setForm((current) => ({
      ...current,
      form_schema: [
        ...current.form_schema.map((item, itemIndex) =>
          itemIndex === linkageEditor.fieldIndex
            ? {
                ...item,
                settings: {
                  ...(item.settings || {}),
                  option_linkages: [
                    ...optionLinkagesFor(item).filter(
                      (linkage) => linkage.target_field_key !== created.key,
                    ),
                    { target_field_key: created.key, mappings },
                  ],
                },
              }
            : item,
        ),
        created,
      ],
    }));
    setLinkageEditor(null);
    message.success(`已新建单选控件「${created.label}」并完成选项联动`);
  };

  const removeField = (index: number) => {
    const removed = form.form_schema[index];
    const remaining = form.form_schema.filter(
      (_, fieldIndex) => fieldIndex !== index,
    );
    setForm((current) => ({
      ...current,
      form_schema: current.form_schema
        .filter((_, fieldIndex) => fieldIndex !== index)
        .map((field) => {
          if (!removed) return field;
          const linkages = optionLinkagesFor(field).filter(
            (item) => item.target_field_key !== removed.key,
          );
          return {
            ...field,
            visibility:
              field.visibility?.field_key === removed.key
                ? null
                : field.visibility,
            settings: {
              ...(field.settings || {}),
              option_linkages: linkages,
            },
          };
        }),
    }));
    if (!removed || removed.key !== selectedFieldKey) return;
    const nextField = remaining[Math.min(index, remaining.length - 1)];
    setSelectedFieldKey(nextField?.key ?? null);
  };

  const moveField = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= form.form_schema.length) return;
    const fields = [...form.form_schema];
    [fields[index], fields[target]] = [fields[target], fields[index]];
    setForm((current) => ({ ...current, form_schema: fields }));
  };

  const changeFieldType = (index: number, type: ApprovalFieldType) => {
    const current = form.form_schema[index];
    if (!current || current.type === type) return;
    const fresh = createApprovalField(type);
    updateField(index, {
      ...fresh,
      key: current.key,
      label: current.label,
      required: current.required,
    });
  };

  const renderTypeSettings = (field: ApprovalFormField, index: number) => {
    const setting = (key: string, fallback: unknown) =>
      field.settings?.[key] ?? fallback;
    const setSetting = (key: string, value: unknown) =>
      updateField(index, {
        settings: { ...(field.settings || {}), [key]: value },
      });

    switch (field.type) {
      case "text":
        return (
          <>
            <label className="approval-settings-field">
              <span>最大字数</span>
              <InputNumber
                min={1}
                max={2000}
                value={Number(setting("max_length", 200))}
                onChange={(value) => setSetting("max_length", Number(value || 0))}
                style={{ width: "100%" }}
              />
            </label>
            <label className="approval-settings-field">
              <span>格式校验</span>
              <Select
                value={String(setting("format", "none"))}
                onChange={(value) => setSetting("format", value)}
                options={[
                  { value: "none", label: "不校验" },
                  { value: "number", label: "数字" },
                  { value: "email", label: "邮箱" },
                  { value: "phone", label: "手机号" },
                  { value: "url", label: "网址" },
                  { value: "idcard", label: "身份证" },
                  { value: "custom", label: "自定义正则" },
                ]}
              />
            </label>
            {String(setting("format", "none")) === "custom" && (
              <label className="approval-settings-field">
                <span>正则表达式</span>
                <Input
                  value={String(setting("pattern", ""))}
                  onChange={(event) => setSetting("pattern", event.target.value)}
                  placeholder="如：^[A-Z]{2}\\d{6}$"
                />
              </label>
            )}
          </>
        );
      case "textarea":
        return (
          <>
            <label className="approval-settings-field">
              <span>最大字数</span>
              <InputNumber
                min={1}
                max={10000}
                value={Number(setting("max_length", 2000))}
                onChange={(value) => setSetting("max_length", Number(value || 0))}
                style={{ width: "100%" }}
              />
            </label>
            <label className="approval-settings-field">
              <span>显示行数</span>
              <InputNumber
                min={2}
                max={12}
                value={Number(setting("rows", 3))}
                onChange={(value) => setSetting("rows", Number(value || 0))}
                style={{ width: "100%" }}
              />
            </label>
          </>
        );
      case "number":
        return (
          <>
            <label className="approval-settings-field">
              <span>数字格式</span>
              <Select
                value={String(setting("number_format", "normal"))}
                onChange={(value) => setSetting("number_format", value)}
                options={[
                  { value: "normal", label: "普通数字" },
                  { value: "percent", label: "百分比" },
                ]}
              />
            </label>
            <label className="approval-settings-field">
              <span>小数位数</span>
              <InputNumber
                min={0}
                max={6}
                value={Number(setting("precision", 0))}
                onChange={(value) => setSetting("precision", Number(value || 0))}
                style={{ width: "100%" }}
              />
            </label>
            <label className="approval-settings-field">
              <span>单位</span>
              <Input
                value={String(setting("unit", ""))}
                onChange={(event) => setSetting("unit", event.target.value)}
                placeholder="如：个、台、箱"
              />
            </label>
            <label className="approval-settings-field">
              <span>最小值</span>
              <InputNumber
                value={setting("min", null) as number | null}
                onChange={(value) => setSetting("min", value)}
                placeholder="不限"
                style={{ width: "100%" }}
              />
            </label>
            <label className="approval-settings-field">
              <span>最大值</span>
              <InputNumber
                value={setting("max", null) as number | null}
                onChange={(value) => setSetting("max", value)}
                placeholder="不限"
                style={{ width: "100%" }}
              />
            </label>
          </>
        );
      case "amount":
        return (
          <>
            <label className="approval-settings-field">
              <span>币种</span>
              <Select
                value={String(setting("currency", "CNY"))}
                onChange={(value) => setSetting("currency", value)}
                options={[
                  { value: "CNY", label: "人民币 CNY" },
                  { value: "USD", label: "美元 USD" },
                  { value: "EUR", label: "欧元 EUR" },
                  { value: "HKD", label: "港币 HKD" },
                ]}
              />
            </label>
            <div className="approval-settings-line">
              <span>显示大写金额</span>
              <Switch
                checked={Boolean(setting("uppercase", false))}
                onChange={(checked) => setSetting("uppercase", checked)}
              />
            </div>
          </>
        );
      case "formula":
        return (
          <>
            <label className="approval-settings-field">
              <span>计算公式</span>
              <Input.TextArea
                rows={2}
                value={String(setting("expression", ""))}
                onChange={(event) => setSetting("expression", event.target.value)}
                placeholder="例如：金额 * 数量"
              />
            </label>
            <label className="approval-settings-field">
              <span>结果小数位</span>
              <InputNumber
                min={0}
                max={6}
                value={Number(setting("precision", 2))}
                onChange={(value) => setSetting("precision", Number(value || 0))}
                style={{ width: "100%" }}
              />
            </label>
          </>
        );
      case "select":
      case "multi_select":
        return (
          <>
            <div className="approval-settings-field">
              <span>选项</span>
              <div className="approval-settings-columns">
                {field.options.map((option, optionIndex) => (
                  <div
                    className="approval-settings-column-row"
                    key={`option-${optionIndex}`}
                  >
                    <Input
                      value={option}
                      onChange={(event) => {
                        const nextOption = event.target.value;
                        const next = [...field.options];
                        next[optionIndex] = nextOption;
                        const linkages = optionLinkagesFor(field).map(
                          (item) => ({
                            ...item,
                            mappings: item.mappings.map((mapping) =>
                              mapping.option === option
                                ? { ...mapping, option: nextOption }
                                : mapping,
                            ),
                          }),
                        );
                        updateField(index, {
                          options: next,
                          settings: {
                            ...(field.settings || {}),
                            option_linkages: linkages,
                          },
                        });
                        syncLinkagesForTargetOptions(field.key, (value) =>
                          value === option
                            ? nextOption.trim() || value
                            : value,
                        );
                      }}
                      onBlur={() =>
                        updateField(index, {
                          options: field.options.filter((item) =>
                            item.trim(),
                          ),
                        })
                      }
                      maxLength={60}
                    />
                    <Button
                      type="text"
                      size="small"
                      danger
                      disabled={field.options.length <= 1}
                      icon={<DeleteOutlined />}
                      onClick={() => {
                        updateField(index, {
                          options: field.options.filter(
                            (_, itemIndex) => itemIndex !== optionIndex,
                          ),
                          settings: {
                            ...(field.settings || {}),
                            option_linkages: optionLinkagesFor(field).map(
                              (item) => ({
                                ...item,
                                mappings: item.mappings.filter(
                                  (mapping) =>
                                    mapping.option !== option,
                                ),
                              }),
                            ),
                          },
                        });
                        syncLinkagesForTargetOptions(field.key, (value) =>
                          value === option ? null : value,
                        );
                      }}
                    />
                  </div>
                ))}
                <Button
                  type="dashed"
                  block
                  icon={<PlusOutlined />}
                  onClick={() =>
                    updateField(index, {
                      options: [
                        ...field.options,
                        `选项${field.options.length + 1}`,
                      ],
                    })
                  }
                >
                  添加选项
                </Button>
              </div>
            </div>
            <label className="approval-settings-field">
              <span>排列方式</span>
              <Radio.Group
                value={String(setting("layout", "vertical"))}
                onChange={(event) => setSetting("layout", event.target.value)}
              >
                <Radio value="vertical">纵向</Radio>
                <Radio value="horizontal">横向</Radio>
              </Radio.Group>
            </label>
            <div className="approval-settings-line">
              <span>允许其他选项</span>
              <Switch
                checked={Boolean(setting("allow_other", false))}
                onChange={(checked) => setSetting("allow_other", checked)}
              />
            </div>
            <div className="approval-option-linkage">
              <div className="approval-option-linkage-head">
                <span>
                  选项关联
                  <Tooltip title="设置当前控件与其他选项控件的选项联动，例如选择“银行转账”时，仅显示指定的银行类型。">
                    <QuestionCircleOutlined />
                  </Tooltip>
                </span>
                <Button
                  type="link"
                  size="small"
                  icon={<PlusOutlined />}
                  disabled={!field.options.length}
                  onClick={() => openLinkageEditor(index)}
                >
                  设置联动
                </Button>
              </div>
              {optionLinkagesFor(field).length ? (
                <div className="approval-option-linkage-list">
                  {optionLinkagesFor(field).map((linkage, linkageIndex) => {
                    const targetField = form.form_schema.find(
                      (item) => item.key === linkage.target_field_key,
                    );
                    const mappedCount = linkage.mappings.filter(
                      (mapping) => mapping.target_options.length,
                    ).length;
                    return (
                      <div
                        className="approval-option-linkage-item"
                        key={`${linkage.target_field_key}-${linkageIndex}`}
                      >
                        <div>
                          <strong>
                            {targetField?.label || linkage.target_field_key}
                          </strong>
                          <span>{mappedCount} 条选项映射</span>
                        </div>
                        <div>
                          <Button
                            type="text"
                            size="small"
                            icon={<EditOutlined />}
                            onClick={() =>
                              openLinkageEditor(index, linkageIndex)
                            }
                          />
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            onClick={() =>
                              setFieldOptionLinkages(
                                index,
                                optionLinkagesFor(field).filter(
                                  (_, itemIndex) =>
                                    itemIndex !== linkageIndex,
                                ),
                              )
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="approval-option-linkage-empty">
                  暂未设置选项关联
                </div>
              )}
            </div>
          </>
        );
      case "date":
      case "date_range":
        return (
          <>
            <label className="approval-settings-field">
              <span>日期格式</span>
              <Select
                value={String(setting("format", "YYYY-MM-DD"))}
                onChange={(value) => setSetting("format", value)}
                options={[
                  { value: "YYYY-MM", label: "年-月" },
                  { value: "YYYY-MM-DD", label: "年-月-日" },
                  { value: "YYYY-MM-DD A", label: "年-月-日上午/下午" },
                  { value: "YYYY-MM-DD HH:mm", label: "年-月-日时:分" },
                  { value: "YYYY-MM-DD HH:mm Z", label: "年-月-日时:分时区" },
                ]}
              />
            </label>
            <label className="approval-settings-field">
              <span>可选范围</span>
              <Select
                value={String(setting("range", "all"))}
                onChange={(value) => setSetting("range", value)}
                options={[
                  { value: "all", label: "不限" },
                  { value: "future", label: "今天以后" },
                  { value: "past", label: "今天以前" },
                ]}
              />
            </label>
          </>
        );
      case "attachment":
      case "image":
        return (
          <>
            <label className="approval-settings-field">
              <span>最多上传数量</span>
              <InputNumber
                min={1}
                max={50}
                value={Number(setting("max_count", 9))}
                onChange={(value) => setSetting("max_count", Number(value || 0))}
                style={{ width: "100%" }}
              />
            </label>
            <label className="approval-settings-field">
              <span>文件类型</span>
              <Input
                value={String(setting("accept", field.type === "image" ? "image/*,video/*" : ""))}
                onChange={(event) => setSetting("accept", event.target.value)}
                placeholder={field.type === "image" ? "image/*,video/*" : ".pdf,.docx,.xlsx"}
              />
            </label>
          </>
        );
      case "department":
        return (
          <>
            <label className="approval-settings-field">
              <span>选择方式</span>
              <Radio.Group
                value={Boolean(setting("multiple", false)) ? "multiple" : "single"}
                onChange={(event) =>
                  setSetting("multiple", event.target.value === "multiple")
                }
              >
                <Radio value="single">单选</Radio>
                <Radio value="multiple">多选</Radio>
              </Radio.Group>
            </label>
            <label className="approval-settings-field">
              <span>展示设置</span>
              <Radio.Group
                value={String(setting("level", "leaf"))}
                onChange={(event) => setSetting("level", event.target.value)}
              >
                <Radio value="leaf">只展示末级部门</Radio>
                <Radio value="all">展示全部层级</Radio>
              </Radio.Group>
            </label>
            <label className="approval-settings-field">
              <span>默认值设置</span>
              <Select
                allowClear
                value={String(setting("default_type", "none"))}
                onChange={(value) =>
                  setSetting("default_type", value || "none")
                }
                options={[
                  { value: "none", label: "不设置" },
                  { value: "initiator_department", label: "审批发起人所在部门" },
                ]}
              />
            </label>
            <div className="approval-settings-hint">
              <p>
                发起人在部门树中按层级点选，可搜索部门名称或完整路径；选择「只展示末级部门」时，上级部门仅用于展开，不能勾选。
              </p>
            </div>
          </>
        );
      case "contact":
        {
          const defaultType = String(setting("default_type", "none"));
          const defaultUserIds = Array.isArray(
            setting("default_user_ids", []),
          )
            ? (setting("default_user_ids", []) as unknown[])
                .map((value) => Number(value))
                .filter((value) => Number.isFinite(value) && value > 0)
            : [];
          const handleDefaultUsersCheck = (checked: unknown) => {
            const keys: string[] = Array.isArray(checked)
              ? (checked as string[])
              : ((checked as { checked?: string[] })?.checked || []);
            const userIds = keys
              .filter((key) => key.startsWith("user:"))
              .map((key) => Number(key.slice(5)))
              .filter((value) => Number.isFinite(value) && value > 0);
            updateField(index, {
              default_value: "",
              settings: {
                ...(field.settings || {}),
                default_type: "specified",
                default_user_ids: userIds,
              },
            });
          };
          return (
            <>
              <label className="approval-settings-field">
                <span>选择方式</span>
                <Radio.Group
                  value={
                    Boolean(setting("multiple", false)) ? "multiple" : "single"
                  }
                  onChange={(event) =>
                    setSetting("multiple", event.target.value === "multiple")
                  }
                >
                  <Radio value="single">单选</Radio>
                  <Radio value="multiple">多选</Radio>
                </Radio.Group>
              </label>
              <label className="approval-settings-field">
                <span>可选自己</span>
                <Radio.Group
                  value={Boolean(setting("allow_self", true))}
                  onChange={(event) =>
                    setSetting("allow_self", event.target.value)
                  }
                >
                  <Radio value={true}>是</Radio>
                  <Radio value={false}>否</Radio>
                </Radio.Group>
              </label>
              <label className="approval-settings-field">
                <span>默认值设置</span>
                <Select
                  value={defaultType}
                  onChange={(value) => {
                    const next = value || "none";
                    updateField(index, {
                      default_value: "",
                      settings: {
                        ...(field.settings || {}),
                        default_type: next,
                        ...(next === "specified"
                          ? {}
                          : { default_user_ids: [] }),
                      },
                    });
                  }}
                  options={[
                    { value: "none", label: "不设置" },
                    { value: "initiator", label: "审批发起人" },
                    { value: "specified", label: "指定人员" },
                  ]}
                />
              </label>
              {defaultType === "specified" && (
                <div className="approval-contact-default-picker">
                  <span>选择默认人员</span>
                  {departmentTree.length ? (
                    <div className="approval-submitter-tree-body">
                      <Tree
                        checkable
                        blockNode
                        showLine
                        treeData={departmentNodesToTree(departmentTree)}
                        checkedKeys={defaultUserIds.map(
                          (userId) => `user:${userId}`,
                        )}
                        onCheck={handleDefaultUsersCheck}
                      />
                    </div>
                  ) : (
                    <div className="approval-submitter-empty">
                      暂无部门数据，请先同步人员权限
                    </div>
                  )}
                  <div className="approval-submitter-selected">
                    已选 {defaultUserIds.length} 名人员
                  </div>
                </div>
              )}
            </>
          );
        }
      case "related_approval": {
        const scopeEnabled = Boolean(setting("scope_enabled", true));
        const scopes = (
          Array.isArray(setting("related_scopes", []))
            ? (setting("related_scopes", []) as {
                catalog_id: number;
                fields: string[];
              }[])
            : []
        ).map((item) => ({
          catalog_id: Number(item?.catalog_id || 0),
          fields: Array.isArray(item?.fields) ? item.fields.map(String) : [],
        }));
        const saveScopes = (next: { catalog_id: number; fields: string[] }[]) =>
          setSetting("related_scopes", next);
        const patchScope = (
          index: number,
          patch: Partial<{ catalog_id: number; fields: string[] }>,
        ) =>
          saveScopes(
            scopes.map((item, position) =>
              position === index ? { ...item, ...patch } : item,
            ),
          );
        return (
          <>
            <div className="approval-settings-line">
              <span>配置可选范围</span>
              <Switch
                checked={scopeEnabled}
                onChange={(checked) => setSetting("scope_enabled", checked)}
              />
            </div>
            {scopeEnabled ? (
              <div className="related-scope-editor">
                <p className="approval-settings-note">
                  提交人仅可关联以下范围内的审批
                </p>
                {scopes.map((scope, index) => {
                  const catalog = items.find(
                    (item) => item.id === scope.catalog_id,
                  );
                  const displayOptions = (catalog?.form_schema || [])
                    .filter(
                      (option) =>
                        !RELATED_HIDDEN_FIELD_TYPES.includes(option.type),
                    )
                    .map((option) => ({
                      value: option.key,
                      label: option.label || option.key,
                    }));
                  return (
                    <div className="related-scope-card" key={index}>
                      <Button
                        className="related-scope-remove"
                        type="text"
                        size="small"
                        icon={<CloseOutlined />}
                        onClick={() =>
                          saveScopes(
                            scopes.filter((_, position) => position !== index),
                          )
                        }
                      />
                      <label className="approval-settings-field">
                        <span>选择审批</span>
                        <Select
                          showSearch
                          optionFilterProp="label"
                          placeholder="请选择或搜索名称"
                          value={scope.catalog_id || undefined}
                          options={items.map((item) => ({
                            value: item.id,
                            label: item.name,
                          }))}
                          onChange={(value) =>
                            patchScope(index, {
                              catalog_id: Number(value || 0),
                              fields: [],
                            })
                          }
                        />
                      </label>
                      <label className="approval-settings-field">
                        <span>选择展示字段</span>
                        <Select
                          mode="multiple"
                          allowClear
                          maxTagCount="responsive"
                          placeholder={catalog ? "请选择" : "请先选择审批"}
                          value={scope.fields}
                          options={displayOptions}
                          onChange={(value) =>
                            patchScope(index, {
                              fields: (value as string[]) || [],
                            })
                          }
                        />
                      </label>
                    </div>
                  );
                })}
                <Button
                  type="link"
                  icon={<PlusOutlined />}
                  onClick={() =>
                    saveScopes([...scopes, { catalog_id: 0, fields: [] }])
                  }
                >
                  添加范围
                </Button>
              </div>
            ) : (
              <div className="approval-settings-hint">
                <p>未配置范围时，提交人可关联本人发起或参与过的全部审批单。</p>
              </div>
            )}
            <div className="approval-settings-line">
              <span>仅可关联审批通过的单据</span>
              <Switch
                checked={Boolean(setting("only_approved", false))}
                onChange={(checked) => setSetting("only_approved", checked)}
              />
            </div>
            <div className="approval-settings-hint">
              <p>
                发起人在发起页点选关联审批单，可搜索标题、单号或提交人；配置展示字段后，已选单据会以卡片形式外显这些字段。
              </p>
            </div>
          </>
        );
      }
      case "address":
        return (
          <>
            <label className="approval-settings-field">
              <span>地址级别</span>
              <Select
                value={String(setting("level", "detail"))}
                onChange={(value) => setSetting("level", value)}
                options={[
                  { value: "city", label: "省市区" },
                  { value: "detail", label: "省市区 + 详细地址" },
                ]}
              />
            </label>
            <label className="approval-settings-field">
              <span>默认值</span>
              <Input
                value={String(setting("default_address", ""))}
                onChange={(event) =>
                  setSetting("default_address", event.target.value)
                }
                placeholder="选填"
              />
            </label>
          </>
        );
      case "location":
        return (
          <label className="approval-settings-field">
            <span>定位精度</span>
            <Select
              value={String(setting("precision", "normal"))}
              onChange={(value) => setSetting("precision", value)}
              options={[
                { value: "normal", label: "标准定位" },
                { value: "high", label: "高精度定位" },
              ]}
            />
          </label>
        );
      case "bank_account":
        return (
          <>
            <div className="approval-settings-line">
              <span>开户支行必填</span>
              <Switch
                checked={Boolean(setting("require_branch", false))}
                onChange={(checked) => setSetting("require_branch", checked)}
              />
            </div>
            <div className="approval-settings-hint">
              <p>
                发起人在发起页以单选方式选择收款账户，也可点「添加账户」填写个人账户或对公账户；确定后账户自动保存（仅自己可见），下次发起可直接选择，并可在下拉项中修改或删除。
              </p>
              <p>开户支行默认选填，开启后发起人必须填写支行才能保存账户。</p>
            </div>
          </>
        );
      case "phone":
        return (
          <label className="approval-settings-field">
            <span>电话格式</span>
            <Select
              value={String(setting("format", "mobile"))}
              onChange={(value) => setSetting("format", value)}
              options={[
                { value: "mobile", label: "手机号" },
                { value: "landline", label: "固定电话" },
                { value: "any", label: "不限" },
              ]}
            />
          </label>
        );
      case "serial_number":
        return null;
      case "table": {
        const storedColumns = setting("columns_data", null) as
          | Array<{ title?: string; type?: string; required?: boolean }>
          | null;
        const columnsData =
          Array.isArray(storedColumns) && storedColumns.length
            ? storedColumns.map((column) => ({
                title: String(column.title || "未命名字段"),
                type: String(column.type || "text"),
                required: Boolean(column.required),
              }))
            : String(setting("columns", "名称、数量、金额"))
                .split(/[、,]/)
                .map((title) => title.trim())
                .filter(Boolean)
                .map((title) => ({ title, type: "text", required: false }));
        const saveColumns = (
          columns: Array<{ title: string; type: string; required: boolean }>,
        ) => {
          setSetting("columns_data", columns);
          setSetting("columns", columns.map((column) => column.title).join("、"));
        };
        return (
          <>
            <div className="approval-settings-field">
              <span>明细字段</span>
              <div className="approval-settings-columns">
                {columnsData.map((column, columnIndex) => (
                  <div
                    className="approval-settings-column-row"
                    key={`column-${columnIndex}`}
                  >
                    <Input
                      value={column.title}
                      onChange={(event) => {
                        const next = [...columnsData];
                        next[columnIndex] = {
                          ...next[columnIndex],
                          title: event.target.value,
                        };
                        saveColumns(next);
                      }}
                      maxLength={30}
                    />
                    <Select
                      value={column.type}
                      onChange={(value) => {
                        const next = [...columnsData];
                        next[columnIndex] = {
                          ...next[columnIndex],
                          type: value,
                        };
                        saveColumns(next);
                      }}
                      options={[
                        { value: "text", label: "文本" },
                        { value: "number", label: "数字" },
                        { value: "amount", label: "金额" },
                        { value: "date", label: "日期" },
                        { value: "select", label: "选项" },
                      ]}
                    />
                    <Tooltip title="该列必填">
                      <Switch
                        size="small"
                        checked={column.required}
                        onChange={(checked) => {
                          const next = [...columnsData];
                          next[columnIndex] = {
                            ...next[columnIndex],
                            required: checked,
                          };
                          saveColumns(next);
                        }}
                      />
                    </Tooltip>
                    <Button
                      type="text"
                      size="small"
                      danger
                      disabled={columnsData.length <= 1}
                      icon={<DeleteOutlined />}
                      onClick={() =>
                        saveColumns(
                          columnsData.filter(
                            (_, index) => index !== columnIndex,
                          ),
                        )
                      }
                    />
                  </div>
                ))}
                <Button
                  type="dashed"
                  block
                  icon={<PlusOutlined />}
                  onClick={() =>
                    saveColumns([
                      ...columnsData,
                      { title: `字段${columnsData.length + 1}`, type: "text", required: false },
                    ])
                  }
                >
                  添加明细字段
                </Button>
              </div>
            </div>
            <div className="approval-settings-line">
              <span>允许新增行</span>
              <Switch
                checked={Boolean(setting("allow_add", true))}
                onChange={(checked) => setSetting("allow_add", checked)}
              />
            </div>
            <div className="approval-settings-line">
              <span>允许删除行</span>
              <Switch
                checked={Boolean(setting("allow_remove", true))}
                onChange={(checked) => setSetting("allow_remove", checked)}
              />
            </div>
          </>
        );
      }
      case "bitable":
        return (
          <label className="approval-settings-field">
            <span>多维表格链接</span>
            <Input
              value={String(setting("link", ""))}
              onChange={(event) => setSetting("link", event.target.value)}
              placeholder="粘贴飞书链接"
            />
          </label>
        );
      default:
        return null;
    }
  };

  const renderBaseSettings = (field: ApprovalFormField, index: number) => (
    <div className="approval-settings-stack">
      <label className="approval-settings-field">
        <span>
          标题 <em>*</em>
        </span>
        <Input
          value={field.label}
          onChange={(event) => updateField(index, { label: event.target.value })}
          maxLength={120}
        />
      </label>
      {!["description", "serial_number"].includes(field.type) && (
        <label className="approval-settings-field">
          <span>默认提示</span>
          <Input
            value={field.placeholder}
            onChange={(event) =>
              updateField(index, { placeholder: event.target.value })
            }
            maxLength={200}
          />
        </label>
      )}
      {field.type === "description" && (
        <label className="approval-settings-field">
          <span>说明内容</span>
          <Input.TextArea
            rows={3}
            value={field.placeholder}
            onChange={(event) =>
              updateField(index, { placeholder: event.target.value })
            }
          />
        </label>
      )}
      {DEFAULT_VALUE_TYPES.includes(field.type) && (
        <label className="approval-settings-field">
          <span>默认值</span>
          {field.type === "select" ? (
            <Select
              allowClear
              value={field.default_value || undefined}
              placeholder="不设置"
              options={field.options.map((option) => ({
                value: option,
                label: option,
              }))}
              onChange={(value) =>
                updateField(index, { default_value: value || "" })
              }
            />
          ) : field.type === "multi_select" ? (
            <Select
              mode="multiple"
              allowClear
              value={
                field.default_value
                  ? field.default_value.split("、").filter(Boolean)
                  : []
              }
              placeholder="不设置"
              options={field.options.map((option) => ({
                value: option,
                label: option,
              }))}
              onChange={(values) =>
                updateField(index, { default_value: values.join("、") })
              }
            />
          ) : ["number", "amount"].includes(field.type) ? (
            <InputNumber
              value={
                field.default_value ? Number(field.default_value) : null
              }
              onChange={(value) =>
                updateField(index, {
                  default_value: value == null ? "" : String(value),
                })
              }
              placeholder="不设置"
              style={{ width: "100%" }}
            />
          ) : field.type === "date" ? (
            <>
              <Select
                value={dateDefaultMode(field)}
                onChange={(value) =>
                  updateField(index, {
                    default_value: "",
                    settings: {
                      ...(field.settings || {}),
                      default_type: value || "none",
                    },
                  })
                }
                options={DATE_DEFAULT_OPTIONS}
              />
              {dateDefaultMode(field) === "custom" && (
                <DatePicker
                  value={
                    field.default_value ? dayjs(field.default_value) : null
                  }
                  onChange={(date) =>
                    updateField(index, {
                      default_value: date ? date.format("YYYY-MM-DD") : "",
                    })
                  }
                  style={{ width: "100%" }}
                />
              )}
            </>
          ) : field.type === "date_range" ? (
            <DatePicker.RangePicker
              value={
                field.default_value
                  ? [
                      dayjs(field.default_value.split(" ~ ")[0]),
                      dayjs(field.default_value.split(" ~ ")[1]),
                    ]
                  : null
              }
              onChange={(dates) =>
                updateField(index, {
                  default_value:
                    dates?.[0] && dates?.[1]
                      ? `${dates[0].format("YYYY-MM-DD")} ~ ${dates[1].format("YYYY-MM-DD")}`
                      : "",
                })
              }
              style={{ width: "100%" }}
            />
          ) : (
            <Input
              value={field.default_value || ""}
              onChange={(event) =>
                updateField(index, { default_value: event.target.value })
              }
              placeholder={
                "选填"
              }
            />
          )}
        </label>
      )}
      {renderTypeSettings(field, index)}
      <div className="approval-settings-section-title">其他可选</div>
      <div className="approval-settings-line">
        <span>打印</span>
        <Switch
          checked={Boolean(field.settings?.print ?? true)}
          onChange={(checked) =>
            updateField(index, {
              settings: { ...(field.settings || {}), print: checked },
            })
          }
        />
      </div>
      {!["description", "formula", "serial_number"].includes(field.type) && (
        <div className="approval-settings-line">
          <span>必填</span>
          <Switch
            checked={field.required}
            onChange={(checked) => updateField(index, { required: checked })}
          />
        </div>
      )}
    </div>
  );

  const renderVisibilitySettings = (field: ApprovalFormField, index: number) => {
    const visibility: ApprovalVisibility = field.visibility || {
      action: "show",
      field_key: "",
      operator: "eq",
      value: "",
    };
    const otherFields = form.form_schema.filter(
      (item) => item.key !== field.key && item.type !== "description",
    );
    const updateVisibility = (patch: Partial<ApprovalVisibility>) =>
      updateField(index, { visibility: { ...visibility, ...patch } });

    return (
      <div className="approval-settings-stack">
        <p className="approval-visibility-note">
          设置该控件的显示或隐藏条件。条件未满足时，发起审批将不展示该控件。
        </p>
        <label className="approval-settings-field">
          <span>执行动作</span>
          <Radio.Group
            value={visibility.action}
            onChange={(event) =>
              updateVisibility({ action: event.target.value })
            }
          >
            <Radio value="show">满足条件时显示</Radio>
            <Radio value="hide">满足条件时隐藏</Radio>
          </Radio.Group>
        </label>
        <label className="approval-settings-field">
          <span>条件字段</span>
          <Select
            allowClear
            value={visibility.field_key || undefined}
            placeholder="请选择字段"
            options={otherFields.map((item) => ({
              value: item.key,
              label: item.label,
            }))}
            onChange={(value) =>
              updateField(index, {
                visibility: value
                  ? { ...visibility, field_key: value }
                  : null,
              })
            }
          />
        </label>
        <label className="approval-settings-field">
          <span>判断条件</span>
          <Select
            value={visibility.operator}
            options={VISIBILITY_OPERATORS}
            onChange={(value) =>
              updateVisibility({ operator: value as ApprovalVisibility["operator"] })
            }
          />
        </label>
        {!["empty", "not_empty"].includes(visibility.operator) && (
          <label className="approval-settings-field">
            <span>条件值</span>
            <Input
              value={visibility.value}
              onChange={(event) =>
                updateVisibility({ value: event.target.value })
              }
              placeholder="请输入用于判断的值"
            />
          </label>
        )}
        {field.visibility?.field_key && (
          <Button
            danger
            size="small"
            onClick={() => updateField(index, { visibility: null })}
          >
            清除条件
          </Button>
        )}
        {!otherFields.length && (
          <div className="approval-settings-empty">
            暂无其他控件可作为条件字段
          </div>
        )}
      </div>
    );
  };

  const filtered = items.filter((item) => {
    if (category && item.category !== category) return false;
    const keyword = query.trim().toLowerCase();
    return !keyword || `${item.name} ${item.category} ${item.description}`.toLowerCase().includes(keyword);
  });

  const selectedFieldIndex = form.form_schema.findIndex(
    (field) => field.key === selectedFieldKey,
  );
  const selectedField =
    selectedFieldIndex >= 0 ? form.form_schema[selectedFieldIndex] : null;
  const linkageField = linkageEditor
    ? form.form_schema[linkageEditor.fieldIndex]
    : null;
  const linkageTargetFields = linkageField
    ? form.form_schema.filter(
        (item) => item.key !== linkageField.key && isOptionField(item),
      )
    : [];
  const linkageTargetField = linkageEditor
    ? form.form_schema.find(
        (item) => item.key === linkageEditor.targetFieldKey,
      )
    : null;
  const linkageTargetName =
    linkageTargetField?.label ||
    linkageEditor?.targetInput.trim() ||
    "联动控件";
  // 联动控件尚未创建时没有选项列表，把本次已录入的值回填成下拉候选，避免重复手输。
  const linkageTargetOptions = Array.from(
    new Set([
      ...(linkageTargetField?.options || []),
      ...Object.values(linkageEditor?.mappings || {}).flat(),
    ]),
  ).filter((item) => item.trim());

  const flowByCatalog = new Map(
    flows
      .filter((flow) => flow.catalog_id)
      .map((flow) => [flow.catalog_id as number, flow]),
  );

  const submitterDisplay = (settings: ApprovalSettings) => {
    if (settings.submitter_scope === "all") {
      return { short: "全员", full: "全员" };
    }
    if (settings.submitter_scope === "none") {
      return { short: "均不可提交", full: "均不可提交" };
    }
    const departments = Array.from(
      new Set(
        settings.submitter_departments
          .map((path) => path.split("/").filter(Boolean)[0] || path)
          .filter(Boolean),
      ),
    );
    if (!departments.length) {
      const userCount = settings.submitter_user_ids.length;
      if (userCount) {
        const text = `指定人员 ${userCount} 名`;
        return { short: text, full: text };
      }
      return { short: "未配置", full: "未配置可提交人员" };
    }
    const short =
      departments.length <= 2
        ? departments.join("、")
        : `${departments.slice(0, 2).join("、")} 等 ${departments.length} 个部门`;
    return { short, full: departments.join("、") };
  };

  const submitterCheckedKeys = [
    ...form.settings.submitter_departments.map((path) => `dept:${path}`),
    ...form.settings.submitter_user_ids.map((id) => `user:${id}`),
  ];

  const handleSubmitterCheck = (checked: unknown) => {
    const keys: string[] = Array.isArray(checked)
      ? (checked as string[])
      : ((checked as { checked?: string[] })?.checked || []);
    const departments = keys
      .filter((key) => key.startsWith("dept:"))
      .map((key) => key.slice(5))
      .filter((path) => path && path !== "__unassigned__");
    const userIds = keys
      .filter((key) => key.startsWith("user:"))
      .map((key) => Number(key.slice(5)))
      .filter((id) => Number.isFinite(id) && id > 0);
    setForm((current) => ({
      ...current,
      settings: {
        ...current.settings,
        submitter_departments: departments,
        submitter_user_ids: userIds,
      },
    }));
  };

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
      title: "可见人员",
      key: "submitters",
      width: 190,
      render: (_, item) => {
        const display = submitterDisplay(
          normalizeApprovalSettings(item.settings),
        );
        return (
          <Tooltip title={display.full}>
            <span className="approval-submitter-summary-cell">
              {display.short}
            </span>
          </Tooltip>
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
                  key: "design-flow",
                  icon: <ApartmentOutlined />,
                  label: "流程设计",
                  onClick: () => {
                    openEdit(item);
                    setActiveTab("flow");
                  },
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
        width={1240}
        style={{ top: 32 }}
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
                  <div className="approval-submitter-scope">
                    <label>
                      谁可以提交该审批
                      <Select
                        value={form.settings.submitter_scope}
                        onChange={(value) =>
                          setForm((current) => ({
                            ...current,
                            settings: {
                              ...current.settings,
                              submitter_scope:
                                value as ApprovalSettings["submitter_scope"],
                            },
                          }))
                        }
                        options={[
                          { label: "全员", value: "all" },
                          { label: "指定人员", value: "custom" },
                          { label: "均不可提交", value: "none" },
                        ]}
                      />
                    </label>
                    {form.settings.submitter_scope === "custom" && (
                      <div className="approval-submitter-tree">
                        <Input.Search
                          allowClear
                          value={departmentSearch}
                          onChange={(event) =>
                            setDepartmentSearch(event.target.value)
                          }
                          placeholder="搜索部门或成员姓名"
                        />
                        <div className="approval-submitter-tree-body">
                          {departmentLoading ? (
                            <div className="approval-submitter-empty">
                              部门加载中…
                            </div>
                          ) : departmentTree.length ? (
                            <Tree
                              checkable
                              blockNode
                              showLine
                              treeData={departmentNodesToTree(
                                filterDepartmentTree(
                                  departmentTree,
                                  departmentSearch,
                                ),
                              )}
                              checkedKeys={submitterCheckedKeys}
                              onCheck={handleSubmitterCheck}
                            />
                          ) : (
                            <div className="approval-submitter-empty">
                              暂无部门数据，请先同步人员权限
                            </div>
                          )}
                        </div>
                        <div className="approval-submitter-selected">
                          已选 {form.settings.submitter_departments.length} 个部门、
                          {form.settings.submitter_user_ids.length} 名人员
                        </div>
                      </div>
                    )}
                  </div>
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
                    <span className="panel-eyebrow">CONTROLS</span>
                    <h4>控件</h4>
                    {APPROVAL_FIELD_GROUPS.map((group) => (
                      <div className="approval-field-group" key={group.name}>
                        <span className="approval-field-group-title">
                          {group.name}
                        </span>
                        <div className="approval-field-group-items">
                          {group.items.map((item) => (
                            <button
                              type="button"
                              key={item.type}
                              onClick={() => addField(item.type)}
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </aside>
                  <div className="approval-preview-panel">
                    <div className="approval-phone-panel-head">
                      <span>表单预览</span>
                      <small>点击控件编辑 · 可滚动</small>
                    </div>
                    <div className="approval-preview-panel-body">
                      <ApprovalPhonePreview
                        name={form.name}
                        description={form.description}
                        category={form.category}
                        fields={form.form_schema}
                        interactive
                        selectedKey={selectedFieldKey}
                        onSelectField={setSelectedFieldKey}
                      />
                    </div>
                  </div>
                  <aside className="approval-field-settings">
                    <div className="approval-field-settings-head">
                      <div>
                        <span className="panel-eyebrow">PROPERTIES</span>
                        <h4>{selectedField ? "控件设置" : "控件属性"}</h4>
                      </div>
                      {selectedField && (
                        <div className="approval-field-settings-actions">
                          <Button
                            type="text"
                            size="small"
                            icon={<ArrowUpOutlined />}
                            disabled={selectedFieldIndex === 0}
                            onClick={() =>
                              moveField(selectedFieldIndex, -1)
                            }
                          />
                          <Button
                            type="text"
                            size="small"
                            icon={<ArrowDownOutlined />}
                            disabled={
                              selectedFieldIndex ===
                              form.form_schema.length - 1
                            }
                            onClick={() =>
                              moveField(selectedFieldIndex, 1)
                            }
                          />
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            onClick={() => removeField(selectedFieldIndex)}
                          />
                        </div>
                      )}
                    </div>
                    {selectedField ? (
                      <>
                        <label className="approval-settings-field approval-settings-type">
                          <span>控件类型</span>
                          <Select
                            value={selectedField.type}
                            onChange={(value) =>
                              changeFieldType(
                                selectedFieldIndex,
                                value as ApprovalFieldType,
                              )
                            }
                            options={APPROVAL_FIELD_TYPES.map((item) => ({
                              label: item.label,
                              value: item.type,
                            }))}
                            style={{ width: "100%" }}
                          />
                        </label>
                        <Tabs
                          size="small"
                          items={[
                            {
                              key: "base",
                              label: "基础设置",
                              children: renderBaseSettings(
                                selectedField,
                                selectedFieldIndex,
                              ),
                            },
                            {
                              key: "visibility",
                              label: "显隐设置",
                              children: renderVisibilitySettings(
                                selectedField,
                                selectedFieldIndex,
                              ),
                            },
                          ]}
                        />
                      </>
                    ) : (
                      <div className="approval-field-settings-empty">
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description="点击中间预览中的控件开始编辑"
                        />
                      </div>
                    )}
                  </aside>
                </div>
                ),
            },
            {
              key: "flow",
              label: "流程设计",
              children: (
                <ApprovalFlowDesigner
                  ref={flowDesignerRef}
                  open={open && activeTab === "flow"}
                  catalogId={editing?.id || null}
                  catalogName={form.name}
                  catalogDescription={form.description}
                  formFields={form.form_schema}
                  flowSummary={
                    editing ? flowByCatalog.get(editing.id) : undefined
                  }
                  onSaved={load}
                />
              ),
            },
            {
              key: "settings",
              label: "更多设置",
              children: (
                <div className="approval-editor-settings">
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
        width={430}
        onCancel={() => setPreviewOpen(false)}
      >
        <div className="approval-preview-phone-wrap">
          <ApprovalPhonePreview
            name={form.name}
            description={form.description}
            category={form.category}
            fields={form.form_schema}
          />
        </div>
      </Modal>

      <Modal
        open={!!linkageEditor}
        title="设置选项关联"
        width={720}
        okText="确定"
        cancelText="取消"
        className="approval-linkage-modal"
        onOk={saveLinkageEditor}
        onCancel={() => setLinkageEditor(null)}
      >
        <div className="approval-linkage-form">
          <div className="approval-linkage-form-row">
            <label>当前控件</label>
            <Select
              disabled
              value={linkageField?.key}
              options={
                linkageField
                  ? [
                      {
                        value: linkageField.key,
                        label: linkageField.label || linkageField.key,
                      },
                    ]
                  : []
              }
            />
          </div>
          <div className="approval-linkage-form-row">
            <label>
              联动控件 <em>*</em>
            </label>
            <AutoComplete
              value={linkageEditor?.targetInput ?? ""}
              placeholder="选择已有控件，或输入新控件名称"
              options={linkageTargetFields.map((item) => ({
                value: item.label || item.key,
              }))}
              filterOption={(input, option) =>
                String(option?.value ?? "")
                  .trim()
                  .toLowerCase()
                  .includes(input.trim().toLowerCase())
              }
              onChange={(value) => {
                const text = String(value ?? "");
                const matched = findOptionFieldByLabel(
                  form.form_schema,
                  text,
                  linkageField?.key ?? "",
                );
                setLinkageEditor((current) =>
                  current
                    ? {
                        ...current,
                        targetInput: text,
                        targetFieldKey: matched?.key || "",
                      }
                    : current,
                );
              }}
            />
          </div>
          {!linkageTargetFields.length && (
            <div className="approval-settings-empty">
              表单里还没有其他单选/多选控件，可直接输入控件名称，确定后自动新建。
            </div>
          )}
          {linkageField && linkageEditor && (
            <div className="approval-linkage-content">
              <div className="approval-linkage-content-head">
                <span>{linkageField.label || linkageField.key} 选择</span>
                <span>{linkageTargetName} 显示</span>
              </div>
              <div className="approval-linkage-content-body">
                {linkageField.options.map((option) => (
                  <div className="approval-linkage-content-row" key={option}>
                    <Select
                      disabled
                      value={option}
                      options={[{ value: option, label: option }]}
                    />
                    <Select
                      mode="tags"
                      allowClear
                      value={linkageEditor.mappings[option] || []}
                      placeholder="选择或输入要显示的选项"
                      tokenSeparators={[",", "、"]}
                      options={linkageTargetOptions.map((item) => ({
                        value: item,
                        label: item,
                      }))}
                      onChange={(values) =>
                        setLinkageEditor((current) =>
                          current
                            ? {
                                ...current,
                                mappings: {
                                  ...current.mappings,
                                  [option]: normalizeTargetOptions(values),
                                },
                              }
                            : current,
                        )
                      }
                    />
                  </div>
                ))}
              </div>
              {!linkageTargetField && (
                <div className="approval-linkage-tip">
                  <InfoCircleOutlined />
                  确定后会新建单选控件「{linkageTargetName}」，选项取自下方输入的选项。
                </div>
              )}
              <div className="approval-linkage-tip">
                <InfoCircleOutlined />
                其他情况时，{linkageTargetName} 将展示全部选项
              </div>
            </div>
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
