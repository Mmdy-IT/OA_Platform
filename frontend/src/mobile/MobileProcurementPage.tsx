import { AuditOutlined, FileTextOutlined, RightOutlined, ShoppingCartOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";

const REQUESTS = [
  { no: "PR-20261201-018", title: "包装材料年度采购", department: "产品中心", amount: "¥186,000", status: "待审批", tone: "pending" },
  { no: "PR-20261201-017", title: "双十二赠品采购", department: "电商运营", amount: "¥92,400", status: "寻源中", tone: "running" },
  { no: "PR-20261130-016", title: "办公耗材补充", department: "行政部", amount: "¥18,600", status: "已通过", tone: "done" },
];

export function MobileProcurementPage() {
  const navigate = useNavigate();
  return (
    <div className="mobile-page-body">
      <section className="mobile-procurement-hero">
        <span>PROCUREMENT</span>
        <h2>采购工作台</h2>
        <p>申请、审批和订单执行统一管理</p>
        <div>
          <div><strong>8</strong><span>待审批</span></div>
          <div><strong>26</strong><span>执行中</span></div>
          <div><strong>¥1.28M</strong><span>本月采购</span></div>
        </div>
      </section>

      <section className="mobile-quick-grid mobile-procurement-quick">
        <button type="button"><span className="mobile-quick-icon sage"><FileTextOutlined /></span><strong>新建申请</strong><small>提交采购需求</small></button>
        <button type="button"><span className="mobile-quick-icon sand"><AuditOutlined /></span><strong>待我审批</strong><small>预算与合同</small></button>
        <button type="button" onClick={() => navigate("/contracts")}><span className="mobile-quick-icon mint"><FileTextOutlined /></span><strong>采购合同</strong><small>关联合同</small></button>
        <button type="button"><span className="mobile-quick-icon clay"><ShoppingCartOutlined /></span><strong>采购订单</strong><small>执行跟踪</small></button>
      </section>

      <section className="mobile-section">
        <div className="mobile-section-head">
          <div><span>REQUESTS</span><h3>采购申请</h3></div>
          <button type="button">全部 <RightOutlined /></button>
        </div>
        <div className="mobile-request-list">
          {REQUESTS.map((item) => (
            <div className="mobile-request-card" key={item.no}>
              <div className="mobile-request-top">
                <span>{item.no}</span>
                <span className={`mobile-status mobile-status-${item.tone}`}>{item.status}</span>
              </div>
              <strong>{item.title}</strong>
              <div className="mobile-request-foot">
                <span>{item.department}</span>
                <strong>{item.amount}</strong>
              </div>
            </div>
          ))}
        </div>
        <div className="mobile-empty-note">采购管理当前为移动端演示数据，后续接入真实接口。</div>
      </section>
    </div>
  );
}
