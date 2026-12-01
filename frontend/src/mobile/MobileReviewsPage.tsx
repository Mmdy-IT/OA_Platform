import { FileTextOutlined, RightOutlined } from "@ant-design/icons";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import type { ContractSummary } from "../types";
import { compactDate } from "./contractUtils";

export function MobileReviewsPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<ContractSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api
      .contracts({ scope: "all", status: "pending" })
      .then((result) => {
        if (active) setItems(result.items);
      })
      .catch((caught) => {
        if (active) setError(caught instanceof ApiError ? caught.message : "审核队列加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="mobile-page-body">
      <section className="mobile-review-summary">
        <div>
          <span>REVIEW QUEUE</span>
          <strong>{loading ? "…" : items.length}</strong>
          <small>份合同等待审核</small>
        </div>
        <AuditMark />
      </section>

      {error && <div className="mobile-empty-note">{error}</div>}

      <div className="mobile-section-head mobile-list-head">
        <div><span>PENDING</span><h3>待我审核</h3></div>
        <button type="button">按提交时间 <RightOutlined /></button>
      </div>

      <div className="mobile-contract-list">
        {items.map((contract) => (
          <button
            type="button"
            className="mobile-contract-card"
            key={contract.id}
            onClick={() => navigate(`/contracts/${contract.id}`)}
          >
            <div className="mobile-contract-top">
              <span className="mobile-contract-category">{contract.template_name}</span>
              <span className="mobile-status mobile-status-pending">待审核</span>
            </div>
            <h4>{contract.title}</h4>
            <p>{contract.contract_no || "配套通用合同"} · {contract.creator_name}</p>
            <div className="mobile-contract-meta">
              <span>提交于 {compactDate(contract.submitted_at)}</span>
              <span className="mobile-card-link">去审核 <RightOutlined /></span>
            </div>
          </button>
        ))}
        {!loading && items.length === 0 && <div className="mobile-empty-note">暂无待审核合同</div>}
      </div>
    </div>
  );
}

function AuditMark() {
  return <span className="mobile-review-mark"><FileTextOutlined /></span>;
}
