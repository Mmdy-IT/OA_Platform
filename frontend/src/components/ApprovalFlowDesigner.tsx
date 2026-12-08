import {
  ApartmentOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  AuditOutlined,
  BranchesOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  FileDoneOutlined,
  PlusOutlined,
  RocketOutlined,
  SendOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Drawer,
  Dropdown,
  Empty,
  Input,
  Radio,
  Select,
  Skeleton,
  Switch,
  Tag,
  message,
} from "antd";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { api, ApiError } from "../api";
import type {
  ApprovalBranch,
  ApprovalCondition,
  ApprovalFlowDetail,
  ApprovalFlowPayload,
  ApprovalFlowSummary,
  ApprovalFlowUser,
  ApprovalNode,
  ApprovalNodeType,
  Role,
} from "../types";

const NODE_TYPE_META: Record<
  ApprovalNodeType,
  { label: string; defaultName: string; icon: ReactNode }
> = {
  approval: {
    label: "审批人",
    defaultName: "审批人",
    icon: <AuditOutlined />,
  },
  cc: {
    label: "抄送人",
    defaultName: "抄送人",
    icon: <SendOutlined />,
  },
  handler: {
    label: "办理人",
    defaultName: "办理人",
    icon: <FileDoneOutlined />,
  },
  condition: {
    label: "条件分支",
    defaultName: "条件分支",
    icon: <BranchesOutlined />,
  },
  parallel: {
    label: "条件并行",
    defaultName: "条件并行",
    icon: <ApartmentOutlined />,
  },
};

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

const ROLE_OPTIONS = [
  { label: "管理员", value: "admin" },
  { label: "法务", value: "legal" },
  { label: "业务人员", value: "business" },
];

const ROLE_LABEL: Record<Role, string> = {
  admin: "管理员",
  legal: "法务",
  business: "业务人员",
  department_head: "部门负责人",
};

function randomKey(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

function generateFlowCode(): string {
  const now = new Date();
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(
    2,
    "0",
  )}${String(now.getDate()).padStart(2, "0")}`;
  const random = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `FLOW-${date}-${random}`;
}

function defaultCondition(): ApprovalCondition {
  return { field: "contract_amount", operator: "gte", value: "" };
}

function defaultBranch(index: number): ApprovalBranch {
  return {
    key: randomKey("branch"),
    name: `分支 ${index + 1}`,
    condition: defaultCondition(),
  };
}

function createNode(type: ApprovalNodeType): ApprovalNode {
  const meta = NODE_TYPE_META[type];
  return {
    key: randomKey("node"),
    name: meta.defaultName,
    type,
    approver_type: "user",
    roles: [],
    user_ids: [],
    mode: "any",
    condition: null,
    cc_type: "user",
    cc_roles: [],
    cc_user_ids: [],
    branches:
      type === "condition" || type === "parallel"
        ? [defaultBranch(0), defaultBranch(1)]
        : [],
  };
}

function emptyDraft(
  catalogId: number,
  catalogName: string,
  catalogDescription: string,
): ApprovalFlowPayload {
  return {
    name: catalogName ? `${catalogName}审批流程` : "",
    code: generateFlowCode(),
    description: catalogDescription,
    catalog_id: catalogId,
    applicable_template_ids: [],
    definition: { nodes: [createNode("approval")] },
  };
}

function normalizeNode(node: ApprovalNode): ApprovalNode {
  return {
    ...node,
    cc_type: node.cc_type || "user",
    cc_roles: node.cc_roles || [],
    cc_user_ids: node.cc_user_ids || [],
    branches: (node.branches || []).map((branch) => ({
      ...branch,
      condition: branch.condition || defaultCondition(),
    })),
  };
}

function detailToDraft(
  detail: ApprovalFlowDetail,
  catalogId: number,
  catalogName: string,
  catalogDescription: string,
): ApprovalFlowPayload {
  const version = detail.draft || detail.published || detail.versions[0];
  const definition = version?.definition || { nodes: [] };
  const nodes = definition.nodes.map(normalizeNode);
  return {
    name: detail.name || (catalogName ? `${catalogName}审批流程` : ""),
    code: detail.code || generateFlowCode(),
    description: detail.description || catalogDescription,
    catalog_id: detail.catalog_id ?? catalogId,
    applicable_template_ids: detail.applicable_template_ids || [],
    definition: {
      nodes: nodes.length ? nodes : [createNode("approval")],
    },
  };
}

function conditionText(condition: ApprovalCondition | null): string {
  if (!condition) return "未设置条件";
  const field =
    CONDITION_FIELDS.find((item) => item.value === condition.field)?.label ||
    condition.field;
  const operator =
    OPERATORS.find((item) => item.value === condition.operator)?.label ||
    condition.operator;
  return `${field} ${operator} ${condition.value || "…"}`;
}

function selectionText(
  type:
    | "role"
    | "user"
    | "creator"
    | "supervisor"
    | "department_head",
  userIds: number[],
  roles: Role[],
  userById: Map<number, ApprovalFlowUser>,
): string {
  if (type === "creator") return "提交人本人";
  if (type === "supervisor") return "提交人的直属上级";
  if (type === "department_head") return "提交人所在部门负责人";
  if (type === "role") {
    if (!roles.length) return "未选择角色";
    return roles
      .map((role) => ROLE_OPTIONS.find((item) => item.value === role)?.label || role)
      .join("、");
  }
  if (!userIds.length) return "未选择成员";
  return userIds
    .map(
      (userId) => userById.get(userId)?.display_name || `用户 #${userId}`,
    )
    .join("、");
}

