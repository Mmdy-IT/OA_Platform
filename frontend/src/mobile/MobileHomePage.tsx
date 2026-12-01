import {
  AuditOutlined,
  CheckCircleOutlined,
  FileTextOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  ShoppingCartOutlined,
  UserOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { hasPermission, useAuth } from "../auth";
import type { DashboardData } from "../types";
import { compactDate, STATUS_LABEL, statusTone } from "./contractUtils";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return "夜深了";
  if (hour < 12) return "上午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

export function MobileHomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .dashboard()
      .then((result) => {
        if (active) setData(result);
      })
      .catch((caught) => {
        if (active) setError(caught instanceof ApiError ? caught.message : "工作台加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const displayName = user?.display_name?.split("·")[0]?.trim() || user?.username || "OA 用户";
  const pending = data?.pending_contracts ?? [];
  const recent = data?.recent_contracts ?? [];
  const canReview = hasPermission(user, "reviews");

  return (
    <div className="mobile-page-body">
      <section className="mobile-greeting">
        <div>
          <span>{greeting()}，{displayName}</span>
          <h2>{loading ? "正在载入…" : `今天有 ${pending.length} 项待办`}</h2>
          <p>{dayjs().format("M月D日 dddd")} · 合同与采购流程都在这儿</p>
        </div>
        <div className="mobile-greeting-badge">
          <strong>{pending.length}</strong>
          <span>待处理</span>
        </div>
      </section>

      {error && <div className="mobile-empty-note">{error}</div>}

      <section className="mobile-stat-strip">
        <div><strong>{data?.stats.pending ?? "—"}</strong><span>合同待审</span></div>
        <div><strong>{data?.stats.draft ?? "—"}</strong><span>草稿</span></div>
        <div><strong>{data?.stats.approved ?? "—"}</strong><span>已通过</span></div>
      </section>

      <section className="mobile-quick-grid">
        <button type="button" onClick={() => navigate("/contracts")}>
          <span className="mobile-quick-icon sage"><FileTextOutlined /></span>
          <strong>合同列表</strong>
          <small>查看与审批</small>
        </button>
        <button type="button" onClick={() => navigate("/procurement")}>
          <span className="mobile-quick-icon sand"><ShoppingCartOutlined /></span>
          <strong>采购管理</strong>
          <small>申请与订单</small>
        </button>
        <button type="button" onClick={() => navigate(canReview ? "/reviews" : "/permission-requests")}>
          <span className="mobile-quick-icon mint">
            {canReview ? <AuditOutlined /> : <SafetyCertificateOutlined />}
          </span>
          <strong>{canReview ? "审核工作台" : "权限申请"}</strong>
          <small>{canReview ? "待我审批" : "申请模块权限"}</small>
        </button>
        <button type="button" onClick={() => navigate("/my")}>
          <span className="mobile-quick-icon clay"><UserOutlined /></span>
          <strong>我的</strong>
          <small>账号与设置</small>
        </button>
      </section>

      <section className="mobile-section">
        <div className="mobile-section-head">
          <div><span>TO-DO</span><h3>我的待办</h3></div>
          <button type="button" onClick={() => navigate(canReview ? "/reviews" : "/contracts")}>
            全部 <RightOutlined />
          </button>
        </div>
        <div className="mobile-todo-list">
          {pending.slice(0, 3).map((contract) => (
            <button
              type="button"
              className="mobile-todo-card"
              key={contract.id}
              onClick={() => navigate(`/contracts/${contract.id}`)}
            >
              <span className="mobile-todo-icon"><FileTextOutlined /></span>
              <div>
                <strong>{contract.title}</strong>
                <small>{contract.contract_no || "配套通用合同"} · {compactDate(contract.updated_at)}</small>
              </div>
              <div className="mobile-todo-right">
                <span className={`mobile-status mobile-status-${statusTone(contract.status)}`}>
                  {STATUS_LABEL[contract.status]}
                </span>
                <RightOutlined />
              </div>
            </button>
          ))}
          {!loading && pending.length === 0 && (
            <div className="mobile-empty-note"><CheckCircleOutlined /> 暂无待办</div>
          )}
        </div>
      </section>

      <section className="mobile-section">
        <div className="mobile-section-head">
          <div><span>RECENT</span><h3>最近合同</h3></div>
          <button type="button" onClick={() => navigate("/contracts")}>查看全部 <RightOutlined /></button>
        </div>
        <div className="mobile-contract-mini-list">
          {recent.slice(0, 3).map((contract) => (
            <button type="button" key={contract.id} onClick={() => navigate(`/contracts/${contract.id}`)}>
              <div>
                <strong>{contract.title}</strong>
                <small>{contract.template_name} · {compactDate(contract.updated_at)}</small>
              </div>
              <span className={`mobile-status mobile-status-${statusTone(contract.status)}`}>
                {STATUS_LABEL[contract.status]}
              </span>
            </button>
          ))}
          {!loading && recent.length === 0 && <div className="mobile-empty-note">暂无合同</div>}
        </div>
      </section>
    </div>
  );
}
