import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import type {
  DeliveryMonitor,
  QualityRecord,
  SupplierProfile,
  SupplierScorecard,
  SupplyException,
} from "../types";

const TABS = [
  { key: "suppliers", label: "供应商", path: "/supplychain/suppliers" },
  { key: "delivery", label: "交付", path: "/supplychain/delivery" },
  { key: "quality", label: "质量", path: "/supplychain/quality" },
  { key: "exceptions", label: "异常", path: "/supplychain/exceptions" },
  { key: "performance", label: "绩效", path: "/supplychain/performance" },
];

function currentTab(pathname: string) {
  return TABS.find((item) => pathname.endsWith(item.path))?.key || "";
}

const SECTION_TITLES: Record<string, { title: string; description: string }> = {
  suppliers: { title: "供应商档案", description: "维护供应商档案、等级与合作状态" },
  delivery: { title: "交付监控", description: "跟踪订单交付进度与延期风险" },
  quality: { title: "质量看板", description: "查看来料、过程与成品检验结果" },
  exceptions: { title: "异常待办", description: "跟进交付、质量及其他供应链异常" },
  performance: { title: "供应商绩效", description: "查看供应商 OTIF、合格率与响应表现" },
};

export function MobileSupplyChainPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const tab = currentTab(location.pathname) || "suppliers";
  const [suppliers, setSuppliers] = useState<SupplierProfile[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryMonitor[]>([]);
  const [quality, setQuality] = useState<QualityRecord[]>([]);
  const [exceptions, setExceptions] = useState<SupplyException[]>([]);
  const [scorecards, setScorecards] = useState<SupplierScorecard[]>([]);

  useEffect(() => {
    if (!currentTab(location.pathname)) {
      navigate("/supplychain/suppliers", { replace: true });
    }
  }, [location.pathname, navigate]);

  useEffect(() => {
    void Promise.allSettled([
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
        <h2>{SECTION_TITLES[tab].title}</h2>
        <p>{SECTION_TITLES[tab].description}</p>
      </section>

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
