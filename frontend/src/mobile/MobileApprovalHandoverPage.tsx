import { ArrowRightOutlined, SwapOutlined } from "@ant-design/icons";
import { Button, Checkbox, Input, Modal, Select, message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import type {
  ApprovalFlowUser,
  ApprovalHandoverHistory,
  ApprovalHandoverSummary,
} from "../types";
import { compactDate } from "./contractUtils";

const SCOPE_LABELS: Record<string, string> = {
  pending: "待处理审批",
  started: "进行中审批",
  identity: "审批身份",
  cc: "抄送人",
};

export function MobileApprovalHandoverPage() {
  const [tab, setTab] = useState<"handover" | "history">("handover");
  const [users, setUsers] = useState<ApprovalFlowUser[]>([]);
  const [sourceId, setSourceId] = useState<number | null>(null);
  const [summary, setSummary] = useState<ApprovalHandoverSummary[]>([]);
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [scopes, setScopes] = useState<
    ("pending" | "started" | "identity" | "cc")[]
  >(["pending", "started", "identity"]);
  const [handoverNames, setHandoverNames] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<ApprovalHandoverHistory[]>([]);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([api.approvalHandoverUsers(), api.approvalHandoverHistory()])
      .then(([userResult, historyResult]) => {
        if (!active) return;
        setUsers(userResult.items);
        setHistory(historyResult.items);
      })
      .catch((caught) => {
        if (active) {
          message.error(
            caught instanceof ApiError ? caught.message : "审批交接加载失败",
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const userById = useMemo(
    () => new Map(users.map((user) => [user.id, user])),
    [users],
  );

  const querySummary = async () => {
    if (!sourceId) {
      message.warning("请选择被交接人");
      return;
    }
    setLoading(true);
    try {
      const result = await api.approvalHandoverSummary(sourceId);
      setSummary(result.items);
      setSelectedNames([]);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "查询失败");
    } finally {
      setLoading(false);
    }
  };

  const openHandover = (names: string[]) => {
    if (!names.length) {
      message.warning("请选择需要交接的审批");
      return;
    }
    setHandoverNames(names);
    setTargetId(null);
    setScopes(["pending", "started", "identity"]);
    setHandoverOpen(true);
  };

  const submitHandover = async () => {
    if (!sourceId || !targetId || !handoverNames.length) return;
    if (!scopes.length) {
      message.warning("请至少选择一种交接内容");
      return;
    }
    setSaving(true);
    try {
      const source = userById.get(sourceId);
      const target = userById.get(targetId);
      await api.createApprovalHandover({
        source_user_id: sourceId,
        source_user_name: source?.display_name || "",
        target_user_id: targetId,
        target_user_name: target?.display_name || "",
        approval_names: handoverNames,
        scopes,
      });
      message.success("审批交接已完成");
      setHandoverOpen(false);
      setSelectedNames([]);
      await querySummary();
      setHistory((await api.approvalHandoverHistory()).items);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "交接失败");
    } finally {
      setSaving(false);
    }
  };

  const filteredHistory = history.filter((item) => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return true;
    return [
      item.source_user_name,
      item.target_user_name,
      item.operator_name,
      item.approval_names.join(" "),
    ]
      .join(" ")
      .toLowerCase()
      .includes(keyword);
  });

  return (
    <div className="mobile-page-body">
      <section className="mobile-permission-hero">
        <div>
          <span>APPROVAL HANDOVER</span>
          <strong>{tab === "handover" ? summary.length : history.length}</strong>
          <small>{tab === "handover" ? "项可交接审批" : "条交接记录"}</small>
        </div>
        <SwapOutlined />
      </section>

      <div className="mobile-filter-row">
        <button
          type="button"
          className={tab === "handover" ? "active" : ""}
          onClick={() => setTab("handover")}
        >
          审批交接
        </button>
        <button
          type="button"
          className={tab === "history" ? "active" : ""}
          onClick={() => setTab("history")}
        >
          交接记录
        </button>
      </div>

      {tab === "handover" ? (
        <>
          <div className="mobile-permission-form">
            <label className="mobile-permission-reason">
              <span>被交接人</span>
              <Select
                showSearch
                optionFilterProp="label"
                value={sourceId || undefined}
                onChange={(value) => {
                  setSourceId(value);
                  setSummary([]);
                }}
                options={users.map((user) => ({
                  value: user.id,
                  label: `${user.display_name} · ${user.department}`,
                }))}
                placeholder="输入姓名查询"
              />
            </label>
            <div className="mobile-handover-actions">
              <Button onClick={() => void querySummary()} loading={loading}>
                查询
              </Button>
              <Button
                type="primary"
                icon={<SwapOutlined />}
                disabled={!selectedNames.length}
                onClick={() => openHandover(selectedNames)}
              >
                批量交接
              </Button>
            </div>
          </div>

          <div className="mobile-permission-list">
            {summary.map((item) => {
              const checked = selectedNames.includes(item.name);
              return (
                <article className="mobile-permission-card" key={item.name}>
                  <div className="mobile-permission-card-head">
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        待处理 {item.pending_count} · 进行中{" "}
                        {item.started_count} · 身份 {item.identity_count}
                      </small>
                    </div>
                    <Checkbox
                      checked={checked}
                      onChange={() =>
                        setSelectedNames((current) =>
                          checked
                            ? current.filter((name) => name !== item.name)
                            : [...current, item.name],
                        )
                      }
                    />
                  </div>
                  <div className="mobile-permission-actions">
                    <button
                      type="button"
                      onClick={() => openHandover([item.name])}
                    >
                      <SwapOutlined /> 交接
                    </button>
                  </div>
                </article>
              );
            })}
            {!summary.length && (
              <div className="mobile-empty-note">
                请选择被交接人后查询
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="mobile-search">
            <Input.Search
              allowClear
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索审批、人员或操作人"
            />
          </div>
          <div className="mobile-permission-list">
            {filteredHistory.map((item) => (
              <article className="mobile-permission-card" key={item.id}>
                <div className="mobile-permission-card-head">
                  <div>
                    <strong>
                      {item.approval_names.slice(0, 2).join("、") ||
                        "审批交接"}
                    </strong>
                    <small>{compactDate(item.created_at)}</small>
                  </div>
                  <span className="mobile-status mobile-status-done">
                    交接完成
                  </span>
                </div>
                <p>
                  {item.source_user_name} → {item.target_user_name}
                </p>
                <div className="mobile-permission-tags">
                  {item.scopes.map((scope) => (
                    <span key={scope}>{SCOPE_LABELS[scope] || scope}</span>
                  ))}
                </div>
                <div className="mobile-permission-review">
                  操作人：{item.operator_name}
                </div>
              </article>
            ))}
            {!filteredHistory.length && (
              <div className="mobile-empty-note">暂无交接记录</div>
            )}
          </div>
        </>
      )}

      <Modal
        open={handoverOpen}
        title="确认交接"
        width={360}
        centered
        okText="确认交接"
        cancelText="取消"
        confirmLoading={saving}
        onOk={submitHandover}
        onCancel={() => setHandoverOpen(false)}
      >
        <div className="mobile-permission-form">
          <div className="mobile-handover-preview">
            <span>{userById.get(sourceId || 0)?.display_name || "被交接人"}</span>
            <ArrowRightOutlined />
            <span>{userById.get(targetId || 0)?.display_name || "交接人"}</span>
          </div>
          <label className="mobile-permission-reason">
            <span>交接人</span>
            <Select
              showSearch
              optionFilterProp="label"
              value={targetId || undefined}
              onChange={setTargetId}
              options={users
                .filter((user) => user.id !== sourceId)
                .map((user) => ({
                  value: user.id,
                  label: `${user.display_name} · ${user.department}`,
                }))}
            />
          </label>
          <div>
            <strong className="mobile-handover-scope-title">交接内容</strong>
            <Checkbox.Group
              value={scopes}
              onChange={(values) =>
                setScopes(
                  values as ("pending" | "started" | "identity" | "cc")[],
                )
              }
              options={[
                { label: "待处理的审批", value: "pending" },
                { label: "进行中的审批", value: "started" },
                { label: "审批身份", value: "identity" },
                { label: "抄送人", value: "cc" },
              ]}
            />
          </div>
          <p className="mobile-muted-count">
            审批：{handoverNames.join("、")}
          </p>
        </div>
      </Modal>
    </div>
  );
}
