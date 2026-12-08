import {
  AuditOutlined,
  FileTextOutlined,
  FormOutlined,
  RightOutlined,
  SearchOutlined,
  ShoppingOutlined,
  TeamOutlined,
  WalletOutlined,
} from "@ant-design/icons";
import { message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";

interface LaunchData {
  categories: string[];
  catalog: { id: number; name: string; category: string }[];
  templates: { id: number; name: string; category: string }[];
  access: {
    can_use: boolean;
    item_scope: "all" | "custom";
    items: string[];
  };
}

function categoryIcon(category: string) {
  if (category === "采购与供应链") return <ShoppingOutlined />;
  if (category === "财务与资金") return <WalletOutlined />;
  if (category === "合同及用章") return <FileTextOutlined />;
  if (category === "账号与权限") return <AuditOutlined />;
  if (category === "人事与绩效") return <TeamOutlined />;
  return <FormOutlined />;
}

export function MobileApprovalLaunchPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<LaunchData | null>(null);
  const [category, setCategory] = useState("全部");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api
      .approvalLaunchData()
      .then((result) => {
        if (active) setData(result);
      })
      .catch((caught) => {
        if (active) {
          setError(
            caught instanceof ApiError ? caught.message : "发起审批加载失败",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const entries = useMemo(() => {
    if (!data) return [];
    const items = [
      ...data.templates.map((item) => ({
        ...item,
        kind: "template" as const,
        category: "合同及用章",
      })),
      ...data.catalog.map((item) => ({ ...item, kind: "catalog" as const })),
    ];
    const keyword = query.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== "全部" && item.category !== category) return false;
      if (!keyword) return true;
      return `${item.name} ${item.category}`.toLowerCase().includes(keyword);
    });
  }, [category, data, query]);

  const categories = useMemo(() => {
    if (!data) return ["全部"];
    return ["全部", ...data.categories];
  }, [data]);

  const openEntry = (kind: "template" | "catalog", id: number, name: string) => {
    if (!data?.access.can_use) {
      message.warning("审批使用权未开通，请联系管理员");
      return;
    }
    if (kind === "catalog") {
      navigate(`/approvals/new?catalog=${id}`);
      return;
    }
    message.info(`「${name}」合同起草请使用桌面端完成`);
  };

  return (
    <div className="mobile-page-body">
      <section className="mobile-review-summary">
        <div>
          <span>APPROVAL HUB</span>
          <strong>{loading ? "…" : (data?.catalog.length || 0) + (data?.templates.length || 0)}</strong>
          <small>项审批可发起</small>
        </div>
        <span className="mobile-review-mark">
          <FormOutlined />
        </span>
      </section>

      <div className="mobile-search">
        <SearchOutlined />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索审批名称"
        />
      </div>

      <div className="mobile-filter-row">
        {categories.map((item) => (
          <button
            type="button"
            key={item}
            className={category === item ? "active" : ""}
            onClick={() => setCategory(item)}
          >
            {item}
          </button>
        ))}
      </div>

      {error && <div className="mobile-empty-note">{error}</div>}

      <div className="mobile-section-head mobile-list-head">
        <div>
          <span>AVAILABLE</span>
          <h3>可发起审批</h3>
        </div>
        <button type="button" onClick={() => navigate("/approvals/center")}>
          审批中心 <RightOutlined />
        </button>
      </div>

      <section className="mobile-quick-grid">
        {entries.map((item) => (
          <button
            type="button"
            key={`${item.kind}-${item.id}`}
            onClick={() => openEntry(item.kind, item.id, item.name)}
          >
            <span className="mobile-quick-icon sage">
              {categoryIcon(item.category)}
            </span>
            <strong>{item.name}</strong>
            <small>{item.category}</small>
          </button>
        ))}
      </section>

      {!loading && entries.length === 0 && (
        <div className="mobile-empty-note">没有匹配的审批</div>
      )}
    </div>
  );
}
