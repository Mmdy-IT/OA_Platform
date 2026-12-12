import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import { Button, Input, Popconfirm, Select, Space, Table, Tag, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import type { MaterialPayload } from "../api";
import { PageHeader } from "../components/PageHeader";
import { RecordFormModal } from "../components/RecordFormModal";
import type { RecordField } from "../components/RecordFormModal";
import type { Material } from "../types";

const MATERIAL_FIELDS: RecordField[] = [
  { name: "material_code", label: "物料编码", required: true, placeholder: "例如：BC0057" },
  { name: "material_name", label: "物料名称", required: true },
  { name: "spec", label: "规格型号" },
  { name: "unit", label: "采购单位", placeholder: "例如：卷" },
  { name: "category", label: "品类" },
  {
    name: "status",
    label: "状态",
    type: "select",
    options: [
      { label: "启用", value: "active" },
      { label: "停用", value: "inactive" },
    ],
  },
  { name: "remark", label: "备注", type: "textarea" },
];

export function MaterialCatalogPage() {
  const navigate = useNavigate();
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<Material | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.materials(keyword, status);
      setMaterials(result.items);
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "加载物料档案失败");
      setMaterials([]);
    } finally {
      setLoading(false);
    }
  }, [keyword, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (values: Record<string, unknown>) => {
    const payload: MaterialPayload = {
      material_code: String(values.material_code || ""),
      material_name: String(values.material_name || ""),
      spec: String(values.spec || ""),
      unit: String(values.unit || ""),
      category: String(values.category || ""),
      status: values.status === "inactive" ? "inactive" : "active",
      remark: String(values.remark || ""),
    };
    setSaving(true);
    try {
      if (editing) {
        await api.updateMaterial(editing.id, payload);
      } else {
        await api.createMaterial(payload);
      }
      message.success("物料已保存");
      setFormOpen(false);
      setEditing(null);
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (material: Material) => {
    try {
      await api.deleteMaterial(material.id);
      message.success("已删除");
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "删除失败");
    }
  };

  const columns: ColumnsType<Material> = [
    {
      title: "物料编码",
      dataIndex: "material_code",
      width: 150,
      render: (value: string) => <span className="proc-code">{value}</span>,
    },
    { title: "物料名称", dataIndex: "material_name", width: 220, ellipsis: true },
    { title: "规格型号", dataIndex: "spec", width: 180, ellipsis: true },
    { title: "采购单位", dataIndex: "unit", width: 100 },
    { title: "品类", dataIndex: "category", width: 130 },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (value: string) => (
        <Tag
          bordered={false}
          className={`proc-status proc-status-${value === "active" ? "done" : "muted"}`}
        >
          {value === "active" ? "启用" : "停用"}
        </Tag>
      ),
    },
    { title: "备注", dataIndex: "remark", ellipsis: true },
    {
      title: "操作",
      key: "actions",
      width: 150,
      render: (_, item) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            icon={<EditOutlined />}
            onClick={() => {
              setEditing(item);
              setFormOpen(true);
            }}
          >
            修改
          </Button>
          <Popconfirm title="确认删除该物料？" onConfirm={() => remove(item)}>
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div className="page-stack">
      <PageHeader
        back
        eyebrow="MATERIAL MASTER"
        title="物料档案"
        description="采购订单的物料明细从这里选择；停用的物料不会出现在新单据的选择器里。"
        actions={
          <Space>
            <Button onClick={() => navigate("/procurement/orders")}>返回采购订单</Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              新增物料
            </Button>
          </Space>
        }
      />
      <div className="panel">
        <div className="ops-toolbar">
          <Space>
            <Input
              allowClear
              placeholder="搜索物料编码/名称/规格"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              style={{ width: 260 }}
            />
            <Select
              allowClear
              placeholder="全部状态"
              value={status || undefined}
              onChange={(value) => setStatus(value || "")}
              options={[
                { label: "启用", value: "active" },
                { label: "停用", value: "inactive" },
              ]}
              style={{ width: 130 }}
            />
          </Space>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        </div>
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={materials}
          scroll={{ x: 1100 }}
          pagination={{ pageSize: 20, showSizeChanger: false }}
        />
      </div>

      <RecordFormModal
        open={formOpen}
        title={editing ? `修改物料 · ${editing.material_code}` : "新增物料"}
        fields={MATERIAL_FIELDS}
        initialValues={
          editing
            ? {
                material_code: editing.material_code,
                material_name: editing.material_name,
                spec: editing.spec,
                unit: editing.unit,
                category: editing.category,
                status: editing.status,
                remark: editing.remark,
              }
            : { status: "active" }
        }
        confirmLoading={saving}
        onCancel={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSubmit={save}
      />
    </div>
  );
}
