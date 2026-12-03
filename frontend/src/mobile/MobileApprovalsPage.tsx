import {
  ApartmentOutlined,
  AuditOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  FileTextOutlined,
  RightOutlined,
} from "@ant-design/icons";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { hasPermission, useAuth } from "../auth";
import type { ContractSummary } from "../types";
import { compactDate } from "./contractUtils";

export function MobileApprovalsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canReview = hasPermission(user, "reviews");
  const [myPending, setMyPending] = useState<ContractSummary[]>([]);
  const [allPending, setAllPending] = useState<ContractSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      api.contracts({ status: "pending" }),
      canReview
        ? api.contracts({ scope: "all", status: "pending" })
        : Promise.resolve({ items: [], total: 0 }),
    ])
      .then(([mine, all]) => {
        if (!active) return;
        setMyPending(mine.items);
        setAllPending(all.items);
      })
      .catch((caught) => {
        if (active) setError(caught instanceof ApiError ? caught.message : "审批数据加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canReview]);

  const primaryList = canReview ? allPending : myPending;

  return (
    <div className="mobile-page-body">
      <section className="mobile-approval-hero">
        <div>
          <span>APPROVAL CENTER</span>
          <strong>{loading ? "…" : primaryList.length}</strong>
          <small>{canReview ? "项待我审批" : "份合同审批中"}</small>
        </div>
        <span className="mobile-approval-mark"><AuditOutlined /></span>
      </section>

      {error && <div className="mobile-empty-note">{error}</div>}

      <div className="mobile-approval-kpis">
        <div><ClockCircleOutlined /><strong>{myPending.length}</strong><span>我发起的待审批</span></div>
        <div><CheckCircleOutlined /><strong>{canReview ? allPending.length : "—"}</strong><span>待我审批</span></div>
        <div><ApartmentOutlined /><strong>—</strong><span>审批流程</span></div>
      </div>

      <div className="mobile-approval-actions">
        {canReview && (
          <button type="button" onClick={() => navigate("/reviews")}>
            <AuditOutlined /><span>审核工作台</span><RightOutlined />
          </button>
        )}
        <button type="button" onClick={() => navigate("/contracts?status=pending")}>
          <FileTextOutlined /><span>审批中合同</span><RightOutlined />
        </button>
      </div>

      <div className="mobile-section-head mobile-list-head">
        <div><span>PENDING APPROVALS</span><h3>{canReview ? "待我审批" : "我发起的待审批"}</h3></div>
        <span className="mobile-muted-count">{loading ? "加载中…" : `${primaryList.length} 项`}</span>
      </div>

      <div className="mobile-approval-list">
        {primaryList.map((contract) => (
          <button
            type="button"
            className="mobile-approval-card"
            key={contract.id}
            onClick={() => navigate(`/contracts/${contract.id}`)}
          >
            <div className="mobile-approval-card-head">
              <span>{contract.contract_no || "配套通用合同"}</span>
              <span className="mobile-status mobile-status-pending">待审批</span>
            </div>
            <strong>{contract.title}</strong>
            <small>{contract.creator_name} · {compactDate(contract.submitted_at)}</small>
            <div className="mobile-approval-card-foot">
              <span>{contract.template_name}</span>
              <span>去处理 <RightOutlined /></span>
            </div>
          </button>
        ))}
        {!loading && primaryList.length === 0 && (
          <div className="mobile-empty-note"><CheckCircleOutlined /> 暂无待审批事项</div>
        )}
      </div>
    </div>
  );
}
