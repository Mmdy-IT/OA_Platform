import { RightOutlined, SearchOutlined } from "@ant-design/icons";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { hasRole } from "../roles";
import type { ContractStatus, ContractSummary } from "../types";
import { compactDate, statusLabel, statusTone } from "./contractUtils";

const FILTERS: { key: "" | ContractStatus; label: string }[] = [
  { key: "", label: "全部" },
  { key: "pending", label: "审批中" },
  { key: "draft", label: "草稿" },
  { key: "approved", label: "已通过" },
  { key: "rejected", label: "已驳回" },
  { key: "canceled", label: "已撤销" },
];

export function MobileApprovalDataPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canViewAll = hasRole(user, "系统管理员");
  const [items, setItems] = useState<ContractSummary[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"" | ContractStatus>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api.contracts({
        q: query.trim() || undefined,
        status: status || undefined,
        scope: canViewAll ? "all" : "mine",
      }),
      api.genericApprovals({
        q: query.trim() || undefined,
        status: status || undefined,
        scope: canViewAll ? "all" : "mine",
      }),
    ])
      .then(([contractResult, genericResult]) => {
        if (active) {
          setItems([...contractResult.items, ...genericResult.items]);
          setError("");
        }
      })
      .catch((caught) => {
        if (active) {
          setError(
            caught instanceof ApiError ? caught.message : "审批数据加载失败",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canViewAll, query, status]);

  const countText = useMemo(
    () => (loading ? "加载中…" : `共 ${items.length} 条记录`),
    [items.length, loading],
  );

  return (
    <div className="mobile-page-body">
      <div className="mobile-search">
        <SearchOutlined />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索审批名称或编号"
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

      <div className="mobile-section-head mobile-list-head">
        <div>
          <span>APPROVAL DATA</span>
          <h3>{canViewAll ? "全部审批" : "我的审批"}</h3>
        </div>
        <span className="mobile-muted-count">{countText}</span>
      </div>

      {error && <div className="mobile-empty-note">{error}</div>}

      <div className="mobile-contract-list">
        {items.map((contract) => (
          <button
            type="button"
            className="mobile-contract-card"
            key={`${contract.source || "contract"}:${contract.id}`}
            onClick={() =>
              navigate(
                contract.source === "generic"
                  ? `/approval-requests/${contract.id}`
                  : `/contracts/${contract.id}`,
                { state: { from: "data" } },
              )
            }
          >
            <div className="mobile-contract-top">
              <span className="mobile-contract-category">
                {contract.template_name}
              </span>
              <span
                className={`mobile-status mobile-status-${statusTone(contract.status)}`}
              >
                {statusLabel(contract.status)}
              </span>
            </div>
            <h4>{contract.title}</h4>
            <p>
              {contract.contract_no || "配套审批"} · {contract.creator_name}
            </p>
            <div className="mobile-contract-meta">
              <span>{compactDate(contract.submitted_at || contract.updated_at)}</span>
              <span className="mobile-card-link">
                查看 <RightOutlined />
              </span>
            </div>
          </button>
        ))}
        {!loading && items.length === 0 && (
          <div className="mobile-empty-note">没有匹配的审批记录</div>
        )}
      </div>
    </div>
  );
}