function nodeSummary(
  node: ApprovalNode,
  userById: Map<number, ApprovalFlowUser>,
): string {
  if (node.type === "approval") {
    const mode = node.mode === "all" ? "会签" : "或签";
    const condition = node.condition
      ? ` · ${conditionText(node.condition)}`
      : "";
    return `${selectionText(
      node.approver_type,
      node.user_ids,
      node.roles,
      userById,
    )} · ${mode}${condition}`;
  }
  if (node.type === "handler") {
    return selectionText(
      node.approver_type,
      node.user_ids,
      node.roles,
      userById,
    );
  }
  if (node.type === "cc") {
    return selectionText(
      node.cc_type,
      node.cc_user_ids,
      node.cc_roles,
      userById,
    );
  }
  if (node.type === "condition" || node.type === "parallel") {
    return node.branches
      .map((branch) => `${branch.name}：${conditionText(branch.condition)}`)
      .join("  |  ");
  }
  return "";
}

interface ApprovalFlowDesignerProps {
  open: boolean;
  catalogId: number | null;
  catalogName: string;
  catalogDescription: string;
  flowSummary?: ApprovalFlowSummary;
  onSaved: () => void | Promise<void>;
}

export function ApprovalFlowDesigner({
  open,
  catalogId,
  catalogName,
  catalogDescription,
  flowSummary,
  onSaved,
}: ApprovalFlowDesignerProps) {
  const [detail, setDetail] = useState<ApprovalFlowDetail | null>(null);
  const [draft, setDraft] = useState<ApprovalFlowPayload>(() =>
    emptyDraft(catalogId || 0, catalogName, catalogDescription),
  );
  const [users, setUsers] = useState<ApprovalFlowUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);

  const userById = useMemo(
    () => new Map(users.map((user) => [user.id, user])),
    [users],
  );
  const editingIndex = editingKey
    ? draft.definition.nodes.findIndex((node) => node.key === editingKey)
    : -1;
  const editingNode =
    editingIndex >= 0 ? draft.definition.nodes[editingIndex] : null;

  useEffect(() => {
    api
      .approvalFlowUsers()
      .then((result) => setUsers(result.items))
      .catch(() => setUsers([]));
  }, []);

  useEffect(() => {
    if (!open) return;
    if (!catalogId) {
      setDetail(null);
      setDraft(emptyDraft(0, catalogName, catalogDescription));
      return;
    }
    let active = true;
    setLoading(true);
    const load = async () => {
      try {
        if (flowSummary) {
          const result = await api.approvalFlow(flowSummary.id);
          if (!active) return;
          setDetail(result);
          setDraft(
            detailToDraft(
              result,
              catalogId,
              catalogName,
              catalogDescription,
            ),
          );
        } else {
          setDetail(null);
          setDraft(
            emptyDraft(catalogId, catalogName, catalogDescription),
          );
        }
      } catch (caught) {
        if (active) {
          message.error(
            caught instanceof ApiError
              ? caught.message
              : "审批流程加载失败",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, catalogId, flowSummary?.id]);

  const updateNodes = (nodes: ApprovalNode[]) => {
    setDraft((current) => ({
      ...current,
      definition: { nodes },
    }));
  };

  const updateNode = (key: string, patch: Partial<ApprovalNode>) => {
    updateNodes(
      draft.definition.nodes.map((node) =>
        node.key === key ? { ...node, ...patch } : node,
      ),
    );
  };

  const updateBranch = (
    nodeKey: string,
    branchKey: string,
    patch: Partial<ApprovalBranch>,
  ) => {
    const node = draft.definition.nodes.find((item) => item.key === nodeKey);
    if (!node) return;
    updateNode(nodeKey, {
      branches: node.branches.map((branch) =>
        branch.key === branchKey ? { ...branch, ...patch } : branch,
      ),
    });
  };

  const updateBranchCondition = (
    nodeKey: string,
    branchKey: string,
    patch: Partial<ApprovalCondition>,
  ) => {
    const node = draft.definition.nodes.find((item) => item.key === nodeKey);
    const branch = node?.branches.find((item) => item.key === branchKey);
    if (!branch) return;
    updateBranch(nodeKey, branchKey, {
      condition: {
        ...(branch.condition || defaultCondition()),
        ...patch,
      },
    });
  };

  const insertNode = (afterIndex: number, type: ApprovalNodeType) => {
    const targetIndex = Math.max(-1, afterIndex) + 1;
    const nodes = [...draft.definition.nodes];
    const node = createNode(type);
    nodes.splice(targetIndex, 0, node);
    updateNodes(nodes);
    setEditingKey(node.key);
  };

  const moveNode = (key: string, direction: -1 | 1) => {
    const index = draft.definition.nodes.findIndex((node) => node.key === key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= draft.definition.nodes.length) {
      return;
    }
    const nodes = [...draft.definition.nodes];
    [nodes[index], nodes[target]] = [nodes[target], nodes[index]];
    updateNodes(nodes);
  };

  const removeNode = (key: string) => {
    updateNodes(draft.definition.nodes.filter((node) => node.key !== key));
    setEditingKey(null);
  };

  const addBranch = (node: ApprovalNode) => {
    if (node.branches.length >= 10) {
      message.warning("最多支持 10 个分支");
      return;
    }
    updateNode(node.key, {
      branches: [...node.branches, defaultBranch(node.branches.length)],
    });
  };

  const removeBranch = (node: ApprovalNode, branchKey: string) => {
    if (node.branches.length <= 1) {
      message.warning("至少保留一个分支");
      return;
    }
    updateNode(node.key, {
      branches: node.branches.filter((branch) => branch.key !== branchKey),
    });
  };

  const validate = (): string => {
    if (!draft.name.trim()) return "请填写流程名称";
    if (!draft.definition.nodes.length) return "请至少添加一个节点";
    if (
      !draft.definition.nodes.some(
        (node) => node.type === "approval" || node.type === "handler",
      )
    ) {
      return "请至少添加一个审批人或办理人节点";
    }
    for (const node of draft.definition.nodes) {
      if (!node.name.trim()) return "请填写所有节点名称";
      if (node.type === "approval" || node.type === "handler") {
        if (node.approver_type === "user" && !node.user_ids.length) {
          return `「${node.name}」请选择审批人员`;
        }
        if (node.approver_type === "role" && !node.roles.length) {
          return `「${node.name}」请选择审批角色`;
        }
      }
      if (node.type === "cc") {
        if (node.cc_type === "user" && !node.cc_user_ids.length) {
          return `「${node.name}」请选择抄送人员`;
        }
        if (node.cc_type === "role" && !node.cc_roles.length) {
          return `「${node.name}」请选择抄送角色`;
        }
      }
      if (node.type === "condition" || node.type === "parallel") {
        if (!node.branches.length) return `「${node.name}」请添加分支`;
        if (node.branches.some((branch) => !branch.condition?.value?.trim())) {
          return `「${node.name}」请完善分支条件`;
        }
      }
    }
    return "";
  };

  const persist = async (): Promise<ApprovalFlowDetail | null> => {
    const error = validate();
    if (error) {
      message.error(error);
      return null;
    }
    setSaving(true);
    try {
      const payload: ApprovalFlowPayload = {
        ...draft,
        name: draft.name.trim(),
        code: draft.code.trim(),
        description: draft.description.trim(),
        definition: {
          nodes: draft.definition.nodes.map((node) => ({
            ...node,
            name: node.name.trim(),
          })),
        },
      };
      const result = detail
        ? await api.updateApprovalFlow(detail.id, payload)
        : await api.createApprovalFlow(payload);
      setDetail(result);
      setDraft(
        detailToDraft(
          result,
          catalogId || 0,
          catalogName,
          catalogDescription,
        ),
      );
      await onSaved();
      message.success("审批流程草稿已保存");
      return result;
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "审批流程保存失败",
      );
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
      setDetail(result);
      setDraft(
        detailToDraft(
          result,
          catalogId || 0,
          catalogName,
          catalogDescription,
        ),
      );
      await onSaved();
      message.success(`审批流程已发布 ${result.current_version}`);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "发布失败");
    } finally {
      setPublishing(false);
    }
  };

  const addMenuItems = (afterIndex: number) =>
    (Object.keys(NODE_TYPE_META) as ApprovalNodeType[]).map((type) => ({
      key: type,
      icon: NODE_TYPE_META[type].icon,
      label: NODE_TYPE_META[type].label,
      onClick: () => insertNode(afterIndex, type),
    }));

  const renderSelectionEditor = (
    node: ApprovalNode,
    kind: "approval" | "cc" | "handler",
  ) => {
    const isCc = kind === "cc";
    const selectionType = isCc ? node.cc_type : node.approver_type;
    const userIds = isCc ? node.cc_user_ids : node.user_ids;
    const roles = isCc ? node.cc_roles : node.roles;
    const label = isCc ? "抄送人" : kind === "handler" ? "办理人" : "审批人";
    const updateSelection = (patch: Record<string, unknown>) => {
      updateNode(node.key, patch as Partial<ApprovalNode>);
    };
    return (
      <div className="approval-node-editor-section">
        <div className="approval-node-editor-section-head">
          <h4>{label}设置</h4>
          <span>参考飞书审批人配置</span>
        </div>
        <Radio.Group
          value={selectionType}
          optionType="button"
          buttonStyle="solid"
          className="approval-node-type-radio"
          onChange={(event) =>
            updateSelection(
              isCc
                ? { cc_type: event.target.value }
                : { approver_type: event.target.value },
            )
          }
        >
          <Radio.Button value="user">指定成员</Radio.Button>
          <Radio.Button value="role">角色</Radio.Button>
          <Radio.Button value="creator">提交人本人</Radio.Button>
          <Radio.Button value="supervisor">上级</Radio.Button>
          <Radio.Button value="department_head">部门负责人</Radio.Button>
        </Radio.Group>
        {selectionType === "user" && (
          <Select
            mode="multiple"
            showSearch
            optionFilterProp="label"
            value={userIds}
            onChange={(value: number[]) =>
              updateSelection(isCc ? { cc_user_ids: value } : { user_ids: value })
            }
            options={users.map((item) => ({
              value: item.id,
              label: `${item.display_name} · ${item.job_title || ROLE_LABEL[item.role] || item.role}${item.department ? ` · ${item.department}` : ""}`,
            }))}
            placeholder={`请选择${label}`}
          />
        )}
        {selectionType === "role" && (
          <Select
            mode="multiple"
            value={roles}
            onChange={(value: Role[]) =>
              updateSelection(isCc ? { cc_roles: value } : { roles: value })
            }
            options={ROLE_OPTIONS}
            placeholder={`请选择${label}角色`}
          />
        )}
        {selectionType === "creator" && (
          <div className="approval-node-editor-tip">
            由流程提交人本人作为{label}。
          </div>
        )}
        {selectionType === "supervisor" && (
          <div className="approval-node-editor-tip">
            由流程提交人在人员信息中配置的直属上级作为{label}。
          </div>
        )}
        {selectionType === "department_head" && (
          <div className="approval-node-editor-tip">
            由流程提交人所在部门中角色为部门负责人的成员作为{label}，优先匹配最末级部门。
          </div>
        )}
      </div>
    );
  };

  if (!open) return null;

  return (
    <div className="approval-flow-designer">
      {!catalogId ? (
        <Alert
          type="info"
          showIcon
          message="请先保存审批"
          description="保存基础信息后，即可在这里配置审批画布和节点。"
        />
      ) : loading ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : (
        <>
          <div className="approval-flow-designer-head">
            <div>
              <span className="panel-eyebrow">PROCESS DESIGN</span>
              <h3>{draft.name || "审批流程"}</h3>
              <p>
                {detail
                  ? `当前版本 ${detail.current_version || "未发布"}，状态：${
                      detail.status === "active" ? "已发布" : "草稿"
                    }`
                  : "尚未配置，保存草稿后即可发布。"}
              </p>
            </div>
            <div className="approval-flow-designer-actions">
              <Button
                icon={<RocketOutlined />}
                loading={saving}
                onClick={() => void persist()}
              >
                保存草稿
              </Button>
              <Button
                type="primary"
                loading={publishing}
                onClick={() => void publish()}
              >
                发布流程
              </Button>
            </div>
          </div>

          <div className="approval-flow-meta approval-flow-designer-meta">
            <label>
              <span className="approval-flow-label">
                <em>*</em> 流程名称
              </span>
              <Input
                value={draft.name}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
                maxLength={120}
                placeholder="例如：采购合同审批流程"
              />
            </label>
            <label>
              <span className="approval-flow-label">流程编码</span>
              <Input
                value={draft.code}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    code: event.target.value,
                  }))
                }
                maxLength={60}
              />
            </label>
            <label className="approval-flow-description">
              <span className="approval-flow-label">流程说明</span>
              <Input.TextArea
                rows={2}
                maxLength={1000}
                value={draft.description}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
                placeholder="说明该流程适用的审批要求"
              />
            </label>
          </div>

          <div className="approval-flow-designer-toolbar">
            <span>审批画布</span>
            <Dropdown
              menu={{ items: addMenuItems(draft.definition.nodes.length - 1) }}
              trigger={["click"]}
            >
              <Button icon={<PlusOutlined />}>添加节点</Button>
            </Dropdown>
          </div>

          <div className="approval-flow-canvas approval-flow-designer-canvas">
            <div className="approval-flow-node is-start">
              <span className="approval-flow-node-icon">
                <UserOutlined />
              </span>
              <div className="approval-flow-node-main">
                <div className="approval-flow-node-title">
                  <strong>提交</strong>
                  <Tag bordered={false}>发起人</Tag>
                </div>
                <div className="approval-flow-node-muted">
                  提交后进入审批画布
                </div>
              </div>
            </div>

            {draft.definition.nodes.map((node, index) => {
              const meta = NODE_TYPE_META[node.type];
              return (
                <Fragment key={node.key}>
                  <div className="approval-flow-connector" />
                  <div
                    className={`approval-flow-node is-approval is-${node.type} ${
                      editingKey === node.key ? "is-active" : ""
                    }`}
                  >
                    <span className="approval-flow-node-icon">
                      {meta.icon}
                    </span>
                    <div className="approval-flow-node-main">
                      <div className="approval-flow-node-title">
                        <strong>{node.name || meta.label}</strong>
                        <span className="approval-flow-node-head-actions">
                          <Tag bordered={false}>{meta.label}</Tag>
                          <Button
                            type="text"
                            size="small"
                            icon={<EditOutlined />}
                            onClick={() => setEditingKey(node.key)}
                          />
                        </span>
                      </div>
                      <div className="approval-flow-node-detail">
                        {nodeSummary(node, userById)}
                      </div>
                      {node.type === "approval" && node.condition && (
                        <div className="approval-flow-node-muted">
                          进入条件：{conditionText(node.condition)}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="approval-flow-insert">
                    <span className="approval-flow-connector-line" />
                    <Dropdown
                      menu={{ items: addMenuItems(index) }}
                      trigger={["click"]}
                    >
                      <Button
                        type="dashed"
                        size="small"
                        icon={<PlusOutlined />}
                      >
                        添加节点
                      </Button>
                    </Dropdown>
                  </div>
                </Fragment>
              );
            })}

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
                  所有节点处理完成后流程结束
                </div>
              </div>
            </div>
          </div>

          {!draft.definition.nodes.length && (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="暂无审批节点，请从上方添加"
            />
          )}
        </>
      )}

      <Drawer
        open={!!editingNode}
        width={480}
        title={
          editingNode
            ? `${NODE_TYPE_META[editingNode.type].label}设置 · ${editingNode.name || "未命名"}`
            : "节点设置"
        }
        onClose={() => setEditingKey(null)}
        className="approval-node-drawer"
      >
        {editingNode && (
          <div className="approval-node-editor">
            <label>
              节点名称
              <Input
                value={editingNode.name}
                maxLength={100}
                onChange={(event) =>
                  updateNode(editingNode.key, { name: event.target.value })
                }
              />
            </label>

            {editingNode.type === "approval" &&
              renderSelectionEditor(editingNode, "approval")}
            {editingNode.type === "handler" &&
              renderSelectionEditor(editingNode, "handler")}
            {editingNode.type === "cc" &&
              renderSelectionEditor(editingNode, "cc")}

            {editingNode.type === "approval" && (
              <>
                <div className="approval-node-editor-section">
                  <div className="approval-node-editor-section-head">
                    <h4>审批方式</h4>
                  </div>
                  <Radio.Group
                    value={editingNode.mode}
                    onChange={(event) =>
                      updateNode(editingNode.key, { mode: event.target.value })
                    }
                  >
                    <Radio value="any">或签：任一人通过</Radio>
                    <Radio value="all">会签：所有人通过</Radio>
                  </Radio.Group>
                </div>
                <div className="approval-node-editor-section">
                  <div className="approval-node-editor-section-head">
                    <div>
                      <h4>进入条件</h4>
                      <span>满足条件时才进入该审批节点</span>
                    </div>
                    <Switch
                      checked={!!editingNode.condition}
                      onChange={(checked) =>
                        updateNode(editingNode.key, {
                          condition: checked ? defaultCondition() : null,
                        })
                      }
                    />
                  </div>
                  {editingNode.condition && (
                    <div className="approval-node-editor-condition">
                      <Select
                        value={editingNode.condition.field}
                        options={CONDITION_FIELDS}
                        onChange={(value) =>
                          updateNode(editingNode.key, {
                            condition: {
                              ...editingNode.condition!,
                              field: value,
                            },
                          })
                        }
                      />
                      <Select
                        value={editingNode.condition.operator}
                        options={OPERATORS}
                        onChange={(value) =>
                          updateNode(editingNode.key, {
                            condition: {
                              ...editingNode.condition!,
                              operator:
                                value as ApprovalCondition["operator"],
                            },
                          })
                        }
                      />
                      <Input
                        value={editingNode.condition.value}
                        onChange={(event) =>
                          updateNode(editingNode.key, {
                            condition: {
                              ...editingNode.condition!,
                              value: event.target.value,
                            },
                          })
                        }
                        placeholder="条件值"
                      />
                    </div>
                  )}
                </div>
              </>
            )}

            {(editingNode.type === "condition" ||
              editingNode.type === "parallel") && (
              <div className="approval-node-editor-section">
                <div className="approval-node-editor-section-head">
                  <div>
                    <h4>
                      {editingNode.type === "condition"
                        ? "条件分支"
                        : "条件并行"}
                    </h4>
                    <span>
                      {editingNode.type === "condition"
                        ? "按条件进入不同分支"
                        : "多个分支同时流转"}
                    </span>
                  </div>
                  <Button
                    type="link"
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() => addBranch(editingNode)}
                  >
                    添加分支
                  </Button>
                </div>
                <div className="approval-node-branches">
                  {editingNode.branches.map((branch, index) => (
                    <div className="approval-node-branch" key={branch.key}>
                      <div className="approval-node-branch-head">
                        <Input
                          value={branch.name}
                          onChange={(event) =>
                            updateBranch(editingNode.key, branch.key, {
                              name: event.target.value,
                            })
                          }
                          placeholder={`分支 ${index + 1}`}
                        />
                        <Button
                          type="text"
                          danger
                          size="small"
                          icon={<DeleteOutlined />}
                          onClick={() =>
                            removeBranch(editingNode, branch.key)
                          }
                        />
                      </div>
                      <div className="approval-node-editor-condition">
                        <Select
                          value={branch.condition?.field}
                          options={CONDITION_FIELDS}
                          onChange={(value) =>
                            updateBranchCondition(
                              editingNode.key,
                              branch.key,
                              { field: value },
                            )
                          }
                        />
                        <Select
                          value={branch.condition?.operator}
                          options={OPERATORS}
                          onChange={(value) =>
                            updateBranchCondition(
                              editingNode.key,
                              branch.key,
                              {
                                operator:
                                  value as ApprovalCondition["operator"],
                              },
                            )
                          }
                        />
                        <Input
                          value={branch.condition?.value}
                          placeholder="条件值"
                          onChange={(event) =>
                            updateBranchCondition(
                              editingNode.key,
                              branch.key,
                              { value: event.target.value },
                            )
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {editingNode.type === "handler" && (
              <div className="approval-node-editor-tip">
                办理人节点用于盖章、打款等业务办理，不产生审批通过/驳回意见。
              </div>
            )}
            {editingNode.type === "cc" && (
              <div className="approval-node-editor-tip">
                抄送人仅在流程流转时接收通知，不需要处理审批。
              </div>
            )}

            <div className="approval-node-editor-actions">
              <Button
                icon={<ArrowUpOutlined />}
                disabled={editingIndex <= 0}
                onClick={() => moveNode(editingNode.key, -1)}
              >
                上移
              </Button>
              <Button
                icon={<ArrowDownOutlined />}
                disabled={
                  editingIndex >= draft.definition.nodes.length - 1
                }
                onClick={() => moveNode(editingNode.key, 1)}
              >
                下移
              </Button>
              <Button
                danger
                icon={<DeleteOutlined />}
                onClick={() => removeNode(editingNode.key)}
              >
                删除节点
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
