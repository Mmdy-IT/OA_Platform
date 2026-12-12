import {
  BellOutlined,
  CloseOutlined,
  MenuOutlined,
  RightOutlined,
  HomeOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { Badge, message } from "antd";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import { hasPermission, useAuth } from "../auth";
import { hasRole } from "../roles";
import { formatDateTime } from "../utils";
import brandLogo from "../assets/brand-logo-transparent.png";
import type { NotificationItem, PermissionKey } from "../types";

interface MobileNavContextValue {
  openModules: () => void;
}

const MobileNavContext = createContext<MobileNavContextValue>({ openModules: () => undefined });

export function useMobileNav(): MobileNavContextValue {
  return useContext(MobileNavContext);
}

const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "工作台",
  "/approvals/launch": "发起审批",
  "/approvals/new": "发起审批",
  "/approvals/center": "审批中心",
  "/approvals/data": "数据管理",
  "/approvals/catalog": "审批管理",
  "/approvals/handover": "审批交接",
  "/contracts": "合同列表",
  "/party-a": "甲方主体信息",
  "/parties": "乙方主体信息",
  "/reviews": "审核工作台",
  "/procurement/requirements": "采购需求",
  "/procurement/orders": "采购订单",
  "/procurement/admissions": "供应商准入",
  "/procurement/analysis": "采购分析",
  "/procurement": "采购管理",
  "/supplychain/suppliers": "供应商档案",
  "/supplychain/delivery": "交付监控",
  "/supplychain/quality": "质量看板",
  "/supplychain/exceptions": "异常待办",
  "/supplychain/performance": "供应商绩效",
  "/supplychain": "供应链管理",
  "/permission-requests": "权限申请",
  "/admin/permissions": "员工管理",
  "/bundle-rules": "合同包规则",
  "/my": "我的",
};

function pageTitle(pathname: string): string {
  if (/^\/contracts\/\d+$/.test(pathname)) return "合同详情";
  if (/^\/approval-requests\/\d+$/.test(pathname)) return "审批详情";
  if (PAGE_TITLES[pathname]) return PAGE_TITLES[pathname];
  const found = Object.keys(PAGE_TITLES).find((path) => pathname.startsWith(path));
  return found ? PAGE_TITLES[found] : "绵绵聚道";
}

