import {
  AuditOutlined,
  CloseCircleOutlined,
  DeleteOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  SyncOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import {
  AutoComplete,
  Button,
  DatePicker,
  Input,
  Pagination,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Key } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import type {
  PurchaseOrder,
  PurchaseOrderLine,
} from "../types";
import {
  ProcurementReviewModal,
  type ProcurementReviewTarget,
} from "./ProcurementReviewModal";

const STATUS_LABEL: Record<string, string> = {
  draft: "暂存",
  pending: "已提交",
  approved: "已审核",
  rejected: "已驳回",
  canceled: "已取消",
  executing: "执行中",
  completed: "已完成",
};

const STATUS_CLASS: Record<string, string> = {
  draft: "muted",
  pending: "pending",
  approved: "done",
  rejected: "warning",
  canceled: "muted",
  executing: "running",
  completed: "done",
};

const CLOSE_LABEL: Record<string, string> = {
  normal: "正常",
  closed: "已关闭",
};

const PAGE_SIZE = 20;

export function money(value: number) {
  return `¥${Number(value || 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function StatusTag({ value }: { value: string }) {
  return (
    <Tag
      bordered={false}
      className={`proc-status proc-status-${STATUS_CLASS[value] || "muted"}`}
    >
      {STATUS_LABEL[value] || value}
    </Tag>
  );
}

interface OrderRow {
  key: string;
  order: PurchaseOrder;
  line: PurchaseOrderLine | null;
  rowSpan: number;
}

function buildRows(orders: PurchaseOrder[]): OrderRow[] {
  const rows: OrderRow[] = [];
  for (const order of orders) {
    const lines = order.lines.length ? order.lines : [null];
    lines.forEach((line, index) => {
      rows.push({
        key: `${order.id}-${index}`,
        order,
        line,
        rowSpan: index === 0 ? lines.length : 0,
      });
    });
  }
  return rows;
}

interface PurchaseOrderListProps {
  canApprove: boolean;
}

export function PurchaseOrderList({ canApprove }: PurchaseOrderListProps) {
  const navigate = useNavigate();
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [org, setOrg] = useState("");
  const [status, setStatus] = useState("");
  const [closeStatus, setCloseStatus] = useState("");
  const [dateRange, setDateRange] = useState<[string, string]>(["", ""]);
  const [page, setPage] = useState(1);
  const [selectedKeys, setSelectedKeys] = useState<Key[]>([]);
  const [review, setReview] = useState<ProcurementReviewTarget | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.purchaseOrders({
        q: keyword,
        org,
        status,
        close_status: closeStatus,
        date_from: dateRange[0],
        date_to: dateRange[1],
      });
      setOrders(result.items);
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "加载采购订单失败");
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, [closeStatus, dateRange, keyword, org, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const orgOptions = useMemo(() => {
    const names = Array.from(
      new Set(orders.map((item) => item.org_name).filter(Boolean)),
    );
    return names.map((name) => ({ value: name }));
  }, [orders]);

  const allRows = useMemo(() => buildRows(orders), [orders]);
  const pagedRows = useMemo(
    () => allRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [allRows, page],
  );
  const selectedOrders = useMemo(() => {
    const ids = new Set(selectedKeys.map((key) => String(key).split("-")[0]));
    return orders.filter((item) => ids.has(String(item.id)));
  }, [orders, selectedKeys]);
  const single = selectedOrders.length === 1 ? selectedOrders[0] : null;

  const runOnSelection = async (
    action: (order: PurchaseOrder) => Promise<unknown>,
    success: string,
  ) => {
    if (!selectedOrders.length) {
      message.warning("请先勾选采购订单");
      return;
    }
    for (const order of selectedOrders) {
      try {
        await action(order);
      } catch (error) {
        message.error(
          `${order.po_no}：${error instanceof ApiError ? error.message : "操作失败"}`,
        );
        await load();
        return;
      }
    }
    message.success(success);
    setSelectedKeys([]);
    await load();
  };

  const columns: ColumnsType<OrderRow> = [
    {
      title: "采购组织",
      key: "org_name",
      width: 150,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => row.order.org_name || "—",
    },
    {
      title: "单据编号",
      key: "po_no",
      width: 190,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => (
        <button
          type="button"
          className="po-link"
          onClick={() => navigate(`/procurement/orders/${row.order.id}/edit`)}
        >
          {row.order.po_no}
        </button>
      ),
    },
    {
      title: "订单日期",
      key: "order_date",
      width: 110,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => row.order.order_date || "—",
    },
    {
      title: "业务类型",
      key: "biz_type",
      width: 110,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => row.order.biz_type || "—",
    },
    {
      title: "订货供应商",
      key: "supplier_name",
      width: 220,
      ellipsis: true,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => row.order.supplier_name,
    },
    {
      title: "采购组",
      key: "purchase_group",
      width: 160,
      ellipsis: true,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => row.order.purchase_group || "—",
    },
    {
      title: "单据状态",
      key: "status",
      width: 100,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => <StatusTag value={row.order.status} />,
    },
    {
      title: "关闭状态",
      key: "close_status",
      width: 100,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => (
        <Tag bordered={false} className="proc-status proc-status-muted">
          {CLOSE_LABEL[row.order.close_status] || row.order.close_status}
        </Tag>
      ),
    },
    {
      title: "初始化单据",
      key: "init_bill",
      width: 100,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => row.order.trade?.init_bill || "—",
    },
    {
      title: "需求组织",
      key: "demand_org",
      width: 150,
      ellipsis: true,
      onCell: (row) => ({ rowSpan: row.rowSpan }),
      render: (_, row) => row.order.demand_org || "—",
    },
    {
      title: "物料编码",
      key: "material_code",
      width: 120,
      render: (_, row) => row.line?.material_code || "—",
    },
    {
      title: "物料名称",
      key: "material_name",
      width: 200,
      ellipsis: true,
      render: (_, row) => row.line?.material_name || "—",
    },
    {
      title: "规格型号",
      key: "spec",
      width: 160,
      ellipsis: true,
      render: (_, row) => row.line?.spec || "—",
    },
    {
      title: "数量",
      key: "quantity",
      width: 100,
      align: "right",
      render: (_, row) =>
        row.line ? Number(row.line.quantity || 0).toLocaleString("zh-CN") : "—",
    },
    {
      title: "金额",
      key: "amount",
      width: 130,
      align: "right",
      render: (_, row) => (row.line ? money(Number(row.line.amount || 0)) : "—"),
    },
  ];

  const totalQuantity = pagedRows.reduce(
    (sum, row) => sum + Number(row.line?.quantity || 0),
    0,
  );
  const totalAmount = pagedRows.reduce(
    (sum, row) => sum + Number(row.line?.amount || 0),
    0,
  );

  return (
    <div className="po-list">
      <div className="ops-toolbar">
        <Space wrap>
          <Input
            allowClear
            placeholder="搜索单据编号/订货供应商"
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
            style={{ width: 220 }}
          />
          <AutoComplete
            allowClear
            placeholder="采购组织"
            options={orgOptions}
            value={org}
            onChange={(value) => {
              setOrg(value);
              setPage(1);
            }}
            style={{ width: 180 }}
          />
          <DatePicker.RangePicker
            value={
              dateRange[0] && dateRange[1]
                ? [dayjs(dateRange[0]), dayjs(dateRange[1])]
                : null
            }
            onChange={(values) => {
              setDateRange([
                values?.[0] ? values[0].format("YYYY-MM-DD") : "",
                values?.[1] ? values[1].format("YYYY-MM-DD") : "",
              ]);
              setPage(1);
            }}
          />
          <Button
            onClick={() => {
              const start = dayjs().startOf("month");
              setDateRange([
                start.format("YYYY-MM-DD"),
                start.endOf("month").format("YYYY-MM-DD"),
              ]);
              setPage(1);
            }}
          >
            本月
          </Button>
          <Select
            allowClear
            placeholder="单据状态"
            value={status || undefined}
            onChange={(value) => {
              setStatus(value || "");
              setPage(1);
            }}
            options={Object.entries(STATUS_LABEL).map(([value, label]) => ({
              value,
              label,
            }))}
            style={{ width: 130 }}
          />
          <Select
            allowClear
            placeholder="关闭状态"
            value={closeStatus || undefined}
            onChange={(value) => {
              setCloseStatus(value || "");
              setPage(1);
            }}
            options={[
              { value: "normal", label: "正常" },
              { value: "closed", label: "已关闭" },
            ]}
            style={{ width: 120 }}
          />
        </Space>
        <Space wrap>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => navigate("/procurement/orders/new")}
          >
            新增
          </Button>
          <Button
            icon={<SendOutlined />}
            disabled={!selectedOrders.length}
            onClick={() =>
              void runOnSelection(
                (order) => api.submitPurchaseOrder(order.id),
                "已提交审批",
              )
            }
          >
            提交
          </Button>
          <Button
            icon={<AuditOutlined />}
            disabled={!canApprove || !selectedOrders.length}
            onClick={() => {
              if (!single) {
                message.warning("请勾选一张待审批的采购订单");
                return;
              }
              setReview({ type: "order", id: single.id, title: single.po_no });
            }}
          >
            审核
          </Button>
          <Popconfirm
            title="确认删除勾选的采购订单？"
            disabled={!selectedOrders.length}
            onConfirm={() =>
              void runOnSelection(
                (order) => api.deletePurchaseOrder(order.id),
                "已删除",
              )
            }
          >
            <Button
              danger
              icon={<DeleteOutlined />}
              disabled={!selectedOrders.length}
            >
              删除
            </Button>
          </Popconfirm>
          <Button
            icon={<CloseCircleOutlined />}
            disabled={!single}
            onClick={() => {
              if (!single) return;
              const closing = single.close_status !== "closed";
              void runOnSelection(
                (order) => api.closePurchaseOrder(order.id, closing),
                closing ? "已关闭" : "已反关闭",
              );
            }}
          >
            {single?.close_status === "closed" ? "反关闭" : "关闭"}
          </Button>
          <Button
            icon={<SyncOutlined />}
            disabled={!single}
            onClick={() => {
              if (!single) return;
              void runOnSelection(
                (order) => api.syncPurchaseOrderToKingdee(order.id),
                "已执行模拟同步，金蝶接口尚未接入",
              );
            }}
          >
            同步金蝶
          </Button>
          <Button
            icon={<UnorderedListOutlined />}
            onClick={() => navigate("/procurement/materials")}
          >
            物料档案
          </Button>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        </Space>
      </div>

      <Table
        rowKey="key"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={pagedRows}
        pagination={false}
        scroll={{ x: 1900 }}
        rowSelection={{
          selectedRowKeys: selectedKeys,
          onChange: setSelectedKeys,
        }}
        summary={() => (
          <Table.Summary fixed>
            <Table.Summary.Row>
              <Table.Summary.Cell index={0}>合计</Table.Summary.Cell>
              <Table.Summary.Cell index={1} colSpan={13} />
              <Table.Summary.Cell index={14} align="right">
                {totalQuantity.toLocaleString("zh-CN")}
              </Table.Summary.Cell>
              <Table.Summary.Cell index={15} align="right">
                {money(totalAmount)}
              </Table.Summary.Cell>
            </Table.Summary.Row>
          </Table.Summary>
        )}
      />

      <div className="po-list-foot">
        <span>
          共 {orders.length} 张订单 / {allRows.length} 行明细
          {selectedOrders.length ? ` · 已选 ${selectedOrders.length} 张` : ""}
        </span>
        <Pagination
          current={page}
          pageSize={PAGE_SIZE}
          total={allRows.length}
          showSizeChanger={false}
          showTotal={(total, range) =>
            `第 ${range[0]}-${range[1]} 条 / 共 ${total} 条`
          }
          onChange={setPage}
        />
      </div>

      <ProcurementReviewModal
        target={review}
        onClose={() => setReview(null)}
        onDone={() => {
          setSelectedKeys([]);
          void load();
        }}
      />
    </div>
  );
}
