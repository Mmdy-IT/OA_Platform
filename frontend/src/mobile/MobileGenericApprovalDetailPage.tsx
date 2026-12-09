import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  RollbackOutlined,
  SendOutlined,
} from "@ant-design/icons";
import { Input, Modal, message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  buildApprovalFieldVisibility,
  displayApprovalValue,
  type UploadedApprovalFile,
} from "../approvalFormUtils";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { ApprovalAttachmentView } from "../components/ApprovalAttachmentView";
import { hasRole } from "../roles";
import type { GenericApprovalRequest } from "../types";
import { formatDateTime } from "../utils";
import { compactDate } from "./contractUtils";

const STATUS_LABEL = {
  draft: "草稿",
  pending: "审批中",
  approved: "已通过",
  rejected: "已驳回",
  canceled: "已撤销",
} as const;

export function MobileGenericApprovalDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const backPath =
    (location.state as { from?: string } | null)?.from === "data"
      ? "/approvals/data"
      : "/approvals/center";
  const [request, setRequest] = useState<GenericApprovalRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [decision, setDecision] = useState<"approve" | "reject" | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setRequest(await api.genericApproval(id || ""));
      setError("");
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "审批详情加载失败",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const canReview = useMemo(
    () =>
      Boolean(
        request &&
          request.status === "pending" &&
          request.tasks.some(
            (task) =>
              task.status === "pending" &&
              task.is_active &&
              task.node_key === request.current_node_key &&
              task.approver_id === user?.id,
          ),
      ),
    [request, user?.id],
  );

  const submitReview = async () => {
    if (!request || !decision) return;
    if (decision === "reject" && !comment.trim()) {
      message.warning("驳回时请填写审批意见");
      return;
    }
    setSubmitting(true);
    try {
      await api.reviewGenericApproval(request.id, {
        decision,
        comment: comment.trim(),
      });
      setDecision(null);
      setComment("");
      message.success(decision === "approve" ? "审批已通过" : "审批已驳回");
      navigate(backPath);
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "审批失败",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const withdraw = () => {
    if (!request) return;
    Modal.confirm({
      title: "撤回审批？",
      content: "撤回后审批将变为已撤销状态，你可以重新编辑并再次提交。",
      okText: "确认撤回",
      cancelText: "取消",
      width: 340,
      centered: true,
      onOk: async () => {
        setActionBusy(true);
        try {
          setRequest(await api.withdrawGenericApproval(request.id));
          message.success("审批已撤回");
        } catch (caught) {
          message.error(
            caught instanceof ApiError ? caught.message : "撤回失败",
          );
        } finally {
          setActionBusy(false);
        }
      },
    });
  };

  const remove = () => {
    if (!request) return;
    Modal.confirm({
      title: "删除审批记录？",
      content: "删除后审批记录和附件将无法恢复。",
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      width: 340,
      centered: true,
      onOk: async () => {
        setActionBusy(true);
        try {
          await api.deleteGenericApproval(request.id);
          message.success("审批记录已删除");
          navigate(-1);
        } catch (caught) {
          message.error(
            caught instanceof ApiError ? caught.message : "删除失败",
          );
        } finally {
          setActionBusy(false);
        }
      },
    });
  };

  if (loading) {
    return <div className="mobile-empty-note">正在载入审批…</div>;
  }

  if (error || !request) {
    return <div className="mobile-empty-note">{error || "审批不存在"}</div>;
  }

  const isCreator = request.creator_id === user?.id;
  const isCanceled = request.status === "canceled";
  const isRejected = request.status === "rejected";
  const canEdit =
    isCreator &&
    (request.status === "draft" || isCanceled || isRejected);
  const canWithdraw =
    isCreator && request.status === "pending" && request.allow_withdraw;
  const canDelete =
    (isCreator || hasRole(user, "系统管理员")) &&
    (request.status === "draft" || isCanceled || isRejected);
  const actionCount =
    (canEdit ? 1 : 0) +
    (canWithdraw ? 1 : 0) +
    (canDelete ? 1 : 0) +
    (canReview ? 2 : 0);

  const attachmentFiles = (value: unknown): UploadedApprovalFile[] =>
    Array.isArray(value)
      ? (value.filter(
          (item) =>
            item &&
            typeof item === "object" &&
            "stored_name" in (item as Record<string, unknown>),
        ) as UploadedApprovalFile[])
      : [];
  const detailVisibility = buildApprovalFieldVisibility(
    request.form_schema,
    request.form_values,
  );

  return (
    <div className="mobile-page-body mobile-detail-content">
      <section className="mobile-detail-hero mobile-generic-detail-hero">
        <div className="mobile-detail-status">
          {request.status === "approved" ? (
            <CheckCircleOutlined />
          ) : request.status === "rejected" ? (
            <CloseCircleOutlined />
          ) : (
            <SendOutlined />
          )}
          {STATUS_LABEL[request.status]}
        </div>
        <h2>{request.approval_name}</h2>
        <p>
          {request.request_no} · {request.creator_name}
          {request.creator_department
            ? ` · ${request.creator_department}`
            : ""}
        </p>
        <div className="mobile-detail-tags">
          <span>{request.category}</span>
          <span>当前处理人 {request.current_handler || "—"}</span>
        </div>
      </section>

      <section className="mobile-detail-card">
        <div className="mobile-card-title">
          <span>FORM DETAIL</span>
          <h3>审批表单</h3>
        </div>
        <div className="mobile-generic-detail-fields">
          {request.form_schema
            .filter((field) => detailVisibility.get(field.key) !== false)
            .map((field) => (
            <div key={field.key}>
              <span>{field.label || field.key}</span>
              {field.type === "attachment" || field.type === "image" ? (
                <ApprovalAttachmentView
                  requestId={request.id}
                  files={attachmentFiles(request.form_values[field.key])}
                />
              ) : (
                <strong>
                  {displayApprovalValue(
                    field,
                    request.form_values[field.key],
                  )}
                </strong>
              )}
            </div>
            ))}
          {!request.form_schema.length && (
            <div className="mobile-empty-note">暂无表单字段</div>
          )}
        </div>
      </section>

      <section className="mobile-detail-card">
        <div className="mobile-card-title">
          <span>APPROVAL FLOW</span>
          <h3>审批进度</h3>
        </div>
        {request.status === "draft" ? (
          <div className="mobile-generic-draft-note">
            <strong>草稿尚未提交</strong>
            <span>
              创建于 {formatDateTime(request.created_at)}，提交后才会进入审批流程。
            </span>
          </div>
        ) : (
          <>
            <div className="mobile-generic-summary">
              <div>
                <span>提交时间</span>
                <strong>{formatDateTime(request.submitted_at)}</strong>
              </div>
              <div>
                <span>完成时间</span>
                <strong>
                  {request.finished_at
                    ? formatDateTime(request.finished_at)
                    : "—"}
                </strong>
              </div>
            </div>
            <div className="mobile-timeline">
              <div className="active">
                <span />
                <div>
                  <strong>发起审批</strong>
                  <small>
                    {request.creator_name} ·{" "}
                    {compactDate(request.submitted_at)}
                  </small>
                </div>
              </div>
              {request.tasks.map((task) => (
                <div
                  key={task.id}
                  className={
                    task.status === "pending" &&
                    task.node_key === request.current_node_key
                      ? "active"
                      : ""
                  }
                >
                  <span />
                  <div>
                    <strong>
                      {task.node_name} · {task.approver_name}
                    </strong>
                    <small>
                      {task.status === "pending"
                        ? "处理中"
                        : task.status === "approved"
                          ? "已通过"
                          : task.status === "rejected"
                            ? "已驳回"
                            : "已跳过"}
                      {task.acted_at
                        ? ` · ${compactDate(task.acted_at)}`
                        : ""}
                    </small>
                    {task.comment && <p>{task.comment}</p>}
                  </div>
                </div>
              ))}
              {!request.tasks.length && (
                <div className="mobile-empty-note">暂无审批节点</div>
              )}
            </div>
            {request.cc.length > 0 && (
              <div className="mobile-generic-cc">
                <span>抄送</span>
                <strong>
                  {request.cc.map((item) => item.user_name).join("、")}
                </strong>
              </div>
            )}
          </>
        )}
      </section>

      {actionCount > 0 && (
        <div
          className={`mobile-fixed-actions${
            actionCount === 1 ? " is-single" : ""
          }`}
        >
          {canDelete && (
            <button
              type="button"
              className="ghost"
              disabled={actionBusy}
              onClick={remove}
            >
              <DeleteOutlined /> 删除
            </button>
          )}
          {canWithdraw && (
            <button
              type="button"
              className="ghost"
              disabled={actionBusy}
              onClick={withdraw}
            >
              <RollbackOutlined /> 撤回审批
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              className="primary"
              onClick={() =>
                navigate(
                  `/approvals/new?catalog=${request.catalog_id}&draft=${request.id}`,
                )
              }
            >
              <EditOutlined />{" "}
              {isCanceled || isRejected ? "重新编辑提交" : "编辑草稿"}
            </button>
          )}
          {canReview && (
            <>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setComment("");
                  setDecision("reject");
                }}
              >
                <CloseCircleOutlined /> 驳回
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  setComment("");
                  setDecision("approve");
                }}
              >
                <CheckCircleOutlined /> 通过
              </button>
            </>
          )}
        </div>
      )}

      <Modal
        open={!!decision}
        title={decision === "approve" ? "通过审批？" : "驳回审批？"}
        okText={decision === "approve" ? "确认通过" : "确认驳回"}
        cancelText="取消"
        confirmLoading={submitting}
        okButtonProps={{ danger: decision === "reject" }}
        onOk={() => void submitReview()}
        onCancel={() => {
          if (submitting) return;
          setDecision(null);
          setComment("");
        }}
        width={340}
        centered
      >
        <div className="mobile-review-modal">
          <div className={`mobile-review-choice ${decision || "approve"}`}>
            {decision === "reject" ? (
              <>
                <CloseCircleOutlined />
                <span>驳回后发起人需修改后重新提交</span>
              </>
            ) : (
              <>
                <CheckCircleOutlined />
                <span>审批通过后将进入下一节点或完成审批</span>
              </>
            )}
          </div>
          <Input.TextArea
            rows={4}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder={
              decision === "reject"
                ? "请填写驳回原因（必填）"
                : "审批意见（选填）"
            }
            maxLength={2000}
            showCount
          />
        </div>
      </Modal>
    </div>
  );
}
