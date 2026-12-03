import {
  ApartmentOutlined,
  AuditOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  FileTextOutlined,
  RightOutlined,
} from "@ant-design/icons";
import { Button, Skeleton, Tag } from "antd";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { hasPermission, useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import type { ApprovalFlowSummary, ContractSummary, DashboardData } from "../types";
import { formatDateTime } from "../utils";

export function ApprovalManagementPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [myPending, setMyPending] = useState<ContractSummary[]>([]);
  const [allPending, setAllPending] = useState<ContractSummary[]>([]);
  const [flows, setFlows] = useState<ApprovalFlowSummary[]>([]);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const canReview = hasPermission(user, "reviews");
  const canConfigFlows =
    hasPermission(user, "approval_flows") || hasPermission(user, "templates");

  useEffect(() => {
    let active = true;
    Promise.all([
      api.contracts({ status: "pending" }),
      canReview ? api.contracts({ scope: "all", status: "pending" }) : Promise.resolve({ items: [], total: 0 }),
      canConfigFlows ? api.approvalFlows() : Promise.resolve({ items: [] }),
      api.dashboard(),
    ])
      .then(([mine, all, flowResult, dashboardResult]) => {
        if (!active) return;
        setMyPending(mine.items);
        setAllPending(all.items);
        setFlows(flowResult.items);
        setDashboard(dashboardResult);
      })
      .catch((caught) => {
        if (active) setError(caught instanceof ApiError ? caught.message : "审批管理数据加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canReview, canConfigFlows]);

  const reviewList = canReview ? allPending : [];
  const activeFlows = flows.filter((flow) => flow.status === "active");

  return (
    <div className="page-stack approval-center-page">
      <PageHeader
        eyebrow="APPROVAL CENTER"
        title="审批管理"
        description="集中查看待办审批、我发起的审批和审批流程配置。合同、采购等业务审批都在这里统一进入。"
        actions={<Button onClick={() => navigate("/approvals")}>刷新概览</Button>}
      />

      {error && <div className="inline-error">{error}</div>}

      <div className="approval-center-kpis">
        <div className="approval-center-kpi">
          <span className="approval-center-icon"><AuditOutlined /></span>
          <div><span>{canReview ? "待我审批" : "当前待审批"}</span><strong>{canReview ? reviewList.length : myPending.length}</strong><small>项审批任务</small></div>
        </div>
        <div className="approval-center-kpi">
          <span className="approval-center-icon"><ClockCircleOutlined /></span>
          <div><span>我发起的待审批</span><strong>{myPending.length}</strong><small>份合同</small></div>
        </div>
        <div className="approval-center-kpi">
          <span className="approval-center-icon"><ApartmentOutlined /></span>
          <div><span>已发布流程</span><strong>{canConfigFlows ? activeFlows.length : "—"}</strong><small>个审批流程</small></div>
        </div>
        <div className="approval-center-kpi">
          <span className="approval-center-icon"><CheckCircleOutlined /></span>
          <div><span>已通过合同</span><strong>{dashboard?.stats.approved ?? "—"}</strong><small>份合同</small></div>
        </div>
      </div>

      <div className={`approval-center-grid ${canReview ? "" : "single"}`}>
        {canReview && (
          <section className="panel approval-center-panel">
            <div className="panel-head">
              <div><span className="panel-eyebrow">MY APPROVAL TASKS</span><h3>待我审批</h3></div>
              <Button type="link" onClick={() => navigate("/reviews")}>进入审核工作台 <RightOutlined /></Button>
            </div>
            {loading ? (
              <Skeleton active paragraph={{ rows: 4 }} />
            ) : reviewList.length ? (
              <div className="approval-center-list">
                {reviewList.slice(0, 5).map((contract) => (
                  <button type="button" key={contract.id} onClick={() => navigate(`/contracts/${contract.id}`)}>
                    <span className="approval-center-dot" />
                    <div>
                      <strong>{contract.title}</strong>
                      <small>{contract.contract_no || "配套通用合同"} · {contract.creator_name} · {formatDateTime(contract.submitted_at)}</small>
                    </div>
                    <Tag color="processing" bordered={false}>待审批</Tag>
                  </button>
                ))}
              </div>
            ) : (
              <div className="approval-center-empty"><CheckCircleOutlined /><strong>暂无待我审批</strong><span>当前没有分配给你的审批任务</span></div>
            )}
          </section>
        )}

        <section className="panel approval-center-panel">
          <div className="panel-head">
            <div><span className="panel-eyebrow">MY REQUESTS</span><h3>我发起的待审批</h3></div>
            <Button type="link" onClick={() => navigate("/contracts?status=pending")}>查看合同 <RightOutlined /></Button>
          </div>
          {loading ? (
            <Skeleton active paragraph={{ rows: 4 }} />
          ) : myPending.length ? (
            <div className="approval-center-list">
              {myPending.slice(0, 5).map((contract) => (
                <button type="button" key={contract.id} onClick={() => navigate(`/contracts/${contract.id}`)}>
                  <span className="approval-center-dot requested" />
                  <div>
                    <strong>{contract.title}</strong>
                    <small>{contract.contract_no || "配套通用合同"} · {formatDateTime(contract.submitted_at)}</small>
                  </div>
                  <Tag color="gold" bordered={false}>审批中</Tag>
                </button>
              ))}
            </div>
          ) : (
            <div className="approval-center-empty"><FileTextOutlined /><strong>暂无待审批合同</strong><span>你发起的合同目前都已处理</span></div>
          )}
        </section>
      </div>

      <section className="panel approval-center-links">
        <div className="panel-head">
          <div><span className="panel-eyebrow">APPROVAL TOOLS</span><h3>审批工具</h3></div>
        </div>
        <div className="approval-center-link-grid">
          {canReview && (
            <button type="button" onClick={() => navigate("/reviews")}>
              <span><AuditOutlined /></span><strong>审核工作台</strong><small>查看全部待审核合同</small>
            </button>
          )}
          {canConfigFlows && (
            <button type="button" onClick={() => navigate("/approval-flows")}>
              <span><ApartmentOutlined /></span><strong>审批流程</strong><small>配置节点、审批人与条件</small>
            </button>
          )}
          <button type="button" onClick={() => navigate("/contracts")}>
            <span><FileTextOutlined /></span><strong>合同列表</strong><small>查看合同和审批状态</small>
          </button>
        </div>
      </section>
    </div>
  );
}
