import { Alert, Empty, Modal, Skeleton } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { PageHeader } from "../components/PageHeader";
import type { ApprovalCatalogItem, Template } from "../types";
import { isUniversalCategory } from "../utils";

interface LaunchEntry {
  key: string;
  name: string;
  kind: "catalog" | "template";
  templateId?: number;
}

const CATEGORY_ORDER = [
  "采购与供应链",
  "财务与资金",
  "合同及用章",
  "产品信息与设计",
  "账号与权限",
  "人事与绩效",
  "行政与资产",
];

export function ApprovalLaunchPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [categories, setCategories] = useState<string[]>(CATEGORY_ORDER);
  const [catalog, setCatalog] = useState<ApprovalCatalogItem[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [access, setAccess] = useState<{
    can_use: boolean;
    item_scope: "all" | "custom";
    items: string[];
  }>({ can_use: true, item_scope: "all", items: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      api.myApprovalAccess(),
      api.approvalCatalog("active"),
      api.templates({ status: "active" }),
    ])
      .then(([accessResult, catalogResult, templateResult]) => {
        if (!active) return;
        setAccess(accessResult);
        setCategories(
          catalogResult.categories.length
            ? catalogResult.categories
            : CATEGORY_ORDER,
        );
        setCatalog(catalogResult.items);
        setTemplates(
          templateResult.items.filter(
            (item) => !isUniversalCategory(item.category),
          ),
        );
      })
      .catch((caught) => {
        if (active) {
          setError(
            caught instanceof ApiError ? caught.message : "发起审批数据加载失败",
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

  const selectedCategory = searchParams.get("category") || "";

  const grouped = useMemo(() => {
    const allowed =
      access.item_scope === "custom" ? new Set(access.items) : null;
    return categories.map((category) => {
      const entries: LaunchEntry[] = [];
      if (category === "合同及用章") {
        for (const template of templates) {
          const key = `template:${template.id}`;
          if (allowed && !allowed.has(key)) continue;
          entries.push({
            key,
            name: template.name,
            kind: "template",
            templateId: template.id,
          });
        }
      }
      for (const item of catalog) {
        if (item.category !== category) continue;
        const key = `catalog:${item.id}`;
        if (allowed && !allowed.has(key)) continue;
        entries.push({
          key,
          name: item.name,
          kind: "catalog",
        });
      }
      return { category, entries };
    });
  }, [access, catalog, categories, templates]);

  useEffect(() => {
    if (!selectedCategory || loading) return;
    const timer = window.setTimeout(() => {
      document
        .getElementById(`approval-category-${selectedCategory}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [loading, selectedCategory, grouped.length, location.key]);

  const startEntry = (entry: LaunchEntry) => {
    if (!access.can_use) return;
    if (entry.kind === "template" && entry.templateId) {
      navigate(`/contracts/new?template=${entry.templateId}`);
      return;
    }
    Modal.info({
      title: `发起${entry.name}`,
      content: "该审批类型的表单字段尚未配置，请先在审批管理中完善审批定义。",
      okText: "知道了",
    });
  };

  if (loading) {
    return (
      <div className="panel">
        <Skeleton active paragraph={{ rows: 8 }} />
      </div>
    );
  }

  return (
    <div className="page-stack approval-launch-page">
      <PageHeader
        eyebrow="START APPROVAL"
        title="发起审批"
        description="选择需要发起的审批，合同模板和其他审批统一展示。"
      />

      {error && <div className="inline-error">{error}</div>}
      {!access.can_use && (
        <Alert
          type="warning"
          showIcon
          message="当前账号未开通审批使用权"
          description="请联系管理员在「系统管理 / 权限管理」中开通后再发起审批。"
        />
      )}

      <div className="approval-launch-sections">
        {grouped.map((group) => (
          <section
            className="panel approval-launch-section"
            id={`approval-category-${group.category}`}
            key={group.category}
          >
            <div className="panel-head">
              <div>
                <h3>{group.category}</h3>
              </div>
              <span className="approval-launch-count">
                {group.entries.length} 项
              </span>
            </div>

            {group.entries.length ? (
              <div className="approval-launch-grid">
                {group.entries.map((entry) => (
                  <button
                    type="button"
                    key={entry.key}
                    disabled={!access.can_use}
                    onClick={() => startEntry(entry)}
                    title={entry.name}
                  >
                    {entry.name}
                  </button>
                ))}
              </div>
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="该分类暂无可发起的审批"
              />
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
