import { AuditOutlined, RightOutlined } from "@ant-design/icons";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { hasPermission, useAuth } from "../auth";
import type { ContractSummary } from "../types";
import { compactDate, statusLabel, statusTone } from "./contractUtils";

type TabKey = "todo" | "done" | "cc" | "mine" | "other";

const TABS: { key: TabKey; label: string }[] = [
  { key: "todo", label: "待办" },
  { key: "done", label: "已办" },
  { key: "cc", label: "抄送" },
  { key: "mine", label: "已发起" },
  { key: "other", label: "其他" },
];

export function MobileApprovalCenterPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const canReview = hasPermission(user, "reviews");
  const [todo, setTodo] = useState<ContractSummary[]>([]);
  const [done, setDone] = useState<ContractSummary[]>([]);
  const [cc, setCc] = useState<ContractSummary[]>([]);
  const [mine, setMine] = useState<ContractSummary[]>([]);
  const [other, setOther] = useState<ContractSummary[]>([]);
  const [tab, setTab] = useState<TabKey>("todo");

  useEffect(() => {
    const next = (location.state as { tab?: TabKey } | null)?.tab;
    if (next && TABS.some((item) => item.key === next)) setTab(next);
  }, [location.state]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      api.contracts({ status: "pending" }),
      api.contracts(),
      api.contracts({ scope: "cc" }),
      canReview
        ? api.contracts({ scope: "all", status: "pending" })
        : Promise.resolve({ items: [], total: 0 }),
      canReview
        ? api.contracts({ scope: "all", status: "approved" })
        : Promise.resolve({ items: [], total: 0 }),
      canReview
        ? api.contracts({ scope: "all", status: "rejected" })
        : Promise.resolve({ items: [], total: 0 }),
      canReview
        ? api.contracts({ scope: "all" })
        : Promise.resolve({ items: [], total: 0 }),
      api.genericApprovalCenter(),
    ])
      .then(([
        pendingMine,
        myAll,
        ccItems,
        pendingAll,
        approvedAll,
        rejectedAll,
        all,
        generic,
      ]) => {
        if (!active) return;
        setTodo([
          ...(canReview ? pendingAll.items : pendingMine.items),
          ...generic.todo,
        ]);
        setMine([...myAll.items, ...generic.mine]);
        setCc([...ccItems.items, ...generic.cc]);
        setDone(
          [
            ...[...approvedAll.items, ...rejectedAll.items].filter(
              (item) => item.reviewer_id === user?.id,
            ),
            ...generic.done,
          ],
        );
        setOther([
          ...(canReview ? all.items : myAll.items),
          ...generic.other,
        ]);
      })
      .catch((caught) => {
        if (active) {
          setError(
            caught instanceof ApiError ? caught.message : "审批中心加载失败",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canReview, user?.id]);

  const lists: Record<TabKey, ContractSummary[]> = {
    todo,
    done,
    cc,
    mine,
    other,
  };
  const counts = useMemo(
    () => ({
      todo: todo.length,
      done: done.length,
      cc: cc.length,
      mine: mine.length,
      other: other.length,
    }),
    [cc, done, mine, other, todo],
  );
  const current = lists[tab];

  return (
    <div className="mobile-page-body">
      <section className="mobile-review-summary">
        <div>
          <span>APPROVAL CENTER</span>
          <strong>{loading ? "…" : counts.todo}</strong>
          <small>{canReview ? "项待我审批" : "项待处理"}</small>
        </div>
        <span className="mobile-review-mark">
          <AuditOutlined />
        </span>
      </section>

      {error && <div className="mobile-empty-note">{error}</div>}

      <div className="mobile-filter-row">
        {TABS.map((item) => (
          <button
            type="button"
            key={item.key}
            className={tab === item.key ? "active" : ""}
            onClick={() => setTab(item.key)}
          >
            {item.label} {counts[item.key]}
          </button>
        ))}
      </div>

      <div className="mobile-section-head mobile-list-head">
        <div>
          <span>MY APPROVALS</span>
          <h3>{TABS.find((item) => item.key === tab)?.label}</h3>
        </div>
        <span className="mobile-muted-count">
          {loading ? "加载中…" : `${current.length} 项`}
        </span>
      </div>

      <div className="mobile-contract-list">
          {current.map((contract) => (
            <button
              type="button"
              className="mobile-contract-card"
              key={`${contract.source || "contract"}:${contract.id}`}
              onClick={() =>
                navigate(
                  contract.source === "generic"
                    ? `/approval-requests/${contract.id}`
                    : `/contracts/${contract.id}`,
                  { state: { from: "center" } },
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
                <span>
                  {compactDate(contract.submitted_at || contract.updated_at)}
                </span>
                <span className="mobile-card-link">
                  {tab === "todo" ? "去处理" : "查看"} <RightOutlined />
                </span>
              </div>
            </button>
          ))}
          {!loading && current.length === 0 && (
            <div className="mobile-empty-note">
              {tab === "cc" ? "暂无抄送审批" : "暂无审批事项"}
            </div>
          )}
      </div>
    </div>
  );
}
