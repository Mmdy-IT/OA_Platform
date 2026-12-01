import {
  BellOutlined,
  CloseOutlined,
  DesktopOutlined,
  MenuOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { message } from "antd";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import type { DashboardData } from "../types";
import { switchToDesktopMode } from "./useIsMobile";
import { useMobileNav } from "./MobileLayout";

export function MobileMyPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { openModules } = useMobileNav();
  const [stats, setStats] = useState<DashboardData["stats"] | null>(null);

  useEffect(() => {
    let active = true;
    api
      .dashboard()
      .then((result) => {
        if (active) setStats(result.stats);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="mobile-page-body">
      <section className="mobile-profile-card">
        <div className="mobile-profile-main">
          <span className="mobile-profile-avatar">
            {user?.avatar_url ? (
              <img src={user.avatar_url} alt={user.display_name || "头像"} />
            ) : (
              user?.display_name?.slice(0, 1) || "我"
            )}
          </span>
          <div>
            <strong>{user?.display_name || user?.username}</strong>
            <span>{[user?.job_title, user?.department].filter(Boolean).join(" · ") || "岗位未设置"}</span>
            <small>已绑定飞书 · {user?.permissions.length || 0} 个模块权限</small>
          </div>
          <RightOutlined />
        </div>
        <div className="mobile-profile-stats">
          <div><strong>{stats?.total ?? "—"}</strong><span>我的合同</span></div>
          <div><strong>{stats?.pending ?? "—"}</strong><span>待办</span></div>
          <div><strong>{stats?.approved ?? "—"}</strong><span>已通过</span></div>
          <div><strong>{stats?.draft ?? "—"}</strong><span>草稿</span></div>
        </div>
      </section>

      <section className="mobile-my-menu">
        <button type="button" onClick={() => message.info("个人信息编辑待接入")}>
          <span><UserOutlined /></span>
          <div><strong>个人信息</strong><small>姓名、部门、岗位</small></div>
          <RightOutlined />
        </button>
        <button type="button" onClick={() => message.info("消息中心待接入")}>
          <span><BellOutlined /></span>
          <div><strong>消息通知</strong><small>审批、合同与系统消息</small></div>
          <RightOutlined />
        </button>
        <button type="button" onClick={() => message.info("权限申请建议在桌面端完成。")}>
          <span><SafetyCertificateOutlined /></span>
          <div><strong>权限申请</strong><small>申请开通子模块权限</small></div>
          <RightOutlined />
        </button>
        <button type="button" onClick={openModules}>
          <span><MenuOutlined /></span>
          <div><strong>全部功能</strong><small>合同、采购、供应链</small></div>
          <RightOutlined />
        </button>
      </section>

      <section className="mobile-my-menu">
        <button type="button" onClick={switchToDesktopMode}>
          <span><DesktopOutlined /></span>
          <div><strong>切换桌面版</strong><small>使用完整编辑和预览</small></div>
          <RightOutlined />
        </button>
        <button type="button" className="mobile-my-danger" onClick={handleLogout}>
          <span><CloseOutlined /></span>
          <div><strong>退出登录</strong><small>当前账号</small></div>
          <RightOutlined />
        </button>
      </section>
    </div>
  );
}
