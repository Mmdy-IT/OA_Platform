import {
  AppstoreOutlined,
  ApartmentOutlined,
  AuditOutlined,
  BellOutlined,
  CheckSquareOutlined,
  DatabaseOutlined,
  DashboardOutlined,
  FileProtectOutlined,
  FormOutlined,
  FileTextOutlined,
  LinkOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  ShoppingCartOutlined,
  SwapOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { Avatar, Badge, Button, Dropdown, Layout, Menu, Popover, Tag } from "antd";
import type { MenuProps } from "antd";
import dayjs from "dayjs";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import brandLogo from "../assets/brand-logo-transparent.png";
import { api } from "../api";
import { useAuth } from "../auth";
import { hasRole, roleTone, userRoles } from "../roles";
import type { NotificationItem, PermissionModuleRecord } from "../types";
import { formatDateTime, initials } from "../utils";

const { Header, Sider, Content } = Layout;

const PAGE_NAMES: Record<string, string> = {
  "/dashboard": "工作台",
  "/party-a": "合同管理 / 甲方主体信息",
  "/parties": "合同管理 / 乙方主体信息",
  "/templates": "合同管理 / 合同模板",
  "/bundle-rules": "合同管理 / 合同包规则",
  "/procurement/requirements": "采购管理 / 采购需求",
  "/procurement/orders": "采购管理 / 采购订单",
  "/procurement/admissions": "采购管理 / 供应商准入",
  "/procurement/analysis": "采购管理 / 采购分析",
  "/procurement": "采购管理",
  "/supplychain/suppliers": "供应链管理 / 供应商档案",
  "/supplychain/delivery": "供应链管理 / 交付监控",
  "/supplychain/quality": "供应链管理 / 质量看板",
  "/supplychain/exceptions": "供应链管理 / 异常待办",
  "/supplychain/performance": "供应链管理 / 供应商绩效",
  "/supplychain": "供应链管理",
  "/approvals/launch": "审批管理 / 发起审批",
  "/approvals/center": "审批管理 / 审批中心",
  "/approvals/flows": "审批管理 / 流程设计",
  "/approvals/data": "审批管理 / 数据管理",
  "/approvals/handover": "审批管理 / 审批交接",
  "/approvals/catalog": "审批管理 / 审批管理",
  "/permission-requests": "系统管理 / 权限申请",
  "/admin/permissions": "系统管理 / 员工管理",
};

function pageNameFor(pathname: string): string {
  if (pathname === "/contracts") return "发起审批";
  if (pathname === "/contracts/new") return "起草合同";
  if (pathname === "/approvals/new") return "审批管理 / 发起审批";
  if (pathname.startsWith("/contracts/") && pathname.endsWith("/edit")) {
    return "编辑合同";
  }
  if (pathname.startsWith("/contracts/")) return "合同详情";
  if (pathname.startsWith("/approval-requests/")) {
    return "审批管理 / 审批详情";
  }
  if (pathname === "/templates/new") return "合同管理 / 新建合同模板";
  if (pathname.startsWith("/templates/") && pathname.endsWith("/edit")) {
    return "合同管理 / 编辑合同模板";
  }
  if (pathname === "/procurement/orders/new") return "采购管理 / 新增采购订单";
  if (pathname.startsWith("/procurement/orders/") && pathname.endsWith("/edit")) {
    return "采购管理 / 采购订单详情";
  }
  if (pathname.startsWith("/procurement/materials")) return "采购管理 / 物料档案";
  const found = Object.keys(PAGE_NAMES).find((path) =>
    pathname.startsWith(path),
  );
  return found ? PAGE_NAMES[found] : "绵绵聚道";
}

const APPROVAL_CATEGORIES = [
  "采购与供应链",
  "财务与资金",
  "合同及用章",
  "产品信息与设计",
  "账号与权限",
  "人事与绩效",
  "行政与资产",
];

const MODULE_ICONS: Record<string, ReactNode> = {
  DashboardOutlined: <DashboardOutlined />,
  FileTextOutlined: <FileTextOutlined />,
  TeamOutlined: <TeamOutlined />,
  AuditOutlined: <AuditOutlined />,
  FileProtectOutlined: <FileProtectOutlined />,
  LinkOutlined: <LinkOutlined />,
  AppstoreOutlined: <AppstoreOutlined />,
  ApartmentOutlined: <ApartmentOutlined />,
  FormOutlined: <FormOutlined />,
  DatabaseOutlined: <DatabaseOutlined />,
  CheckSquareOutlined: <CheckSquareOutlined />,
  SwapOutlined: <SwapOutlined />,
  ShoppingCartOutlined: <ShoppingCartOutlined />,
  SettingOutlined: <SettingOutlined />,
  SafetyCertificateOutlined: <SafetyCertificateOutlined />,
};

function modulePathFor(pathname: string): string {
  if (pathname === "/approvals/new") return "/approvals/launch";
  if (pathname.startsWith("/approval-requests/")) return "/approvals/center";
  if (pathname.startsWith("/approvals/launch")) return "/approvals/launch";
  if (pathname.startsWith("/approvals/center")) return "/approvals/center";
  if (pathname.startsWith("/approvals/flows")) return "/approvals/catalog";
  if (pathname.startsWith("/approvals/data")) return "/approvals/data";
  if (pathname.startsWith("/approvals/handover")) return "/approvals/handover";
  if (pathname.startsWith("/approvals/catalog")) return "/approvals/catalog";
  if (pathname.startsWith("/approvals/access")) return "/admin/permissions";
  if (pathname.startsWith("/approvals")) return "/approvals/launch";
  if (pathname.startsWith("/reviews")) return "/approvals/center";
  if (pathname.startsWith("/approval-flows")) return "/approvals/flows";
  if (pathname.startsWith("/templates")) return "/templates";
  if (pathname.startsWith("/bundle-rules")) return "/bundle-rules";
  if (pathname.startsWith("/procurement/requirements")) return "/procurement/requirements";
  if (pathname.startsWith("/procurement/orders")) return "/procurement/orders";
  if (pathname.startsWith("/procurement/materials")) return "/procurement/orders";
  if (pathname.startsWith("/procurement/admissions")) return "/procurement/admissions";
  if (pathname.startsWith("/procurement/analysis")) return "/procurement/analysis";
  if (pathname.startsWith("/procurement")) return "/procurement";
  if (pathname.startsWith("/supplychain/suppliers")) return "/supplychain/suppliers";
  if (pathname.startsWith("/supplychain/delivery")) return "/supplychain/delivery";
  if (pathname.startsWith("/supplychain/quality")) return "/supplychain/quality";
  if (pathname.startsWith("/supplychain/exceptions")) return "/supplychain/exceptions";
  if (pathname.startsWith("/supplychain/performance")) return "/supplychain/performance";
  if (pathname.startsWith("/supplychain")) return "/supplychain";
  if (pathname.startsWith("/permission-requests")) return "/permission-requests";
  if (pathname.startsWith("/admin/permissions")) return "/admin/permissions";
  if (pathname.startsWith("/party-a")) return "/party-a";
  if (pathname.startsWith("/parties")) return "/parties";
  if (pathname.startsWith("/contracts")) return "/contracts";
  return "/dashboard";
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [modules, setModules] = useState<PermissionModuleRecord[]>([]);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [openKeys, setOpenKeys] = useState<string[]>([
    "contract-management",
    "procurement-management",
    "supplychain-management",
    "approval-management",
    "system-management",
  ]);
  const displayNameParts = (user?.display_name || "")
    .split("·")
    .map((part) => part.trim())
    .filter(Boolean);
  const displayName = displayNameParts[0] || user?.username || "OA 用户";
  const jobTitle = user?.job_title || displayNameParts[1] || "岗位未设置";

  useEffect(() => {
    if (window.innerWidth < 992) setCollapsed(true);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .permissionModules("enabled")
      .then((result) => {
        if (active) setModules(result.items);
      })
      .catch(() => {
        if (active) setModules([]);
      });
    return () => {
      active = false;
    };
  }, [user?.roles, user?.role]);

  useEffect(() => {
    let active = true;
    const load = () => {
      api
        .notifications()
        .then((result) => {
          if (!active) return;
          setNotifications(result.items);
          setUnreadCount(result.unread_count);
        })
        .catch(() => {
          if (!active) return;
          setNotifications([]);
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

  const matchedModule = useMemo(() => {
    return [...modules]
      .filter(
        (module) =>
          module.kind === "page" &&
          module.menu_path &&
          location.pathname.startsWith(module.menu_path),
      )
      .sort((left, right) => right.menu_path.length - left.menu_path.length)[0];
  }, [modules, location.pathname]);

  const currentPage = useMemo(() => {
    if (matchedModule) {
      const parent = modules.find(
        (module) => module.module_key === matchedModule.parent_key,
      );
      return parent
        ? `${parent.label} / ${matchedModule.label}`
        : matchedModule.label;
    }
    return pageNameFor(location.pathname);
  }, [matchedModule, modules, location.pathname]);

  const currentPath = matchedModule?.menu_path || modulePathFor(location.pathname);

  const menuItems = useMemo<MenuProps["items"]>(() => {
    const granted = new Set<string>(user?.permissions || []);
    const activeCategory =
      new URLSearchParams(location.search).get("category") || "";
    const canSee = (module: PermissionModuleRecord) => {
      if (module.status !== "enabled") return false;
      if (module.admin_only && !hasRole(user, "admin")) return false;
      if (module.visible_scope === "admin") return hasRole(user, "admin");
      if (module.visible_scope === "all") return true;
      if (hasRole(user, "admin")) return true;
      return !module.permission_key || granted.has(module.permission_key);
    };

    const enabled = modules.filter(
      (module) =>
        module.status === "enabled" && module.module_key !== "approval_flows",
    );
    const pages = enabled.filter(
      (module) =>
        module.kind === "page" && module.menu_path && canSee(module),
    );
    const groups = enabled.filter((module) => module.kind === "group");

    const launchLabel = (
      <Popover
        trigger="hover"
        placement="rightTop"
        mouseEnterDelay={0.15}
        classNames={{ root: "approval-category-popover" }}
        content={
          <div className="approval-category-menu">
            <div className="approval-category-menu-head">
              <strong>审批分类</strong>
              <span>选择分类筛选审批</span>
            </div>
            <button
              type="button"
              className={activeCategory ? "" : "active"}
              onClick={(event) => {
                event.stopPropagation();
                navigate("/approvals/launch");
              }}
            >
              全部审批
            </button>
            {APPROVAL_CATEGORIES.map((category) => (
              <button
                type="button"
                key={category}
                className={activeCategory === category ? "active" : ""}
                onClick={(event) => {
                  event.stopPropagation();
                  navigate(
                    `/approvals/launch?category=${encodeURIComponent(category)}`,
                  );
                }}
              >
                {category}
              </button>
            ))}
          </div>
        }
      >
        <span className="approval-launch-menu-label">发起审批</span>
      </Popover>
    );

    const pageItem = (module: PermissionModuleRecord) => ({
      key: module.menu_path,
      icon: MODULE_ICONS[module.icon] || <AppstoreOutlined />,
      label:
        module.module_key === "approvals_launch"
          ? launchLabel
          : module.label,
    });

    const topLevel: {
      sort: number;
      item: NonNullable<MenuProps["items"]>[number];
    }[] = [];

    pages
      .filter((module) => !module.parent_key)
      .forEach((module) =>
        topLevel.push({ sort: module.sort_order, item: pageItem(module) }),
      );

    groups.forEach((group) => {
      const children = pages
        .filter((module) => module.parent_key === group.module_key)
        .sort((left, right) => left.sort_order - right.sort_order)
        .map(pageItem);
      if (!children.length) return;
      topLevel.push({
        sort: group.sort_order,
        item: {
          key: group.module_key,
          icon: MODULE_ICONS[group.icon] || <AppstoreOutlined />,
          label: group.label,
          children,
        },
      });
    });

    return topLevel
      .sort((left, right) => left.sort - right.sort)
      .map((entry) => entry.item);
  }, [modules, user?.permissions, user?.roles, user?.role, location.search, navigate]);

  const selectedKey = currentPath;

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  const refreshNotifications = () => {
    api
      .notifications()
      .then((result) => {
        setNotifications(result.items);
        setUnreadCount(result.unread_count);
      })
      .catch(() => undefined);
  };

  const markNotificationsRead = () => {
    const keys = notifications
      .filter((item) => !item.read)
      .flatMap((item) => item.keys);
    if (!unreadCount || !keys.length) return;
    api
      .markNotificationsRead(keys)
      .then(() => {
        setNotifications((items) =>
          items.map((item) => ({ ...item, read: true })),
        );
        setUnreadCount(0);
      })
      .catch(() => undefined);
  };

  const openNotification = (item: NotificationItem) => {
    setNotificationOpen(false);
    markNotificationsRead();
    navigate(item.link, item.link_state ? { state: item.link_state } : undefined);
  };

  const notificationPanel = (
    <div className="notifications-panel">
      <div className="notifications-head">
        <strong>消息通知</strong>
        {unreadCount ? (
          <button
            type="button"
            className="notifications-mark-read"
            onClick={markNotificationsRead}
          >
            全部标为已读
          </button>
        ) : (
          <span>{notifications.length} 条</span>
        )}
      </div>
      {notifications.length ? (
        <div className="notification-list">
          {notifications.map((item) => (
            <button
              type="button"
              className={`notification-item${item.read ? "" : " notification-unread"}`}
              key={item.id}
              onClick={() => openNotification(item)}
            >
              <span className={`notification-dot notification-${item.kind}`} />
              <span className="notification-copy">
                <strong>{item.title}</strong>
                <span>{item.description}</span>
                <small>{formatDateTime(item.created_at)}</small>
              </span>
              {!item.read && <span className="notification-flag">未读</span>}
            </button>
          ))}
        </div>
      ) : (
        <div className="notifications-empty">暂无新消息</div>
      )}
    </div>
  );

  return (
    <Layout className="app-layout">
      <Sider
        width={252}
        collapsedWidth={0}
        trigger={null}
        collapsible
        collapsed={collapsed}
        onBreakpoint={(broken) => setCollapsed(broken)}
        className="app-sider"
      >
        <div className="sider-inner">
          <div className="app-brand" onClick={() => navigate("/dashboard")}>
            <div className="brand-mark">
              <img src={brandLogo} alt="绵绵的羊" className="brand-logo" />
            </div>
            <div>
              <div className="brand-title">绵绵聚道</div>
              <div className="brand-subtitle">MMDY WORKSPACE</div>
            </div>
          </div>

          <Menu
            theme="light"
            mode="inline"
            selectedKeys={[selectedKey]}
            openKeys={openKeys}
            onOpenChange={(keys) => setOpenKeys(keys)}
            items={menuItems}
            className="app-menu"
            onClick={({ key }) => {
              navigate(key);
              if (window.innerWidth < 992) setCollapsed(true);
            }}
          />

          <div className="sider-spacer" />
        </div>
      </Sider>

      <Layout className="main-layout">
        <Header className="app-topbar">
          <div className="topbar-left">
            <Button
              type="text"
              className="collapse-button"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((value) => !value)}
            />
            <div className="topbar-breadcrumb">
              <span>绵绵聚道</span>
              <span className="crumb-divider">/</span>
              <strong>
                <Link to={currentPath} className="crumb-current-link">
                  {currentPage}
                </Link>
              </strong>
            </div>
          </div>
          <div className="topbar-right">
            <div className="topbar-date">{dayjs().format("YYYY年M月D日")}</div>
            <Tag className="phase-tag">内部系统</Tag>
            <Popover
              trigger="click"
              placement="bottomRight"
              open={notificationOpen}
              onOpenChange={(open) => {
                setNotificationOpen(open);
                if (open) refreshNotifications();
              }}
              content={notificationPanel}
              classNames={{ root: "notifications-popover" }}
            >
              <Badge count={unreadCount} size="small" offset={[-2, 4]}>
                <Button type="text" shape="circle" icon={<BellOutlined />} className="topbar-icon" />
              </Badge>
            </Popover>
            <Dropdown
              trigger={["click"]}
              menu={{
                items: [
                  {
                    key: "info",
                    disabled: true,
                    label: (
                      <div className="dropdown-user-card">
                        <strong>{displayName}</strong>
                        <span>
                          {[user?.department, jobTitle].filter(Boolean).join(" · ")}
                        </span>
                      </div>
                    ),
                  },
                  { type: "divider" },
                  {
                    key: "logout",
                    icon: <LogoutOutlined />,
                    label: "退出登录",
                    onClick: handleLogout,
                  },
                ],
              }}
            >
              <button type="button" className="topbar-user">
                <Avatar
                  size={38}
                  src={user?.avatar_url || undefined}
                  className={`user-avatar role-${roleTone(userRoles(user)[0])}`}
                >
                  {initials(user?.display_name)}
                </Avatar>
                <span>{`${displayName} | ${jobTitle}`}</span>
              </button>
            </Dropdown>
          </div>
        </Header>
        <Content className="app-content">
          <div
            className={`content-container ${
              location.pathname === "/dashboard" ? "content-container-workbench" : ""
            }`}
          >
            <Outlet />
          </div>
        </Content>
      </Layout>
    </Layout>
  );
}
