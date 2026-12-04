import {
  ApartmentOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import { Input, Modal, Select, Switch, message } from "antd";
import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import type {
  ApprovalCatalogItem,
  ApprovalCatalogPayload,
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
  },
  status: "active",
  sort_order: 0,
};

export function MobileApprovalCatalogPage() {
  const [items, setItems] = useState<ApprovalCatalogItem[]>([]);
  const [flows, setFlows] = useState<ApprovalFlowSummary[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ApprovalCatalogItem | null>(null);
  const [form, setForm] = useState<ApprovalCatalogPayload>(EMPTY);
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
    setForm({ ...EMPTY, category: categories[0] || EMPTY.category });
    setEditorOpen(true);
  };

  const openEdit = (item: ApprovalCatalogItem) => {
    setEditing(item);
    setForm({
      name: item.name,
      category: item.category,
      description: item.description,
      form_schema: item.form_schema || [],
      settings: item.settings || EMPTY.settings,
      status: item.status,
      sort_order: item.sort_order,
    });
    setEditorOpen(true);
  };

  const save = async () => {
    if (!form.name.trim()) {
      message.warning("请填写审批名称");
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api.updateApprovalCatalog(editing.id, form);
      } else {
        await api.createApprovalCatalog(form);
      }
      message.success("审批已保存");
      setEditorOpen(false);
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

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
            <article className="mobile-permission-card" key={item.id}>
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
                  流程：{flow ? (flow.status === "active" ? "已发布" : "草稿") : "未配置"}
                </span>
              </div>
              <div className="mobile-permission-actions">
                <button
                  type="button"
                  onClick={() => message.info("流程查看请在桌面端操作")}
                >
                  <EyeOutlined /> 查看流程
                </button>
                <button type="button" onClick={() => openEdit(item)}>
                  <EditOutlined /> 编辑审批
                </button>
                <button
                  type="button"
                  onClick={() => message.info("流程编辑请在桌面端操作")}
                >
                  <ApartmentOutlined /> 编辑流程
                </button>
              </div>
            </article>
          );
        })}
        {!loading && items.length === 0 && (
          <div className="mobile-empty-note">暂无审批定义</div>
        )}
      </div>

      <Modal
        open={editorOpen}
        title={editing ? "编辑审批" : "新增审批"}
        width={360}
        centered
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        onOk={save}
        onCancel={() => setEditorOpen(false)}
        styles={{ body: { maxHeight: "68vh", overflowY: "auto" } }}
      >
        <div className="mobile-permission-form">
          <label className="mobile-permission-reason">
            <span>审批名称</span>
            <Input
              value={form.name}
              onChange={(event) =>
                setForm((current) => ({ ...current, name: event.target.value }))
              }
            />
          </label>
          <label className="mobile-permission-reason">
            <span>所属分类</span>
            <Select
              value={form.category}
              onChange={(value) =>
                setForm((current) => ({ ...current, category: value }))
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
          <label className="mobile-permission-option">
            <Switch
              checked={form.status === "active"}
              onChange={(checked) =>
                setForm((current) => ({
                  ...current,
                  status: checked ? "active" : "disabled",
                }))
              }
            />
            <span>
              <strong>启用审批</strong>
              <small>启用后会出现在发起审批中</small>
            </span>
          </label>
        </div>
      </Modal>
    </div>
  );
}
