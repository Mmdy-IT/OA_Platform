import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  EyeOutlined,
} from "@ant-design/icons";
import { Button, Input, Modal, Table, Tabs, Tag, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useState } from "react";
import type { Key } from "react";
import { useLocation, useNavigate } from "react-router-dom";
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
  canceled: "已撤销",
};

export function ApprovalCenterPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const canReview = hasPermission(user, "reviews");
  const [todo, setTodo] = useState<ContractSummary[]>([]);
  const [done, setDone] = useState<ContractSummary[]>([]);
  const [cc, setCc] = useState<ContractSummary[]>([]);
  const [mine, setMine] = useState<ContractSummary[]>([]);
  const [other, setOther] = useState<ContractSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState("todo");

  useEffect(() => {
    const tab = (location.state as { tab?: string } | null)?.tab;
    if (tab && ["todo", "done", "cc", "mine", "other"].includes(tab)) {
      setActiveTab(tab);
    }
  }, [location.state]);
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
  const [batchDecision, setBatchDecision] = useState<"approve" | "reject" | null>(
    null,
  );
  const [batchComment, setBatchComment] = useState("");
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    const requests = [
      api.contracts({ status: "pending" }),
      api.contracts(),
      api.contracts({ scope: "cc" }),
      canReview ? api.contracts({ scope: "all", status: "pending" }) : Promise.resolve({ items: [], total: 0 }),
      canReview ? api.contracts({ scope: "all", status: "approved" }) : Promise.resolve({ items: [], total: 0 }),
      canReview ? api.contracts({ scope: "all", status: "rejected" }) : Promise.resolve({ items: [], total: 0 }),
      canReview ? api.contracts({ scope: "all" }) : Promise.resolve({ items: [], total: 0 }),
      api.genericApprovalCenter(),
    ] as const;
    Promise.all(requests)
      .then(([pendingMine, myAll, ccItems, pendingAll, approvedAll, rejectedAll, all, generic]) => {
        if (!active) return;
        setTodo([
          ...(canReview ? pendingAll.items : pendingMine.items),
          ...generic.todo,
        ]);
        setMine([...myAll.items, ...generic.mine]);
        setCc([...ccItems.items, ...generic.cc]);
        setDone(
          [
            ...[...approvedAll.items, ...rejectedAll.items].filter(
              (item) => item.reviewer_id === user?.id,
            ),
            ...generic.done,
          ],
        );
        setOther([
          ...(canReview ? all.items : myAll.items),
          ...generic.other,
        ]);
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
  }, [canReview, refreshKey, user?.id]);

  useEffect(() => {
    if (activeTab !== "todo") setSelectedRowKeys([]);
  }, [activeTab]);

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
        <Button
          type="link"
          size="small"
          icon={<EyeOutlined />}
          onClick={() =>
            navigate(
              item.source === "generic"
                ? `/approval-requests/${item.id}`
                : `/contracts/${item.id}`,
              { state: { from: "center" } },
            )
          }
        >
          查看
        </Button>
      ),
    },
  ];

  const rowSelection = canReview
    ? {
        selectedRowKeys,
        preserveSelectedRowKeys: true,
        onChange: (keys: Key[]) => setSelectedRowKeys(keys),
        getCheckboxProps: (record: ContractSummary) => ({
          disabled:
            record.source === "generic" || record.creator_id === user?.id,
        }),
      }
    : undefined;

  const table = (
    data: ContractSummary[],
    empty: string,
    selectable = false,
  ) => (
    <Table
      rowKey={(record) => `${record.source || "contract"}:${record.id}`}
      loading={loading}
      columns={columns}
      dataSource={data}
      rowSelection={selectable ? rowSelection : undefined}
      pagination={{ pageSize: 10, showSizeChanger: false }}
      scroll={{ x: 1180 }}
      locale={{ emptyText: empty }}
    />
  );

  const submitBatchReview = async () => {
    if (!batchDecision) return;
    if (batchDecision === "reject" && !batchComment.trim()) {
      message.warning("批量驳回时请填写驳回原因");
      return;
    }
    setBatchSubmitting(true);
    try {
      const result = await api.batchReviewContracts(
        selectedRowKeys.map((key) =>
          Number(String(key).split(":").pop()),
        ),
        {
          decision: batchDecision,
          comment: batchComment.trim(),
        },
      );
      if (result.succeeded) {
        message.success(
          `已批量${batchDecision === "approve" ? "通过" : "驳回"} ${result.succeeded} 项审批`,
        );
      }
      if (result.failed) {
        Modal.warning({
          title: `${result.failed} 项审批未能处理`,
          width: 520,
          content: (
            <div className="approval-batch-failures">
              {result.results
                .filter((item) => !item.ok)
                .map((item) => (
                  <div key={item.id}>
                    <strong>合同 #{item.id}</strong>
                    <span>{item.detail || "处理失败"}</span>
                  </div>
                ))}
            </div>
          ),
          okText: "知道了",
        });
      }
      setBatchDecision(null);
      setBatchComment("");
      setSelectedRowKeys([]);
      setRefreshKey((value) => value + 1);
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "批量审批失败",
      );
    } finally {
      setBatchSubmitting(false);
    }
  };

  const items = useMemo(
    () => [
      {
        key: "todo",
        label: `待办 (${todo.length})`,
        children: (
          <div>
            {canReview && (
              <div className="approval-batch-toolbar">
                <span>已选择 {selectedRowKeys.length} 项</span>
                <Button
                  type="primary"
                  size="small"
                  icon={<CheckCircleOutlined />}
                  disabled={!selectedRowKeys.length}
                  onClick={() => {
                    setBatchComment("");
                    setBatchDecision("approve");
                  }}
                >
                  批量通过
                </Button>
                <Button
                  danger
                  size="small"
                  icon={<CloseCircleOutlined />}
                  disabled={!selectedRowKeys.length}
                  onClick={() => {
                    setBatchComment("");
                    setBatchDecision("reject");
                  }}
                >
                  批量驳回
                </Button>
                {selectedRowKeys.length > 0 && (
                  <Button
                    type="link"
                    size="small"
                    onClick={() => setSelectedRowKeys([])}
                  >
                    清空选择
                  </Button>
                )}
              </div>
            )}
            {table(todo, "暂无待办审批", canReview)}
          </div>
        ),
      },
      { key: "done", label: `已办 (${done.length})`, children: table(done, "暂无已办审批") },
      {
        key: "cc",
        label: `抄送我 (${cc.length})`,
        children: table(cc, "暂无抄送审批"),
      },
      { key: "mine", label: `已发起 (${mine.length})`, children: table(mine, "暂无我发起的审批") },
      { key: "other", label: `其他 (${other.length})`, children: table(other, "暂无其他审批") },
    ],
    [todo, done, cc, mine, other, loading, canReview, selectedRowKeys, user?.id],
  );

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="APPROVAL CENTER"
        title="审批中心"
        description="查看合同和通用审批的待办、已办、抄送及发起记录。"
      />
      {error && <div className="inline-error">{error}</div>}
      <div className="panel approval-center-tabs">
        <Tabs activeKey={activeTab} onChange={setActiveTab} items={items} />
      </div>
      <Modal
        open={!!batchDecision}
        title={
          batchDecision === "approve" ? "批量通过审批？" : "批量驳回审批？"
        }
        okText={batchDecision === "approve" ? "确认通过" : "确认驳回"}
        cancelText="取消"
        okButtonProps={{ danger: batchDecision === "reject" }}
        confirmLoading={batchSubmitting}
        onOk={submitBatchReview}
        onCancel={() => {
          if (batchSubmitting) return;
          setBatchDecision(null);
          setBatchComment("");
        }}
      >
        <div className="approval-batch-modal">
          <p>
            已选择 <strong>{selectedRowKeys.length}</strong> 项审批
          </p>
          <Input.TextArea
            rows={4}
            value={batchComment}
            onChange={(event) => setBatchComment(event.target.value)}
            maxLength={2000}
            placeholder={
              batchDecision === "reject"
                ? "请填写驳回原因（批量驳回时必填）"
                : "审批意见（选填）"
            }
          />
        </div>
      </Modal>
    </div>
  );
}
