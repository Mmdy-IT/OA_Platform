import {
  AuditOutlined,
  FileTextOutlined,
  RightOutlined,
  ShoppingCartOutlined,
} from "@ant-design/icons";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import type {
  ProcurementAnalysis,
  ProcurementOverview,
  PurchaseOrder,
  PurchaseRequirement,
  SupplierAdmission,
} from "../types";

const TABS = [
  { key: "overview", label: "概览", path: "/procurement" },
  { key: "requirements", label: "需求", path: "/procurement/requirements" },
  { key: "orders", label: "订单", path: "/procurement/orders" },
  { key: "admissions", label: "准入", path: "/procurement/admissions" },
  { key: "analysis", label: "分析", path: "/procurement/analysis" },
];

function currentTab(pathname: string) {
  return (
    TABS.find((item) => item.key !== "overview" && pathname.endsWith(item.path))?.key ||
    "overview"
  );
}

function money(value: number) {
  return `¥${Number(value || 0).toLocaleString("zh-CN")}`;
}

export function MobileProcurementPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const tab = currentTab(location.pathname);
  const [overview, setOverview] = useState<ProcurementOverview | null>(null);
  const [requirements, setRequirements] = useState<PurchaseRequirement[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [admissions, setAdmissions] = useState<SupplierAdmission[]>([]);
  const [analysis, setAnalysis] = useState<ProcurementAnalysis | null>(null);

  useEffect(() => {
    void Promise.allSettled([
      api.procurementOverview().then(setOverview),
      api.purchaseRequirements().then((result) => setRequirements(result.items)),
      api.purchaseOrders().then((result) => setOrders(result.items)),
      api.supplierAdmissions().then((result) => setAdmissions(result.items)),
      api.procurementAnalysis().then(setAnalysis),
    ]);
  }, []);

  return (
    <div className="mobile-page-body">
      <section className="mobile-procurement-hero">
        <span>PROCUREMENT</span>
        <h2>采购管理</h2>
        <p>需求、订单、供应商准入和采购分析</p>
        <div>
          <div><strong>{overview?.requirement_pending ?? 0}</strong><span>待审批需求</span></div>
          <div><strong>{overview?.order_executing ?? 0}</strong><span>执行中订单</span></div>
          <div><strong>{money(overview?.order_amount ?? 0)}</strong><span>订单总额</span></div>
        </div>
      </section>

      <div className="mobile-filter-row ops-mobile-tabs">
        {TABS.map((item) => (
          <button
            type="button"
            key={item.key}
            className={tab === item.key ? "active" : ""}
            onClick={() => navigate(item.path)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <>
          <section className="mobile-quick-grid mobile-procurement-quick">
            <button type="button" onClick={() => navigate("/procurement/requirements")}>
              <span className="mobile-quick-icon sage"><FileTextOutlined /></span>
              <strong>采购需求</strong><small>新建与提交</small>
            </button>
            <button type="button" onClick={() => navigate("/procurement/orders")}>
              <span className="mobile-quick-icon sand"><ShoppingCartOutlined /></span>
              <strong>采购订单</strong><small>审批与执行</small>
            </button>
            <button type="button" onClick={() => navigate("/procurement/admissions")}>
              <span className="mobile-quick-icon mint"><AuditOutlined /></span>
              <strong>供应商准入</strong><small>提交与审批</small>
            </button>
            <button type="button" onClick={() => navigate("/procurement/analysis")}>
              <span className="mobile-quick-icon clay"><RightOutlined /></span>
              <strong>采购分析</strong><small>供应商与月度</small>
            </button>
          </section>
          <section className="mobile-section">
            <div className="mobile-section-head">
              <div><span>PENDING</span><h3>待审批需求</h3></div>
              <button type="button" onClick={() => navigate("/procurement/requirements")}>
                全部 <RightOutlined />
              </button>
            </div>
            <div className="mobile-request-list">
              {requirements
                .filter((item) => item.status === "pending")
                .slice(0, 5)
                .map((item) => (
                  <div className="mobile-request-card" key={item.id}>
                    <div className="mobile-request-top">
                      <span>{item.req_no}</span>
                      <span className="mobile-status mobile-status-pending">待审批</span>
                    </div>
                    <strong>{item.title}</strong>
                    <div className="mobile-request-foot">
                      <span>{item.applicant_name}</span>
                      <strong>{money(item.budget_amount)}</strong>
                    </div>
                  </div>
                ))}
            </div>
          </section>
        </>
      )}

      {tab === "requirements" && (
        <section className="mobile-section">
          <div className="mobile-section-head">
            <div><span>REQUIREMENTS</span><h3>采购需求</h3></div>
          </div>
          <div className="mobile-request-list">
            {requirements.map((item) => (
              <div className="mobile-request-card" key={item.id}>
                <div className="mobile-request-top">
                  <span>{item.req_no}</span>
                  <span className="mobile-status mobile-status-pending">{item.status}</span>
                </div>
                <strong>{item.title}</strong>
                <div className="mobile-request-foot">
                  <span>{item.department || item.applicant_name}</span>
                  <strong>{money(item.budget_amount)}</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "orders" && (
        <section className="mobile-section">
          <div className="mobile-section-head">
            <div><span>ORDERS</span><h3>采购订单</h3></div>
          </div>
          <div className="mobile-request-list">
            {orders.map((item) => (
              <div className="mobile-request-card" key={item.id}>
                <div className="mobile-request-top">
                  <span>{item.po_no}</span>
                  <span className="mobile-status mobile-status-running">{item.status}</span>
                </div>
                <strong>{item.supplier_name}</strong>
                <div className="mobile-request-foot">
                  <span>{item.kingdee_bill_no || "未同步金蝶"}</span>
                  <strong>{money(item.total_amount)}</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "admissions" && (
        <section className="mobile-section">
          <div className="mobile-section-head">
            <div><span>ADMISSIONS</span><h3>供应商准入</h3></div>
          </div>
          <div className="mobile-request-list">
            {admissions.map((item) => (
              <div className="mobile-request-card" key={item.id}>
                <div className="mobile-request-top">
                  <span>{item.admission_no}</span>
                  <span className="mobile-status mobile-status-pending">{item.status}</span>
                </div>
                <strong>{item.supplier_name}</strong>
                <div className="mobile-request-foot">
                  <span>{item.category || "未分类"}</span>
                  <strong>{item.contact_name || "-"}</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "analysis" && (
        <section className="mobile-section">
          <div className="mobile-section-head">
            <div><span>ANALYSIS</span><h3>采购分析</h3></div>
          </div>
          <div className="ops-mobile-kpis">
            <div><ShoppingCartOutlined /><strong>{overview?.order_total ?? 0}</strong><span>订单数</span></div>
            <div><AuditOutlined /><strong>{money(overview?.order_amount ?? 0)}</strong><span>订单金额</span></div>
            <div><FileTextOutlined /><strong>{overview?.requirement_total ?? 0}</strong><span>需求数</span></div>
            <div><RightOutlined /><strong>{analysis?.by_supplier.length ?? 0}</strong><span>合作供应商</span></div>
          </div>
          <div className="mobile-request-list">
            {(analysis?.by_supplier || []).map((item) => (
              <div className="mobile-request-card" key={item.supplier_name}>
                <div className="mobile-request-top">
                  <span>{item.supplier_name}</span>
                  <span className="mobile-status mobile-status-done">{item.total} 单</span>
                </div>
                <strong>{money(item.amount)}</strong>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
