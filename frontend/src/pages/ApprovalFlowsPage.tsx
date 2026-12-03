import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  RocketOutlined,
} from "@ant-design/icons";
import {
  Button,
  Descriptions,
  Drawer,
  Input,
  Modal,
  Select,
  Switch,
  Table,
  Tag,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { PageHeader } from "../components/PageHeader";
import type {
  ApprovalFlowDetail,
  ApprovalFlowPayload,
  ApprovalFlowSummary,
  ApprovalFlowUser,
  ApprovalCatalogItem,
  ApprovalNode,
  Role,
  Template,
} from "../types";

const CONDITION_FIELDS = [
  { label: "合同金额", value: "contract_amount" },
  { label: "合同分类", value: "template_category" },
  { label: "发起部门", value: "creator_department" },
  { label: "合同模板 ID", value: "template_id" },
  { label: "合同名称", value: "title" },
];

const OPERATORS = [
  { label: "等于", value: "eq" },
  { label: "不等于", value: "ne" },
  { label: "大于等于", value: "gte" },
  { label: "大于", value: "gt" },
  { label: "小于等于", value: "lte" },
  { label: "小于", value: "lt" },
  { label: "包含", value: "contains" },
  { label: "属于（逗号分隔）", value: "in" },
];

const ROLE_NAME: Record<Role, string> = {
  admin: "管理员",
  legal: "法务",
  business: "业务人员",
};

function newNode(index: number): ApprovalNode {
  return {
    key: `node_${Date.now().toString(36)}_${index}`,
    name: index === 0 ? "法务审批" : `审批节点 ${index + 1}`,
    type: "approval",
    approver_type: "user",
    roles: [],
    user_ids: [],
    mode: "any",
    condition: null,
  };
}

function generateFlowCode(): string {
  const now = new Date();
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const random = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `FLOW-${date}-${random}`;
}

function emptyDraft(
  catalogId: number | null = null,
  catalogName = "",
): ApprovalFlowPayload {
  return {
    name: catalogName ? `${catalogName}审批流程` : "",
    code: generateFlowCode(),
    description: "",
    catalog_id: catalogId,
    applicable_template_ids: [],
    definition: { nodes: [newNode(0)] },
  };
}

function detailToDraft(detail: ApprovalFlowDetail): ApprovalFlowPayload {
  const version = detail.draft || detail.published || detail.versions[0];
  return {
    name: detail.name,
    code: detail.code || generateFlowCode(),
    description: detail.description,
    catalog_id: detail.catalog_id,
    applicable_template_ids: detail.applicable_template_ids || [],
    definition: version?.definition || { nodes: [newNode(0)] },
  };
}

export function ApprovalFlowsPage() {
  const [searchParams] = useSearchParams();
  const catalogId = Number(searchParams.get("catalog_id")) || 0;
  const queryMode = searchParams.get("mode") || "edit";
  const [flows, setFlows] = useState<ApprovalFlowSummary[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [catalogItems, setCatalogItems] = useState<ApprovalCatalogItem[]>([]);
  const [users, setUsers] = useState<ApprovalFlowUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ApprovalFlowDetail | null>(null);
  const [draft, setDraft] = useState<ApprovalFlowPayload>(emptyDraft);
  const [viewing, setViewing] = useState<ApprovalFlowDetail | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [nameEdited, setNameEdited] = useState(false);
  const handledQuery = useRef("");

  const load = async () => {
    setLoading(true);
    try {
      const result = await api.approvalFlows();
      setFlows(result.items);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "审批流程加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    api
      .approvalFlowUsers()
      .then((result) => {
        if (active) setUsers(result.items);
      })
      .catch(() => {
        if (active) setUsers([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    api
      .approvalCatalog("active")
      .then((result) => {
        if (active) setCatalogItems(result.items);
      })
      .catch(() => {
        if (active) setCatalogItems([]);
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    api
      .templates()
      .then((result) => {
        if (active) setTemplates(result.items);
      })
      .catch(() => {
        if (active) setTemplates([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const templateById = useMemo(
    () => new Map(templates.map((template) => [template.id, template])),
    [templates],
  );
  const catalogById = useMemo(
    () => new Map(catalogItems.map((item) => [item.id, item])),
    [catalogItems],
  );
  const userById = useMemo(
    () => new Map(users.map((item) => [item.id, item])),
    [users],
  );

  const openCreate = (linkedCatalogId: number | null = null) => {
    const catalogName = linkedCatalogId
      ? catalogById.get(linkedCatalogId)?.name || ""
      : "";
    setEditing(null);
    setNameEdited(false);
    setDraft(emptyDraft(linkedCatalogId, catalogName));
    setEditorOpen(true);
  };

  const openEdit = async (flow: ApprovalFlowSummary) => {
    try {
      const detail = await api.approvalFlow(flow.id);
      setEditing(detail);
      setNameEdited(true);
      setDraft(detailToDraft(detail));
      setEditorOpen(true);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "审批流程加载失败");
    }
  };

  const openView = async (flow: ApprovalFlowSummary) => {
    try {
      setViewing(await api.approvalFlow(flow.id));
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "审批流程加载失败",
      );
    }
  };

  useEffect(() => {
    if (!catalogId || loading || catalogLoading) return;
    const queryKey = `${catalogId}:${queryMode}`;
    if (handledQuery.current === queryKey) return;
    const flow = flows.find((item) => item.catalog_id === catalogId);
    handledQuery.current = queryKey;
    if (flow) {
      if (queryMode === "view") void openView(flow);
      else void openEdit(flow);
      return;
    }
    if (queryMode === "view") {
      message.info("该审批尚未配置流程");
      return;
    }
    openCreate(catalogId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogId, catalogLoading, flows, loading, queryMode]);

  const persist = async (): Promise<ApprovalFlowDetail | null> => {
    if (!draft.name.trim()) {
      message.error("请填写流程名称");
      return null;
    }
    if (!draft.catalog_id && !draft.applicable_template_ids.length) {
      message.error("请选择适用合同");
      return null;
    }
    if (!draft.definition.nodes.length) {
      message.error("请至少添加一个审批节点");
      return null;
    }
    const nodes = draft.definition.nodes.map((node) => ({
      ...node,
      name: node.name.trim(),
      roles: node.roles.filter(Boolean) as Role[],
    }));
    if (nodes.some((node) => !node.name)) {
      message.error("请填写所有节点名称");
      return null;
    }
    if (nodes.some((node) => !node.user_ids.length)) {
      message.error("每个审批节点都必须选择至少一名审批人");
      return null;
    }
    const payload: ApprovalFlowPayload = {
      ...draft,
      name: draft.name.trim(),
      code: draft.code.trim(),
      description: draft.description.trim(),
      definition: { nodes },
    };
    setSaving(true);
    try {
      const result = editing
        ? await api.updateApprovalFlow(editing.id, payload)
        : await api.createApprovalFlow(payload);
      setEditing(result);
      setDraft(detailToDraft(result));
      await load();
      message.success("审批流程草稿已保存");
      return result;
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "审批流程保存失败");
      return null;
    } finally {
      setSaving(false);
    }
  };

  const publish = async () => {
    setPublishing(true);
    try {
      const saved = await persist();
      if (!saved) return;
      const result = await api.publishApprovalFlow(saved.id);
      setEditing(result);
      setDraft(detailToDraft(result));
      await load();
      message.success(`审批流程已发布 ${result.current_version}`);
      setEditorOpen(false);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "发布失败");
    } finally {
      setPublishing(false);
    }
  };

  const disable = (flow: ApprovalFlowSummary) => {
    Modal.confirm({
      title: "停用审批流程？",
      content: "停用后，使用该流程的模板将无法提交审批，直到重新启用或更换流程。",
      okText: "停用",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          await api.disableApprovalFlow(flow.id);
          message.success("审批流程已停用");
          await load();
        } catch (caught) {
          message.error(caught instanceof ApiError ? caught.message : "停用失败");
        }
      },
    });
  };

  const updateNode = (index: number, patch: Partial<ApprovalNode>) => {
    setDraft((current) => ({
      ...current,
      definition: {
        nodes: current.definition.nodes.map((node, nodeIndex) =>
          nodeIndex === index ? { ...node, ...patch } : node,
        ),
      },
    }));
  };

  const moveNode = (index: number, direction: -1 | 1) => {
    setDraft((current) => {
      const nodes = [...current.definition.nodes];
      const next = index + direction;
      if (next < 0 || next >= nodes.length) return current;
      [nodes[index], nodes[next]] = [nodes[next], nodes[index]];
      return { ...current, definition: { nodes } };
    });
  };

  const removeNode = (index: number) => {
    setDraft((current) => ({
      ...current,
      definition: {
        nodes: current.definition.nodes.filter((_, nodeIndex) => nodeIndex !== index),
      },
    }));
  };

  const addNode = () => {
    setDraft((current) => ({
      ...current,
      definition: {
        nodes: [...current.definition.nodes, newNode(current.definition.nodes.length)],
      },
    }));
  };

  const updateApplicableTemplates = (ids: number[]) => {
    setDraft((current) => {
      const first = ids.length ? templateById.get(ids[0]) : undefined;
      return {
        ...current,
        applicable_template_ids: ids,
        name: nameEdited ? current.name : first ? `${first.name}审批流程` : "",
      };
    });
  };

  const columns: ColumnsType<ApprovalFlowSummary> = [
    {
      title: "流程名称",
      key: "name",
      render: (_, record) => (
        <div className="approval-flow-name">
          <strong>{record.name}</strong>
          <span>{record.code || "未设置编码"}</span>
        </div>
      ),
    },
    {
      title: "关联审批",
      key: "catalog",
      width: 160,
      render: (_, record) =>
        record.catalog_id ? (
          <span>{catalogById.get(record.catalog_id)?.name || `审批 #${record.catalog_id}`}</span>
        ) : (
          <span className="muted-text">合同模板流程</span>
        ),
    },
    {
      title: "适用合同",
      key: "applicable",
      width: 190,
      render: (_, record) => {
        const names = (record.applicable_template_ids || [])
          .map((id) => templateById.get(id)?.name)
          .filter(Boolean) as string[];
        if (!names.length) return <span className="muted-text">未绑定</span>;
        return (
          <span className="approval-flow-applicable">
            {names.slice(0, 2).join("、")}
            {names.length > 2 ? ` 等 ${names.length} 个` : ""}
          </span>
        );
      },
    },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      width: 110,
      render: (status: ApprovalFlowSummary["status"]) => (
        <Tag color={status === "active" ? "success" : status === "disabled" ? "default" : "processing"}>
          {status === "active" ? "已发布" : status === "disabled" ? "已停用" : "草稿"}
        </Tag>
      ),
    },
    {
      title: "当前版本",
      dataIndex: "current_version",
      key: "current_version",
      width: 120,
      render: (value: string) => value || "—",
    },
    {
      title: "草稿",
      key: "draft",
      width: 100,
      render: (_, record) => (record.draft_count ? <Tag color="gold">有待发布草稿</Tag> : "—"),
    },
    {
      title: "更新时间",
      dataIndex: "updated_at",
      key: "updated_at",
      width: 170,
      render: (value: string) => value?.replace("T", " ").slice(0, 16) || "—",
    },
    {
      title: "操作",
      key: "action",
      width: 180,
      render: (_, record) => (
        <div className="approval-flow-actions">
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => void openEdit(record)}>
            编辑
          </Button>
          {record.status !== "disabled" && (
            <Button type="link" size="small" danger onClick={() => disable(record)}>
              停用
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="page-stack approval-flow-page">
      <PageHeader
        eyebrow="APPROVAL FLOWS"
        title="审批流程"
        description="配置合同审批节点、审批人和条件分支。合同模板绑定流程后，合同提交时自动生成审批任务。"
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate()}>
            新建流程
          </Button>
        }
      />

      <div className="panel approval-flow-panel">
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={flows}
          pagination={false}
          locale={{ emptyText: "暂无审批流程，请先新建流程" }}
        />
      </div>

      <Drawer
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        width={760}
        title={editing ? `编辑审批流程 · ${editing.name}` : "新建审批流程"}
        className="approval-flow-drawer"
      >
        <div className="approval-flow-editor">
          <div className="approval-flow-meta">
            {draft.catalog_id ? (
              <label>
                <span className="approval-flow-label">关联审批</span>
                <Input
                  value={
                    catalogById.get(draft.catalog_id)?.name ||
                    `审批 #${draft.catalog_id}`
                  }
                  disabled
                />
              </label>
            ) : (
              <label>
                <span className="approval-flow-label"><em>*</em> 适用合同</span>
                <Select
                  mode="multiple"
                  showSearch
                  optionFilterProp="label"
                  value={draft.applicable_template_ids}
                  onChange={updateApplicableTemplates}
                  options={templates.map((template) => ({
                    value: template.id,
                    label: `${template.name} · ${template.version}`,
                  }))}
                  placeholder="可选择所有合同模板"
                />
              </label>
            )}
            <label>
              <span className="approval-flow-label"><em>*</em> 流程名称</span>
              <Input
                value={draft.name}
                onChange={(event) => {
                  setNameEdited(true);
                  setDraft((current) => ({ ...current, name: event.target.value }));
                }}
                placeholder="例如：采购合同审批流程"
                maxLength={120}
              />
            </label>
            <label>
              流程编码
              <Input
                value={draft.code}
                onChange={(event) => setDraft((current) => ({ ...current, code: event.target.value }))}
                placeholder="例如：PURCHASE_CONTRACT"
                maxLength={60}
              />
            </label>
            <label className="approval-flow-description">
              流程说明
              <Input.TextArea
                value={draft.description}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, description: event.target.value }))
                }
                rows={2}
                maxLength={1000}
                placeholder="说明该流程适用的合同类型和审批要求"
              />
            </label>
          </div>

          <div className="approval-flow-section-head">
            <div>
              <span className="panel-eyebrow">NODES & CONDITIONS</span>
              <h3>审批节点</h3>
            </div>
            <Button icon={<PlusOutlined />} onClick={addNode}>
              添加节点
            </Button>
          </div>

          <div className="approval-node-list">
            {draft.definition.nodes.map((node, index) => (
              <div className="approval-node-card" key={node.key}>
                <div className="approval-node-head">
                  <div>
                    <span className="approval-node-index">节点 {index + 1}</span>
                    <Input
                      value={node.name}
                      onChange={(event) => updateNode(index, { name: event.target.value })}
                      placeholder="节点名称"
                      maxLength={100}
                    />
                  </div>
                  <div className="approval-node-order">
                    <Button
                      type="text"
                      size="small"
                      icon={<ArrowUpOutlined />}
                      disabled={index === 0}
                      onClick={() => moveNode(index, -1)}
                    />
                    <Button
                      type="text"
                      size="small"
                      icon={<ArrowDownOutlined />}
                      disabled={index === draft.definition.nodes.length - 1}
                      onClick={() => moveNode(index, 1)}
                    />
                    <Button
                      type="text"
                      danger
                      size="small"
                      icon={<DeleteOutlined />}
                      onClick={() => removeNode(index)}
                    />
                  </div>
                </div>

                {(node.approver_type !== "user" || node.roles.length > 0) && (
                  <div className="approval-node-legacy">
                    该节点原使用角色审批，请重新选择具体审批人。
                  </div>
                )}
                <div className="approval-node-grid approval-node-grid-two">
                  <label>
                    审批人
                    <Select
                      mode="multiple"
                      showSearch
                      optionFilterProp="label"
                      value={node.user_ids}
                      onChange={(value: number[]) =>
                        updateNode(index, {
                          approver_type: "user",
                          user_ids: value,
                          roles: [],
                        })
                      }
                      options={users.map((item) => ({
                        value: item.id,
                        label: `${item.display_name} · ${item.job_title || ROLE_NAME[item.role]}${item.department ? ` · ${item.department}` : ""}`,
                      }))}
                      placeholder="请选择审批人"
                    />
                  </label>
                  <label>
                    审批方式
                    <Select
                      value={node.mode}
                      onChange={(value) => updateNode(index, { mode: value })}
                      options={[
                        { label: "或签：任一人通过", value: "any" },
                        { label: "会签：所有人通过", value: "all" },
                      ]}
                    />
                  </label>
                </div>

                <div className="approval-condition-row">
                  <div>
                    <strong>节点条件</strong>
                    <span>不配置条件时，所有合同都会进入该节点。</span>
                  </div>
                  <Switch
                    checked={!!node.condition}
                    onChange={(checked) =>
                      updateNode(index, {
                        condition: checked
                          ? { field: "contract_amount", operator: "gte", value: "" }
                          : null,
                      })
                    }
                  />
                </div>
                {node.condition && (
                  <div className="approval-condition-grid">
                    <Select
                      value={node.condition.field}
                      onChange={(value) =>
                        updateNode(index, {
                          condition: { ...node.condition!, field: value },
                        })
                      }
                      options={CONDITION_FIELDS}
                    />
                    <Select
                      value={node.condition.operator}
                      onChange={(value) =>
                        updateNode(index, {
                          condition: { ...node.condition!, operator: value },
                        })
                      }
                      options={OPERATORS}
                    />
                    <Input
                      value={node.condition.value}
                      onChange={(event) =>
                        updateNode(index, {
                          condition: { ...node.condition!, value: event.target.value },
                        })
                      }
                      placeholder="条件值，例如 500000 或 采购类"
                    />
                  </div>
                )}
                <div className="approval-node-foot">
                  <span>条件命中后进入本节点</span>
                  <span>{node.user_ids.length} 人 · {node.mode === "any" ? "或签" : "会签"}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="approval-flow-editor-actions">
            <Button onClick={() => setEditorOpen(false)}>取消</Button>
            <Button icon={<RocketOutlined />} loading={saving} onClick={() => void persist()}>
              保存草稿
            </Button>
            <Button type="primary" loading={publishing} onClick={() => void publish()}>
              保存并发布
            </Button>
          </div>
        </div>
      </Drawer>
      <Drawer
        open={!!viewing}
        onClose={() => setViewing(null)}
        width={640}
        title={viewing ? `查看审批流程 · ${viewing.name}` : "查看审批流程"}
      >
        {viewing && (
          <div className="approval-flow-view">
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="关联审批">
                {viewing.catalog_id
                  ? catalogById.get(viewing.catalog_id)?.name ||
                    `审批 #${viewing.catalog_id}`
                  : "合同模板流程"}
              </Descriptions.Item>
              <Descriptions.Item label="流程编码">
                {viewing.code || "—"}
              </Descriptions.Item>
              <Descriptions.Item label="当前版本">
                {viewing.current_version || "未发布"}
              </Descriptions.Item>
              <Descriptions.Item label="状态">
                {viewing.status === "active"
                  ? "已发布"
                  : viewing.status === "disabled"
                    ? "已停用"
                    : "草稿"}
              </Descriptions.Item>
            </Descriptions>
            <div className="approval-flow-section-head">
              <h3>审批节点</h3>
            </div>
            <div className="approval-node-list">
              {(
                viewing.published?.definition.nodes ||
                viewing.draft?.definition.nodes ||
                viewing.versions[0]?.definition.nodes ||
                []
              ).map((node, index) => (
                <div className="approval-node-card" key={node.key || index}>
                  <div className="approval-node-head">
                    <div>
                      <span className="approval-node-index">
                        节点 {index + 1}
                      </span>
                      <strong>{node.name}</strong>
                    </div>
                  </div>
                  <div className="approval-node-foot">
                    <span>
                      {node.user_ids
                        .map(
                          (userId) =>
                            userById.get(userId)?.display_name ||
                            `用户 #${userId}`,
                        )
                        .join("、") || "未设置审批人"}
                    </span>
                    <span>{node.mode === "all" ? "会签" : "或签"}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
