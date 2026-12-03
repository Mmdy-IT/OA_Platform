import {
  ApartmentOutlined,
  ArrowRightOutlined,
  AuditOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  DatabaseOutlined,
  FileAddOutlined,
  FileDoneOutlined,
  FormOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import { Button, Empty, Skeleton, Tag } from "antd";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { hasPermission, useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import { StatusTag } from "../components/StatusTag";
import type { DashboardData } from "../types";
import { formatRelative, STATUS_META } from "../utils";

interface LaunchData {
  catalog: { id: number; name: string; category: string }[];
  templates: { id: number; name: string; category: string }[];
  access: {
    can_use: boolean;
    item_scope: "all" | "custom";
    items: string[];
  };
}

export function ApprovalOverviewPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardData | null>(null);
  const [launchData, setLaunchData] = useState<LaunchData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([api.dashboard(), api.approvalLaunchData()])
      .then(([dashboard, launch]) => {
        if (!active) return;
        setData(dashboard);
        setLaunchData(launch);
      })
      .catch((caught) => {
        if (active) {
          setError(
            caught instanceof ApiError ? caught.message : "审批管理概览加载失败",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const isReviewer = hasPermission(user, "reviews");
  const isAdmin = user?.role === "admin";
  const pendingCount = data?.pending_contracts.length || 0;
  const stats = data?.stats;
  const approvalItems =
    (launchData?.catalog.length || 0) + (launchData?.templates.length || 0);

  return (
    <div className="page-stack contract-overview-page approval-overview-page">
      <PageHeader
        eyebrow="APPROVAL MANAGEMENT · 审批概览"
        title="审批管理概览"
        description="统一发起审批、处理待办、查看审批数据和维护审批流程。"
        actions={
          <Button
            type="primary"
            size="large"
            icon={<FileAddOutlined />}
            onClick={() => navigate("/approvals/launch")}
          >
            发起审批
          </Button>
        }
      />

      {error && <div className="inline-error">{error}</div>}

      <section className="dashboard-hero">
        <div className="hero-copy">
          <Tag className="hero-tag">
            <SafetyCertificateOutlined /> 审批全流程在线协同
          </Tag>
          <h2>
            把每一次申请，
            <br />
            <span>变成清晰的每一步。</span>
          </h2>
          <p>统一入口 · 流程配置 · 集中审批 · 全程留痕</p>
          <div className="hero-actions">
            <Button
              type="primary"
              icon={<FormOutlined />}
              onClick={() => navigate("/approvals/launch")}
            >
              发起审批
            </Button>
            <Button
              icon={<AuditOutlined />}
              onClick={() => navigate("/approvals/center")}
            >
              进入审批中心
            </Button>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <div className="hero-orbit orbit-one" />
          <div className="hero-orbit orbit-two" />
          <div className="hero-document">
            <div className="hero-document-head">
              <FileDoneOutlined />
              <span>APPROVAL</span>
            </div>
            <div className="hero-document-line wide" />
            <div className="hero-document-line" />
            <div className="hero-document-line medium" />
            <div className="hero-document-stamp">
              <CheckCircleOutlined /> FLOW ACTIVE
            </div>
          </div>
          <div className="hero-float-card float-top">
            <span className="float-icon green">
              <CheckCircleOutlined />
            </span>
            <div>
              <strong>{approvalItems} 项可发起</strong>
              <span>审批入口持续同步</span>
            </div>
          </div>
          <div className="hero-float-card float-bottom">
            <span className="float-icon blue">
              <ClockCircleOutlined />
            </span>
            <div>
              <strong>{pendingCount} 项待处理</strong>
              <span>集中进入审批中心</span>
            </div>
          </div>
        </div>
      </section>

      <section className="stats-grid">
        {loading || !stats ? (
          Array.from({ length: 4 }).map((_, index) => (
            <div className="stat-card" key={index}>
              <Skeleton active paragraph={{ rows: 1 }} />
            </div>
          ))
        ) : (
          <>
            <button
              className="stat-card stat-navy"
              type="button"
              onClick={() => navigate("/approvals/center")}
            >
              <div className="stat-icon">
                <AuditOutlined />
              </div>
              <div className="stat-copy">
                <span>{isReviewer ? "待我审批" : "我的待审批"}</span>
                <strong>{pendingCount}</strong>
              </div>
              <div className="stat-foot">
                进入审批中心 <ArrowRightOutlined />
              </div>
            </button>
            <button
              className="stat-card stat-amber"
              type="button"
              onClick={() => navigate("/approvals/data")}
            >
              <div className="stat-icon">
                <DatabaseOutlined />
              </div>
              <div className="stat-copy">
                <span>{isReviewer ? "全部审批记录" : "我的审批记录"}</span>
                <strong>{stats.total}</strong>
              </div>
              <div className="stat-foot">
                查看数据管理 <ArrowRightOutlined />
              </div>
            </button>
            <button
              className="stat-card stat-green"
              type="button"
              onClick={() => navigate("/approvals/data")}
            >
              <div className="stat-icon">
                <CheckCircleOutlined />
              </div>
              <div className="stat-copy">
                <span>已通过</span>
                <strong>{stats.approved}</strong>
              </div>
              <div className="stat-foot">
                审批完成记录 <ArrowRightOutlined />
              </div>
            </button>
            <button
              className="stat-card stat-blue"
              type="button"
              onClick={() =>
                navigate(isAdmin ? "/approvals/catalog" : "/approvals/launch")
              }
            >
              <div className="stat-icon">
                <ApartmentOutlined />
              </div>
              <div className="stat-copy">
                <span>可用审批项</span>
                <strong>{approvalItems}</strong>
              </div>
              <div className="stat-foot">
                {isAdmin ? "维护审批与流程" : "选择审批发起"} <ArrowRightOutlined />
              </div>
            </button>
          </>
        )}
      </section>

      <section className="dashboard-grid">
        <div className="panel recent-panel">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">RECENT APPROVALS</span>
              <h3>最近审批</h3>
            </div>
            <Button type="link" onClick={() => navigate("/approvals/data")}>
              查看全部 <ArrowRightOutlined />
            </Button>
          </div>
          {loading ? (
            <Skeleton active paragraph={{ rows: 7 }} />
          ) : data?.recent_contracts.length ? (
            <div className="contract-list">
              {data.recent_contracts.map((contract) => (
                <button
                  type="button"
                  className="contract-list-row"
                  key={contract.id}
                  onClick={() => navigate(`/contracts/${contract.id}`)}
                >
                  <div
                    className={`contract-file-icon ${STATUS_META[contract.status].tone}`}
                  >
                    <AuditOutlined />
                  </div>
                  <div className="contract-list-main">
                    <div className="contract-list-title">
                      <strong>{contract.title}</strong>
                      <StatusTag status={contract.status} />
                    </div>
                    <div className="contract-list-meta">
                      <span>{contract.contract_no || "配套审批"}</span>
                      <span>{contract.template_name}</span>
                      {isReviewer && <span>发起人：{contract.creator_name}</span>}
                    </div>
                  </div>
                  <div className="contract-list-time">
                    {formatRelative(contract.updated_at)}
                  </div>
                  <ArrowRightOutlined className="contract-list-arrow" />
                </button>
              ))}
            </div>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="还没有审批记录"
            >
              <Button
                type="primary"
                onClick={() => navigate("/approvals/launch")}
              >
                发起第一个审批
              </Button>
            </Empty>
          )}
        </div>

        <div className="dashboard-side">
          <div className="panel todo-panel">
            <div className="panel-head">
              <div>
                <span className="panel-eyebrow">ACTION REQUIRED</span>
                <h3>{isReviewer ? "待我审批" : "我的待办"}</h3>
              </div>
              {pendingCount > 0 && (
                <span className="count-badge">{pendingCount}</span>
              )}
            </div>
            {loading ? (
              <Skeleton active paragraph={{ rows: 4 }} />
            ) : data?.pending_contracts.length ? (
              <div className="todo-list">
                {data.pending_contracts.map((contract) => (
                  <button
                    type="button"
                    className="todo-row"
                    key={contract.id}
                    onClick={() => navigate(`/contracts/${contract.id}`)}
                  >
                    <span className="todo-indicator" />
                    <div>
                      <strong>{contract.title}</strong>
                      <span>
                        {isReviewer ? `${contract.creator_name} · ` : ""}
                        {formatRelative(contract.submitted_at)}提交
                      </span>
                    </div>
                    <ArrowRightOutlined />
                  </button>
                ))}
                <Button block onClick={() => navigate("/approvals/center")}>
                  查看全部待办
                </Button>
              </div>
            ) : (
              <div className="empty-compact">
                <CheckCircleOutlined />
                <strong>当前没有待办</strong>
                <span>新的审批任务会出现在这里</span>
              </div>
            )}
          </div>

          <div className="panel status-panel">
            <div className="panel-head">
              <div>
                <span className="panel-eyebrow">APPROVAL TOOLS</span>
                <h3>快捷入口</h3>
              </div>
            </div>
            <div className="approval-overview-links">
              <button type="button" onClick={() => navigate("/approvals/launch")}>
                <FormOutlined />
                <span>发起审批</span>
              </button>
              <button type="button" onClick={() => navigate("/approvals/center")}>
                <AuditOutlined />
                <span>审批中心</span>
              </button>
              <button type="button" onClick={() => navigate("/approvals/data")}>
                <DatabaseOutlined />
                <span>数据管理</span>
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => navigate("/approvals/catalog")}
                >
                  <ApartmentOutlined />
                  <span>审批管理</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  navigate(isAdmin ? "/admin/permissions" : "/permission-requests")
                }
              >
                <SafetyCertificateOutlined />
                <span>{isAdmin ? "权限管理" : "权限申请"}</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
