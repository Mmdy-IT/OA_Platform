import { DesktopOutlined, RightOutlined, SearchOutlined } from "@ant-design/icons";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import type { ContractStatus, ContractSummary } from "../types";
import { compactDate, STATUS_LABEL, statusTone } from "./contractUtils";

const FILTERS: { key: "" | ContractStatus; label: string }[] = [
  { key: "", label: "全部" },
  { key: "pending", label: "待审核" },
  { key: "draft", label: "草稿" },
  { key: "approved", label: "已通过" },
  { key: "rejected", label: "已驳回" },
];

export function MobileContractsPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<ContractSummary[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"" | ContractStatus>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .contracts({ q: query.trim() || undefined, status: status || undefined })
      .then((result) => {
        if (active) {
          setItems(result.items);
          setError("");
        }
      })
      .catch((caught) => {
        if (active) setError(caught instanceof ApiError ? caught.message : "合同列表加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query, status]);

  const countText = useMemo(
    () => (loading ? "加载中…" : `共 ${items.length} 份合同`),
    [items.length, loading],
  );

  return (
    <div className="mobile-page-body">
      <div className="mobile-search">
        <SearchOutlined />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索合同名称或编号"
        />
      </div>

      <div className="mobile-filter-row">
        {FILTERS.map((filter) => (
          <button
            type="button"
            key={filter.key || "all"}
            className={status === filter.key ? "active" : ""}
            onClick={() => setStatus(filter.key)}
          >
            {filter.label}
          </button>
        ))}
      </div>

      <div className="mobile-desktop-hint">
        <DesktopOutlined />
        <span>新建合同请使用桌面端</span>
      </div>

      <div className="mobile-section-head mobile-list-head">
        <div><span>CONTRACTS</span><h3>合同列表</h3></div>
        <span className="mobile-muted-count">{countText}</span>
      </div>

      {error && <div className="mobile-empty-note">{error}</div>}

      <div className="mobile-contract-list">
        {items.map((contract) => (
          <button
            type="button"
            className="mobile-contract-card"
            key={contract.id}
            onClick={() => navigate(`/contracts/${contract.id}`)}
          >
            <div className="mobile-contract-top">
              <span className="mobile-contract-category">{contract.template_category || contract.template_name}</span>
              <span className={`mobile-status mobile-status-${statusTone(contract.status)}`}>
                {STATUS_LABEL[contract.status]}
              </span>
            </div>
            <h4>{contract.title}</h4>
            <p>{contract.template_name} · {contract.template_version}</p>
            <div className="mobile-contract-meta">
              <span>{contract.contract_no || "配套通用合同"}</span>
              <span>{contract.creator_name}</span>
            </div>
            <div className="mobile-contract-foot">
              <span>更新于 {compactDate(contract.updated_at)}</span>
              <span className="mobile-card-link">查看 <RightOutlined /></span>
            </div>
          </button>
        ))}
        {!loading && items.length === 0 && <div className="mobile-empty-note">没有匹配的合同</div>}
      </div>
    </div>
  );
}
