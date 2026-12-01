import { CheckCircleOutlined, CloseCircleOutlined, PlusOutlined } from "@ant-design/icons";
import { Checkbox, Input, Modal, message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import type {
  PermissionKey,
  PermissionModule,
  PermissionRequestRecord,
} from "../types";
import { compactDate } from "./contractUtils";

const STATUS_LABEL: Record<PermissionRequestRecord["status"], string> = {
  pending: "待审批",
  approved: "已通过",
  rejected: "已驳回",
};

const STATUS_TONE: Record<PermissionRequestRecord["status"], string> = {
  pending: "pending",
  approved: "done",
  rejected: "warning",
};

export function MobilePermissionRequestPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<PermissionRequestRecord[]>([]);
  const [modules, setModules] = useState<PermissionModule[]>([]);
  const [canApprove, setCanApprove] = useState(false);
  const [loading, setLoading] = useState(true);
  const [requestOpen, setRequestOpen] = useState(false);
  const [selected, setSelected] = useState<PermissionKey[]>([]);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState<{
    record: PermissionRequestRecord;
    decision: "approve" | "reject";
  } | null>(null);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewSaving, setReviewSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const result = await api.permissionRequests();
      setItems(result.items);
      setModules(result.modules);
      setCanApprove(result.can_approve);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "权限申请加载失败");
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
  const granted = useMemo(() => new Set(user?.permissions || []), [user?.permissions]);
  const groups = useMemo(() => {
    const result: { name: string; modules: PermissionModule[] }[] = [];
    for (const module of modules) {
      const group = result.find((item) => item.name === module.group);
      if (group) group.modules.push(module);
      else result.push({ name: module.group, modules: [module] });
    }
    return result;
  }, [modules]);

  const availableModules = useMemo(
    () =>
      modules.filter(
        (module) =>
          !granted.has(module.key) &&
          (module.key !== "reviews" || user?.role === "legal"),
      ),
    [modules, granted, user?.role],
  );

  const pendingCount = items.filter((item) => item.status === "pending").length;

  const togglePermission = (key: PermissionKey) => {
    setSelected((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
  };

  const submitRequest = async () => {
    if (!selected.length) {
      message.warning("请至少选择一个需要开通的权限");
      return;
    }
    if (!reason.trim()) {
      message.warning("请填写开通事由");
      return;
    }
    setSaving(true);
    try {
      await api.createPermissionRequest({ permissions: selected, reason: reason.trim() });
      message.success("权限申请已提交");
      setRequestOpen(false);
      setSelected([]);
      setReason("");
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "权限申请提交失败");
    } finally {
      setSaving(false);
    }
  };

  const submitReview = async () => {
    if (!reviewing) return;
    setReviewSaving(true);
    try {
      await api.reviewPermissionRequest(reviewing.record.id, {
        decision: reviewing.decision,
        comment: reviewComment.trim(),
      });
      message.success(reviewing.decision === "approve" ? "申请已通过" : "申请已驳回");
      setReviewing(null);
      setReviewComment("");
      await load();
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "审批失败");
    } finally {
      setReviewSaving(false);
    }
  };

  return (
    <div className="mobile-page-body">
      <section className="mobile-permission-hero">
        <div>
          <span>PERMISSION</span>
          <strong>{canApprove ? items.length : pendingCount}</strong>
          <small>{canApprove ? "条权限申请" : "条申请待处理"}</small>
        </div>
        <button type="button" onClick={() => setRequestOpen(true)}>
          <PlusOutlined /> 新建申请
        </button>
      </section>

      <div className="mobile-section-head mobile-list-head">
        <div><span>REQUEST HISTORY</span><h3>{canApprove ? "全部权限申请" : "我的申请记录"}</h3></div>
        <span className="mobile-muted-count">{loading ? "加载中…" : `${items.length} 条`}</span>
      </div>

      <div className="mobile-permission-list">
        {items.map((record) => (
          <article className="mobile-permission-card" key={record.id}>
            <div className="mobile-permission-card-head">
              <div>
                <strong>{record.display_name || record.username}</strong>
                <small>{record.username} · {compactDate(record.created_at)}</small>
              </div>
              <span className={`mobile-status mobile-status-${STATUS_TONE[record.status]}`}>
                {STATUS_LABEL[record.status]}
              </span>
            </div>
            <div className="mobile-permission-tags">
              {record.permissions.map((key) => (
                <span key={key}>{modulesByKey.get(key)?.label || key}</span>
              ))}
            </div>
            <p>{record.reason || "未填写事由"}</p>
            {record.status !== "pending" && (
              <div className="mobile-permission-review">
                {record.reviewer_name || "管理员"} · {compactDate(record.reviewed_at)}
                {record.review_comment ? ` · ${record.review_comment}` : ""}
              </div>
            )}
            {canApprove && record.status === "pending" && record.oa_user_id !== user?.id && (
              <div className="mobile-permission-actions">
                <button
                  type="button"
                  onClick={() => {
                    setReviewing({ record, decision: "approve" });
                    setReviewComment("");
                  }}
                >
                  <CheckCircleOutlined /> 通过
                </button>
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    setReviewing({ record, decision: "reject" });
                    setReviewComment("");
                  }}
                >
                  <CloseCircleOutlined /> 驳回
                </button>
              </div>
            )}
          </article>
        ))}
        {!loading && items.length === 0 && <div className="mobile-empty-note">暂无权限申请</div>}
      </div>

      <Modal
        open={requestOpen}
        title="提交权限申请"
        width={360}
        centered
        okText="提交申请"
        cancelText="取消"
        confirmLoading={saving}
        onOk={submitRequest}
        onCancel={() => setRequestOpen(false)}
        styles={{ body: { maxHeight: "68vh", overflowY: "auto" } }}
      >
        <div className="mobile-permission-form">
          {groups.map((group) => {
            const available = group.modules.filter((module) =>
              availableModules.some((item) => item.key === module.key),
            );
            if (!available.length) return null;
            return (
              <div key={group.name}>
                <h4>{group.name}</h4>
                {available.map((module) => (
                  <label key={module.key} className="mobile-permission-option">
                    <Checkbox
                      checked={selected.includes(module.key)}
                      onChange={() => togglePermission(module.key)}
                    />
                    <span>
                      <strong>{module.label}</strong>
                      <small>{module.description}</small>
                    </span>
                  </label>
                ))}
              </div>
            );
          })}
          {!availableModules.length && <div className="mobile-empty-note">当前没有可申请的权限</div>}
          <label className="mobile-permission-reason">
            <span>开通事由</span>
            <Input.TextArea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={4}
              maxLength={1000}
              placeholder="请说明申请开通这些权限的具体工作场景和必要性"
            />
          </label>
        </div>
      </Modal>

      <Modal
        open={!!reviewing}
        title={reviewing?.decision === "approve" ? "通过权限申请" : "驳回权限申请"}
        width={340}
        centered
        okText={reviewing?.decision === "approve" ? "确认通过" : "确认驳回"}
        cancelText="取消"
        confirmLoading={reviewSaving}
        okButtonProps={{ danger: reviewing?.decision === "reject" }}
        onOk={submitReview}
        onCancel={() => setReviewing(null)}
      >
        {reviewing && (
          <div className="mobile-permission-form">
            <p className="mobile-permission-review-copy">
              {reviewing.record.display_name || reviewing.record.username} 申请开通：
              {reviewing.record.permissions
                .map((key) => modulesByKey.get(key)?.label || key)
                .join("、")}
            </p>
            <p className="mobile-muted-count">事由：{reviewing.record.reason}</p>
            <Input.TextArea
              value={reviewComment}
              onChange={(event) => setReviewComment(event.target.value)}
              rows={3}
              maxLength={1000}
              placeholder="审批意见（选填）"
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
