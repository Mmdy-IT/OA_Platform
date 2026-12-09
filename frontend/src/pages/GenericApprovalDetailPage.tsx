import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  RollbackOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Input,
  Modal,
  Result,
  Skeleton,
  Tag,
  Timeline,
  message,
} from "antd";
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
import { PageHeader } from "../components/PageHeader";
import { hasRole } from "../roles";
import type { GenericApprovalRequest } from "../types";
import { formatDateTime } from "../utils";

const STATUS_LABEL = {
  draft: "草稿",
  pending: "审批中",
  approved: "已通过",
  rejected: "已驳回",
  canceled: "已撤销",
} as const;

export function GenericApprovalDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [request, setRequest] = useState<GenericApprovalRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [decision, setDecision] = useState<"approve" | "reject" | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const backPath =
    (location.state as { from?: string } | null)?.from === "data"
      ? "/approvals/data"
      : "/approvals/center";
  const backLabel =
    backPath === "/approvals/data" ? "返回数据管理" : "返回审批中心";

  const load = async () => {
    setLoading(true);
    try {
      setRequest(await api.genericApproval(id || ""));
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
      onOk: async () => {
        setActionBusy(true);
        try {
          await api.deleteGenericApproval(request.id);
          message.success("审批记录已删除");
          navigate(backPath);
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
    return (
      <div className="page-stack">
        <Skeleton active paragraph={{ rows: 8 }} />
      </div>
    );
  }
  if (error || !request) {
    return (
      <Result
        status="warning"
        title="无法打开审批"
        subTitle={error}
        extra={
          <Button onClick={() => navigate(backPath)}>{backLabel}</Button>
        }
      />
    );
  }

  const isDraft = request.status === "draft";
  const isCanceled = request.status === "canceled";
  const isRejected = request.status === "rejected";
  const isCreator = request.creator_id === user?.id;
  const canWithdraw =
    isCreator && request.status === "pending" && request.allow_withdraw;
  const canResubmit = isCreator && (isCanceled || isRejected);
  const canDelete =
    (isCreator || hasRole(user, "系统管理员")) &&
    (isDraft || isCanceled || isRejected);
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
    <div className="page-stack">
      <PageHeader
        eyebrow={`APPROVAL · ${request.request_no}`}
        title={request.approval_name}
        description={`${request.category} · ${request.creator_name} · ${request.creator_department || "未设置部门"}`}
        actions={
          <>
            {isDraft && (
              <Button
                type="primary"
                icon={<EditOutlined />}
                onClick={() =>
                  navigate(
                    `/approvals/new?catalog=${request.catalog_id}&draft=${request.id}`,
                  )
                }
              >
                编辑草稿
              </Button>
            )}
            {canResubmit && (
              <Button
                type="primary"
                icon={<EditOutlined />}
                onClick={() =>
                  navigate(
                    `/approvals/new?catalog=${request.catalog_id}&draft=${request.id}`,
                  )
                }
              >
                重新编辑提交
              </Button>
            )}
            {canWithdraw && (
              <Button
                icon={<RollbackOutlined />}
                loading={actionBusy}
                onClick={withdraw}
              >
                撤回审批
              </Button>
            )}
            {canDelete && (
              <Button
                danger
                icon={<DeleteOutlined />}
                loading={actionBusy}
                onClick={remove}
              >
                删除
              </Button>
            )}
            <Button
              icon={<ArrowLeftOutlined />}
              onClick={() => navigate(backPath)}
            >
              {backLabel}
            </Button>
          </>
        }
      />
      <div className="generic-approval-detail">
        <section className="panel generic-approval-detail-main">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">FORM DETAIL</span>
              <h3>审批表单</h3>
            </div>
            <Tag
              color={
                request.status === "approved"
                  ? "success"
                  : request.status === "rejected"
                    ? "error"
                    : request.status === "pending"
                      ? "processing"
                      : "default"
              }
              bordered={false}
            >
              {STATUS_LABEL[request.status]}
            </Tag>
          </div>
          <div className="generic-approval-detail-fields">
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
          </div>
          {canReview && (
            <div className="generic-approval-review-actions">
              <Button
                type="primary"
                icon={<CheckCircleOutlined />}
                onClick={() => {
                  setComment("");
                  setDecision("approve");
                }}
              >
                通过
              </Button>
              <Button
                danger
                icon={<CloseCircleOutlined />}
                onClick={() => {
                  setComment("");
                  setDecision("reject");
                }}
              >
                驳回
              </Button>
            </div>
          )}
        </section>

        <aside className="panel generic-approval-flow">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">APPROVAL FLOW</span>
              <h3>审批进度</h3>
            </div>
          </div>
          {isDraft ? (
            <div className="generic-approval-draft-note">
              <strong>草稿尚未提交</strong>
              <span>
                创建于 {formatDateTime(request.created_at)}，提交后才会进入审批流程。
              </span>
            </div>
          ) : (
            <>
              <div className="generic-approval-summary">
                <span>当前处理人</span>
                <strong>{request.current_handler || "—"}</strong>
                <span>提交时间</span>
                <strong>{formatDateTime(request.submitted_at)}</strong>
                <span>完成时间</span>
                <strong>
                  {request.finished_at
                    ? formatDateTime(request.finished_at)
                    : "—"}
                </strong>
              </div>
              <Timeline
                className="generic-approval-timeline"
                items={[
                  {
                    color: "green",
                    dot: <CheckCircleOutlined />,
                    children: (
                      <div>
                        <strong>发起审批</strong>
                        <span>
                          {request.creator_name} ·{" "}
                          {formatDateTime(request.submitted_at)}
                        </span>
                      </div>
                    ),
                  },
                  ...request.tasks.map((task) => ({
                    color:
                      task.status === "approved"
                        ? "green"
                        : task.status === "rejected"
                          ? "red"
                          : task.status === "pending"
                            ? "blue"
                            : "gray",
                    dot:
                      task.status === "pending" ? (
                        <ClockCircleOutlined />
                      ) : task.status === "rejected" ? (
                        <CloseCircleOutlined />
                      ) : (
                        <CheckCircleOutlined />
                      ),
                    children: (
                      <div>
                        <strong>{task.node_name}</strong>
                        <span>
                          {task.approver_name} ·{" "}
                          {task.status === "pending"
                            ? "处理中"
                            : task.status === "approved"
                              ? "已通过"
                              : task.status === "rejected"
                                ? "已驳回"
                                : "已跳过"}
                        </span>
                        {task.comment && <p>{task.comment}</p>}
                      </div>
                    ),
                  })),
                ]}
              />
              {request.cc.length > 0 && (
                <div className="generic-approval-cc">
                  <span>抄送</span>
                  <strong>
                    {request.cc.map((item) => item.user_name).join("、")}
                  </strong>
                </div>
              )}
            </>
          )}
        </aside>
      </div>

      <Modal
        open={!!decision}
        title={decision === "approve" ? "通过审批？" : "驳回审批？"}
        okText={decision === "approve" ? "确认通过" : "确认驳回"}
        cancelText="取消"
        okButtonProps={{ danger: decision === "reject" }}
        confirmLoading={submitting}
        onOk={() => void submitReview()}
        onCancel={() => {
          if (submitting) return;
          setDecision(null);
          setComment("");
        }}
      >
        <Alert
          type={decision === "reject" ? "warning" : "info"}
          showIcon
          message={
            decision === "reject"
              ? "驳回后发起人需修改后重新提交"
              : "审批通过后将进入下一节点或完成审批"
          }
        />
        <Input.TextArea
          rows={4}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder={
            decision === "reject"
              ? "请填写驳回原因"
              : "审批意见（选填）"
          }
          style={{ marginTop: 14 }}
        />
      </Modal>
    </div>
  );
}
