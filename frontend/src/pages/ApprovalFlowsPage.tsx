import {
  AuditOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  BranchesOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  RocketOutlined,
  UserOutlined,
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
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { ApprovalMemberTreePicker } from "../components/ApprovalMemberTreePicker";
import { PageHeader } from "../components/PageHeader";
import type {
  ApprovalDepartmentNode,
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

function newNode(index: number): ApprovalNode {
  return {
    key: `node_${Date.now().toString(36)}_${index}`,
    name: index === 0 ? "法务审批" : `审批节点 ${index + 1}`,
    type: "approval",
    approver_type: "user",
    roles: [],
    user_ids: [],
    submitter_select_mode: "single",
    submitter_select_scope: "all",
    submitter_select_user_ids: [],
    submitter_select_roles: [],
    mode: "sequential",
    empty_approver_action: "transfer_admin",
    empty_approver_user_id: null,
    same_submitter_action: "skip",
    condition: null,
    cc_type: "user",
    cc_roles: [],
    cc_user_ids: [],
    branches: [],
  };
}

function generateFlowCode(): string {
  const now = new Date();
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const random = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `FLOW-${date}-${random}`;
}

function conditionSummary(condition: ApprovalNode["condition"]): string {
  if (!condition) return "";
  const field =
    CONDITION_FIELDS.find((item) => item.value === condition.field)?.label ||
    condition.field;
  const operator =
    OPERATORS.find((item) => item.value === condition.operator)?.label ||
    condition.operator;
  return `当 ${field} ${operator} ${condition.value || "…"}`;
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
    definition: {
      nodes: [newNode(0)],
      duplicate_approver_policy: "skip",
    },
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
    definition: version?.definition || {
      nodes: [newNode(0)],
      duplicate_approver_policy: "skip",
    },
  };
}

export function ApprovalFlowsPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const catalogId = Number(searchParams.get("catalog_id")) || 0;
  const queryMode = searchParams.get("mode") || "edit";
  const [flows, setFlows] = useState<ApprovalFlowSummary[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [catalogItems, setCatalogItems] = useState<ApprovalCatalogItem[]>([]);
  const [users, setUsers] = useState<ApprovalFlowUser[]>([]);
  const [departments, setDepartments] = useState<ApprovalDepartmentNode[]>([]);
  const [departmentsLoading, setDepartmentsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ApprovalFlowDetail | null>(null);
  const [draft, setDraft] = useState<ApprovalFlowPayload>(emptyDraft);
  const [viewing, setViewing] = useState<ApprovalFlowDetail | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [nameEdited, setNameEdited] = useState(false);
  const [editingNodeIndex, setEditingNodeIndex] = useState<number | null>(null);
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
    setDepartmentsLoading(true);
    api
      .approvalCatalogDepartments()
      .then((result) => {
        if (active) setDepartments(result.items);
      })
      .catch(() => {
        if (active) setDepartments([]);
      })
      .finally(() => {
        if (active) setDepartmentsLoading(false);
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
  const editingNode =
    editingNodeIndex !== null
      ? draft.definition.nodes[editingNodeIndex] || null
      : null;

  const openCreate = (linkedCatalogId: number | null = null) => {
    const catalogName = linkedCatalogId
      ? catalogById.get(linkedCatalogId)?.name || ""
      : "";
    setEditing(null);
    setNameEdited(false);
    setDraft(emptyDraft(linkedCatalogId, catalogName));
    setEditingNodeIndex(null);
    setEditorOpen(true);
  };

  const openEdit = async (flow: ApprovalFlowSummary) => {
    try {
      const detail = await api.approvalFlow(flow.id);
      setEditing(detail);
      setNameEdited(true);
      setDraft(detailToDraft(detail));
      setEditingNodeIndex(null);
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
      definition: {
        ...draft.definition,
        nodes,
      },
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
        ...current.definition,
        nodes: current.definition.nodes.map((node, nodeIndex) =>
          nodeIndex === index ? { ...node, ...patch } : node,
        ),
      },
    }));
  };

  const moveNode = (index: number, direction: -1 | 1) => {
    const next = index + direction;
    if (next < 0 || next >= draft.definition.nodes.length) return;
    setDraft((current) => {
      const nodes = [...current.definition.nodes];
      [nodes[index], nodes[next]] = [nodes[next], nodes[index]];
      return {
        ...current,
        definition: { ...current.definition, nodes },
      };
    });
    setEditingNodeIndex(next);
  };

  const removeNode = (index: number) => {
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        nodes: current.definition.nodes.filter((_, nodeIndex) => nodeIndex !== index),
      },
    }));
    setEditingNodeIndex(null);
  };

  const insertNode = (afterIndex: number) => {
    const targetIndex = Math.max(-1, afterIndex) + 1;
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        nodes: [
          ...current.definition.nodes.slice(0, targetIndex),
          newNode(targetIndex),
          ...current.definition.nodes.slice(targetIndex),
        ],
      },
    }));
    setEditingNodeIndex(targetIndex);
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
        onClose={() => {
          setEditorOpen(false);
          setEditingNodeIndex(null);
        }}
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
              <span className="panel-eyebrow">PROCESS DESIGN</span>
              <h3>流程设计</h3>
            </div>
            <Button
              icon={<PlusOutlined />}
              onClick={() => insertNode(draft.definition.nodes.length - 1)}
            >
              添加审批节点
            </Button>
          </div>

          <div className="approval-flow-canvas">
            <div className="approval-flow-node is-start">
              <span className="approval-flow-node-icon">
                <UserOutlined />
              </span>
              <div className="approval-flow-node-main">
                <div className="approval-flow-node-title">
                  <strong>提交</strong>
                  <Tag bordered={false}>发起人</Tag>
                </div>
                <div className="approval-flow-node-detail">
                  提交人：{user?.department || "合同发起人"}
                </div>
                <div className="approval-flow-node-muted">
                  可设置抄送人，提交后进入审批流程
                </div>
              </div>
            </div>
            <div className="approval-flow-connector" />
            {draft.definition.nodes.map((node, index) => (
              <Fragment key={node.key}>
                {node.condition && (
                  <>
                    <div className="approval-flow-branch">
                      <span className="approval-flow-branch-icon">
                        <BranchesOutlined />
                      </span>
                      <div>
                        <strong>条件分支</strong>
                        <span>{conditionSummary(node.condition)}</span>
                      </div>
                    </div>
                    <div className="approval-flow-connector" />
                  </>
                )}
                <div
                  className={`approval-flow-node is-approval ${
                    editingNodeIndex === index ? "is-active" : ""
                  }`}
                >
                  <span className="approval-flow-node-icon">
                    <AuditOutlined />
                  </span>
                  <div className="approval-flow-node-main">
                    <div className="approval-flow-node-title">
                      <strong>{node.name || `审批节点 ${index + 1}`}</strong>
                      <Button
                        type="text"
                        size="small"
                        icon={<EditOutlined />}
                        onClick={() => setEditingNodeIndex(index)}
                      />
                    </div>
                    <div className="approval-flow-node-detail">
                      审批人：
                      {node.user_ids
                        .map(
                          (userId) =>
                            userById.get(userId)?.display_name ||
                            `用户 #${userId}`,
                        )
                        .join("、") || "未设置审批人"}
                    </div>
                    <div className="approval-flow-node-muted">
                      {node.mode === "all"
                        ? "会签：所有审批人通过"
                        : "或签：任一人通过"}
                      {node.condition ? " · 命中条件后进入" : ""}
                    </div>
                  </div>
                </div>
                <div className="approval-flow-insert">
                  <span className="approval-flow-connector-line" />
                  <Button
                    type="dashed"
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() => insertNode(index)}
                  >
                    添加审批节点
                  </Button>
                </div>
              </Fragment>
            ))}
            <div className="approval-flow-connector" />
            <div className="approval-flow-node is-end">
              <span className="approval-flow-node-icon">
                <CheckCircleOutlined />
              </span>
              <div className="approval-flow-node-main">
                <div className="approval-flow-node-title">
                  <strong>结束</strong>
                </div>
                <div className="approval-flow-node-muted">
                  审批通过后流程结束，合同进入归档。
                </div>
              </div>
            </div>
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
        open={editingNodeIndex !== null && !!editingNode}
        onClose={() => setEditingNodeIndex(null)}
        width={440}
        title={editingNode ? `节点设置 · ${editingNode.name}` : "节点设置"}
        className="approval-node-drawer"
      >
        {editingNode && editingNodeIndex !== null && (
          <div className="approval-node-editor">
            <div className="approval-node-editor-field">
              <span>节点名称</span>
              <Input
                value={editingNode.name}
                onChange={(event) =>
                  updateNode(editingNodeIndex, {
                    name: event.target.value,
                  })
                }
                placeholder="例如：法务审批"
                maxLength={100}
              />
            </div>
            <div className="approval-node-editor-field">
              <span>审批人</span>
              <ApprovalMemberTreePicker
                value={editingNode.user_ids}
                departments={departments}
                loading={departmentsLoading}
                onChange={(value: number[]) =>
                  updateNode(editingNodeIndex, {
                    approver_type: "user",
                    user_ids: value,
                    roles: [],
                  })
                }
                placeholder="请选择审批人"
              />
            </div>
            <div className="approval-node-editor-field">
              <span>审批方式</span>
              <Select
                value={editingNode.mode}
                onChange={(value) =>
                  updateNode(editingNodeIndex, { mode: value })
                }
                options={[
                  { label: "或签：任一人通过", value: "any" },
                  { label: "会签：所有人通过", value: "all" },
                  { label: "依次审批：按顺序依次审批", value: "sequential" },
                ]}
              />
            </div>
            {(editingNode.approver_type !== "user" ||
              editingNode.roles.length > 0) && (
              <div className="approval-node-legacy">
                该节点原使用角色审批，请重新选择具体审批人。
              </div>
            )}
            <div className="approval-condition-row">
              <div>
                <strong>进入条件</strong>
                <span>不配置条件时，所有审批都会进入该节点。</span>
              </div>
              <Switch
                checked={!!editingNode.condition}
                onChange={(checked) =>
                  updateNode(editingNodeIndex, {
                    condition: checked
                      ? {
                          field: "contract_amount",
                          operator: "gte",
                          value: "",
                        }
                      : null,
                  })
                }
              />
            </div>
            {editingNode.condition && (
              <div className="approval-node-editor-condition">
                <Select
                  value={editingNode.condition.field}
                  onChange={(value) =>
                    updateNode(editingNodeIndex, {
                      condition: {
                        ...editingNode.condition!,
                        field: value,
                      },
                    })
                  }
                  options={CONDITION_FIELDS}
                />
                <Select
                  value={editingNode.condition.operator}
                  onChange={(value) =>
                    updateNode(editingNodeIndex, {
                      condition: {
                        ...editingNode.condition!,
                        operator: value,
                      },
                    })
                  }
                  options={OPERATORS}
                />
                <Input
                  value={editingNode.condition.value}
                  onChange={(event) =>
                    updateNode(editingNodeIndex, {
                      condition: {
                        ...editingNode.condition!,
                        value: event.target.value,
                      },
                    })
                  }
                  placeholder="条件值，例如 500000 或 采购类"
                />
              </div>
            )}
            <div className="approval-node-editor-actions">
              <Button
                icon={<ArrowUpOutlined />}
                disabled={editingNodeIndex === 0}
                onClick={() => moveNode(editingNodeIndex, -1)}
              >
                上移
              </Button>
              <Button
                icon={<ArrowDownOutlined />}
                disabled={
                  editingNodeIndex === draft.definition.nodes.length - 1
                }
                onClick={() => moveNode(editingNodeIndex, 1)}
              >
                下移
              </Button>
              <Button
                danger
                icon={<DeleteOutlined />}
                onClick={() => removeNode(editingNodeIndex)}
              >
                删除节点
              </Button>
            </div>
          </div>
        )}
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
