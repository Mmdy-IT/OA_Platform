import { EyeOutlined, InboxOutlined } from "@ant-design/icons";
import { Button, Table, Tabs, Tag, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { hasPermission, useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import type { ContractStatus, ContractSummary } from "../types";
import { formatDateTime } from "../utils";

const STATUS_LABEL: Record<ContractStatus, string> = {
  draft: "草稿",
  pending: "审批中",
  approved: "已通过",
  rejected: "已驳回",
};

export function ApprovalCenterPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canReview = hasPermission(user, "reviews");
  const [todo, setTodo] = useState<ContractSummary[]>([]);
  const [done, setDone] = useState<ContractSummary[]>([]);
  const [mine, setMine] = useState<ContractSummary[]>([]);
  const [other, setOther] = useState<ContractSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState("todo");

  useEffect(() => {
    let active = true;
    const requests = [
      api.contracts({ status: "pending" }),
      api.contracts(),
      canReview ? api.contracts({ scope: "all", status: "pending" }) : Promise.resolve({ items: [], total: 0 }),
      canReview ? api.contracts({ scope: "all", status: "approved" }) : Promise.resolve({ items: [], total: 0 }),
      canReview ? api.contracts({ scope: "all", status: "rejected" }) : Promise.resolve({ items: [], total: 0 }),
      canReview ? api.contracts({ scope: "all" }) : Promise.resolve({ items: [], total: 0 }),
    ] as const;
    Promise.all(requests)
      .then(([pendingMine, myAll, pendingAll, approvedAll, rejectedAll, all]) => {
        if (!active) return;
        setTodo(canReview ? pendingAll.items : pendingMine.items);
        setMine(myAll.items);
        setDone(
          [...approvedAll.items, ...rejectedAll.items].filter(
            (item) => item.reviewer_id === user?.id,
          ),
        );
        setOther(canReview ? all.items : myAll.items);
      })
      .catch((caught) => {
        if (active) setError(caught instanceof ApiError ? caught.message : "审批中心数据加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canReview, user?.id]);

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
    { title: "提交人", dataIndex: "creator_name", key: "creator_name", width: 140 },
    { title: "提交人部门", dataIndex: "creator_department", key: "creator_department", width: 140, render: (value: string) => value || "—" },
    {
      title: "审批状态",
      dataIndex: "status",
      key: "status",
      width: 110,
      render: (status: ContractStatus) => (
        <Tag color={status === "approved" ? "success" : status === "rejected" ? "error" : status === "pending" ? "processing" : "default"} bordered={false}>
          {STATUS_LABEL[status]}
        </Tag>
      ),
    },
    { title: "提交时间", dataIndex: "submitted_at", key: "submitted_at", width: 150, render: (value: string) => formatDateTime(value) },
    { title: "当前处理人", dataIndex: "current_handler", key: "current_handler", width: 140, render: (value: string) => value || "—" },
    {
      title: "操作",
      key: "action",
      width: 100,
      render: (_, item) => (
        <Button type="link" size="small" icon={<EyeOutlined />} onClick={() => navigate(`/contracts/${item.id}`)}>
          查看
        </Button>
      ),
    },
  ];

  const table = (data: ContractSummary[], empty: string) => (
    <Table
      rowKey="id"
      loading={loading}
      columns={columns}
      dataSource={data}
      pagination={{ pageSize: 10, showSizeChanger: false }}
      scroll={{ x: 1180 }}
      locale={{ emptyText: empty }}
    />
  );

  const items = useMemo(
    () => [
      { key: "todo", label: `待办 (${todo.length})`, children: table(todo, "暂无待办审批") },
      { key: "done", label: `已办 (${done.length})`, children: table(done, "暂无已办审批") },
      {
        key: "cc",
        label: "抄送我 (0)",
        children: <div className="approval-center-cc"><InboxOutlined /><strong>暂无抄送审批</strong><span>抄送功能将在后续审批配置中启用</span></div>,
      },
      { key: "mine", label: `已发起 (${mine.length})`, children: table(mine, "暂无我发起的审批") },
      { key: "other", label: `其他 (${other.length})`, children: table(other, "暂无其他审批") },
    ],
    [todo, done, mine, other, loading],
  );

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="APPROVAL CENTER"
        title="审批中心"
        description="查看待办、已办、抄送、我发起的和其他审批。审批详情仍在合同详情页完成。"
      />
      {error && <div className="inline-error">{error}</div>}
      <div className="panel approval-center-tabs">
        <Tabs activeKey={activeTab} onChange={setActiveTab} items={items} />
      </div>
    </div>
  );
}
