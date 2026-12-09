import { DeleteOutlined, EyeOutlined, SearchOutlined } from "@ant-design/icons";
import { Button, Input, Modal, Select, Table, Tag, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { hasRole } from "../roles";
import { PageHeader } from "../components/PageHeader";
import type { ContractStatus, ContractSummary } from "../types";
import { formatDateTime } from "../utils";

const STATUS_OPTIONS = [
  { label: "全部状态", value: "" },
  { label: "草稿", value: "draft" },
  { label: "审批中", value: "pending" },
  { label: "已通过", value: "approved" },
  { label: "已驳回", value: "rejected" },
  { label: "已撤销", value: "canceled" },
];

const STATUS_LABEL: Record<ContractStatus, string> = {
  draft: "草稿",
  pending: "审批中",
  approved: "已通过",
  rejected: "已驳回",
  canceled: "已撤销",
};

export function ApprovalDataPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canViewAll = hasRole(user, "系统管理员");
  const [items, setItems] = useState<ContractSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [department, setDepartment] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const [contractResult, genericResult] = await Promise.all([
        api.contracts({
          scope: canViewAll ? "all" : "mine",
          status: status || undefined,
        }),
        api.genericApprovals({
          scope: canViewAll ? "all" : "mine",
          status: status || undefined,
        }),
      ]);
      setItems([...contractResult.items, ...genericResult.items]);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "审批数据加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewAll, status]);

  const categories = useMemo(
    () => Array.from(new Set(items.map((item) => item.template_category).filter(Boolean))),
    [items],
  );
  const departments = useMemo(
    () => Array.from(new Set(items.map((item) => item.creator_department).filter(Boolean))),
    [items],
  );

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return items.filter((item) => {
      if (category && item.template_category !== category) return false;
      if (department && item.creator_department !== department) return false;
      if (!keyword) return true;
      return `${item.title} ${item.contract_no} ${item.creator_name} ${item.creator_department}`
        .toLowerCase()
        .includes(keyword);
    });
  }, [items, query, category, department]);

  const remove = (item: ContractSummary) => {
    Modal.confirm({
      title: "删除审批记录？",
      content: `删除后将同时删除「${item.title}」的审批记录和附件，操作不可恢复。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          if (item.source === "generic") {
            await api.deleteGenericApproval(item.id);
          } else {
            await api.deleteContract(item.id);
          }
          message.success("审批记录已删除");
          await load();
        } catch (caught) {
          message.error(caught instanceof ApiError ? caught.message : "删除失败");
        }
      },
    });
  };

  const columns: ColumnsType<ContractSummary> = [
    {
      title: "审批名称",
      key: "title",
      render: (_, item) => (
        <div className="approval-center-table-title">
          <strong>{item.title}</strong>
          <small>{item.template_name}</small>
        </div>
      ),
    },
    {
      title: "申请编号",
      dataIndex: "contract_no",
      key: "contract_no",
      width: 170,
      render: (value: string, item) => value || (item.template_category === "通用类" ? "配套通用合同" : "—"),
    },
    { title: "提交人", dataIndex: "creator_name", key: "creator_name", width: 130 },
    { title: "提交人部门", dataIndex: "creator_department", key: "creator_department", width: 130, render: (value: string) => value || "—" },
    {
      title: "审批状态",
      dataIndex: "status",
      key: "status",
      width: 105,
      render: (value: ContractStatus) => (
        <Tag color={value === "approved" ? "success" : value === "rejected" ? "error" : value === "pending" ? "processing" : "default"} bordered={false}>
          {STATUS_LABEL[value]}
        </Tag>
      ),
    },
    { title: "提交时间", dataIndex: "submitted_at", key: "submitted_at", width: 145, render: (value: string) => formatDateTime(value) },
    { title: "完成时间", dataIndex: "reviewed_at", key: "reviewed_at", width: 145, render: (value: string) => formatDateTime(value) },
    { title: "当前处理人", dataIndex: "current_handler", key: "current_handler", width: 130, render: (value: string) => value || "—" },
    {
      title: "操作",
      key: "action",
      width: 150,
      fixed: "right",
      render: (_, item) => (
        <div className="approval-flow-actions">
          <Button
            type="link"
            size="small"
            icon={<EyeOutlined />}
            onClick={() =>
              navigate(
                item.source === "generic"
                  ? `/approval-requests/${item.id}`
                  : `/contracts/${item.id}`,
                { state: { from: "data" } },
              )
            }
          >
            查看
          </Button>
          <Button
            type="link"
            size="small"
            danger
            icon={<DeleteOutlined />}
            onClick={() => remove(item)}
            disabled={
              item.source === "generic" &&
              item.status !== "draft" &&
              item.status !== "canceled" &&
              item.status !== "rejected"
            }
          >
            删除
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="APPROVAL DATA"
        title="数据管理"
        description={canViewAll ? "管理员可查看所有审批记录。" : "当前仅展示你本人发起的审批记录。"}
      />
      <div className="panel approval-flow-panel">
        <div className="approval-data-filters">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索审批名称、编号或提交人"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            style={{ width: 280 }}
          />
          <Select value={status} onChange={setStatus} options={STATUS_OPTIONS} style={{ width: 140 }} />
          <Select
            allowClear
            value={category || undefined}
            onChange={(value) => setCategory(value || "")}
            placeholder="全部分类"
            options={categories.map((item) => ({ label: item, value: item }))}
            style={{ width: 160 }}
          />
          <Select
            allowClear
            value={department || undefined}
            onChange={(value) => setDepartment(value || "")}
            placeholder="全部部门"
            options={departments.map((item) => ({ label: item, value: item }))}
            style={{ width: 160 }}
          />
        </div>
        <Table
          rowKey={(record) => `${record.source || "contract"}:${record.id}`}
          loading={loading}
          columns={columns}
          dataSource={filtered}
          scroll={{ x: 1280 }}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          locale={{ emptyText: "暂无审批记录" }}
        />
      </div>
    </div>
  );
}
