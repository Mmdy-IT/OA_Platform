import { EditOutlined, SafetyCertificateOutlined, SearchOutlined } from "@ant-design/icons";
import { Checkbox, Input, Modal, message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import type {
  PermissionKey,
  PermissionModule,
  Role,
  UserPermissionRecord,
} from "../types";

const ROLE_LABEL: Record<Role, string> = {
  admin: "管理员",
  legal: "法务",
  business: "业务",
};

export function MobileAdminPermissionsPage() {
  const [items, setItems] = useState<UserPermissionRecord[]>([]);
  const [modules, setModules] = useState<PermissionModule[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<UserPermissionRecord | null>(null);
  const [draft, setDraft] = useState<PermissionKey[]>([]);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const result = await api.adminPermissions();
      setItems(result.items);
      setModules(result.modules);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "权限数据加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const modulesByKey = useMemo(
    () => new Map(modules.map((module) => [module.key, module])),
    [modules],
  );
  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return items;
    return items.filter((item) =>
      [item.display_name, item.username, item.department, item.job_title]
        .join(" ")
        .toLowerCase()
        .includes(text),
    );
  }, [items, query]);

  const openEditor = (record: UserPermissionRecord) => {
    setEditing(record);
    setDraft(record.permissions);
  };

  const toggle = (module: PermissionModule) => {
    if (module.key === "reviews" && editing?.role !== "legal") return;
    setDraft((current) =>
      current.includes(module.key)
        ? current.filter((key) => key !== module.key)
        : [...current, module.key],
    );
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const updated = await api.updateUserPermission(editing.id, {
        permissions: draft,
        union_id: editing.union_id,
      });
      setItems((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setEditing(null);
      message.success("权限已保存");
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "权限保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mobile-page-body">
      <div className="mobile-search">
        <SearchOutlined />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索姓名、账号、部门或岗位"
        />
      </div>

      <div className="mobile-section-head mobile-list-head">
        <div><span>ACCESS CONTROL</span><h3>人员权限管理</h3></div>
        <span className="mobile-muted-count">{loading ? "加载中…" : `${filtered.length} 人`}</span>
      </div>

      <div className="mobile-permission-user-list">
        {filtered.map((record) => (
          <article className="mobile-permission-user" key={record.id}>
            <div className="mobile-permission-user-head">
              <span className="mobile-permission-avatar">
                {record.avatar_url ? (
                  <img src={record.avatar_url} alt={record.display_name || record.username} />
                ) : (
                  (record.display_name || record.username || "?").slice(0, 1)
                )}
              </span>
              <div>
                <strong>{record.display_name || record.username}</strong>
                <small>{record.username} · {record.department || "未设置部门"}</small>
              </div>
              <span className={`mobile-role role-${record.role}`}>{ROLE_LABEL[record.role]}</span>
              <button type="button" onClick={() => openEditor(record)} aria-label="配置权限">
                <EditOutlined />
              </button>
            </div>
            <div className="mobile-permission-tags">
              {record.permissions.length ? (
                record.permissions.map((key) => (
                  <span key={key}>{modulesByKey.get(key)?.label || key}</span>
                ))
              ) : (
                <span className="muted">未开通</span>
              )}
            </div>
          </article>
        ))}
        {!loading && filtered.length === 0 && <div className="mobile-empty-note">没有匹配的人员</div>}
      </div>

      <Modal
        open={!!editing}
        title="配置人员权限"
        width={360}
        centered
        okText="保存权限"
        cancelText="取消"
        confirmLoading={saving}
        onOk={save}
        onCancel={() => setEditing(null)}
        styles={{ body: { maxHeight: "68vh", overflowY: "auto" } }}
      >
        {editing && (
          <div className="mobile-permission-form">
            <div className="mobile-permission-user-head mobile-permission-editor-head">
              <span className="mobile-permission-avatar">
                {editing.avatar_url ? (
                  <img src={editing.avatar_url} alt={editing.display_name || editing.username} />
                ) : (
                  (editing.display_name || editing.username || "?").slice(0, 1)
                )}
              </span>
              <div>
                <strong>{editing.display_name || editing.username}</strong>
                <small>{editing.job_title || "岗位未设置"} · {editing.department || "部门未设置"}</small>
              </div>
              <SafetyCertificateOutlined />
            </div>
            {modules.map((module) => {
              const locked = module.key === "reviews" && editing.role !== "legal";
              return (
                <label key={module.key} className={`mobile-permission-option ${locked ? "disabled" : ""}`}>
                  <Checkbox
                    checked={draft.includes(module.key)}
                    disabled={locked}
                    onChange={() => toggle(module)}
                  />
                  <span>
                    <strong>{module.label}</strong>
                    <small>{locked ? "仅法务角色可开通" : module.description}</small>
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </Modal>
    </div>
  );
}
