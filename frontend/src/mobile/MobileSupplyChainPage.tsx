import { ApartmentOutlined, AuditOutlined, SwapOutlined, TeamOutlined } from "@ant-design/icons";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import type {
  DeliveryMonitor,
  QualityRecord,
  SupplierProfile,
  SupplierScorecard,
  SupplyChainOverview,
  SupplyException,
} from "../types";

const TABS = [
  { key: "overview", label: "总览", path: "/supplychain" },
  { key: "suppliers", label: "供应商", path: "/supplychain/suppliers" },
  { key: "delivery", label: "交付", path: "/supplychain/delivery" },
  { key: "quality", label: "质量", path: "/supplychain/quality" },
  { key: "exceptions", label: "异常", path: "/supplychain/exceptions" },
  { key: "performance", label: "绩效", path: "/supplychain/performance" },
];

function currentTab(pathname: string) {
  return TABS.find((item) => item.key !== "overview" && pathname.endsWith(item.path))?.key || "overview";
}

export function MobileSupplyChainPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const tab = currentTab(location.pathname);
  const [overview, setOverview] = useState<SupplyChainOverview | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierProfile[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryMonitor[]>([]);
  const [quality, setQuality] = useState<QualityRecord[]>([]);
  const [exceptions, setExceptions] = useState<SupplyException[]>([]);
  const [scorecards, setScorecards] = useState<SupplierScorecard[]>([]);

  useEffect(() => {
    void Promise.allSettled([
      api.supplyChainOverview().then(setOverview),
      api.supplierProfiles().then((result) => setSuppliers(result.items)),
      api.deliveryMonitors().then((result) => setDeliveries(result.items)),
      api.qualityRecords().then((result) => setQuality(result.items)),
      api.supplyExceptions().then((result) => setExceptions(result.items)),
      api.supplierScorecards().then((result) => setScorecards(result.items)),
    ]);
  }, []);

  return (
    <div className="mobile-page-body">
      <section className="mobile-procurement-hero">
        <span>SUPPLY CHAIN</span>
        <h2>供应链管理</h2>
        <p>供应商、交付、质量与异常的内部管理视图</p>
        <div>
          <div><strong>{overview?.supplier_active ?? 0}</strong><span>合作供应商</span></div>
          <div><strong>{overview?.delivery_delayed ?? 0}</strong><span>延期交付</span></div>
          <div><strong>{overview?.exception_open ?? 0}</strong><span>待处理异常</span></div>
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
        <section className="mobile-section">
          <div className="mobile-section-head">
            <div><span>SUMMARY</span><h3>供应链概览</h3></div>
          </div>
          <div className="ops-mobile-kpis">
            <div><TeamOutlined /><strong>{overview?.supplier_total ?? 0}</strong><span>供应商档案</span></div>
            <div><SwapOutlined /><strong>{overview?.delivery_total ?? 0}</strong><span>交付记录</span></div>
            <div><AuditOutlined /><strong>{overview?.quality_pass_rate ?? 0}%</strong><span>质量合格率</span></div>
            <div><ApartmentOutlined /><strong>{overview?.score_a ?? 0}</strong><span>A 级供应商</span></div>
          </div>
          <div className="mobile-request-list">
            {exceptions.slice(0, 5).map((item) => (
              <div className="mobile-request-card" key={item.id}>
                <div className="mobile-request-top">
                  <span>{item.exception_no}</span>
                  <span className="mobile-status mobile-status-pending">{item.status}</span>
                </div>
                <strong>{item.title}</strong>
                <div className="mobile-request-foot">
                  <span>{item.supplier_name}</span>
                  <strong>{item.due_date || "待定"}</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "suppliers" && (
        <section className="mobile-section">
          <div className="mobile-section-head"><div><span>SUPPLIERS</span><h3>供应商档案</h3></div></div>
          <div className="mobile-request-list">
            {suppliers.map((item) => (
              <div className="mobile-request-card" key={item.id}>
                <div className="mobile-request-top">
                  <span>{item.supplier_code}</span>
                  <span className="mobile-status mobile-status-running">{item.level} 级</span>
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

      {tab === "delivery" && (
        <section className="mobile-section">
          <div className="mobile-section-head"><div><span>DELIVERY</span><h3>交付监控</h3></div></div>
          <div className="mobile-request-list">
            {deliveries.map((item) => (
              <div className="mobile-request-card" key={item.id}>
                <div className="mobile-request-top">
                  <span>{item.po_no}</span>
                  <span className="mobile-status mobile-status-pending">{item.status}</span>
                </div>
                <strong>{item.material_name || item.supplier_name}</strong>
                <div className="mobile-request-foot">
                  <span>{item.delivered_qty} / {item.quantity}</span>
                  <strong>{item.promised_date || "-"}</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "quality" && (
        <section className="mobile-section">
          <div className="mobile-section-head"><div><span>QUALITY</span><h3>质量看板</h3></div></div>
          <div className="mobile-request-list">
            {quality.map((item) => (
              <div className="mobile-request-card" key={item.id}>
                <div className="mobile-request-top">
                  <span>{item.batch_no}</span>
                  <span className="mobile-status mobile-status-done">{item.result}</span>
                </div>
                <strong>{item.material_name || item.supplier_name}</strong>
                <div className="mobile-request-foot">
                  <span>{item.inspection_type}</span>
                  <strong>{item.defect_rate}%</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "exceptions" && (
        <section className="mobile-section">
          <div className="mobile-section-head"><div><span>EXCEPTIONS</span><h3>异常待办</h3></div></div>
          <div className="mobile-request-list">
            {exceptions.map((item) => (
              <div className="mobile-request-card" key={item.id}>
                <div className="mobile-request-top">
                  <span>{item.exception_no}</span>
                  <span className="mobile-status mobile-status-warning">{item.severity}</span>
                </div>
                <strong>{item.title}</strong>
                <div className="mobile-request-foot">
                  <span>{item.supplier_name || "未关联供应商"}</span>
                  <strong>{item.owner || "未指派"}</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "performance" && (
        <section className="mobile-section">
          <div className="mobile-section-head"><div><span>PERFORMANCE</span><h3>供应商绩效</h3></div></div>
          <div className="mobile-request-list">
            {scorecards.map((item) => (
              <div className="mobile-request-card" key={item.id}>
                <div className="mobile-request-top">
                  <span>{item.period}</span>
                  <span className="mobile-status mobile-status-done">{item.level} 级</span>
                </div>
                <strong>{item.supplier_name}</strong>
                <div className="mobile-request-foot">
                  <span>OTIF {item.otif}%</span>
                  <strong>{item.score} 分</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
