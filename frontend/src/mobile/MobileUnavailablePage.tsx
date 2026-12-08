import { DesktopOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { switchToDesktopMode } from "./useIsMobile";

export function MobileUnavailablePage() {
  const navigate = useNavigate();
  return (
    <div className="mobile-page-body">
      <div className="mobile-unavailable">
        <span><DesktopOutlined /></span>
        <strong>该模块暂未适配移动端</strong>
        <p>合同模板、主体信息和员工管理等复杂功能，建议在电脑端完成。</p>
        <button type="button" onClick={() => navigate("/dashboard")}>返回工作台</button>
        <button type="button" className="ghost" onClick={switchToDesktopMode}>切换桌面版</button>
      </div>
    </div>
  );
}
