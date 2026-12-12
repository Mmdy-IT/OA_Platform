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
  PurchaseOrder,
  PurchaseRequirement,
  SupplierAdmission,
} from "../types";

const TABS = [
  { key: "requirements", label: "需求", path: "/procurement/requirements" },
  { key: "orders", label: "订单", path: "/procurement/orders" },
  { key: "admissions", label: "准入", path: "/procurement/admissions" },
  { key: "analysis", label: "分析", path: "/procurement/analysis" },
];

function currentTab(pathname: string) {
  return TABS.find((item) => pathname.endsWith(item.path))?.key || "";
}

function money(value: number) {
  return `¥${Number(value || 0).toLocaleString("zh-CN")}`;
}

const SECTION_TITLES: Record<string, { title: string; description: string }> = {
  requirements: { title: "采购需求", description: "新建、提交并跟进采购需求" },
  orders: { title: "采购订单", description: "维护订单并跟进审批与执行" },
  admissions: { title: "供应商准入", description: "提交并跟进供应商准入申请" },
  analysis: { title: "采购分析", description: "查看供应商与月度采购结构" },
};

export function MobileProcurementPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const tab = currentTab(location.pathname) || "requirements";
  const [requirements, setRequirements] = useState<PurchaseRequirement[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [admissions, setAdmissions] = useState<SupplierAdmission[]>([]);
  const [analysis, setAnalysis] = useState<ProcurementAnalysis | null>(null);

  useEffect(() => {
    if (!currentTab(location.pathname)) {
      navigate("/procurement/requirements", { replace: true });
    }
  }, [location.pathname, navigate]);

  useEffect(() => {
    void Promise.allSettled([
      api.purchaseRequirements().then((result) => setRequirements(result.items)),
      api.purchaseOrders().then((result) => setOrders(result.items)),
      api.supplierAdmissions().then((result) => setAdmissions(result.items)),
      api.procurementAnalysis().then(setAnalysis),
    ]);
  }, []);

  const orderAmount = orders.reduce((total, item) => total + Number(item.total_amount || 0), 0);

  return (
    <div className="mobile-page-body">
      <section className="mobile-procurement-hero">
        <span>PROCUREMENT</span>
        <h2>{SECTION_TITLES[tab].title}</h2>
        <p>{SECTION_TITLES[tab].description}</p>
      </section>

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
            <div><ShoppingCartOutlined /><strong>{orders.length}</strong><span>订单数</span></div>
            <div><AuditOutlined /><strong>{money(orderAmount)}</strong><span>订单金额</span></div>
            <div><FileTextOutlined /><strong>{requirements.length}</strong><span>需求数</span></div>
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
