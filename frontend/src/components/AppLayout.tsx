import {
  AuditOutlined,
  ApartmentOutlined,
  BellOutlined,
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
  TeamOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import { Avatar, Badge, Button, Dropdown, Layout, Menu, Popover, Tag } from "antd";
import type { MenuProps } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import brandLogo from "../assets/brand-logo-transparent.png";
import { api } from "../api";
import { useAuth } from "../auth";
import type { NotificationItem } from "../types";
import { formatDateTime, initials } from "../utils";

const { Header, Sider, Content } = Layout;

const PAGE_NAMES: Record<string, string> = {
  "/dashboard": "工作台",
  "/contract-overview": "合同管理 / 合同概览",
  "/contracts": "合同管理 / 合同列表",
  "/party-a": "合同管理 / 甲方主体信息",
  "/parties": "合同管理 / 乙方主体信息",
  "/reviews": "合同管理 / 审核工作台",
  "/templates": "合同管理 / 合同模板",
  "/approval-flows": "合同管理 / 审批流程",
  "/bundle-rules": "合同管理 / 合同包规则",
  "/procurement": "采购管理",
  "/permission-requests": "系统管理 / 权限申请",
  "/admin/permissions": "系统管理 / 权限管理",
};

function modulePathFor(pathname: string): string {
  if (pathname.startsWith("/admin/permissions")) return "/admin/permissions";
  if (pathname.startsWith("/reviews")) return "/reviews";
  if (pathname.startsWith("/templates")) return "/templates";
  if (pathname.startsWith("/approval-flows")) return "/approval-flows";
  if (pathname.startsWith("/bundle-rules")) return "/bundle-rules";
  if (pathname.startsWith("/procurement")) return "/procurement";
  if (pathname.startsWith("/permission-requests")) return "/permission-requests";
  if (pathname.startsWith("/contract-overview")) return "/contract-overview";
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
  const [notificationOpen, setNotificationOpen] = useState(false);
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
    const load = () => {
      api
        .notifications()
        .then((result) => {
          if (active) setNotifications(result.items);
        })
        .catch(() => {
          if (active) setNotifications([]);
        });
    };
    void load();
    const timer = window.setInterval(load, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const currentPage = useMemo(() => {
    const found = Object.keys(PAGE_NAMES).find((path) => location.pathname.startsWith(path));
    return found ? PAGE_NAMES[found] : "绵绵聚道";
  }, [location.pathname]);
  const currentPath = useMemo(
    () => modulePathFor(location.pathname),
    [location.pathname],
  );

  const menuItems = useMemo<MenuProps["items"]>(() => {
    const granted = new Set(user?.permissions || []);
    const items: NonNullable<MenuProps["items"]> = [];
    if (granted.has("dashboard")) {
      items.push({
        key: "/dashboard",
        icon: <DashboardOutlined />,
        label: "工作台",
      });
    }

    const contractChildren: NonNullable<MenuProps["items"]> = [];
    if (granted.has("contracts")) {
      contractChildren.push({
        key: "/contracts",
        icon: <UnorderedListOutlined />,
        label: "合同列表",
      });
    }
    if (granted.has("party_a")) {
      contractChildren.push({
        key: "/party-a",
        icon: <TeamOutlined />,
        label: "甲方主体信息",
      });
    }
    if (granted.has("parties")) {
      contractChildren.push({
        key: "/parties",
        icon: <TeamOutlined />,
        label: "乙方主体信息",
      });
    }
    if (granted.has("reviews")) {
      contractChildren.push({
        key: "/reviews",
        icon: <AuditOutlined />,
        label: "审核工作台",
      });
    }
    if (granted.has("templates")) {
      contractChildren.push({
        key: "/templates",
        icon: <FileProtectOutlined />,
        label: "合同模板",
      });
      contractChildren.push({
        key: "/bundle-rules",
        icon: <LinkOutlined />,
        label: "合同包规则",
      });
    }
    if (granted.has("approval_flows") || granted.has("templates")) {
      contractChildren.push({
        key: "/approval-flows",
        icon: <ApartmentOutlined />,
        label: "审批流程",
      });
    }
    if (contractChildren.length) {
      items.push({
        key: "/contract-overview",
        icon: <FileTextOutlined />,
        label: <Link to="/contract-overview">合同管理</Link>,
        children: contractChildren,
      });
    }

    items.push({
      key: "/procurement",
      icon: <ShoppingCartOutlined />,
      label: "采购管理",
    });

    const systemChildren: NonNullable<MenuProps["items"]> = [
      {
        key: "/permission-requests",
        icon: <FormOutlined />,
        label: "权限申请",
      },
    ];
    if (user?.role === "admin") {
      systemChildren.push({
        key: "/admin/permissions",
        icon: <SafetyCertificateOutlined />,
        label: "权限管理",
      });
    }
    if (systemChildren.length) {
      items.push({
        key: "system-management",
        icon: <SettingOutlined />,
        label: "系统管理",
        children: systemChildren,
      });
    }
    return items;
  }, [user?.permissions, user?.role]);

  const selectedKey = useMemo(
    () => modulePathFor(location.pathname),
    [location.pathname],
  );

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  const refreshNotifications = () => {
    api
      .notifications()
      .then((result) => setNotifications(result.items))
      .catch(() => undefined);
  };

  const notificationPanel = (
    <div className="notifications-panel">
      <div className="notifications-head">
        <strong>消息通知</strong>
        <span>{notifications.length} 条</span>
      </div>
      {notifications.length ? (
        <div className="notification-list">
          {notifications.map((item) => (
            <button
              type="button"
              className="notification-item"
              key={item.id}
              onClick={() => {
                setNotificationOpen(false);
                navigate(`/contracts/${item.contract_id}`);
              }}
            >
              <span className={`notification-dot notification-${item.kind}`} />
              <span className="notification-copy">
                <strong>{item.title}</strong>
                <span>{item.description}</span>
                <small>{formatDateTime(item.created_at)}</small>
              </span>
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
            defaultOpenKeys={["/contract-overview", "system-management"]}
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
              <Badge count={notifications.length} size="small" offset={[-2, 4]}>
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
                  className={`user-avatar role-${user?.role}`}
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
