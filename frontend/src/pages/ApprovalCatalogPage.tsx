import {
  ApartmentOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import { Button, Input, InputNumber, Modal, Select, Switch, Table, Tag, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { PageHeader } from "../components/PageHeader";
import type {
  ApprovalCatalogItem,
  ApprovalCatalogPayload,
  ApprovalFlowSummary,
} from "../types";

const EMPTY_FORM: ApprovalCatalogPayload = {
  name: "",
  category: "采购与供应链",
  description: "",
  status: "active",
  sort_order: 0,
};

export function ApprovalCatalogPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<ApprovalCatalogItem[]>([]);
  const [flows, setFlows] = useState<ApprovalFlowSummary[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ApprovalCatalogItem | null>(null);
  const [form, setForm] = useState<ApprovalCatalogPayload>(EMPTY_FORM);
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
    setOpen(true);
  };

  const openEdit = (item: ApprovalCatalogItem) => {
    setEditing(item);
    setForm({
      name: item.name,
      category: item.category,
      description: item.description,
      status: item.status,
      sort_order: item.sort_order,
    });
    setOpen(true);
  };

  const save = async () => {
    if (!form.name.trim()) {
      message.error("请填写审批名称");
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api.updateApprovalCatalog(editing.id, form);
        message.success("审批已更新");
      } else {
        await api.createApprovalCatalog(form);
        message.success("审批已新增");
      }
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
      width: 280,
      render: (_, item) => (
        <div className="approval-flow-actions">
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(item)}>编辑</Button>
          <Button
            type="link"
            size="small"
            icon={<EyeOutlined />}
            onClick={() =>
              navigate(`/approvals/flows?catalog_id=${item.id}&mode=view`)
            }
          >
            查看流程
          </Button>
          <Button
            type="link"
            size="small"
            icon={<ApartmentOutlined />}
            onClick={() =>
              navigate(`/approvals/flows?catalog_id=${item.id}&mode=edit`)
            }
          >
            编辑流程
          </Button>
          <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={() => remove(item)}>删除</Button>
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
        actions={<Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新增审批</Button>}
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
          pagination={false}
          locale={{ emptyText: "暂无审批" }}
        />
      </div>

      <Modal
        open={open}
        title={editing ? "编辑审批" : "新增审批"}
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        onOk={save}
        onCancel={() => setOpen(false)}
        width={560}
      >
        <div className="approval-catalog-form">
          <label>
            审批名称 <em>*</em>
            <Input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} maxLength={120} />
          </label>
          <label>
            所属分类 <em>*</em>
            <Select value={form.category} onChange={(value) => setForm((current) => ({ ...current, category: value }))} options={categories.map((item) => ({ label: item, value: item }))} />
          </label>
          <label>
            说明
            <Input.TextArea rows={3} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} maxLength={500} />
          </label>
          <label>
            排序
            <InputNumber min={0} value={form.sort_order} onChange={(value) => setForm((current) => ({ ...current, sort_order: Number(value || 0) }))} style={{ width: "100%" }} />
          </label>
          <label className="approval-catalog-switch">
            启用
            <Switch checked={form.status === "active"} onChange={(checked) => setForm((current) => ({ ...current, status: checked ? "active" : "disabled" }))} />
          </label>
        </div>
      </Modal>
    </div>
  );
}
