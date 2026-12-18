import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  DownloadOutlined,
  SendOutlined,
  SyncOutlined,
} from "@ant-design/icons";
import { Input, Modal, message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { hasPermission, useAuth } from "../auth";
import {
  contractInlineImageUrl,
  htmlToPlainText,
  renderPlaceholderHtml,
} from "../richtext";
import type { Contract, ContractTableImage } from "../types";
import { compactDate, STATUS_LABEL, statusTone } from "./contractUtils";

const SCM_SYNC_LABEL: Record<string, string> = {
  not_queued: "尚未同步",
  pending: "等待同步",
  processing: "同步中",
  retry_wait: "等待重试",
  succeeded: "已同步",
  failed: "同步失败",
  blocked: "同步阻塞",
  canceled: "已取消",
};

export function MobileContractDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const detailFrom = (location.state as { from?: string } | null)?.from;
  const reviewReturnPath =
    detailFrom === "data"
      ? "/approvals/data"
      : detailFrom === "center"
        ? "/approvals/center"
        : "/contracts";
  const [contract, setContract] = useState<Contract | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => {
    if (!id) return;
    setLoading(true);
    api
      .contract(id)
      .then((result) => {
        setContract(result);
        setError("");
      })
      .catch((caught) => {
        setError(caught instanceof ApiError ? caught.message : "合同加载失败");
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    const syncStatus = contract?.scm_sync?.status;
    if (
      !id ||
      !syncStatus ||
      !["pending", "processing", "retry_wait"].includes(syncStatus)
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void api
        .contract(id)
        .then((result) => setContract(result))
        .catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [id, contract?.scm_sync?.status]);

  const isReviewer = hasPermission(user, "reviews");
  const myPendingApprovalTask = contract?.approval?.tasks.find(
    (task) =>
      task.approver_id === user?.id &&
      task.status === "pending" &&
      task.is_active &&
      task.node_key === contract.approval?.current_node_key,
  );
  const canReviewThis =
    !!contract &&
    contract.status === "pending" &&
    (contract.approval
      ? !!myPendingApprovalTask
      : isReviewer && contract.creator_id !== user?.id);
  const canSubmit =
    !!contract &&
    hasPermission(user, "contracts") &&
    contract.creator_id === user?.id &&
    (contract.status === "draft" || contract.status === "rejected");
  const canDownload = contract?.status === "approved";

  const excerpt = useMemo(() => {
    const filled = renderPlaceholderHtml(
      contract?.template_content || "",
      contract?.field_values || {},
      contract?.fields_schema || [],
      false,
    );
    const text = htmlToPlainText(filled).replace(/\s+/g, " ").trim();
    return text.length > 240 ? `${text.slice(0, 240)}…` : text;
  }, [contract?.template_content, contract?.field_values, contract?.fields_schema]);

  const events = useMemo(
    () => [...(contract?.events || [])].slice(-4).reverse(),
    [contract?.events],
  );

  const inlineImages = useMemo(() => {
    const found: ContractTableImage[] = [];
    const seen = new Set<string>();
    for (const rows of Object.values(contract?.table_adjustments || {})) {
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (!row || typeof row !== "object" || !("images" in row) || !row.images) {
          continue;
        }
        for (const items of Object.values(row.images)) {
          if (!Array.isArray(items)) continue;
          for (const image of items) {
            if (
              !image ||
              seen.has(image.id) ||
              !/^[0-9a-f]{32}$/i.test(image.id)
            ) {
              continue;
            }
            seen.add(image.id);
            found.push(image);
          }
        }
      }
    }
    return found.slice(0, 30);
  }, [contract?.table_adjustments]);

  const openReview = (next: "approve" | "reject") => {
    setDecision(next);
    setComment("");
    setReviewOpen(true);
  };

  const submitReview = async () => {
    if (!contract) return;
    if (decision === "reject" && !comment.trim()) {
      message.warning("驳回时请填写审核意见");
      return;
    }
    setBusy(true);
    try {
      const updated = await api.reviewContract(contract.id, {
        decision,
        comment: comment.trim(),
      });
      setContract(updated);
      setReviewOpen(false);
      message.success(decision === "approve" ? "合同已审核通过" : "合同已驳回");
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "审核操作失败");
    } finally {
      setBusy(false);
    }
  };

  const submitContract = async () => {
    if (!contract) return;
    setBusy(true);
    try {
      const updated = await api.submitContract(contract.id);
      setContract(updated);
      message.success("合同已提交法务审核");
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "提交失败");
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (!contract) return;
    setBusy(true);
    try {
      await api.downloadContract(contract);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "下载失败");
    } finally {
      setBusy(false);
    }
  };

  const retryScmSync = async () => {
    if (!contract) return;
    setBusy(true);
    try {
      await api.syncContractToScm(contract.id);
      const refreshed = await api.contract(contract.id);
      setContract(refreshed);
      message.success("合同已同步至供应链平台");
    } catch (caught) {
      const refreshed = await api.contract(contract.id).catch(() => null);
      if (refreshed) setContract(refreshed);
      message.error(caught instanceof ApiError ? caught.message : "合同同步失败");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="mobile-empty-note">正在载入合同…</div>;
  }

  if (error || !contract) {
    return <div className="mobile-empty-note">{error || "合同不存在"}</div>;
  }

  return (
    <div className="mobile-page-body mobile-detail-content">
      <section className="mobile-detail-hero">
        <div className="mobile-detail-status">
          {contract.status === "approved" ? <CheckCircleOutlined /> : <SendOutlined />}
          {STATUS_LABEL[contract.status]}
        </div>
        <h2>{contract.title}</h2>
        <p>{contract.contract_no || "配套通用合同"} · {contract.template_name}</p>
        <div className="mobile-detail-tags">
          <span>{contract.template_category || "合同"}</span>
          <span>{contract.template_version}</span>
          <span>发起人 {contract.creator_name}</span>
        </div>
      </section>

      {contract.status === "rejected" && contract.review_comment && (
        <div className="mobile-review-comment">
          <strong>驳回原因</strong>
          <span>{contract.review_comment}</span>
        </div>
      )}

      <section className="mobile-detail-card">
        <div className="mobile-card-title"><span>CONTRACT INFO</span><h3>合同信息</h3></div>
        <div className="mobile-info-grid">
          <div><span>合同编号</span><strong>{contract.contract_no || "随主合同编号"}</strong></div>
          <div><span>合同分类</span><strong>{contract.template_category || "—"}</strong></div>
          <div><span>合同模板</span><strong>{contract.template_name}</strong></div>
          <div><span>模板版本</span><strong>{contract.template_version}</strong></div>
          <div><span>发起人</span><strong>{contract.creator_name}</strong></div>
          <div><span>审核人</span><strong>{contract.reviewer_name || "待分配"}</strong></div>
          <div><span>提交时间</span><strong>{compactDate(contract.submitted_at)}</strong></div>
          <div><span>审核时间</span><strong>{compactDate(contract.reviewed_at)}</strong></div>
        </div>
      </section>

      {contract.status === "approved" &&
        contract.scm_sync &&
        contract.scm_sync.status !== "not_required" && (
          <section
            className={`mobile-detail-card mobile-scm-sync sync-${contract.scm_sync.status}`}
          >
            <div className="mobile-scm-sync-head">
              <div className="mobile-card-title">
                <span>SCM SYNC</span>
                <h3>供应链同步</h3>
              </div>
              <span className="mobile-scm-sync-status">
                {SCM_SYNC_LABEL[contract.scm_sync.status] || contract.scm_sync.status}
              </span>
            </div>
            <div className="mobile-scm-sync-meta">
              <span>
                尝试 {contract.scm_sync.attempt_count}/{contract.scm_sync.max_attempts}
              </span>
              {contract.scm_sync.scm_contract_id && (
                <span>SCM 合同 ID {contract.scm_sync.scm_contract_id}</span>
              )}
              {contract.scm_sync.next_retry_at && (
                <span>重试 {compactDate(contract.scm_sync.next_retry_at)}</span>
              )}
            </div>
            {contract.scm_sync.last_error_message && (
              <p className="mobile-scm-sync-error">
                {contract.scm_sync.last_error_message}
              </p>
            )}
            {contract.scm_sync.can_retry && (
              <button
                type="button"
                className="mobile-scm-sync-retry"
                onClick={retryScmSync}
                disabled={busy}
              >
                <SyncOutlined /> 重新同步
              </button>
            )}
          </section>
        )}

      <section className="mobile-detail-card">
        <div className="mobile-card-title"><span>DOCUMENT</span><h3>合同正文</h3></div>
        <div className="mobile-paper-snippet">
          <strong>{contract.title}</strong>
          <p>{excerpt || "暂无正文内容"}</p>
        </div>
        {inlineImages.length > 0 && (
          <div className="mobile-paper-images">
            {inlineImages.map((image) => (
              <img
                key={image.id}
                src={contractInlineImageUrl(contract.id, image.id)}
                alt={image.name || "合同图片"}
                loading="lazy"
              />
            ))}
          </div>
        )}
      </section>

      <section className="mobile-detail-card">
        <div className="mobile-card-title"><span>PROCESS</span><h3>流转记录</h3></div>
        <div className="mobile-timeline">
          {events.map((event) => (
            <div key={event.id} className={event.to_status === contract.status ? "active" : ""}>
              <span />
              <div>
                <strong>{event.comment || event.action}</strong>
                <small>{event.actor_name} · {compactDate(event.created_at)}</small>
              </div>
            </div>
          ))}
          {!events.length && <div className="mobile-empty-note">暂无流转记录</div>}
        </div>
      </section>

      {(canReviewThis || canSubmit || canDownload) && (
        <div className="mobile-fixed-actions">
          {canReviewThis && (
            <>
              <button type="button" className="ghost" onClick={() => openReview("reject")}>驳回修改</button>
              <button type="button" className="primary" onClick={() => openReview("approve")}>
                <CheckCircleOutlined /> 审核通过
              </button>
            </>
          )}
          {!canReviewThis && canSubmit && (
            <button type="button" className="primary mobile-full-action" onClick={submitContract} disabled={busy}>
              <SendOutlined /> 提交法务审核
            </button>
          )}
          {!canReviewThis && !canSubmit && canDownload && (
            <button type="button" className="primary mobile-full-action" onClick={download} disabled={busy}>
              <DownloadOutlined /> 下载正式 PDF
            </button>
          )}
        </div>
      )}

      <Modal
        open={reviewOpen}
        title={decision === "approve" ? "审核通过" : "驳回修改"}
        okText={decision === "approve" ? "确认通过" : "确认驳回"}
        cancelText="取消"
        confirmLoading={busy}
        okButtonProps={{ danger: decision === "reject" }}
        onOk={submitReview}
        onCancel={() => setReviewOpen(false)}
        width={340}
        centered
      >
        <div className="mobile-review-modal">
          <div className={`mobile-review-choice ${decision}`}>
            {decision === "approve" ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
            <span>{decision === "approve" ? "合同内容无误，确认通过" : "退回业务人员修改"}</span>
          </div>
          <Input.TextArea
            rows={4}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder={decision === "approve" ? "审核意见（选填）" : "请填写驳回原因（必填）"}
            maxLength={2000}
            showCount
          />
        </div>
      </Modal>
    </div>
  );
}
