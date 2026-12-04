import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Modal,
  Select,
  Table,
  Tabs,
  Tag,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import { PageHeader } from "../components/PageHeader";
import type {
  ApprovalFlowUser,
  ApprovalHandoverHistory,
  ApprovalHandoverSummary,
} from "../types";
import { formatDateTime } from "../utils";

const SCOPE_LABELS: Record<string, string> = {
  pending: "待处理的审批",
  started: "已发起的审批（进行中）",
  identity: "审批身份",
  cc: "抄送人",
};

export function ApprovalHandoverPage() {
  const [activeTab, setActiveTab] = useState("handover");
  const [users, setUsers] = useState<ApprovalFlowUser[]>([]);
  const [sourceId, setSourceId] = useState<number | null>(null);
  const [summary, setSummary] = useState<ApprovalHandoverSummary[]>([]);
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [scopes, setScopes] = useState<
    ("pending" | "started" | "identity" | "cc")[]
  >([
    "pending",
    "started",
    "identity",
  ]);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<ApprovalHandoverHistory[]>([]);
  const [historyQuery, setHistoryQuery] = useState("");
  const [handoverNames, setHandoverNames] = useState<string[] | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([api.approvalHandoverUsers(), api.approvalHandoverHistory()])
      .then(([userResult, historyResult]) => {
        if (!active) return;
        setUsers(userResult.items);
        setHistory(historyResult.items);
      })
      .catch((caught) => {
        if (active) {
          message.error(
            caught instanceof ApiError ? caught.message : "审批交接数据加载失败",
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const userById = useMemo(
    () => new Map(users.map((user) => [user.id, user])),
    [users],
  );

  const querySummary = async () => {
    if (!sourceId) {
      message.warning("请选择被交接人");
      return;
    }
    setLoading(true);
    try {
      const result = await api.approvalHandoverSummary(sourceId);
      setSummary(result.items);
      setSelectedNames([]);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "查询失败");
    } finally {
      setLoading(false);
    }
  };

  const openHandover = (names: string[]) => {
    if (!names.length) {
      message.warning("请选择需要交接的审批");
      return;
    }
    setHandoverNames(names);
    setTargetId(null);
    setScopes(["pending", "started", "identity"]);
    setHandoverOpen(true);
  };

  const submitHandover = async () => {
    if (!sourceId || !targetId || !handoverNames?.length) return;
    if (!scopes.length) {
      message.warning("请至少选择一种交接内容");
      return;
    }
    setSaving(true);
    try {
      const source = userById.get(sourceId);
      const target = userById.get(targetId);
      await api.createApprovalHandover({
        source_user_id: sourceId,
        source_user_name: source?.display_name || source?.username || "",
        target_user_id: targetId,
        target_user_name: target?.display_name || target?.username || "",
        approval_names: handoverNames,
        scopes,
      });
      message.success("审批交接已完成");
      setHandoverOpen(false);
      setSelectedNames([]);
      await querySummary();
      const historyResult = await api.approvalHandoverHistory();
      setHistory(historyResult.items);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "交接失败");
    } finally {
      setSaving(false);
    }
  };

  const summaryColumns: ColumnsType<ApprovalHandoverSummary> = [
    { title: "审批名称", dataIndex: "name", key: "name" },
    {
      title: "待处理的审批",
      dataIndex: "pending_count",
      key: "pending_count",
      width: 140,
      align: "right",
    },
    {
      title: "已发起的审批（进行中）",
      dataIndex: "started_count",
      key: "started_count",
      width: 190,
      align: "right",
    },
    {
      title: "审批身份",
      dataIndex: "identity_count",
      key: "identity_count",
      width: 110,
      align: "right",
    },
    {
      title: "操作",
      key: "action",
      width: 100,
      render: (_, record) => (
        <Button type="link" size="small" onClick={() => openHandover([record.name])}>
          交接
        </Button>
      ),
    },
  ];

  const filteredHistory = useMemo(() => {
    const keyword = historyQuery.trim().toLowerCase();
    if (!keyword) return history;
    return history.filter((item) =>
      [
        item.source_user_name,
        item.target_user_name,
        item.operator_name,
        item.approval_names.join(" "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(keyword),
    );
  }, [history, historyQuery]);

  const historyColumns: ColumnsType<ApprovalHandoverHistory> = [
    {
      title: "审批名称",
      key: "approval",
      width: 230,
      render: (_, record) => (
        <span title={record.approval_names.join("、")}>
          {record.approval_names.slice(0, 2).join("、")}
          {record.approval_names.length > 2
            ? `等 ${record.approval_names.length} 条数据`
            : ""}
        </span>
      ),
    },
    { title: "被交接人", dataIndex: "source_user_name", key: "source", width: 160 },
    { title: "交接人", dataIndex: "target_user_name", key: "target", width: 160 },
    {
      title: "交接内容",
      key: "scopes",
      width: 240,
      render: (_, record) => (
        <div className="permission-request-tags">
          {record.scopes.map((scope) => (
            <Tag key={scope} bordered={false}>
              {SCOPE_LABELS[scope] || scope}
            </Tag>
          ))}
        </div>
      ),
    },
    {
      title: "操作时间",
      dataIndex: "created_at",
      key: "created_at",
      width: 160,
      render: (value: string) => formatDateTime(value),
    },
    { title: "操作人", dataIndex: "operator_name", key: "operator", width: 150 },
    {
      title: "交接状态",
      dataIndex: "status",
      key: "status",
      width: 110,
      render: (value: string) => (
        <Tag color={value === "completed" ? "success" : "processing"}>
          {value === "completed" ? "交接完成" : value}
        </Tag>
      ),
    },
  ];

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="APPROVAL HANDOVER"
        title="审批交接"
        description="适用于人员离职、调岗等场景，可交接待处理审批、已发起且未完成的审批。"
      />

      <div className="panel approval-flow-panel permission-request-page">
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: "handover",
              label: "审批交接",
              children: (
                <div className="approval-handover-panel">
                  <Alert
                    type="info"
                    showIcon
                    message="审批交接说明"
                    description="选择被交接人后查询其待处理审批和进行中的审批，再选择交接人完成转移。"
                  />
                  <div className="approval-handover-query">
                    <label>
                      被交接人 <em>*</em>
                      <Select
                        showSearch
                        optionFilterProp="label"
                        value={sourceId || undefined}
                        onChange={(value) => {
                          setSourceId(value);
                          setSummary([]);
                          setSelectedNames([]);
                        }}
                        options={users.map((user) => ({
                          value: user.id,
                          label: `${user.display_name} · ${user.department}`,
                        }))}
                        placeholder="输入姓名查询"
                      />
                    </label>
                    <Button
                      onClick={() => {
                        setSourceId(null);
                        setSummary([]);
                        setSelectedNames([]);
                      }}
                    >
                      重置
                    </Button>
                    <Button type="primary" loading={loading} onClick={() => void querySummary()}>
                      查询
                    </Button>
                    <Button
                      icon={<SwapOutlined />}
                      disabled={!selectedNames.length}
                      onClick={() => openHandover(selectedNames)}
                    >
                      批量交接
                    </Button>
                  </div>

                  <Table
                    rowKey="name"
                    loading={loading}
                    columns={summaryColumns}
                    dataSource={summary}
                    rowSelection={{
                      selectedRowKeys: selectedNames,
                      onChange: (keys) => setSelectedNames(keys as string[]),
                    }}
                    pagination={false}
                    locale={{
                      emptyText: sourceId
                        ? "没有被交接人的审批数据"
                        : "请先选择被交接人后再查询",
                    }}
                  />
                </div>
              ),
            },
            {
              key: "history",
              label: "交接记录",
              children: (
                <div className="approval-handover-panel">
                  <div className="approval-catalog-toolbar">
                    <Input.Search
                      allowClear
                      value={historyQuery}
                      onChange={(event) => setHistoryQuery(event.target.value)}
                      placeholder="搜索被交接人、交接人、操作人或审批名称"
                      style={{ width: 320 }}
                    />
                    <Tag icon={<CheckCircleOutlined />} color="success">
                      共 {filteredHistory.length} 条记录
                    </Tag>
                  </div>
                  <Table
                    rowKey="id"
                    columns={historyColumns}
                    dataSource={filteredHistory}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                    scroll={{ x: 1150 }}
                    locale={{ emptyText: "暂无审批交接记录" }}
                  />
                </div>
              ),
            },
          ]}
        />
      </div>

      <Modal
        open={handoverOpen}
        title="确认审批交接"
        width={560}
        okText="确认交接"
        cancelText="取消"
        confirmLoading={saving}
        onOk={submitHandover}
        onCancel={() => setHandoverOpen(false)}
      >
        <div className="approval-catalog-form">
          <label>
            被交接人
            <Input value={userById.get(sourceId || 0)?.display_name || ""} disabled />
          </label>
          <label>
            交接人 <em>*</em>
            <Select
              showSearch
              optionFilterProp="label"
              value={targetId || undefined}
              onChange={setTargetId}
              options={users
                .filter((user) => user.id !== sourceId)
                .map((user) => ({
                  value: user.id,
                  label: `${user.display_name} · ${user.department}`,
                }))}
              placeholder="选择交接人"
            />
          </label>
          <div>
            <strong className="approval-handover-scope-title">交接内容</strong>
            <Checkbox.Group
              value={scopes}
              onChange={(values) =>
                setScopes(
                  values as ("pending" | "started" | "identity" | "cc")[],
                )
              }
              options={[
                { label: "待处理的审批", value: "pending" },
                { label: "已发起的审批（进行中）", value: "started" },
                { label: "审批身份（节点审批人）", value: "identity" },
                { label: "抄送人", value: "cc" },
              ]}
            />
          </div>
          <div className="approval-handover-preview">
            <span>{userById.get(sourceId || 0)?.display_name || "被交接人"}</span>
            <ArrowRightOutlined />
            <span>{userById.get(targetId || 0)?.display_name || "交接人"}</span>
          </div>
          <p className="muted-text">
            将交接：{(handoverNames || []).join("、")}
          </p>
        </div>
      </Modal>
    </div>
  );
}