export function MobileLayout() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [modulesOpen, setModulesOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [messages, setMessages] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    let active = true;
    const load = () => {
      api
        .notifications()
        .then((result) => {
          if (!active) return;
          setMessages(result.items);
          setUnreadCount(result.unread_count);
        })
        .catch(() => {
          if (!active) return;
          setMessages([]);
          setUnreadCount(0);
        });
    };
    void load();
    const timer = window.setInterval(load, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const loadMessages = () => {
    api
      .notifications()
      .then((result) => {
        setMessages(result.items);
        setUnreadCount(result.unread_count);
      })
      .catch(() => undefined);
  };

  const markAllRead = () => {
    const keys = messages
      .filter((item) => !item.read)
      .flatMap((item) => item.keys);
    if (!unreadCount || !keys.length) return;
    api
      .markNotificationsRead(keys)
      .then(() => {
        setUnreadCount(0);
        setMessages((items) =>
          items.map((item) => ({ ...item, read: true })),
        );
      })
      .catch(() => undefined);
  };

  const openInbox = () => {
    setInboxOpen(true);
    loadMessages();
  };

  const openMessage = (item: NotificationItem) => {
    setInboxOpen(false);
    markAllRead();
    navigate(item.link, item.link_state ? { state: item.link_state } : undefined);
  };

  const contractDetail = /^\/contracts\/\d+$/.test(location.pathname);
  const approvalDetail = /^\/approval-requests\/\d+$/.test(
    location.pathname,
  );
  const approvalCreate = location.pathname === "/approvals/new";
  const detailFrom = (location.state as { from?: string } | null)?.from;
  const backPath = contractDetail
    ? detailFrom === "data"
      ? "/approvals/data"
      : detailFrom === "center"
        ? "/approvals/center"
        : "/contracts"
    : approvalDetail
      ? detailFrom === "data"
        ? "/approvals/data"
        : "/approvals/center"
      : approvalCreate
        ? "/approvals/launch"
        : null;
  const focused = Boolean(backPath);
  const title = pageTitle(location.pathname);
  const active: "module" | "home" | "my" =
    location.pathname === "/dashboard" ? "home" : location.pathname === "/my" ? "my" : "module";

  const groups = useMemo(() => {
    const allowed = (permission: PermissionKey) => hasPermission(user, permission);
    return [
      {
        name: "合同管理",
        items: [
          ...(allowed("contracts")
            ? [{ label: "合同列表", path: "/contracts", icon: "合", badge: "进入" }]
            : []),
          ...(allowed("party_a")
            ? [{ label: "甲方主体信息", path: "/party-a", icon: "甲", badge: "进入" }]
            : []),
          ...(allowed("parties")
            ? [{ label: "乙方主体信息", path: "/parties", icon: "乙", badge: "进入" }]
            : []),
          ...(allowed("reviews")
            ? [{ label: "审核工作台", path: "/reviews", icon: "审", badge: "待办" }]
            : []),
          ...(allowed("templates")
            ? [
                { label: "合同模板", path: "/templates", icon: "模", badge: "桌面端" },
                { label: "合同包规则", path: "/bundle-rules", icon: "包", badge: "进入" },
              ]
            : []),
        ],
      },
      {
        name: "审批管理",
        items: [
          { label: "发起审批", path: "/approvals/launch", icon: "发", badge: "进入" },
          { label: "审批中心", path: "/approvals/center", icon: "审", badge: "待办" },
          { label: "数据管理", path: "/approvals/data", icon: "数", badge: "进入" },
          ...(hasRole(user, "admin")
            ? [
                { label: "审批管理", path: "/approvals/catalog", icon: "管", badge: "管理" },
                { label: "审批交接", path: "/approvals/handover", icon: "交", badge: "管理" },
              ]
            : []),
        ],
      },
      {
        name: "采购管理",
        items: [
          ...(allowed("procurement")
            ? [{ label: "采购概览", path: "/procurement", icon: "采", badge: "进入" }]
            : []),
          ...(allowed("procurement_requirements")
            ? [{ label: "采购需求", path: "/procurement/requirements", icon: "需", badge: "进入" }]
            : []),
          ...(allowed("procurement_orders")
            ? [{ label: "采购订单", path: "/procurement/orders", icon: "单", badge: "进入" }]
            : []),
          ...(allowed("procurement_supplier_access")
            ? [{ label: "供应商准入", path: "/procurement/admissions", icon: "准", badge: "进入" }]
            : []),
          ...(allowed("procurement_analysis")
            ? [{ label: "采购分析", path: "/procurement/analysis", icon: "析", badge: "进入" }]
            : []),
        ],
      },
      {
        name: "供应链管理",
        items: [
          ...(allowed("supplychain")
            ? [{ label: "供应链总览", path: "/supplychain", icon: "链", badge: "进入" }]
            : []),
          ...(allowed("supplychain_suppliers")
            ? [{ label: "供应商档案", path: "/supplychain/suppliers", icon: "供", badge: "进入" }]
            : []),
          ...(allowed("supplychain_delivery")
            ? [{ label: "交付监控", path: "/supplychain/delivery", icon: "交", badge: "进入" }]
            : []),
          ...(allowed("supplychain_quality")
            ? [{ label: "质量看板", path: "/supplychain/quality", icon: "质", badge: "进入" }]
            : []),
          ...(allowed("supplychain_exceptions")
            ? [{ label: "异常待办", path: "/supplychain/exceptions", icon: "异", badge: "进入" }]
            : []),
          ...(allowed("supplychain_performance")
            ? [{ label: "供应商绩效", path: "/supplychain/performance", icon: "绩", badge: "进入" }]
            : []),
        ],
      },
      {
        name: "系统管理",
        items: [
          { label: "权限申请", path: "/permission-requests", icon: "权", badge: "进入" },
          ...(hasRole(user, "admin")
            ? [{ label: "员工管理", path: "/admin/permissions", icon: "管", badge: "进入" }]
            : []),
        ],
      },
    ];
  }, [user]);

  const openModule = (path: string) => {
    const mobilePaths = new Set([
      "/contracts",
      "/approvals/launch",
      "/approvals/center",
      "/approvals/data",
      "/approvals/catalog",
      "/approvals/handover",
      "/party-a",
      "/parties",
      "/reviews",
      "/procurement",
      "/procurement/requirements",
      "/procurement/orders",
      "/procurement/admissions",
      "/procurement/analysis",
      "/supplychain",
      "/supplychain/suppliers",
      "/supplychain/delivery",
      "/supplychain/quality",
      "/supplychain/exceptions",
      "/supplychain/performance",
      "/permission-requests",
      "/admin/permissions",
      "/bundle-rules",
    ]);
    if (!mobilePaths.has(path)) {
      message.info("该模块暂未适配移动端，请使用桌面端访问。");
      return;
    }
    setModulesOpen(false);
    navigate(path);
  };

  return (
    <MobileNavContext.Provider value={{ openModules: () => setModulesOpen(true) }}>
      <div className="mobile-preview-shell">
        <div className="mobile-screen mobile-app-screen">
          <header className="mobile-topbar">
            <div className="mobile-brand">
              {backPath ? (
                <button
                  type="button"
                  className="mobile-icon-button"
                  onClick={() => navigate(backPath)}
                  aria-label="返回"
                >
                  <RightOutlined style={{ transform: "rotate(180deg)" }} />
                </button>
              ) : (
                <img src={brandLogo} alt="绵绵聚道" className="mobile-brand-logo" />
              )}
              <div>
                <strong>{title}</strong>
                <small>
                  {contractDetail
                    ? "CONTRACT DETAIL"
                    : approvalDetail
                      ? "APPROVAL DETAIL"
                      : approvalCreate
                        ? "NEW APPROVAL"
                        : "MMDY MOBILE"}
                </small>
              </div>
            </div>
            <div className="mobile-top-actions">
              <button
                type="button"
                className="mobile-icon-button"
                aria-label="消息"
                onClick={openInbox}
              >
                <Badge count={unreadCount} size="small" offset={[2, -3]}>
                  <BellOutlined />
                </Badge>
              </button>
              <button type="button" className="mobile-avatar" onClick={() => navigate("/my")}>
                {user?.avatar_url ? (
                  <img src={user.avatar_url} alt={user.display_name || "头像"} />
                ) : (
                  user?.display_name?.slice(0, 1) || "我"
                )}
              </button>
            </div>
          </header>

          <main className={`mobile-content mobile-app-main ${focused ? "mobile-app-main-detail" : ""}`}>
            <Outlet />
          </main>

          {!focused && (
            <nav className="mobile-bottom-nav">
              <button
                type="button"
                className={`mobile-nav-menu ${active === "module" ? "active" : ""}`}
                onClick={() => setModulesOpen(true)}
                aria-label="打开全部模块"
              >
                <MenuOutlined />
              </button>
              <button
                type="button"
                className={`mobile-nav-center ${active === "home" ? "active" : ""}`}
                onClick={() => navigate("/dashboard")}
                aria-label="工作台"
              >
                <HomeOutlined />
              </button>
              <button
                type="button"
                className={`mobile-nav-my ${active === "my" ? "active" : ""}`}
                onClick={() => navigate("/my")}
                aria-label="我的"
              >
                <UserOutlined />
              </button>
            </nav>
          )}

          {modulesOpen && (
            <div className="mobile-module-overlay" onClick={() => setModulesOpen(false)}>
              <section className="mobile-module-sheet" onClick={(event) => event.stopPropagation()}>
                <div className="mobile-drawer-topline">
                  <span>全部功能</span>
                  <button
                    type="button"
                    className="mobile-icon-button"
                    onClick={() => setModulesOpen(false)}
                    aria-label="关闭"
                  >
                    <CloseOutlined />
                  </button>
                </div>
                <div className="mobile-drawer-profile">
                  <span className="mobile-profile-avatar">
                    {user?.avatar_url ? (
                      <img src={user.avatar_url} alt={user.display_name || "头像"} />
                    ) : (
                      user?.display_name?.slice(0, 1) || "我"
                    )}
                  </span>
                  <div>
                    <strong>{user?.display_name || user?.username}</strong>
                    <span>{[user?.job_title, user?.department].filter(Boolean).join(" · ") || "未设置岗位"}</span>
                  </div>
                  <RightOutlined />
                </div>
                <div className="mobile-drawer-groups">
                  {groups.filter((group) => group.items.length > 0).map((group) => (
                    <div className="mobile-drawer-group" key={group.name}>
                      <h3>{group.name}</h3>
                      <div className="mobile-drawer-list">
                        {group.items.map((item) => (
                          <button
                            type="button"
                            key={item.path}
                            className="mobile-drawer-item"
                            onClick={() => openModule(item.path)}
                          >
                            <span className="mobile-drawer-icon">{item.icon}</span>
                            <strong>{item.label}</strong>
                            <span className="mobile-drawer-badge">{item.badge}</span>
                            <RightOutlined />
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
          {inboxOpen && (
            <div className="mobile-module-overlay" onClick={() => setInboxOpen(false)}>
              <section
                className="mobile-module-sheet"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="mobile-drawer-topline">
                  <span>消息通知</span>
                  <button
                    type="button"
                    className="mobile-icon-button"
                    onClick={() => setInboxOpen(false)}
                    aria-label="关闭"
                  >
                    <CloseOutlined />
                  </button>
                </div>
                {messages.length ? (
                  <div className="mobile-inbox-list">
                    {messages.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        className={`mobile-inbox-item${item.read ? "" : " mobile-inbox-unread"}`}
                        onClick={() => openMessage(item)}
                      >
                        <span className={`notification-dot notification-${item.kind}`} />
                        <span className="mobile-inbox-copy">
                          <strong>{item.title}</strong>
                          <span>{item.description}</span>
                          <small>{formatDateTime(item.created_at)}</small>
                        </span>
                        <RightOutlined />
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="mobile-inbox-empty">暂无新消息</div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </MobileNavContext.Provider>
  );
}
