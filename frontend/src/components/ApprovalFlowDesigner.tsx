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
  FullscreenOutlined,
  InfoCircleOutlined,
  PlusOutlined,
  RocketOutlined,
  SendOutlined,
  UserOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Drawer,
  Dropdown,
  Empty,
  Input,
  Modal,
  Radio,
  Select,
  Skeleton,
  Switch,
  Tooltip,
  message,
} from "antd";
import {
  Fragment,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { api, ApiError } from "../api";
import type {
  ApprovalBranch,
  ApprovalCondition,
  ApprovalDepartmentNode,
  ApprovalFormField,
  ApprovalFlowDetail,
  ApprovalFlowPayload,
  ApprovalFlowSummary,
  ApprovalFlowUser,
  ApprovalNode,
  ApprovalNodeType,
  Role,
} from "../types";
import { normalizeRoles, roleLabel, roleOptions } from "../roles";
import { ApprovalMemberTreePicker } from "./ApprovalMemberTreePicker";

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

const LEGACY_CONDITION_LABELS: Record<string, string> = {
  contract_amount: "合同金额",
  template_category: "合同分类",
  creator_department: "发起部门",
  template_id: "合同模板 ID",
  title: "合同名称",
};

const OTHER_BRANCH_NAME = "其他情况";
const OTHER_BRANCH_DESCRIPTION =
  "如存在未满足其他分支条件的情况，则进入此分支";

const CHINESE_NUMERALS = [
  "一",
  "二",
  "三",
  "四",
  "五",
  "六",
  "七",
  "八",
  "九",
  "十",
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

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
const ZOOM_STEP = 0.1;

interface PanDragState {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  moved: boolean;
}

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

function defaultCondition(field = ""): ApprovalCondition {
  return { field, operator: "eq", value: "" };
}

function defaultBranch(index: number, field = ""): ApprovalBranch {
  return {
    key: randomKey("branch"),
    name: `条件${CHINESE_NUMERALS[index] || index + 1}`,
    condition: defaultCondition(field),
    nodes: [],
  };
}

function otherBranch(): ApprovalBranch {
  return {
    key: randomKey("branch"),
    name: OTHER_BRANCH_NAME,
    condition: null,
    nodes: [],
  };
}

function createNode(type: ApprovalNodeType, field = ""): ApprovalNode {
  const meta = NODE_TYPE_META[type];
  return {
    key: randomKey("node"),
    name: meta.defaultName,
    type,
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
    branches:
      type === "condition" || type === "parallel"
        ? [defaultBranch(0, field), otherBranch()]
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
    definition: {
      nodes: [createNode("approval")],
      duplicate_approver_policy: "skip",
    },
  };
}

function normalizeNode(node: ApprovalNode): ApprovalNode {
  return {
    ...node,
    roles: normalizeRoles(node.roles || []),
    submitter_select_mode: node.submitter_select_mode || "single",
    submitter_select_scope: node.submitter_select_scope || "all",
    submitter_select_user_ids: node.submitter_select_user_ids || [],
    submitter_select_roles: normalizeRoles(
      node.submitter_select_roles || [],
    ),
    mode: node.mode || "sequential",
    empty_approver_action:
      node.empty_approver_action || "transfer_admin",
    empty_approver_user_id: node.empty_approver_user_id ?? null,
    same_submitter_action:
      node.same_submitter_action || "skip",
    cc_type: node.cc_type || "user",
    cc_roles: normalizeRoles(node.cc_roles || []),
    cc_user_ids: node.cc_user_ids || [],
    branches: (node.branches || []).map((branch) => ({
      ...branch,
      name: branch.condition ? branch.name : OTHER_BRANCH_NAME,
      condition: branch.condition ?? null,
      nodes: (branch.nodes || []).map(normalizeNode),
    })),
  };
}

function flattenNodes(nodes: ApprovalNode[]): ApprovalNode[] {
  return nodes.flatMap((node) => [
    node,
    ...node.branches.flatMap((branch) => flattenNodes(branch.nodes || [])),
  ]);
}

function findNodeInTree(
  nodes: ApprovalNode[],
  key: string,
): ApprovalNode | null {
  for (const node of nodes) {
    if (node.key === key) return node;
    for (const branch of node.branches) {
      const nested = findNodeInTree(branch.nodes || [], key);
      if (nested) return nested;
    }
  }
  return null;
}

function locateNodeInTree(
  nodes: ApprovalNode[],
  key: string,
): { siblings: ApprovalNode[]; index: number } | null {
  const index = nodes.findIndex((node) => node.key === key);
  if (index >= 0) return { siblings: nodes, index };
  for (const node of nodes) {
    for (const branch of node.branches) {
      const nested = locateNodeInTree(branch.nodes || [], key);
      if (nested) return nested;
    }
  }
  return null;
}

function mapNodeInTree(
  nodes: ApprovalNode[],
  key: string,
  updater: (node: ApprovalNode) => ApprovalNode,
): ApprovalNode[] {
  return nodes.map((node) => {
    if (node.key === key) return updater(node);
    return {
      ...node,
      branches: node.branches.map((branch) => ({
        ...branch,
        nodes: mapNodeInTree(branch.nodes || [], key, updater),
      })),
    };
  });
}

function insertNodeAfter(
  nodes: ApprovalNode[],
  afterKey: string | null,
  newNode: ApprovalNode,
): ApprovalNode[] {
  if (!afterKey) return [newNode, ...nodes];
  const index = nodes.findIndex((node) => node.key === afterKey);
  if (index >= 0) {
    const next = [...nodes];
    next.splice(index + 1, 0, newNode);
    return next;
  }
  return nodes.map((node) => ({
    ...node,
    branches: node.branches.map((branch) => ({
      ...branch,
      nodes: insertNodeAfter(branch.nodes || [], afterKey, newNode),
    })),
  }));
}

function appendNodeToBranch(
  nodes: ApprovalNode[],
  nodeKey: string,
  branchKey: string,
  newNode: ApprovalNode,
): ApprovalNode[] {
  return nodes.map((node) => {
    if (node.key === nodeKey) {
      return {
        ...node,
        branches: node.branches.map((branch) =>
          branch.key === branchKey
            ? { ...branch, nodes: [...(branch.nodes || []), newNode] }
            : branch,
        ),
      };
    }
    return {
      ...node,
      branches: node.branches.map((branch) => ({
        ...branch,
        nodes: appendNodeToBranch(
          branch.nodes || [],
          nodeKey,
          branchKey,
          newNode,
        ),
      })),
    };
  });
}

function removeNodeFromTree(
  nodes: ApprovalNode[],
  key: string,
): ApprovalNode[] {
  return nodes
    .filter((node) => node.key !== key)
    .map((node) => ({
      ...node,
      branches: node.branches.map((branch) => ({
        ...branch,
        nodes: removeNodeFromTree(branch.nodes || [], key),
      })),
    }));
}

function moveNodeInTree(
  nodes: ApprovalNode[],
  key: string,
  direction: -1 | 1,
): ApprovalNode[] {
  const directIndex = nodes.findIndex((node) => node.key === key);
  if (directIndex >= 0) {
    const target = directIndex + direction;
    if (target < 0 || target >= nodes.length) return nodes;
    const next = [...nodes];
    [next[directIndex], next[target]] = [next[target], next[directIndex]];
    return next;
  }
  return nodes.map((node) => ({
    ...node,
    branches: node.branches.map((branch) => ({
      ...branch,
      nodes: moveNodeInTree(branch.nodes || [], key, direction),
    })),
  }));
}

function trimNodeNames(nodes: ApprovalNode[]): ApprovalNode[] {
  return nodes.map((node) => ({
    ...node,
    name: node.name.trim(),
    branches: node.branches.map((branch) => ({
      ...branch,
      nodes: trimNodeNames(branch.nodes || []),
    })),
  }));
}

function detailToDraft(
  detail: ApprovalFlowDetail,
  catalogId: number,
  catalogName: string,
  catalogDescription: string,
): ApprovalFlowPayload {
  const version = detail.draft || detail.published || detail.versions[0];
  const definition = version?.definition || {
    nodes: [],
    duplicate_approver_policy: "skip",
  };
  const nodes = definition.nodes.map(normalizeNode);
  return {
    name: detail.name || (catalogName ? `${catalogName}审批流程` : ""),
    code: detail.code || generateFlowCode(),
    description: detail.description || catalogDescription,
    catalog_id: detail.catalog_id ?? catalogId,
    applicable_template_ids: detail.applicable_template_ids || [],
    definition: {
      nodes: nodes.length ? nodes : [createNode("approval")],
      duplicate_approver_policy:
        definition.duplicate_approver_policy || "skip",
    },
  };
}

function conditionText(
  condition: ApprovalCondition | null,
  fieldLabels: Map<string, string>,
): string {
  if (!condition) return OTHER_BRANCH_DESCRIPTION;
  const field =
    fieldLabels.get(condition.field) ||
    LEGACY_CONDITION_LABELS[condition.field] ||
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
    | "submitter_select"
    | "creator"
    | "supervisor"
    | "department_head",
  userIds: number[],
  roles: Role[],
  userById: Map<number, ApprovalFlowUser>,
): string {
  if (type === "creator") return "提交人本人";
  if (type === "submitter_select") return "提交人自选";
  if (type === "supervisor") return "提交人的直属上级";
  if (type === "department_head") return "提交人所在部门负责人";
  if (type === "role") {
    if (!roles.length) return "未选择角色";
    return roles
      .map((role) => roleLabel(role))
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
  fieldLabels: Map<string, string>,
): string {
  if (node.type === "approval") {
    const mode =
      node.mode === "all"
        ? "会签"
        : node.mode === "sequential"
          ? "依次审批"
          : "或签";
    const condition = node.condition
      ? ` · ${conditionText(node.condition, fieldLabels)}`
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
      .map(
        (branch) =>
          `${branch.name}：${conditionText(branch.condition, fieldLabels)}`,
      )
      .join("  |  ");
  }
  return "";
}

interface ApprovalFlowDesignerProps {
  open: boolean;
  catalogId: number | null;
  catalogName: string;
  catalogDescription: string;
  formFields: ApprovalFormField[];
  flowSummary?: ApprovalFlowSummary;
  onSaved: () => void | Promise<void>;
}

export interface ApprovalFlowDesignerHandle {
  persistIfLoaded: () => Promise<"saved" | "skipped" | "failed">;
  publishIfLoaded: () => Promise<"saved" | "skipped" | "failed">;
}

export const ApprovalFlowDesigner = forwardRef<
  ApprovalFlowDesignerHandle,
  ApprovalFlowDesignerProps
>(function ApprovalFlowDesigner(
  {
    open,
    catalogId,
    catalogName,
    catalogDescription,
    formFields,
    flowSummary,
    onSaved,
  },
  ref,
) {
  const [detail, setDetail] = useState<ApprovalFlowDetail | null>(null);
  const [draft, setDraft] = useState<ApprovalFlowPayload>(() =>
    emptyDraft(catalogId || 0, catalogName, catalogDescription),
  );
  const [users, setUsers] = useState<ApprovalFlowUser[]>([]);
  const [departments, setDepartments] = useState<ApprovalDepartmentNode[]>([]);
  const [departmentsLoading, setDepartmentsLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const [moreSettingsOpen, setMoreSettingsOpen] = useState(false);
  const [flowLoaded, setFlowLoaded] = useState(false);
  const [flowDirty, setFlowDirty] = useState(false);
  const [ccEditorKey, setCcEditorKey] = useState<string | null>(null);
  const panDragRef = useRef<PanDragState | null>(null);

  const userById = useMemo(
    () => new Map(users.map((user) => [user.id, user])),
    [users],
  );
  const availableRoleOptions = useMemo(
    () =>
      roleOptions(
        users.flatMap((user) =>
          normalizeRoles(user.roles?.length ? user.roles : [user.role]),
        ),
      ),
    [users],
  );
  const conditionFieldOptions = useMemo(
    () =>
      formFields
        // 收款账户与关联审批提交的是结构化数据，无法作为条件比较对象。
        .filter(
          (field) =>
            field.type !== "bank_account" && field.type !== "related_approval",
        )
        .map((field) => ({
          label: field.label || field.key,
          value: field.key,
        })),
    [formFields],
  );
  const conditionFieldLabels = useMemo(
    () =>
      new Map(
        conditionFieldOptions.map((item) => [item.value, item.label]),
      ),
    [conditionFieldOptions],
  );
  const initialConditionField = conditionFieldOptions[0]?.value || "";
  const editingNode = editingKey
    ? findNodeInTree(draft.definition.nodes, editingKey)
    : null;
  const editingPosition = editingKey
    ? locateNodeInTree(draft.definition.nodes, editingKey)
    : null;

  useEffect(() => {
    api
      .approvalFlowUsers()
      .then((result) => setUsers(result.items))
      .catch(() => setUsers([]));
    setDepartmentsLoading(true);
    api
      .approvalCatalogDepartments()
      .then((result) => setDepartments(result.items))
      .catch(() => setDepartments([]))
      .finally(() => setDepartmentsLoading(false));
  }, []);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [catalogId]);

  useEffect(() => {
    setCcEditorKey(null);
  }, [editingKey]);

  useEffect(() => {
    if (!open) return;
    if (!catalogId) {
      setDetail(null);
      setDraft(emptyDraft(0, catalogName, catalogDescription));
      setFlowLoaded(false);
      setFlowDirty(false);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setFlowLoaded(false);
    setFlowDirty(false);
    const load = async () => {
      try {
        let result: ApprovalFlowDetail | null = null;
        try {
          result = flowSummary
            ? await api.approvalFlow(flowSummary.id)
            : await api.approvalFlowByCatalog(catalogId);
        } catch (caught) {
          if (!(caught instanceof ApiError && caught.status === 404)) {
            throw caught;
          }
        }
        if (!active) return;
        if (result) {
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
        setFlowLoaded(true);
        setFlowDirty(false);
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
    setFlowDirty(true);
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        nodes,
      },
    }));
  };

  const zoomBy = (delta: number) => {
    setZoom((current) =>
      Math.min(
        ZOOM_MAX,
        Math.max(ZOOM_MIN, Math.round((current + delta) * 100) / 100),
      ),
    );
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (
      target.closest(
        "button, a, input, textarea, select, .ant-dropdown, .flow-zoom-controls",
      )
    ) {
      return;
    }
    panDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setPanning(true);
  };

  const movePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = panDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) > 3) {
      drag.moved = true;
    }
    if (!drag.moved) return;
    setPan({
      x: drag.originX + deltaX,
      y: drag.originY + deltaY,
    });
  };

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = panDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panDragRef.current = null;
    setPanning(false);
  };

  const updateNode = (key: string, patch: Partial<ApprovalNode>) => {
    updateNodes(
      mapNodeInTree(draft.definition.nodes, key, (node) => ({
        ...node,
        ...patch,
      })),
    );
  };

  const updateBranch = (
    nodeKey: string,
    branchKey: string,
    patch: Partial<ApprovalBranch>,
  ) => {
    const node = findNodeInTree(draft.definition.nodes, nodeKey);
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
    const node = findNodeInTree(draft.definition.nodes, nodeKey);
    const branch = node?.branches.find((item) => item.key === branchKey);
    if (!branch) return;
    updateBranch(nodeKey, branchKey, {
      condition: {
        ...(branch.condition || defaultCondition(initialConditionField)),
        ...patch,
      },
    });
  };

  const insertNode = (afterKey: string | null, type: ApprovalNodeType) => {
    const node = createNode(type, initialConditionField);
    updateNodes(insertNodeAfter(draft.definition.nodes, afterKey, node));
    setEditingKey(node.key);
  };

  const appendBranchNode = (
    nodeKey: string,
    branchKey: string,
    type: ApprovalNodeType,
  ) => {
    const node = createNode(type, initialConditionField);
    updateNodes(
      appendNodeToBranch(
        draft.definition.nodes,
        nodeKey,
        branchKey,
        node,
      ),
    );
    setEditingKey(node.key);
  };

  const moveNode = (key: string, direction: -1 | 1) => {
    updateNodes(moveNodeInTree(draft.definition.nodes, key, direction));
  };

  const removeNode = (key: string) => {
    updateNodes(removeNodeFromTree(draft.definition.nodes, key));
    setEditingKey(null);
  };

  const addBranch = (node: ApprovalNode) => {
    if (node.branches.length >= 10) {
      message.warning("最多支持 10 个分支");
      return;
    }
    const conditionalBranches = node.branches.filter(
      (branch) => branch.condition,
    );
    const fallbackBranch =
      node.branches.find((branch) => !branch.condition) || otherBranch();
    updateNode(node.key, {
      branches: [
        ...conditionalBranches,
        defaultBranch(conditionalBranches.length, initialConditionField),
        fallbackBranch,
      ],
    });
  };

  const removeBranch = (node: ApprovalNode, branchKey: string) => {
    const branch = node.branches.find((item) => item.key === branchKey);
    if (!branch?.condition) {
      message.warning("其他情况为默认分支，不可删除");
      return;
    }
    if (node.branches.filter((item) => item.condition).length <= 1) {
      message.warning("至少保留一个条件分支");
      return;
    }
    updateNode(node.key, {
      branches: node.branches.filter((branch) => branch.key !== branchKey),
    });
  };

  const validate = (): string => {
    if (!draft.name.trim()) return "请填写流程名称";
    if (!draft.definition.nodes.length) return "请至少添加一个节点";
    const allNodes = flattenNodes(draft.definition.nodes);
    if (
      !allNodes.some(
        (node) => node.type === "approval" || node.type === "handler",
      )
    ) {
      return "请至少添加一个审批人或办理人节点";
    }
    for (const node of allNodes) {
      if (!node.name.trim()) return "请填写所有节点名称";
      if (node.type === "approval" || node.type === "handler") {
        if (node.approver_type === "user" && !node.user_ids.length) {
          return `「${node.name}」请选择审批人员`;
        }
        if (node.approver_type === "role" && !node.roles.length) {
          return `「${node.name}」请选择审批角色`;
        }
        if (
          node.approver_type === "submitter_select" &&
          node.submitter_select_scope === "users" &&
          !node.submitter_select_user_ids.length
        ) {
          return `「${node.name}」请选择提交人可选成员范围`;
        }
        if (
          node.approver_type === "submitter_select" &&
          node.submitter_select_scope === "roles" &&
          !node.submitter_select_roles.length
        ) {
          return `「${node.name}」请选择提交人可选角色范围`;
        }
        if (
          node.empty_approver_action === "assign_user" &&
          !node.empty_approver_user_id
        ) {
          return `「${node.name}」请选择审批人为空时的处理人员`;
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
        const conditionalBranches = node.branches.filter(
          (branch) => branch.condition,
        );
        if (!conditionalBranches.length) {
          return `「${node.name}」请至少添加一个条件分支`;
        }
        if (
          conditionalBranches.some(
            (branch) =>
              !branch.condition?.field?.trim() ||
              !branch.condition?.value?.trim(),
          )
        ) {
          return `「${node.name}」请完善分支条件`;
        }
      }
    }
    return "";
  };

  const persist = async (
    silent = false,
  ): Promise<ApprovalFlowDetail | null> => {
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
          nodes: trimNodeNames(draft.definition.nodes),
          duplicate_approver_policy:
            draft.definition.duplicate_approver_policy || "skip",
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
      setFlowLoaded(true);
      setFlowDirty(false);
      await onSaved();
      if (!silent) {
        message.success("审批流程草稿已保存");
      }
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

  useImperativeHandle(
    ref,
    () => ({
      persistIfLoaded: async () => {
        if (!flowLoaded || (!detail && !flowDirty)) return "skipped";
        const result = await persist(true);
        return result ? "saved" : "failed";
      },
      publishIfLoaded: async () => {
        if (!flowLoaded || (!detail && !flowDirty)) return "skipped";
        const saved = await persist(true);
        if (!saved) return "failed";
        try {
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
          return "saved";
        } catch (caught) {
          message.error(
            caught instanceof ApiError
              ? caught.message
              : "审批流程发布失败",
          );
          return "failed";
        }
      },
    }),
    // The latest draft is intentionally read from the render closure.
    [flowLoaded, flowDirty, detail, draft],
  );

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

  const addMenuItems = (afterKey: string | null) =>
    (Object.keys(NODE_TYPE_META) as ApprovalNodeType[]).map((type) => ({
      key: type,
      icon: NODE_TYPE_META[type].icon,
      label: NODE_TYPE_META[type].label,
      onClick: () => insertNode(afterKey, type),
    }));

  const branchAddMenuItems = (nodeKey: string, branchKey: string) =>
    (Object.keys(NODE_TYPE_META) as ApprovalNodeType[]).map((type) => ({
      key: type,
      icon: NODE_TYPE_META[type].icon,
      label: NODE_TYPE_META[type].label,
      onClick: () => appendBranchNode(nodeKey, branchKey, type),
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
          <Radio.Button value="submitter_select">提交人自选</Radio.Button>
          <Radio.Button value="role">角色</Radio.Button>
          <Radio.Button value="creator">提交人本人</Radio.Button>
          <Radio.Button value="supervisor">上级</Radio.Button>
          <Radio.Button value="department_head">部门负责人</Radio.Button>
        </Radio.Group>
        {selectionType === "user" && (
          <ApprovalMemberTreePicker
            value={userIds}
            departments={departments}
            loading={departmentsLoading}
            maxCount={isCc ? 100 : undefined}
            onChange={(value: number[]) =>
              updateSelection(isCc ? { cc_user_ids: value } : { user_ids: value })
            }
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
            options={availableRoleOptions}
            placeholder={`请选择${label}角色`}
          />
        )}
        {!isCc && selectionType === "submitter_select" && (
          <div className="approval-submitter-select-settings">
            <div className="approval-setting-row">
              <span className="approval-setting-row-label">选择方式</span>
              <Radio.Group
                className="approval-setting-radio"
                value={node.submitter_select_mode}
                onChange={(event) =>
                  updateNode(node.key, {
                    submitter_select_mode: event.target.value,
                  })
                }
              >
                <Radio value="single">单选</Radio>
                <Radio value="multiple">多选</Radio>
              </Radio.Group>
            </div>
            <div className="approval-setting-row">
              <span className="approval-setting-row-label">选择范围</span>
              <Radio.Group
                className="approval-setting-radio"
                value={node.submitter_select_scope}
                onChange={(event) =>
                  updateNode(node.key, {
                    submitter_select_scope: event.target.value,
                  })
                }
              >
                <Radio value="all">全公司</Radio>
                <Radio value="users">指定成员</Radio>
                <Radio value="roles">指定角色</Radio>
              </Radio.Group>
            </div>
            {node.submitter_select_scope === "users" && (
              <ApprovalMemberTreePicker
                value={node.submitter_select_user_ids}
                departments={departments}
                loading={departmentsLoading}
                maxCount={25}
                onChange={(value: number[]) =>
                  updateNode(node.key, {
                    submitter_select_user_ids: value,
                  })
                }
                placeholder="选择提交人可选成员（最多 25 人）"
              />
            )}
            {node.submitter_select_scope === "roles" && (
              <Select
                mode="multiple"
                value={node.submitter_select_roles}
                onChange={(value: Role[]) =>
                  updateNode(node.key, {
                    submitter_select_roles: value,
                  })
                }
                options={availableRoleOptions}
                placeholder="选择提交人可选角色"
              />
            )}
            <div className="approval-node-editor-tip">
              发起合同时由提交人在此范围内选择审批人；单选只能选 1 人，多选最多 25 人。
            </div>
          </div>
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

  const renderCcEditor = (node: ApprovalNode) => {
    const configured =
      node.cc_type === "role"
        ? node.cc_roles.length > 0
        : node.cc_type === "user"
          ? node.cc_user_ids.length > 0
          : true;
    if (!configured && ccEditorKey !== node.key) {
      return (
        <div className="approval-node-editor-section">
          <div className="approval-node-editor-section-head">
            <div>
              <h4>抄送人设置</h4>
              <span>默认不设置抄送人</span>
            </div>
            <Button
              type="link"
              size="small"
              icon={<PlusOutlined />}
              onClick={() => setCcEditorKey(node.key)}
            >
              添加抄送人
            </Button>
          </div>
          <p className="approval-setting-footnote">
            需要通知其他人员时再添加；抄送人只接收通知，不处理审批。
          </p>
        </div>
      );
    }
    return (
      <div className="approval-node-editor-section">
        <div className="approval-node-editor-section-head">
          <div>
            <h4>抄送人设置</h4>
            <span>抄送人只接收通知，不需要处理审批</span>
          </div>
          {configured && (
            <Button
              type="link"
              size="small"
              onClick={() => {
                setCcEditorKey(null);
                updateNode(node.key, {
                  cc_type: "user",
                  cc_user_ids: [],
                  cc_roles: [],
                });
              }}
            >
              清空抄送
            </Button>
          )}
        </div>
        <div className="approval-setting-row">
          <span className="approval-setting-row-label">抄送方式</span>
          <Radio.Group
            value={node.cc_type}
            className="approval-setting-radio"
            onChange={(event) =>
              updateNode(node.key, {
                cc_type: event.target.value,
                cc_user_ids: [],
                cc_roles: [],
              })
            }
          >
            <Radio value="user">指定成员</Radio>
            <Radio value="role">角色</Radio>
            <Radio value="creator">提交人本人</Radio>
            <Radio value="supervisor">上级</Radio>
            <Radio value="department_head">部门负责人</Radio>
          </Radio.Group>
        </div>
        {node.cc_type === "user" && (
          <ApprovalMemberTreePicker
            value={node.cc_user_ids}
            departments={departments}
            loading={departmentsLoading}
            maxCount={100}
            onChange={(value: number[]) =>
              updateNode(node.key, { cc_user_ids: value })
            }
            placeholder="请选择抄送人"
          />
        )}
        {node.cc_type === "role" && (
          <Select
            mode="multiple"
            allowClear
            value={node.cc_roles}
            onChange={(value: Role[]) =>
              updateNode(node.key, { cc_roles: value })
            }
            options={availableRoleOptions}
            placeholder="请选择抄送角色"
          />
        )}
        {node.cc_type === "creator" && (
          <div className="approval-node-editor-tip">
            抄送给流程提交人本人。
          </div>
        )}
        {node.cc_type === "supervisor" && (
          <div className="approval-node-editor-tip">
            抄送给提交人在人员信息中配置的直属上级。
          </div>
        )}
        {node.cc_type === "department_head" && (
          <div className="approval-node-editor-tip">
            抄送给提交人所在部门的部门负责人。
          </div>
        )}
        <p className="approval-setting-footnote">
          未选择具体抄送人时，本节点不会产生抄送通知；单个节点最多支持 100 人。
        </p>
      </div>
    );
  };

  const renderApprovalSettingsEditor = (node: ApprovalNode) => (
    <>
      <div className="approval-node-editor-section">
        <div className="approval-node-editor-section-head">
          <div>
            <h4>多人审批时采用的审批方式</h4>
            <span>决定多人审批时如何完成当前节点</span>
          </div>
        </div>
        <div className="approval-setting-row">
          <span className="approval-setting-row-label">审批方式</span>
          <Radio.Group
            value={node.mode}
            className="approval-setting-radio"
            onChange={(event) =>
              updateNode(node.key, { mode: event.target.value })
            }
          >
            <Radio value="any">或签（一名审批人同意即可）</Radio>
            <Radio value="all">会签（需所有审批人同意）</Radio>
            <Radio value="sequential">依次审批（按顺序依次审批）</Radio>
          </Radio.Group>
        </div>
      </div>

      <div className="approval-node-editor-section">
        <div className="approval-node-editor-section-head">
          <div>
            <h4>审批人为空时</h4>
            <span>角色或部门下没有匹配人员时如何处理</span>
          </div>
        </div>
        <div className="approval-setting-row">
          <span className="approval-setting-row-label">处理方式</span>
          <Radio.Group
            value={node.empty_approver_action}
            className="approval-setting-radio"
            onChange={(event) =>
              updateNode(node.key, {
                empty_approver_action: event.target.value,
              })
            }
          >
            <Radio value="transfer_admin">转交给系统管理员</Radio>
            <Radio value="auto_pass">自动通过</Radio>
            <Radio value="assign_user">指定人员审批</Radio>
          </Radio.Group>
        </div>
        {node.empty_approver_action === "assign_user" && (
          <ApprovalMemberTreePicker
            value={
              node.empty_approver_user_id
                ? [node.empty_approver_user_id]
                : []
            }
            departments={departments}
            loading={departmentsLoading}
            maxCount={1}
            onChange={(value: number[]) =>
              updateNode(node.key, {
                empty_approver_user_id: value[0] ?? null,
              })
            }
            placeholder="请选择兜底审批人"
          />
        )}
        {node.empty_approver_action === "transfer_admin" && (
          <div className="approval-node-editor-tip">
            系统会自动选择一名系统管理员作为兜底审批人。
          </div>
        )}
        {node.empty_approver_action === "auto_pass" && (
          <div className="approval-node-editor-tip">
            没有匹配审批人时，当前节点自动通过并进入下一节点。
          </div>
        )}
      </div>

      <div className="approval-node-editor-section">
        <div className="approval-node-editor-section-head">
          <div>
            <h4>审批人与提交人为同一人时</h4>
            <span>处理审批人就是流程发起人的场景</span>
          </div>
        </div>
        <div className="approval-setting-row">
          <span className="approval-setting-row-label">处理方式</span>
          <Radio.Group
            value={node.same_submitter_action}
            className="approval-setting-radio"
            onChange={(event) =>
              updateNode(node.key, {
                same_submitter_action: event.target.value,
              })
            }
          >
            <Radio value="skip">自动跳过</Radio>
            <Radio value="self">由提交人对自己审批</Radio>
            <Radio value="supervisor">转交给直属上级审批</Radio>
            <Radio value="department_head">转交给部门负责人审批</Radio>
          </Radio.Group>
        </div>
      </div>

      <div className="approval-settings-hint">
        <InfoCircleOutlined />
        <div>
          <p>若审批人离职，会自动转交给审批人的上级代为处理。</p>
          <p>
            若同一审批人在流程中重复出现，默认只审批一次。
            <Button
              type="link"
              size="small"
              onClick={() => setMoreSettingsOpen(true)}
            >
              更多设置
            </Button>
          </p>
        </div>
      </div>

      {renderCcEditor(node)}
    </>
  );

  const renderInsertAfter = (afterKey: string | null) => (
    <div className="flow-edge">
      <span className="flow-edge-line" />
      <Dropdown
        menu={{ items: addMenuItems(afterKey) }}
        trigger={["click"]}
      >
        <button
          type="button"
          className="flow-add-node"
          aria-label="添加节点"
          title="添加节点"
        >
          <PlusOutlined />
        </button>
      </Dropdown>
    </div>
  );

  const renderNodeCard = (node: ApprovalNode) => {
    const meta = NODE_TYPE_META[node.type];
    const summary =
      node.type === "condition" || node.type === "parallel"
        ? `${node.branches.length} 个分支 · ${
            node.type === "parallel" ? "同时流转" : "按条件流转"
          }`
        : nodeSummary(node, userById, conditionFieldLabels);
    return (
      <button
        type="button"
        className={`flow-node-card is-${node.type} ${
          editingKey === node.key ? "is-active" : ""
        }`}
        onClick={() => setEditingKey(node.key)}
      >
        <span className="flow-node-icon">{meta.icon}</span>
        <span className="flow-node-content">
          <span className="flow-node-title">
            <strong>{node.name || meta.label}</strong>
            <span className="flow-node-type">{meta.label}</span>
          </span>
          <span className="flow-node-detail" title={summary}>
            {summary}
          </span>
        </span>
        <span className="flow-node-edit">
          <EditOutlined />
        </span>
      </button>
    );
  };

  const renderBranchTree = (node: ApprovalNode) => (
    <div className={`flow-branch-tree is-${node.type}`}>
      <span className="flow-branch-trunk" />
      <div
        className="flow-branch-columns"
        style={{
          gridTemplateColumns: `repeat(${Math.max(
            node.branches.length,
            1,
          )}, minmax(202px, 1fr))`,
        }}
      >
        {node.branches.map((branch, index) => (
          <div
            className={`flow-branch-column ${
              index === 0 ? "is-first" : ""
            } ${index === node.branches.length - 1 ? "is-last" : ""}`}
            key={branch.key}
          >
            <div
              className={`flow-branch-card ${
                branch.condition ? "" : "is-other"
              }`}
            >
              <span className="flow-branch-order">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className="flow-branch-copy">
                <strong>{branch.name}</strong>
                <small
                  title={
                    branch.condition
                      ? conditionText(branch.condition, conditionFieldLabels)
                      : OTHER_BRANCH_DESCRIPTION
                  }
                >
                  {branch.condition
                    ? conditionText(branch.condition, conditionFieldLabels)
                    : OTHER_BRANCH_DESCRIPTION}
                </small>
              </span>
            </div>
            <span className="flow-branch-stem" />
            <div className="flow-branch-body">
              {branch.nodes.length ? (
                renderSequence(branch.nodes)
              ) : (
                <Dropdown
                  menu={{
                    items: branchAddMenuItems(node.key, branch.key),
                  }}
                  trigger={["click"]}
                >
                  <button
                    type="button"
                    className="flow-branch-empty"
                    aria-label="添加分支节点"
                  >
                    <PlusOutlined />
                    <span>添加节点</span>
                  </button>
                </Dropdown>
              )}
            </div>
          </div>
        ))}
      </div>
      <span className="flow-branch-merge" />
      <div className="flow-branch-actions">
        <Button
          type="text"
          size="small"
          icon={<PlusOutlined />}
          onClick={() => addBranch(node)}
        >
          添加分支
        </Button>
      </div>
    </div>
  );

  function renderSequence(
    nodes: ApprovalNode[],
  ): ReactNode {
    return nodes.map((node) => (
      <Fragment key={node.key}>
        {renderNodeCard(node)}
        {(node.type === "condition" || node.type === "parallel") &&
          renderBranchTree(node)}
        {renderInsertAfter(node.key)}
      </Fragment>
    ));
  }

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

          <div className="approval-flow-canvas approval-flow-designer-canvas">
            <div
              className={`flow-stage ${panning ? "is-panning" : ""}`}
              onPointerDown={startPan}
              onPointerMove={movePan}
              onPointerUp={endPan}
              onPointerCancel={endPan}
            >
              <div
                className="flow-camera"
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
                }}
              >
                <div
                  className="flow-zoom-layer"
                  style={{ transform: `scale(${zoom})` }}
                >
                  <div className="flow-track">
                    <div className="flow-endpoint is-start">
                      <span className="flow-endpoint-icon">
                        <UserOutlined />
                      </span>
                      <span>
                        <strong>提交</strong>
                        <small>发起人</small>
                      </span>
                    </div>

                    {renderInsertAfter(null)}
                    {renderSequence(draft.definition.nodes)}

                    <span className="flow-end-line" />
                    <div className="flow-endpoint is-end">
                      <span className="flow-endpoint-icon">
                        <CheckCircleOutlined />
                      </span>
                      <span>
                        <strong>结束</strong>
                        <small>流程完成</small>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="flow-zoom-controls">
              <Tooltip title="缩小">
                <Button
                  type="text"
                  size="small"
                  icon={<ZoomOutOutlined />}
                  disabled={zoom <= ZOOM_MIN + 0.001}
                  onClick={() => zoomBy(-ZOOM_STEP)}
                />
              </Tooltip>
              <button
                type="button"
                className="flow-zoom-value"
                title="恢复 100%"
                onClick={resetView}
              >
                {Math.round(zoom * 100)}%
              </button>
              <Tooltip title="放大">
                <Button
                  type="text"
                  size="small"
                  icon={<ZoomInOutlined />}
                  disabled={zoom >= ZOOM_MAX - 0.001}
                  onClick={() => zoomBy(ZOOM_STEP)}
                />
              </Tooltip>
              <Tooltip title="复位画布">
                <Button
                  type="text"
                  size="small"
                  icon={<FullscreenOutlined />}
                  onClick={resetView}
                />
              </Tooltip>
            </div>
          </div>

          {!draft.definition.nodes.length && (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="暂无审批节点，点击流程中的加号添加"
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
                {renderApprovalSettingsEditor(editingNode)}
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
                          condition: checked
                            ? defaultCondition(initialConditionField)
                            : null,
                        })
                      }
                    />
                  </div>
                  {editingNode.condition && (
                    <div className="approval-node-editor-condition">
                      <Select
                        value={editingNode.condition.field}
                        options={conditionFieldOptions}
                        placeholder={
                          conditionFieldOptions.length
                            ? "选择表单控件"
                            : "请先在表单设计中添加控件"
                        }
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
                        {branch.condition ? (
                          <Input
                            value={branch.name}
                            onChange={(event) =>
                              updateBranch(editingNode.key, branch.key, {
                                name: event.target.value,
                              })
                            }
                            placeholder={`条件${CHINESE_NUMERALS[index] || index + 1}`}
                          />
                        ) : (
                          <strong className="approval-node-branch-title">
                            {OTHER_BRANCH_NAME}
                          </strong>
                        )}
                        {branch.condition && (
                          <Button
                            type="text"
                            danger
                            size="small"
                            icon={<DeleteOutlined />}
                            onClick={() =>
                              removeBranch(editingNode, branch.key)
                            }
                          />
                        )}
                      </div>
                      {branch.condition ? (
                        <div className="approval-node-editor-condition">
                          <Select
                            value={branch.condition.field}
                            options={conditionFieldOptions}
                            placeholder={
                              conditionFieldOptions.length
                                ? "选择表单控件"
                                : "请先在表单设计中添加控件"
                            }
                            onChange={(value) =>
                              updateBranchCondition(
                                editingNode.key,
                                branch.key,
                                { field: value },
                              )
                            }
                          />
                          <Select
                            value={branch.condition.operator}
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
                            value={branch.condition.value}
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
                      ) : (
                        <div className="approval-node-editor-tip">
                          {OTHER_BRANCH_DESCRIPTION}
                        </div>
                      )}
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
                disabled={!editingPosition || editingPosition.index <= 0}
                onClick={() => moveNode(editingNode.key, -1)}
              >
                上移
              </Button>
              <Button
                icon={<ArrowDownOutlined />}
                disabled={
                  !editingPosition ||
                  editingPosition.index >=
                    editingPosition.siblings.length - 1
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

      <Modal
        open={moreSettingsOpen}
        title="更多设置"
        footer={null}
        width={460}
        onCancel={() => setMoreSettingsOpen(false)}
      >
        <div className="approval-more-settings">
          <div>
            <strong>同一审批人重复出现时只审批一次</strong>
            <span>
              开启后，同一审批人在后续节点中再次出现时会自动跳过；关闭后每个节点都会产生审批任务。
            </span>
          </div>
          <Switch
            checked={
              (draft.definition.duplicate_approver_policy || "skip") ===
              "skip"
            }
            onChange={(checked) => {
              setFlowDirty(true);
              setDraft((current) => ({
                ...current,
                definition: {
                  ...current.definition,
                  duplicate_approver_policy: checked ? "skip" : "repeat",
                },
              }));
            }}
          />
        </div>
      </Modal>
    </div>
  );
});
