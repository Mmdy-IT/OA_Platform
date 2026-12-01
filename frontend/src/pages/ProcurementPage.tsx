import {
  AuditOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  DownloadOutlined,
  PlusOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { Button, Progress, Table, Tabs, Tag, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { PageHeader } from "../components/PageHeader";

type ProcurementTone = "pending" | "running" | "done" | "warning" | "muted";

interface ProcurementRequest {
  key: string;
  code: string;
  department: string;
  content: string;
  budget: string;
  applicant: string;
  createdAt: string;
  status: string;
  tone: ProcurementTone;
}

interface ProcurementOrder {
  key: string;
  code: string;
  supplier: string;
  contractNo: string;
  amount: string;
  progress: number;
  status: string;
  tone: ProcurementTone;
}

interface SupplierAdmission {
  key: string;
  name: string;
  category: string;
  qualification: string;
  level: string;
  status: string;
  tone: ProcurementTone;
}

const REQUESTS: ProcurementRequest[] = [
  {
    key: "pr-018",
    code: "PR-20261201-018",
    department: "产品中心",
    content: "包装材料年度采购",
    budget: "¥186,000",
    applicant: "王倩",
    createdAt: "2026-12-01",
    status: "待审批",
    tone: "pending",
  },
  {
    key: "pr-017",
    code: "PR-20261201-017",
    department: "电商运营",
    content: "双十二赠品采购",
    budget: "¥92,400",
    applicant: "林宇",
    createdAt: "2026-12-01",
    status: "寻源中",
    tone: "running",
  },
  {
    key: "pr-016",
    code: "PR-20261130-016",
    department: "行政部",
    content: "办公耗材补充",
    budget: "¥18,600",
    applicant: "薛庆美",
    createdAt: "2026-11-30",
    status: "已通过",
    tone: "done",
  },
  {
    key: "pr-015",
    code: "PR-20261130-015",
    department: "供应链中心",
    content: "月光宝盒原料备货",
    budget: "¥420,000",
    applicant: "陈耀威",
    createdAt: "2026-11-30",
    status: "待审批",
    tone: "pending",
  },
  {
    key: "pr-014",
    code: "PR-20261129-014",
    department: "财务部",
    content: "电子发票服务续费",
    budget: "¥36,000",
    applicant: "冯兰兰",
    createdAt: "2026-11-29",
    status: "已驳回",
    tone: "warning",
  },
];

const ORDERS: ProcurementOrder[] = [
  {
    key: "po-006",
    code: "PO-20261201-006",
    supplier: "浙江青禾包装有限公司",
    contractNo: "HT-2026-1128",
    amount: "¥186,000",
    progress: 68,
    status: "执行中",
    tone: "running",
  },
  {
    key: "po-005",
    code: "PO-20261130-005",
    supplier: "苏州锦织实业",
    contractNo: "HT-2026-1106",
    amount: "¥326,000",
    progress: 42,
    status: "部分到货",
    tone: "pending",
  },
  {
    key: "po-004",
    code: "PO-20261129-004",
    supplier: "上海云仓科技",
    contractNo: "HT-2026-1098",
    amount: "¥88,000",
    progress: 100,
    status: "已完成",
    tone: "done",
  },
  {
    key: "po-003",
    code: "PO-20261128-003",
    supplier: "宁波恒达塑业",
    contractNo: "HT-2026-1081",
    amount: "¥142,500",
    progress: 20,
    status: "异常",
    tone: "warning",
  },
  {
    key: "po-002",
    code: "PO-20261127-002",
    supplier: "杭州纸研社",
    contractNo: "HT-2026-1072",
    amount: "¥64,800",
    progress: 85,
    status: "执行中",
    tone: "running",
  },
];

const SUPPLIERS: SupplierAdmission[] = [
  {
    key: "sp-01",
    name: "浙江青禾包装有限公司",
    category: "包装材料",
    qualification: "资质齐全",
    level: "A级",
    status: "合作中",
    tone: "done",
  },
  {
    key: "sp-02",
    name: "苏州锦织实业",
    category: "面料纺织",
    qualification: "待补充环评",
    level: "B级",
    status: "观察中",
    tone: "pending",
  },
  {
    key: "sp-03",
    name: "宁波恒达塑业",
    category: "塑料制品",
    qualification: "资质已过期",
    level: "C级",
    status: "已暂停",
    tone: "warning",
  },
  {
    key: "sp-04",
    name: "上海云仓科技",
    category: "仓配服务",
    qualification: "资质齐全",
    level: "A级",
    status: "合作中",
    tone: "done",
  },
  {
    key: "sp-05",
    name: "杭州纸研社",
    category: "纸制品",
    qualification: "待法务复核",
    level: "B级",
    status: "准入中",
    tone: "running",
  },
];

const APPROVALS = [
  {
    title: "月光宝盒原料备货采购",
    meta: "供应链中心 · ¥420,000 · 陈耀威",
    tag: "预算审批",
  },
  {
    title: "包装材料年度框架合同",
    meta: "产品中心 · 浙江青禾包装 · 王倩",
    tag: "合同审批",
  },
  {
    title: "苏州锦织实业供应商准入",
    meta: "面料纺织 · 资质补充完成",
    tag: "供应商准入",
  },
  {
    title: "双十二赠品采购定标",
    meta: "电商运营 · 3 家比价 · 林宇",
    tag: "定标审批",
  },
];

const FLOW = [
  { title: "需求申请", detail: "部门提交请购与预算" },
  { title: "预算审批", detail: "预算与费用归属校验" },
  { title: "寻源比价", detail: "询价、比价、定标" },
  { title: "合同审批", detail: "法务与业务会签" },
  { title: "订单执行", detail: "订单释放与履约跟踪" },
  { title: "到货付款", detail: "验收、对账与付款" },
];

function StatusTag({ tone, children }: { tone: ProcurementTone; children: ReactNode }) {
  return <Tag className={`proc-status proc-status-${tone}`}>{children}</Tag>;
}

export function ProcurementPage() {
  const [activeTab, setActiveTab] = useState("overview");

  const requestColumns = useMemo<ColumnsType<ProcurementRequest>>(
    () => [
      {
        title: "申请单号",
        dataIndex: "code",
        key: "code",
        width: 170,
        render: (value: string) => <code className="proc-code">{value}</code>,
      },
      { title: "需求部门", dataIndex: "department", key: "department", width: 130 },
      { title: "采购内容", dataIndex: "content", key: "content" },
      { title: "预算金额", dataIndex: "budget", key: "budget", width: 120 },
      { title: "申请人", dataIndex: "applicant", key: "applicant", width: 100 },
      { title: "申请日期", dataIndex: "createdAt", key: "createdAt", width: 120 },
      {
        title: "状态",
        dataIndex: "status",
        key: "status",
        width: 110,
        render: (value: string, record) => <StatusTag tone={record.tone}>{value}</StatusTag>,
      },
      {
        title: "操作",
        key: "action",
        width: 90,
        render: () => (
          <Button type="link" size="small" onClick={() => message.info("演示页面：采购申请详情待接入")}>
            查看
          </Button>
        ),
      },
    ],
    [],
  );

  const orderColumns = useMemo<ColumnsType<ProcurementOrder>>(
    () => [
      {
        title: "采购订单",
        dataIndex: "code",
        key: "code",
        width: 170,
        render: (value: string) => <code className="proc-code">{value}</code>,
      },
      { title: "供应商", dataIndex: "supplier", key: "supplier", width: 210 },
      {
        title: "关联合同",
        dataIndex: "contractNo",
        key: "contractNo",
        width: 140,
        render: (value: string) => <span className="proc-contract">{value}</span>,
      },
      { title: "订单金额", dataIndex: "amount", key: "amount", width: 120 },
      {
        title: "到货进度",
        dataIndex: "progress",
        key: "progress",
        width: 180,
        render: (value: number) => (
          <div className="proc-progress">
            <Progress percent={value} size="small" showInfo={false} strokeColor="#5C6948" />
            <span>{value}%</span>
          </div>
        ),
      },
      {
        title: "状态",
        dataIndex: "status",
        key: "status",
        width: 110,
        render: (value: string, record) => <StatusTag tone={record.tone}>{value}</StatusTag>,
      },
      {
        title: "操作",
        key: "action",
        width: 90,
        render: () => (
          <Button type="link" size="small" onClick={() => message.info("演示页面：订单协同详情待接入")}>
            跟踪
          </Button>
        ),
      },
    ],
    [],
  );

  const supplierColumns = useMemo<ColumnsType<SupplierAdmission>>(
    () => [
      {
        title: "供应商",
        dataIndex: "name",
        key: "name",
        render: (value: string) => <strong className="proc-supplier-name">{value}</strong>,
      },
      { title: "品类", dataIndex: "category", key: "category", width: 130 },
      { title: "资质情况", dataIndex: "qualification", key: "qualification", width: 150 },
      {
        title: "评级",
        dataIndex: "level",
        key: "level",
        width: 90,
        render: (value: string) => <span className="proc-level">{value}</span>,
      },
      {
        title: "状态",
        dataIndex: "status",
        key: "status",
        width: 110,
        render: (value: string, record) => <StatusTag tone={record.tone}>{value}</StatusTag>,
      },
      {
        title: "操作",
        key: "action",
        width: 100,
        render: () => (
          <Button type="link" size="small" onClick={() => message.info("演示页面：供应商档案待接入")}>
            档案
          </Button>
        ),
      },
    ],
    [],
  );

  const overview = (
    <div className="proc-overview">
      <div className="proc-overview-grid">
        <div className="panel proc-flow-panel">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">PROCUREMENT FLOW</span>
              <h3>采购全流程</h3>
            </div>
            <Tag bordered={false}>6 个阶段</Tag>
          </div>
          <div className="proc-flow-list">
            {FLOW.map((item, index) => (
              <div className="proc-flow-item" key={item.title}>
                <span className="proc-flow-index">{String(index + 1).padStart(2, "0")}</span>
                <div>
                  <strong>{item.title}</strong>
                  <small>{item.detail}</small>
                </div>
                {index < 3 ? <CheckCircleOutlined /> : <ClockCircleOutlined />}
              </div>
            ))}
          </div>
        </div>

        <div className="panel proc-approval-panel">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">APPROVALS</span>
              <h3>待办审批</h3>
            </div>
            <span className="proc-approval-count">{APPROVALS.length}</span>
          </div>
          <div className="proc-approval-list">
            {APPROVALS.map((item) => (
              <button
                type="button"
                key={item.title}
                onClick={() => message.info("演示页面：审批处理待接入")}
              >
                <span className="proc-approval-icon"><AuditOutlined /></span>
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.meta}</small>
                </span>
                <Tag bordered={false}>{item.tag}</Tag>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="panel proc-recent-panel">
        <div className="panel-head">
          <div>
            <span className="panel-eyebrow">RECENT ORDERS</span>
            <h3>最近采购订单</h3>
          </div>
          <Button type="link" onClick={() => setActiveTab("orders")}>
            查看全部
          </Button>
        </div>
        <Table
          rowKey="key"
          columns={orderColumns}
          dataSource={ORDERS.slice(0, 4)}
          pagination={false}
        />
      </div>
    </div>
  );

  return (
    <div className="page-stack procurement-page">
      <PageHeader
        eyebrow="PROCUREMENT MANAGEMENT"
        title="采购管理"
        description="从采购申请、预算审批、寻源定标到合同和订单执行的内部采购管控。当前为前端演示页，数据为虚拟数据。"
        actions={
          <>
            <Button icon={<DownloadOutlined />} onClick={() => message.info("演示页面：导出功能待接入")}>
              导出
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => message.info("演示页面：新建采购申请待接入")}
            >
              新建采购申请
            </Button>
          </>
        }
      />

      <div className="proc-kpi-grid">
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon"><ShoppingCartOutlined /></span>
          <div><span>本月采购额</span><strong>¥1,284,600</strong><small>较上月 +12.4%</small></div>
        </div>
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon"><ClockCircleOutlined /></span>
          <div><span>待审批事项</span><strong>8</strong><small>其中 3 项已超 24 小时</small></div>
        </div>
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon"><AuditOutlined /></span>
          <div><span>执行中订单</span><strong>26</strong><small>4 单本月到期</small></div>
        </div>
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon"><TeamOutlined /></span>
          <div><span>合作供应商</span><strong>42</strong><small>5 家待准入复核</small></div>
        </div>
      </div>

      <div className="panel proc-tabs-panel">
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            { key: "overview", label: "采购概览", children: overview },
            {
              key: "requests",
              label: "采购申请",
              children: (
                <div className="proc-table-wrap">
                  <Table
                    rowKey="key"
                    columns={requestColumns}
                    dataSource={REQUESTS}
                    pagination={false}
                    scroll={{ x: 980 }}
                  />
                </div>
              ),
            },
            {
              key: "orders",
              label: "采购订单",
              children: (
                <div className="proc-table-wrap">
                  <Table
                    rowKey="key"
                    columns={orderColumns}
                    dataSource={ORDERS}
                    pagination={false}
                    scroll={{ x: 1120 }}
                  />
                </div>
              ),
            },
            {
              key: "suppliers",
              label: "供应商准入",
              children: (
                <div className="proc-table-wrap">
                  <Table
                    rowKey="key"
                    columns={supplierColumns}
                    dataSource={SUPPLIERS}
                    pagination={false}
                    scroll={{ x: 900 }}
                  />
                </div>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
