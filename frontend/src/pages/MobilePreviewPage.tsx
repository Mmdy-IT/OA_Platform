import {
  ArrowLeftOutlined,
  AuditOutlined,
  BellOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  ClockCircleOutlined,
  FileTextOutlined,
  HomeOutlined,
  MenuOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
  UnorderedListOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { useMemo } from "react";
import type { ReactNode } from "react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import brandLogo from "../assets/brand-logo-transparent.png";

type Screen = "home" | "contracts" | "detail" | "procurement" | "my";
type NavKey = "module" | "home" | "my";

type Tone = "pending" | "running" | "done" | "warning" | "muted";

interface MobileContract {
  id: number;
  title: string;
  no: string;
  party: string;
  amount: string;
  status: string;
  tone: Tone;
  date: string;
  owner: string;
  category: string;
}

const CONTRACTS: MobileContract[] = [
  {
    id: 1,
    title: "2026 年度福利品采购合同",
    no: "FLP202612010001",
    party: "浙江青禾包装有限公司",
    amount: "¥186,000",
    status: "待审核",
    tone: "pending",
    date: "12-01 09:24",
    owner: "林静",
    category: "采购类",
  },
  {
    id: 2,
    title: "华东仓配服务补充协议",
    no: "CDS202611280006",
    party: "上海云仓科技有限公司",
    amount: "¥88,000",
    status: "已通过",
    tone: "done",
    date: "11-28 16:40",
    owner: "林静",
    category: "服务类",
  },
  {
    id: 3,
    title: "冬款面料采购合同",
    no: "MLL202611260004",
    party: "苏州锦织实业",
    amount: "¥326,000",
    status: "草稿",
    tone: "muted",
    date: "11-26 11:08",
    owner: "王倩",
    category: "采购类",
  },
  {
    id: 4,
    title: "陈列道具定制合同",
    no: "CLD202611250003",
    party: "广东森活木作",
    amount: "¥96,000",
    status: "已驳回",
    tone: "warning",
    date: "11-25 15:12",
    owner: "马恒翔",
    category: "采购类",
  },
];

const TODOS = [
  {
    icon: <AuditOutlined />,
    title: "福利品采购合同待审核",
    meta: "林静提交 · 10 分钟前",
    tag: "法务审核",
    tone: "pending" as Tone,
  },
  {
    icon: <ShoppingCartOutlined />,
    title: "包装材料年度采购待审批",
    meta: "产品中心 · ¥186,000",
    tag: "预算审批",
    tone: "running" as Tone,
  },
  {
    icon: <SafetyCertificateOutlined />,
    title: "权限申请待处理",
    meta: "陈晨申请采购管理权限",
    tag: "权限",
    tone: "muted" as Tone,
  },
];

const REQUESTS = [
  {
    no: "PR-20261201-018",
    title: "包装材料年度采购",
    department: "产品中心",
    amount: "¥186,000",
    status: "待审批",
    tone: "pending" as Tone,
  },
  {
    no: "PR-20261201-017",
    title: "双十二赠品采购",
    department: "电商运营",
    amount: "¥92,400",
    status: "寻源中",
    tone: "running" as Tone,
  },
  {
    no: "PR-20261130-016",
    title: "办公耗材补充",
    department: "行政部",
    amount: "¥18,600",
    status: "已通过",
    tone: "done" as Tone,
  },
];

function StatusTag({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`mobile-status mobile-status-${tone}`}>{children}</span>;
}

function BrandHeader({
  title,
  onBack,
}: {
  title: string;
  onBack?: () => void;
}) {
  return (
    <header className="mobile-topbar">
      <div className="mobile-brand">
        {onBack ? (
          <button type="button" className="mobile-icon-button" onClick={onBack} aria-label="返回">
            <ArrowLeftOutlined />
          </button>
        ) : (
          <img src={brandLogo} alt="绵绵聚道" className="mobile-brand-logo" />
        )}
        <div>
          <strong>{title}</strong>
          <small>{onBack ? "CONTRACT DETAIL" : "MMDY MOBILE"}</small>
        </div>
      </div>
      <div className="mobile-top-actions">
        <button type="button" className="mobile-icon-button" aria-label="消息">
          <BellOutlined />
          <i />
        </button>
        <span className="mobile-avatar">刘</span>
      </div>
    </header>
  );
}

function BottomNav({
  active,
  onNavigate,
  onOpenModules,
}: {
  active: NavKey;
  onNavigate: (screen: Screen) => void;
  onOpenModules: () => void;
}) {
  return (
    <nav className="mobile-bottom-nav">
      <button
        type="button"
        className={`mobile-nav-menu ${active === "module" ? "active" : ""}`}
        onClick={onOpenModules}
        aria-label="打开全部模块"
      >
        <MenuOutlined />
      </button>
      <button
        type="button"
        className={`mobile-nav-center ${active === "home" ? "active" : ""}`}
        onClick={() => onNavigate("home")}
        aria-label="工作台"
      >
        <HomeOutlined />
      </button>
      <button
        type="button"
        className={`mobile-nav-my ${active === "my" ? "active" : ""}`}
        onClick={() => onNavigate("my")}
        aria-label="我的"
      >
        <UserOutlined />
      </button>
    </nav>
  );
}

function HomeScreen({
  onOpenContract,
  onNavigate,
  onOpenModules,
}: {
  onOpenContract: () => void;
  onNavigate: (screen: Screen) => void;
  onOpenModules: () => void;
}) {
  return (
    <div className="mobile-screen mobile-home">
      <BrandHeader title="绵绵聚道" />
      <div className="mobile-content">
        <section className="mobile-greeting">
          <div>
            <span>上午好，刘忻</span>
            <h2>今天有 5 项待办</h2>
            <p>12月1日 星期一 · 合同与采购流程都在这儿</p>
          </div>
          <div className="mobile-greeting-badge">
            <strong>5</strong>
            <span>待处理</span>
          </div>
        </section>

        <section className="mobile-stat-strip">
          <div><strong>3</strong><span>合同待审</span></div>
          <div><strong>2</strong><span>采购待批</span></div>
          <div><strong>12</strong><span>本月完成</span></div>
        </section>

        <section className="mobile-quick-grid">
          <button type="button" onClick={() => onNavigate("contracts")}>
            <span className="mobile-quick-icon sage"><FileTextOutlined /></span>
            <strong>合同管理</strong>
            <small>查看与审批</small>
          </button>
          <button type="button" onClick={() => onNavigate("procurement")}>
            <span className="mobile-quick-icon sand"><ShoppingCartOutlined /></span>
            <strong>采购管理</strong>
            <small>申请与订单</small>
          </button>
          <button type="button" onClick={() => onNavigate("contracts")}>
            <span className="mobile-quick-icon mint"><TeamOutlined /></span>
            <strong>供应商</strong>
            <small>主体与准入</small>
          </button>
          <button type="button" onClick={() => onOpenContract()}>
            <span className="mobile-quick-icon clay"><SafetyCertificateOutlined /></span>
            <strong>待我审批</strong>
            <small>法务工作台</small>
          </button>
        </section>

        <section className="mobile-section">
          <div className="mobile-section-head">
            <div><span>TO-DO</span><h3>我的待办</h3></div>
            <button type="button">全部 <RightOutlined /></button>
          </div>
          <div className="mobile-todo-list">
            {TODOS.map((item) => (
              <button type="button" className="mobile-todo-card" key={item.title} onClick={onOpenContract}>
                <span className="mobile-todo-icon">{item.icon}</span>
                <div>
                  <strong>{item.title}</strong>
                  <small>{item.meta}</small>
                </div>
                <div className="mobile-todo-right">
                  <StatusTag tone={item.tone}>{item.tag}</StatusTag>
                  <RightOutlined />
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="mobile-section">
          <div className="mobile-section-head">
            <div><span>RECENT</span><h3>最近合同</h3></div>
            <button type="button" onClick={() => onNavigate("contracts")}>查看全部 <RightOutlined /></button>
          </div>
          <div className="mobile-contract-mini-list">
            {CONTRACTS.slice(0, 2).map((contract) => (
              <button type="button" key={contract.id} onClick={onOpenContract}>
                <div>
                  <strong>{contract.title}</strong>
                  <small>{contract.party}</small>
                </div>
                <StatusTag tone={contract.tone}>{contract.status}</StatusTag>
              </button>
            ))}
          </div>
        </section>
      </div>
      <BottomNav active="home" onNavigate={onNavigate} onOpenModules={onOpenModules} />
    </div>
  );
}

function ContractsScreen({
  onOpenContract,
  onNavigate,
  onOpenModules,
}: {
  onOpenContract: () => void;
  onNavigate: (screen: Screen) => void;
  onOpenModules: () => void;
}) {
  return (
    <div className="mobile-screen">
      <BrandHeader title="合同" />
      <div className="mobile-content">
        <div className="mobile-search">
          <SearchOutlined />
          <span>搜索合同名称、编号或对方</span>
        </div>
        <div className="mobile-filter-row">
          <button type="button" className="active">全部 <span>24</span></button>
          <button type="button">待审核 <span>3</span></button>
          <button type="button">草稿 <span>2</span></button>
          <button type="button">已通过</button>
        </div>

        <div className="mobile-section-head mobile-list-head">
          <div><span>CONTRACTS</span><h3>合同列表</h3></div>
          <button type="button"><ClockCircleOutlined /> 最近更新</button>
        </div>

        <div className="mobile-contract-list">
          {CONTRACTS.map((contract) => (
            <button type="button" className="mobile-contract-card" key={contract.id} onClick={onOpenContract}>
              <div className="mobile-contract-top">
                <span className="mobile-contract-category">{contract.category}</span>
                <StatusTag tone={contract.tone}>{contract.status}</StatusTag>
              </div>
              <h4>{contract.title}</h4>
              <p>{contract.party}</p>
              <div className="mobile-contract-meta">
                <span>{contract.no}</span>
                <strong>{contract.amount}</strong>
              </div>
              <div className="mobile-contract-foot">
                <span>{contract.owner} · {contract.date}</span>
                <span className="mobile-card-link">查看 <RightOutlined /></span>
              </div>
            </button>
          ))}
        </div>
      </div>
      <BottomNav active="module" onNavigate={onNavigate} onOpenModules={onOpenModules} />
    </div>
  );
}

function DetailScreen({ onBack }: { onBack: () => void }) {
  return (
    <div className="mobile-screen mobile-detail-screen">
      <BrandHeader title="合同详情" onBack={onBack} />
      <div className="mobile-content mobile-detail-content">
        <section className="mobile-detail-hero">
          <div className="mobile-detail-status"><ClockCircleOutlined /> 待法务审核</div>
          <h2>2026 年度福利品采购合同</h2>
          <p>FLP202612010001 · 浙江青禾包装有限公司</p>
          <div className="mobile-detail-amount">
            <span>合同金额</span>
            <strong>¥186,000.00</strong>
          </div>
          <div className="mobile-detail-tags">
            <span>采购类</span>
            <span>模板 V1.12</span>
            <span>发起人 林静</span>
          </div>
        </section>

        <section className="mobile-detail-card">
          <div className="mobile-card-title"><span>CONTRACT INFO</span><h3>合同信息</h3></div>
          <div className="mobile-info-grid">
            <div><span>合同编号</span><strong>FLP202612010001</strong></div>
            <div><span>合同分类</span><strong>采购类</strong></div>
            <div><span>甲方主体</span><strong>绵绵的羊</strong></div>
            <div><span>乙方主体</span><strong>浙江青禾包装</strong></div>
            <div><span>提交时间</span><strong>12-01 09:24</strong></div>
            <div><span>审核人</span><strong>待分配</strong></div>
          </div>
        </section>

        <section className="mobile-detail-card">
          <div className="mobile-card-title"><span>DOCUMENT</span><h3>合同正文</h3></div>
          <div className="mobile-paper-snippet">
            <strong>福利品采购合同</strong>
            <p>甲方：绵绵的羊</p>
            <p>乙方：浙江青禾包装有限公司</p>
            <p>合同金额：<mark>人民币壹拾捌万陆仟元整</mark></p>
            <p>交付日期：<mark>2026年12月20日</mark></p>
            <p>双方确认按本合同约定完成交付与验收……</p>
            <button type="button">查看完整正文 <RightOutlined /></button>
          </div>
        </section>

        <section className="mobile-detail-card">
          <div className="mobile-card-title"><span>PROCESS</span><h3>流转记录</h3></div>
          <div className="mobile-timeline">
            <div className="active"><span /><div><strong>提交法务审核</strong><small>林静 · 12-01 09:24</small></div></div>
            <div><span /><div><strong>等待法务审核</strong><small>当前节点</small></div></div>
            <div><span /><div><strong>审核通过并归档</strong><small>待完成</small></div></div>
          </div>
        </section>
      </div>

      <div className="mobile-fixed-actions">
        <button type="button" className="ghost">驳回修改</button>
        <button type="button" className="primary"><CheckCircleOutlined /> 审核通过</button>
      </div>
    </div>
  );
}

function ProcurementScreen({
  onNavigate,
  onOpenModules,
}: {
  onNavigate: (screen: Screen) => void;
  onOpenModules: () => void;
}) {
  return (
    <div className="mobile-screen">
      <BrandHeader title="采购管理" />
      <div className="mobile-content">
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
          <button type="button" onClick={() => onNavigate("contracts")}><span className="mobile-quick-icon mint"><FileTextOutlined /></span><strong>采购合同</strong><small>关联合同</small></button>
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
                  <StatusTag tone={item.tone}>{item.status}</StatusTag>
                </div>
                <strong>{item.title}</strong>
                <div className="mobile-request-foot">
                  <span>{item.department}</span>
                  <strong>{item.amount}</strong>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
      <BottomNav active="module" onNavigate={onNavigate} onOpenModules={onOpenModules} />
    </div>
  );
}

const MODULE_GROUPS = [
  {
    name: "业务办理",
    items: [
      { key: "contracts", label: "合同管理", desc: "合同列表与审批", icon: <FileTextOutlined />, badge: "24" },
      { key: "procurement", label: "采购管理", desc: "申请与订单", icon: <ShoppingCartOutlined />, badge: "8" },
      { key: "detail", label: "审核工作台", desc: "待我审批", icon: <AuditOutlined />, badge: "3" },
      { key: "supply", label: "供应链 2.0", desc: "外部协同门户", icon: <TeamOutlined />, badge: "独立" },
    ],
  },
  {
    name: "基础资料",
    items: [
      { key: "templates", label: "合同模板", desc: "模板与版本", icon: <FileTextOutlined />, badge: "建设中" },
      { key: "party-a", label: "甲方主体", desc: "主体信息", icon: <TeamOutlined />, badge: "建设中" },
      { key: "parties", label: "乙方主体", desc: "供应商主体", icon: <TeamOutlined />, badge: "建设中" },
      { key: "suppliers", label: "供应商管理", desc: "准入与账号", icon: <SafetyCertificateOutlined />, badge: "建设中" },
    ],
  },
  {
    name: "系统管理",
    items: [
      { key: "permissions", label: "权限申请", desc: "申请开通模块", icon: <SafetyCertificateOutlined />, badge: "建设中" },
      { key: "admin", label: "员工管理", desc: "人员与权限", icon: <SafetyCertificateOutlined />, badge: "建设中" },
    ],
  },
];

function ModuleSheet({
  onClose,
  onNavigate,
}: {
  onClose: () => void;
  onNavigate: (screen: Screen) => void;
}) {
  const openModule = (key: string) => {
    if (key === "contracts" || key === "procurement" || key === "detail") {
      onNavigate(key as Screen);
      return;
    }
    if (key === "supply") {
      alert("供应链 2.0 为独立外部协同门户，移动端入口待接入。");
    } else {
      alert("该模块将在正式版接入移动端。");
    }
  };

  return (
    <div className="mobile-module-overlay" onClick={onClose}>
      <section className="mobile-module-sheet" onClick={(event) => event.stopPropagation()}>
        <div className="mobile-drawer-topline">
          <span>全部功能</span>
          <button type="button" className="mobile-icon-button" onClick={onClose} aria-label="关闭">
            <CloseOutlined />
          </button>
        </div>

        <div className="mobile-drawer-profile">
          <span className="mobile-profile-avatar">刘</span>
          <div>
            <strong>刘忻</strong>
            <span>法务专员 · 法务合规部</span>
          </div>
          <RightOutlined />
        </div>

        <div className="mobile-drawer-stats">
          <div><strong>5</strong><span>待办</span></div>
          <div><strong>8</strong><span>我的合同</span></div>
          <div><strong>12</strong><span>已审批</span></div>
        </div>

        <div className="mobile-drawer-groups">
          {MODULE_GROUPS.map((group) => (
            <div className="mobile-drawer-group" key={group.name}>
              <h3>{group.name}</h3>
              <div className="mobile-drawer-list">
                {group.items.map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    className={`mobile-drawer-item ${item.badge === "建设中" || item.badge === "独立" ? "is-muted" : ""}`}
                    onClick={() => openModule(item.key)}
                  >
                    <span className="mobile-drawer-icon">{item.icon}</span>
                    <strong>{item.label}</strong>
                    <span className={`mobile-drawer-badge ${item.badge === "建设中" || item.badge === "独立" ? "muted" : ""}`}>
                      {item.badge}
                    </span>
                    <RightOutlined />
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

      </section>
    </div>
  );
}

function MyScreen({
  onNavigate,
  onOpenModules,
}: {
  onNavigate: (screen: Screen) => void;
  onOpenModules: () => void;
}) {
  return (
    <div className="mobile-screen">
      <BrandHeader title="我的" />
      <div className="mobile-content">
        <section className="mobile-profile-card">
          <div className="mobile-profile-main">
            <span className="mobile-profile-avatar">刘</span>
            <div>
              <strong>刘忻</strong>
              <span>法务专员 · 法务合规部</span>
              <small>OA ID 10086 · 已绑定飞书</small>
            </div>
            <RightOutlined />
          </div>
          <div className="mobile-profile-stats">
            <div><strong>8</strong><span>我的合同</span></div>
            <div><strong>5</strong><span>待办</span></div>
            <div><strong>12</strong><span>已审批</span></div>
            <div><strong>3</strong><span>本月新增</span></div>
          </div>
        </section>

        <section className="mobile-my-menu">
          <button type="button"><span><UserOutlined /></span><div><strong>个人信息</strong><small>姓名、部门、岗位</small></div><RightOutlined /></button>
          <button type="button"><span><BellOutlined /></span><div><strong>消息通知</strong><small>审批、合同与系统消息</small></div><b>5</b><RightOutlined /></button>
          <button type="button"><span><SafetyCertificateOutlined /></span><div><strong>权限申请</strong><small>申请开通子模块权限</small></div><RightOutlined /></button>
          <button type="button"><span><UnorderedListOutlined /></span><div><strong>全部功能</strong><small>合同、采购、供应链</small></div><RightOutlined /></button>
        </section>

        <section className="mobile-my-menu">
          <button type="button"><span><FileTextOutlined /></span><div><strong>使用帮助</strong><small>合同与采购操作指南</small></div><RightOutlined /></button>
          <button type="button"><span><HomeOutlined /></span><div><strong>切换桌面版</strong><small>使用完整编辑和预览</small></div><RightOutlined /></button>
          <button type="button" className="mobile-my-danger"><span><CloseOutlined /></span><div><strong>退出登录</strong><small>当前演示账号</small></div><RightOutlined /></button>
        </section>
      </div>
      <BottomNav active="my" onNavigate={onNavigate} onOpenModules={onOpenModules} />
    </div>
  );
}

export function MobilePreviewPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [modulesOpen, setModulesOpen] = useState(searchParams.get("modules") === "1");
  const screen = useMemo<Screen>(() => {
    const value = searchParams.get("screen");
    return value === "contracts" || value === "detail" || value === "procurement" || value === "my"
      ? value
      : "home";
  }, [searchParams]);

  const navigate = (next: Screen) => {
    setModulesOpen(false);
    setSearchParams({ screen: next }, { replace: true });
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="mobile-preview-shell">
      {screen === "home" && (
        <HomeScreen
          onOpenContract={() => navigate("detail")}
          onNavigate={navigate}
          onOpenModules={() => setModulesOpen(true)}
        />
      )}
      {screen === "contracts" && (
        <ContractsScreen
          onOpenContract={() => navigate("detail")}
          onNavigate={navigate}
          onOpenModules={() => setModulesOpen(true)}
        />
      )}
      {screen === "detail" && <DetailScreen onBack={() => navigate("contracts")} />}
      {screen === "procurement" && (
        <ProcurementScreen onNavigate={navigate} onOpenModules={() => setModulesOpen(true)} />
      )}
      {screen === "my" && (
        <MyScreen onNavigate={navigate} onOpenModules={() => setModulesOpen(true)} />
      )}
      {modulesOpen && <ModuleSheet onClose={() => setModulesOpen(false)} onNavigate={navigate} />}
    </div>
  );
}
