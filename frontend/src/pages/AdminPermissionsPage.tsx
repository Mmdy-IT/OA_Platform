import {
  EditOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Button,
  Checkbox,
  Drawer,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Select,
  Switch,
  Table,
  Tag,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import { PageHeader } from "../components/PageHeader";
import type {
  ApprovalItemGroup,
  PermissionKey,
  PermissionModule,
  PermissionModuleRecord,
  UserPermissionRecord,
} from "../types";
import {
  DEFAULT_ROLE_NAMES,
  normalizeRoles,
  roleLabel,
  roleOptions,
  roleTone,
} from "../roles";
import { formatDateTime, initials } from "../utils";

const EMPTY_MODULE: PermissionModuleRecord = {
  module_key: "",
  parent_key: "",
  label: "",
  group_name: "",
  kind: "page",
  description: "",
  menu_path: "",
  icon: "AppstoreOutlined",
  sort_order: 0,
  configurable: true,
  admin_only: false,
  visible_scope: "permission",
  permission_key: "",
  default_roles: [],
  status: "enabled",
};

const MODULE_ICON_OPTIONS = [
  "DashboardOutlined",
  "FileTextOutlined",
  "TeamOutlined",
  "AuditOutlined",
  "FileProtectOutlined",
  "LinkOutlined",
  "AppstoreOutlined",
  "ApartmentOutlined",
  "FormOutlined",
  "DatabaseOutlined",
  "CheckSquareOutlined",
  "SwapOutlined",
  "ShoppingCartOutlined",
  "SettingOutlined",
  "SafetyCertificateOutlined",
].map((value) => ({ value, label: value }));

export function AdminPermissionsPage() {
  const [items, setItems] = useState<UserPermissionRecord[]>([]);
  const [modules, setModules] = useState<PermissionModule[]>([]);
  const [roles, setRoles] = useState<string[]>([...DEFAULT_ROLE_NAMES]);
  const [approvalGroups, setApprovalGroups] = useState<ApprovalItemGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [editing, setEditing] = useState<UserPermissionRecord | null>(null);
  const [draftRoles, setDraftRoles] = useState<string[]>([]);
  const [draftPermissions, setDraftPermissions] = useState<PermissionKey[]>([]);
  const [draftApprovalEnabled, setDraftApprovalEnabled] = useState(true);
  const [draftApprovalScope, setDraftApprovalScope] = useState<"all" | "custom">("all");
  const [draftApprovalItems, setDraftApprovalItems] = useState<string[]>([]);
  const [permissionTab, setPermissionTab] = useState<"function" | "approval">("function");
  const [draftUnionId, setDraftUnionId] = useState("");
  const [saving, setSaving] = useState(false);
  const [moduleOpen, setModuleOpen] = useState(false);
  const [moduleRecords, setModuleRecords] = useState<PermissionModuleRecord[]>([]);
  const [moduleLoading, setModuleLoading] = useState(false);
  const [moduleFormOpen, setModuleFormOpen] = useState(false);
  const [moduleEditingKey, setModuleEditingKey] = useState<string | null>(null);
  const [moduleDraft, setModuleDraft] = useState<PermissionModuleRecord>(EMPTY_MODULE);
  const [moduleSaving, setModuleSaving] = useState(false);
  const [syncingEmployees, setSyncingEmployees] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api.adminPermissions();
      setItems(result.items);
      setModules(result.modules);
      setRoles(result.roles?.length ? result.roles : [...DEFAULT_ROLE_NAMES]);
      setApprovalGroups(result.approval_groups);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "人员权限加载失败");
    } finally {
      setLoading(false);
    }
  };

  const loadModules = async () => {
    setModuleLoading(true);
    try {
      const result = await api.permissionModules("all");
      setModuleRecords(result.items);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "模块列表加载失败");
    } finally {
      setModuleLoading(false);
    }
  };

  const openModuleManager = () => {
    setModuleOpen(true);
    void loadModules();
  };

  const syncEmployees = async () => {
    setSyncingEmployees(true);
    try {
      const result = await api.syncEmployees();
      message.success(
        `已同步 ${result.synced} 名在职员工，更新直属上级 ${result.supervisors_updated} 条、角色 ${result.roles_updated} 条`,
      );
      if (result.supervisor_warning) {
        message.warning(`直属上级同步未完成：${result.supervisor_warning}`);
      }
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "员工同步失败");
    } finally {
      setSyncingEmployees(false);
    }
  };

  const openModuleForm = (record?: PermissionModuleRecord) => {
    setModuleEditingKey(record?.module_key || null);
    setModuleDraft(record ? { ...record } : { ...EMPTY_MODULE });
    setModuleFormOpen(true);
  };

  const saveModule = async () => {
    if (!moduleDraft.module_key.trim()) {
      message.error("请填写模块标识");
      return;
    }
    if (!moduleDraft.label.trim()) {
      message.error("请填写模块名称");
      return;
    }
    setModuleSaving(true);
    try {
      if (moduleEditingKey) {
        await api.updatePermissionModule(moduleEditingKey, moduleDraft);
      } else {
        await api.createPermissionModule(moduleDraft);
      }
      message.success("模块已保存");
      setModuleFormOpen(false);
      await loadModules();
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "模块保存失败");
    } finally {
      setModuleSaving(false);
    }
  };

  const disableModule = (record: PermissionModuleRecord) => {
    Modal.confirm({
      title: "停用模块？",
      content: `停用「${record.label}」后，员工管理中将不再显示该模块，菜单也不再展示。`,
      okText: "停用",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          await api.disablePermissionModule(record.module_key);
          message.success("模块已停用");
          await loadModules();
          await load();
        } catch (caught) {
          message.error(caught instanceof ApiError ? caught.message : "模块停用失败");
        }
      },
    });
  };

  useEffect(() => {
    void load();
  }, []);

  const modulesByKey = useMemo(() => {
    return Object.fromEntries(modules.map((item) => [item.key, item])) as Record<
      PermissionKey,
      PermissionModule
    >;
  }, [modules]);

  const configurableKeys = useMemo(
    () => new Set(modules.map((item) => item.key)),
    [modules],
  );

  const groups = useMemo(() => {
    const result: { name: string; modules: PermissionModule[] }[] = [];
    for (const module of modules) {
      const group = result.find((item) => item.name === module.group);
      if (group) group.modules.push(module);
      else result.push({ name: module.group, modules: [module] });
    }
    return result;
  }, [modules]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return items.filter((item) => {
      if (
        roleFilter !== "all" &&
        !normalizeRoles(item.roles).includes(roleFilter)
      ) {
        return false;
      }
      if (!keyword) return true;
      return [item.display_name, item.username, item.department, item.job_title]
        .join(" ")
        .toLowerCase()
        .includes(keyword);
    });
  }, [items, query, roleFilter]);

  const unionCount = items.filter((item) => item.union_id).length;
  const adminCount = items.filter((item) =>
    normalizeRoles(item.roles).includes("系统管理员"),
  ).length;
  const contractGranted = items.filter((item) =>
    item.permissions.some((key) => key === "contracts" || key === "reviews" || key === "templates"),
  ).length;

  const openEditor = (record: UserPermissionRecord) => {
    setEditing(record);
    setDraftRoles(normalizeRoles(record.roles?.length ? record.roles : [record.role]));
    setDraftPermissions(
      record.permissions.filter((key) => configurableKeys.has(key)),
    );
    setDraftApprovalEnabled(record.approval_enabled ?? true);
    setDraftApprovalScope(record.approval_scope ?? "all");
    setDraftApprovalItems(record.approval_items ?? []);
    setDraftUnionId(record.union_id);
  };

  const closeEditor = () => {
    if (saving) return;
    setEditing(null);
  };

  const togglePermission = (key: PermissionKey) => {
    setDraftPermissions((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
  };

  const toggleGroup = (modules: PermissionModule[], checked: boolean) => {
    const keys = modules.map((module) => module.key);
    setDraftPermissions((current) => {
      const rest = current.filter((key) => !keys.includes(key));
      return checked ? [...rest, ...keys] : rest;
    });
  };

  const toggleApprovalItem = (key: string) => {
    setDraftApprovalItems((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  };

  const toggleApprovalGroup = (group: ApprovalItemGroup, checked: boolean) => {
    const keys = group.items.map((item) => item.key);
    setDraftApprovalItems((current) => {
      const rest = current.filter((key) => !keys.includes(key));
      return checked ? [...rest, ...keys] : rest;
    });
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const previousUserKey = editing.oa_user_id ?? editing.union_id;
      const previousKeyText = String(previousUserKey);
      const updated = await api.updateUserPermission(previousUserKey, {
        permissions: draftPermissions,
        union_id: draftUnionId.trim(),
        roles: draftRoles,
        approval_enabled: draftApprovalEnabled,
        approval_scope: draftApprovalScope,
        approval_items:
          draftApprovalScope === "all" ? [] : draftApprovalItems,
      });
      setItems((current) =>
        current.map((item) =>
          String(item.oa_user_id ?? item.union_id) === previousKeyText
            ? updated
            : item,
        ),
      );
      setEditing(updated);
      setDraftRoles(normalizeRoles(updated.roles?.length ? updated.roles : [updated.role]));
      setDraftPermissions(updated.permissions);
      setDraftApprovalEnabled(updated.approval_enabled ?? true);
      setDraftApprovalScope(updated.approval_scope ?? "all");
      setDraftApprovalItems(updated.approval_items ?? []);
      setDraftUnionId(updated.union_id);
      message.success("权限已保存，用户刷新页面或重新登录后生效");
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "权限保存失败");
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<UserPermissionRecord> = [
    {
      title: "人员",
      key: "person",
      width: 170,
      render: (_, record) => (
        <div className="permission-person">
          <Avatar
            size={34}
            src={record.avatar_url || undefined}
            className="permission-avatar"
          >
            {initials(record.display_name)}
          </Avatar>
          <div>
            <strong>{record.display_name || record.username}</strong>
          </div>
        </div>
      ),
    },
    {
      title: "部门",
      dataIndex: "department",
      key: "department",
      width: 190,
      render: (value: string) => value || "-",
    },
    {
      title: "岗位",
      dataIndex: "job_title",
      key: "job_title",
      width: 160,
      render: (value: string) => value || "-",
    },
    {
      title: "角色",
      key: "role",
      width: 190,
      render: (_, record) => {
        const recordRoles = normalizeRoles(
          record.roles?.length ? record.roles : [record.role],
        );
        return (
          <div className="permission-tags">
            {recordRoles.map((role) => (
              <Tag
                key={role}
                bordered={false}
                className={`permission-role role-${roleTone(role)}`}
              >
                {roleLabel(role)}
              </Tag>
            ))}
          </div>
        );
      },
    },
    {
      title: "已开通功能",
      key: "permissions",
      render: (_, record) => {
        const visiblePermissions = record.permissions.filter(
          (key) => modulesByKey[key],
        );
        return visiblePermissions.length ? (
          <div className="permission-tags">
            {visiblePermissions.map((key) => (
              <Tag key={key} color="blue" bordered={false}>
                {modulesByKey[key].label}
              </Tag>
            ))}
          </div>
        ) : (
          <Tag color="default" bordered={false}>未开通</Tag>
        );
      },
    },
    {
      title: "审批权限",
      key: "approval",
      width: 150,
      render: (_, record) => {
        if (!record.approval_enabled) {
          return <Tag color="default" bordered={false}>未开通</Tag>;
        }
        return record.approval_scope === "all" ? (
          <Tag color="green" bordered={false}>全部审批</Tag>
        ) : (
          <Tag color="blue" bordered={false}>
            {record.approval_items.length} 项
          </Tag>
        );
      },
    },
    {
      title: "最近更新",
      dataIndex: "updated_at",
      key: "updated_at",
      width: 150,
      render: (value: string) => <span className="permission-updated">{formatDateTime(value)}</span>,
    },
    {
      title: "",
      key: "action",
      width: 92,
      render: (_, record) => (
        <Button type="text" icon={<EditOutlined />} onClick={() => openEditor(record)}>
          配置
        </Button>
      ),
    },
  ];

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="ACCESS CONTROL"
        title="员工管理"
        description="维护员工角色、功能权限和审批权限。一个员工可以同时拥有多个角色，也可以直接输入新角色。"
        actions={
          <>
            <Button onClick={openModuleManager}>模块管理</Button>
            <Button loading={syncingEmployees} onClick={() => void syncEmployees()}>
              同步员工
            </Button>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
          </>
        }
      />

      <div className="permission-stats">
        <div className="permission-stat">
          <span className="permission-stat-icon blue"><TeamOutlined /></span>
          <div><span>人员总数</span><strong>{items.length}</strong></div>
        </div>
        <div className="permission-stat">
          <span className="permission-stat-icon teal"><UserOutlined /></span>
          <div><span>已绑定飞书</span><strong>{unionCount}</strong></div>
        </div>
        <div className="permission-stat">
          <span className="permission-stat-icon violet"><SafetyCertificateOutlined /></span>
          <div><span>开通合同模块</span><strong>{contractGranted}</strong></div>
        </div>
        <div className="permission-stat">
          <span className="permission-stat-icon amber"><SafetyCertificateOutlined /></span>
          <div><span>管理员</span><strong>{adminCount}</strong></div>
        </div>
      </div>

      {error && (
        <Alert
          type="error"
          showIcon
          message="人员权限表暂时不可用"
          description={error}
          className="permission-alert"
        />
      )}

      <div className="panel permission-panel">
        <div className="contracts-toolbar">
          <div className="filter-pills">
            {[
              { key: "all", label: "全部人员" },
              ...roleOptions(roles).map((item) => ({
                key: item.value,
                label: item.label,
              })),
            ].map((item) => (
              <button
                type="button"
                key={item.key}
                className={roleFilter === item.key ? "active" : ""}
                onClick={() => setRoleFilter(item.key)}
              >
                {item.label}{" "}
                <span>
                  {item.key === "all"
                    ? items.length
                    : items.filter((row) =>
                        normalizeRoles(row.roles).includes(item.key),
                      ).length}
                </span>
              </button>
            ))}
          </div>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索姓名、账号、部门或岗位"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="contract-search"
          />
        </div>
        <Table<UserPermissionRecord>
          rowKey={(record) => String(record.oa_user_id ?? record.union_id)}
          columns={columns}
          dataSource={filtered}
          loading={loading}
          pagination={false}
          locale={{ emptyText: error ? "权限数据加载失败" : "没有匹配的人员" }}
        />
      </div>

      <Drawer
        open={!!editing}
        onClose={closeEditor}
        width={660}
        title="配置员工角色与权限"
        className="permission-drawer"
      >
        {editing && (
          <div className="permission-editor">
            <div className="permission-editor-profile">
              <Avatar
                size={48}
                src={editing.avatar_url || undefined}
                className="permission-avatar large"
              >
                {initials(editing.display_name)}
              </Avatar>
              <div>
                <strong>{editing.display_name || editing.username}</strong>
                <span>{editing.username} · {editing.department || "未设置部门"}</span>
                <div className="permission-tags">
                  {normalizeRoles(
                    editing.roles?.length ? editing.roles : [editing.role],
                  ).map((role) => (
                    <Tag
                      key={role}
                      bordered={false}
                      className={`permission-role role-${roleTone(role)}`}
                    >
                      {roleLabel(role)}
                    </Tag>
                  ))}
                </div>
              </div>
            </div>

            <div className="permission-editor-section">
              <div className="permission-section-head">
                <strong>员工角色</strong>
                <span>可多选；输入后按回车可新增角色</span>
              </div>
              <Select
                mode="tags"
                value={draftRoles}
                onChange={(value: string[]) => setDraftRoles(value)}
                options={roleOptions(roles)}
                tokenSeparators={[",", "，"]}
                placeholder="选择已有角色，或输入新角色"
                className="permission-role-select"
              />
              <p className="muted-text">
                系统管理员、法务人员等角色会影响管理入口和审批权限；自定义角色可用于审批节点匹配。
              </p>
            </div>

            <div className="permission-editor-section">
              <div className="permission-section-head">
                <strong>飞书 union_id</strong>
                <span>用于后续飞书鉴权登录匹配</span>
              </div>
              <Input
                allowClear
                value={draftUnionId}
                onChange={(event) => setDraftUnionId(event.target.value)}
                placeholder="例如：on_xxxxxxxxxxxxxxxx"
                maxLength={64}
              />
              <p className="muted-text">可暂时留空；绑定后请确保同一 union_id 不重复。</p>
            </div>

            <Segmented
              block
              className="permission-editor-tabs"
              value={permissionTab}
              onChange={(value) =>
                setPermissionTab(value as "function" | "approval")
              }
              options={[
                { label: "功能权限", value: "function" },
                { label: "审批权限", value: "approval" },
              ]}
            />

            {permissionTab === "function" ? (
              <div className="permission-editor-section">
                <div className="permission-section-head">
                  <strong>功能权限</strong>
                  <span>
                    已勾选 {draftPermissions.length} / {modules.length} 项
                  </span>
                </div>
                {groups.map((group) => {
                  const groupKeys = group.modules.map((module) => module.key);
                  const selectedCount = groupKeys.filter((key) =>
                    draftPermissions.includes(key),
                  ).length;
                  const allSelected =
                    groupKeys.length > 0 && selectedCount === groupKeys.length;
                  const partiallySelected =
                    selectedCount > 0 && !allSelected;
                  return (
                    <div className="permission-module-group" key={group.name}>
                      <div className="permission-group-head">
                        <div className="permission-group-title">
                          <span className="permission-group-name">
                            {group.name}
                          </span>
                          <span className="permission-group-count">
                            已选 {selectedCount}/{groupKeys.length}
                          </span>
                        </div>
                        <Checkbox
                          checked={allSelected}
                          indeterminate={partiallySelected}
                          onChange={(event) =>
                            toggleGroup(group.modules, event.target.checked)
                          }
                        >
                          全选
                        </Checkbox>
                      </div>
                      {group.modules.map((module) => {
                        const checked = draftPermissions.includes(module.key);
                        return (
                          <label
                            key={module.key}
                            className={`permission-option ${checked ? "checked" : ""}`}
                          >
                            <Checkbox
                              checked={checked}
                              onChange={() => togglePermission(module.key)}
                            />
                            <div>
                              <strong>{module.label}</strong>
                              <span>{module.description}</span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="permission-editor-section">
                <div className="permission-section-head">
                  <strong>审批权限</strong>
                  <span>控制员工可发起的审批项</span>
                </div>
                <div className="permission-approval-toggle">
                  <div>
                    <strong>启用审批</strong>
                    <span>关闭后不能发起任何审批</span>
                  </div>
                  <Switch
                    checked={draftApprovalEnabled}
                    onChange={setDraftApprovalEnabled}
                  />
                </div>
                {draftApprovalEnabled && (
                  <>
                    <label className="permission-approval-all">
                      <Checkbox
                        checked={draftApprovalScope === "all"}
                        onChange={(event) =>
                          setDraftApprovalScope(
                            event.target.checked ? "all" : "custom",
                          )
                        }
                      >
                        全部审批可用
                      </Checkbox>
                      <span>开启后自动包含后续新增的审批项</span>
                    </label>
                    {draftApprovalScope === "custom" &&
                      approvalGroups.map((group) => {
                        const keys = group.items.map((item) => item.key);
                        const selectedCount = keys.filter((key) =>
                          draftApprovalItems.includes(key),
                        ).length;
                        const allSelected =
                          keys.length > 0 && selectedCount === keys.length;
                        const partiallySelected =
                          selectedCount > 0 && !allSelected;
                        return (
                          <div
                            className="permission-module-group"
                            key={group.category}
                          >
                            <div className="permission-group-head">
                              <div className="permission-group-title">
                                <span className="permission-group-name">
                                  {group.category}
                                </span>
                                <span className="permission-group-count">
                                  已选 {selectedCount}/{keys.length}
                                </span>
                              </div>
                              <Checkbox
                                checked={allSelected}
                                indeterminate={partiallySelected}
                                disabled={!keys.length}
                                onChange={(event) =>
                                  toggleApprovalGroup(
                                    group,
                                    event.target.checked,
                                  )
                                }
                              >
                                全选
                              </Checkbox>
                            </div>
                            {group.items.length ? (
                              group.items.map((item) => {
                                const checked = draftApprovalItems.includes(
                                  item.key,
                                );
                                return (
                                  <label
                                    key={item.key}
                                    className={`permission-option ${checked ? "checked" : ""}`}
                                  >
                                    <Checkbox
                                      checked={checked}
                                      onChange={() =>
                                        toggleApprovalItem(item.key)
                                      }
                                    />
                                    <div>
                                      <strong>{item.name}</strong>
                                    </div>
                                  </label>
                                );
                              })
                            ) : (
                              <p className="muted-text">该分类暂无审批项</p>
                            )}
                          </div>
                        );
                      })}
                  </>
                )}
              </div>
            )}

            <Alert
              type="info"
              showIcon
              message="角色与权限变更后，用户刷新页面或重新登录即可生效。"
              description="系统管理员始终可以进入员工管理页面。"
            />

            <div className="permission-editor-actions">
              <Button onClick={closeEditor} disabled={saving}>取消</Button>
              <Button type="primary" onClick={save} loading={saving}>保存权限</Button>
            </div>
          </div>
        )}
      </Drawer>

      <Modal
        open={moduleOpen}
        title="模块管理"
        width={980}
        onCancel={() => setModuleOpen(false)}
        footer={
          <div className="permission-module-actions">
            <Button onClick={() => setModuleOpen(false)}>关闭</Button>
            <Button type="primary" onClick={() => openModuleForm()}>
              新增模块
            </Button>
          </div>
        }
      >
        <Table<PermissionModuleRecord>
          rowKey="module_key"
          size="small"
          loading={moduleLoading}
          dataSource={moduleRecords}
          pagination={false}
          columns={[
            { title: "模块标识", dataIndex: "module_key", width: 150 },
            { title: "模块名称", dataIndex: "label", width: 150 },
            { title: "分组", dataIndex: "group_name", width: 120 },
            {
              title: "类型",
              dataIndex: "kind",
              width: 80,
              render: (value: string) => (value === "group" ? "分组" : "页面"),
            },
            { title: "菜单路径", dataIndex: "menu_path", width: 170 },
            { title: "排序", dataIndex: "sort_order", width: 70 },
            {
              title: "状态",
              dataIndex: "status",
              width: 80,
              render: (value: string) => (
                <Tag color={value === "enabled" ? "success" : "default"}>
                  {value === "enabled" ? "启用" : "停用"}
                </Tag>
              ),
            },
            {
              title: "操作",
              key: "action",
              width: 150,
              render: (_, record) => (
                <div className="approval-flow-actions">
                  <Button type="link" size="small" onClick={() => openModuleForm(record)}>
                    编辑
                  </Button>
                  {record.status === "enabled" && (
                    <Button
                      type="link"
                      size="small"
                      danger
                      onClick={() => disableModule(record)}
                    >
                      停用
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Modal>

      <Modal
        open={moduleFormOpen}
        title={moduleEditingKey ? "编辑模块" : "新增模块"}
        width={760}
        onCancel={() => setModuleFormOpen(false)}
        footer={
          <div className="permission-module-actions">
            <Button onClick={() => setModuleFormOpen(false)} disabled={moduleSaving}>
              取消
            </Button>
            <Button type="primary" onClick={() => void saveModule()} loading={moduleSaving}>
              保存模块
            </Button>
          </div>
        }
      >
        <div className="permission-module-form">
          <label>
            模块标识
            <Input
              value={moduleDraft.module_key}
              disabled={Boolean(moduleEditingKey)}
              onChange={(event) =>
                setModuleDraft((current) => ({
                  ...current,
                  module_key: event.target.value,
                }))
              }
              placeholder="如 approvals_purchase"
            />
          </label>
          <label>
            模块名称
            <Input
              value={moduleDraft.label}
              onChange={(event) =>
                setModuleDraft((current) => ({
                  ...current,
                  label: event.target.value,
                }))
              }
            />
          </label>
          <label>
            分组名称
            <Input
              value={moduleDraft.group_name}
              onChange={(event) =>
                setModuleDraft((current) => ({
                  ...current,
                  group_name: event.target.value,
                }))
              }
            />
          </label>
          <label>
            模块类型
            <Select
              value={moduleDraft.kind}
              onChange={(value) =>
                setModuleDraft((current) => ({ ...current, kind: value }))
              }
              options={[
                { value: "page", label: "页面" },
                { value: "group", label: "分组" },
              ]}
            />
          </label>
          <label>
            父模块标识
            <Input
              value={moduleDraft.parent_key}
              onChange={(event) =>
                setModuleDraft((current) => ({
                  ...current,
                  parent_key: event.target.value,
                }))
              }
              placeholder="留空表示一级菜单"
            />
          </label>
          <label>
            菜单路径
            <Input
              value={moduleDraft.menu_path}
              onChange={(event) =>
                setModuleDraft((current) => ({
                  ...current,
                  menu_path: event.target.value,
                }))
              }
              placeholder="/approvals/example"
            />
          </label>
          <label>
            图标
            <Select
              value={moduleDraft.icon}
              onChange={(value) =>
                setModuleDraft((current) => ({ ...current, icon: value }))
              }
              options={MODULE_ICON_OPTIONS}
            />
          </label>
          <label>
            排序
            <InputNumber
              value={moduleDraft.sort_order}
              onChange={(value) =>
                setModuleDraft((current) => ({
                  ...current,
                  sort_order: Number(value || 0),
                }))
              }
              style={{ width: "100%" }}
            />
          </label>
          <label>
            可见范围
            <Select
              value={moduleDraft.visible_scope}
              onChange={(value) =>
                setModuleDraft((current) => ({
                  ...current,
                  visible_scope: value,
                }))
              }
              options={[
                { value: "all", label: "所有人" },
                { value: "permission", label: "有权限的人" },
                { value: "admin", label: "仅管理员" },
              ]}
            />
          </label>
          <label>
            权限标识
            <Input
              value={moduleDraft.permission_key}
              onChange={(event) =>
                setModuleDraft((current) => ({
                  ...current,
                  permission_key: event.target.value,
                }))
              }
              placeholder="留空默认与模块标识一致"
            />
          </label>
          <label>
            默认角色
            <Select
              mode="multiple"
              value={moduleDraft.default_roles}
              onChange={(value) =>
                setModuleDraft((current) => ({
                  ...current,
                  default_roles: value,
                }))
              }
              options={roleOptions(roles)}
              placeholder="选择角色"
            />
          </label>
          <label>
            说明
            <Input.TextArea
              rows={2}
              value={moduleDraft.description}
              onChange={(event) =>
                setModuleDraft((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
            />
          </label>
          <label className="permission-module-switch">
            可配置权限
            <Switch
              checked={moduleDraft.configurable}
              onChange={(checked) =>
                setModuleDraft((current) => ({
                  ...current,
                  configurable: checked,
                }))
              }
            />
          </label>
          <label className="permission-module-switch">
            仅管理员
            <Switch
              checked={moduleDraft.admin_only}
              onChange={(checked) =>
                setModuleDraft((current) => ({
                  ...current,
                  admin_only: checked,
                }))
              }
            />
          </label>
          <label className="permission-module-switch">
            启用模块
            <Switch
              checked={moduleDraft.status === "enabled"}
              onChange={(checked) =>
                setModuleDraft((current) => ({
                  ...current,
                  status: checked ? "enabled" : "disabled",
                }))
              }
            />
          </label>
        </div>
      </Modal>
    </div>
  );
}
