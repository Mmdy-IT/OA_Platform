import {
  ApartmentOutlined,
  AuditOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SwapOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import {
  Button,
  Empty,
  Input,
  Popconfirm,
  Progress,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { hasPermission, useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import { RecordFormModal } from "../components/RecordFormModal";
import type { RecordField } from "../components/RecordFormModal";
import type {
  DeliveryMonitor,
  QualityRecord,
  SupplierProfile,
  SupplierScorecard,
  SupplyChainOverview,
  SupplyException,
} from "../types";

const SUPPLIER_STATUS: Record<string, string> = {
  active: "合作中",
  paused: "暂停合作",
  exited: "已退出",
};

const DELIVERY_STATUS: Record<string, string> = {
  on_track: "正常",
  delayed: "延期",
  completed: "已完成",
};

const QUALITY_RESULT: Record<string, string> = {
  pass: "合格",
  fail: "不合格",
  conditional: "让步接收",
};

const EXCEPTION_STATUS: Record<string, string> = {
  open: "待处理",
  processing: "处理中",
  closed: "已关闭",
};

const SEVERITY: Record<string, string> = {
  low: "低",
  medium: "中",
  high: "高",
};

const EXCEPTION_TYPE: Record<string, string> = {
  delivery: "交付异常",
  quality: "质量异常",
  other: "其他",
};

function toneFor(value: string) {
  if (["active", "completed", "pass", "closed", "A"].includes(value)) return "done";
  if (["paused", "conditional", "processing", "medium", "B"].includes(value)) return "pending";
  if (["exited", "delayed", "fail", "open", "high", "D"].includes(value)) return "warning";
  return "muted";
}

function ToneTag({ label, value }: { label: string; value: string }) {
  return (
    <Tag bordered={false} className={`proc-status proc-status-${toneFor(value)}`}>
      {label}
    </Tag>
  );
}

const TAB_PATHS: Record<string, string> = {
  overview: "/supplychain",
  suppliers: "/supplychain/suppliers",
  delivery: "/supplychain/delivery",
  quality: "/supplychain/quality",
  exceptions: "/supplychain/exceptions",
  performance: "/supplychain/performance",
};

function tabForPath(pathname: string) {
  if (pathname.endsWith("/suppliers")) return "suppliers";
  if (pathname.endsWith("/delivery")) return "delivery";
  if (pathname.endsWith("/quality")) return "quality";
  if (pathname.endsWith("/exceptions")) return "exceptions";
  if (pathname.endsWith("/performance")) return "performance";
  return "overview";
}

type EditorKind = "supplier" | "delivery" | "quality" | "exception" | "scorecard";

interface EditorState {
  kind: EditorKind;
  record: unknown;
}

const SUPPLIER_FIELDS: RecordField[] = [
  { name: "supplier_code", label: "供应商编码", required: true },
  { name: "supplier_name", label: "供应商名称", required: true },
  { name: "category", label: "供应品类" },
  {
    name: "level",
    label: "供应商等级",
    type: "select",
    options: ["A", "B", "C", "D"].map((value) => ({ label: value, value })),
  },
  {
    name: "status",
    label: "合作状态",
    type: "select",
    options: Object.entries(SUPPLIER_STATUS).map(([value, label]) => ({ value, label })),
  },
  { name: "contact_name", label: "联系人" },
  { name: "contact_phone", label: "联系方式" },
  { name: "qualification_expiry", label: "资质有效期", type: "date" },
  { name: "note", label: "备注", type: "textarea" },
];

const DELIVERY_FIELDS: RecordField[] = [
  { name: "po_no", label: "采购订单号", required: true },
  { name: "supplier_name", label: "供应商名称", required: true },
  { name: "material_name", label: "物料名称" },
  { name: "quantity", label: "订单数量", type: "number", min: 0 },
  { name: "delivered_qty", label: "已交付数量", type: "number", min: 0 },
  { name: "promised_date", label: "承诺交期", type: "date" },
  { name: "actual_date", label: "实际交期", type: "date" },
  {
    name: "status",
    label: "交付状态",
    type: "select",
    options: Object.entries(DELIVERY_STATUS).map(([value, label]) => ({ value, label })),
  },
  { name: "risk_note", label: "风险说明", type: "textarea" },
];

const QUALITY_FIELDS: RecordField[] = [
  { name: "batch_no", label: "批次号", required: true },
  { name: "supplier_name", label: "供应商名称", required: true },
  { name: "material_name", label: "物料名称" },
  { name: "inspection_type", label: "检验类型", placeholder: "来料检验 / 过程检验 / 成品检验" },
  {
    name: "result",
    label: "检验结果",
    type: "select",
    options: Object.entries(QUALITY_RESULT).map(([value, label]) => ({ value, label })),
  },
  { name: "defect_rate", label: "不良率（%）", type: "number", min: 0, max: 100, step: 0.01 },
  { name: "inspected_at", label: "检验日期", type: "date" },
  { name: "note", label: "备注", type: "textarea" },
];

const EXCEPTION_FIELDS: RecordField[] = [
  {
    name: "exception_type",
    label: "异常类型",
    type: "select",
    options: Object.entries(EXCEPTION_TYPE).map(([value, label]) => ({ value, label })),
  },
  { name: "title", label: "异常标题", required: true },
  { name: "supplier_name", label: "供应商名称" },
  {
    name: "severity",
    label: "严重程度",
    type: "select",
    options: Object.entries(SEVERITY).map(([value, label]) => ({ value, label })),
  },
  {
    name: "status",
    label: "处理状态",
    type: "select",
    options: Object.entries(EXCEPTION_STATUS).map(([value, label]) => ({ value, label })),
  },
  { name: "owner", label: "责任人" },
  { name: "due_date", label: "要求完成日期", type: "date" },
  { name: "description", label: "异常说明", type: "textarea" },
];

const SCORECARD_FIELDS: RecordField[] = [
  { name: "supplier_name", label: "供应商名称", required: true },
  { name: "period", label: "评价周期", required: true, placeholder: "例如：2026-12" },
  { name: "otif", label: "OTIF（%）", type: "number", min: 0, max: 100, step: 0.1 },
  { name: "pass_rate", label: "批次合格率（%）", type: "number", min: 0, max: 100, step: 0.1 },
  { name: "response_rate", label: "响应及时率（%）", type: "number", min: 0, max: 100, step: 0.1 },
  { name: "note", label: "评价说明", type: "textarea" },
];

export function SupplyChainPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const activeTab = tabForPath(location.pathname);

  const [overview, setOverview] = useState<SupplyChainOverview | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierProfile[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryMonitor[]>([]);
  const [quality, setQuality] = useState<QualityRecord[]>([]);
  const [exceptions, setExceptions] = useState<SupplyException[]>([]);
  const [scorecards, setScorecards] = useState<SupplierScorecard[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const canSuppliers =
    hasPermission(user, "supplychain_suppliers") || hasPermission(user, "supplychain");
  const canDelivery =
    hasPermission(user, "supplychain_delivery") || hasPermission(user, "supplychain");
  const canQuality =
    hasPermission(user, "supplychain_quality") || hasPermission(user, "supplychain");
  const canExceptions =
    hasPermission(user, "supplychain_exceptions") || hasPermission(user, "supplychain");
  const canPerformance =
    hasPermission(user, "supplychain_performance") || hasPermission(user, "supplychain");

  const load = async () => {
    setLoading(true);
    const tasks: Promise<void>[] = [];
    if (hasPermission(user, "supplychain")) {
      tasks.push(
        api.supplyChainOverview().then(setOverview).catch(() => setOverview(null)),
      );
    }
    if (canSuppliers) {
      tasks.push(
        api
          .supplierProfiles()
          .then((result) => setSuppliers(result.items))
          .catch(() => setSuppliers([])),
      );
    }
    if (canDelivery) {
      tasks.push(
        api
          .deliveryMonitors()
          .then((result) => setDeliveries(result.items))
          .catch(() => setDeliveries([])),
      );
    }
    if (canQuality) {
      tasks.push(
        api
          .qualityRecords()
          .then((result) => setQuality(result.items))
          .catch(() => setQuality([])),
      );
    }
    if (canExceptions) {
      tasks.push(
        api
          .supplyExceptions()
          .then((result) => setExceptions(result.items))
          .catch(() => setExceptions([])),
      );
    }
    if (canPerformance) {
      tasks.push(
        api
          .supplierScorecards()
          .then((result) => setScorecards(result.items))
          .catch(() => setScorecards([])),
      );
    }
    await Promise.all(tasks);
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const openCreate = (kind: EditorKind) => {
    setEditor({ kind, record: null });
    setEditorOpen(true);
  };

  const openEdit = (kind: EditorKind, record: unknown) => {
    setEditor({ kind, record });
    setEditorOpen(true);
  };

  const saveEditor = async (values: Record<string, unknown>) => {
    if (!editor) return;
    setSaving(true);
    try {
      if (editor.kind === "supplier") {
        const payload = {
          supplier_code: String(values.supplier_code || ""),
          supplier_name: String(values.supplier_name || ""),
          category: String(values.category || ""),
          level: (values.level || "B") as SupplierProfile["level"],
          status: (values.status || "active") as SupplierProfile["status"],
          contact_name: String(values.contact_name || ""),
          contact_phone: String(values.contact_phone || ""),
          qualification_expiry: String(values.qualification_expiry || ""),
          note: String(values.note || ""),
        };
        if (editor.record) {
          await api.updateSupplierProfile((editor.record as SupplierProfile).id, payload);
        } else {
          await api.createSupplierProfile(payload);
        }
      } else if (editor.kind === "delivery") {
        const payload = {
          po_no: String(values.po_no || ""),
          supplier_name: String(values.supplier_name || ""),
          material_name: String(values.material_name || ""),
          quantity: Number(values.quantity || 0),
          delivered_qty: Number(values.delivered_qty || 0),
          promised_date: String(values.promised_date || ""),
          actual_date: String(values.actual_date || ""),
          status: (values.status || "on_track") as DeliveryMonitor["status"],
          risk_note: String(values.risk_note || ""),
        };
        if (editor.record) {
          await api.updateDeliveryMonitor((editor.record as DeliveryMonitor).id, payload);
        } else {
          await api.createDeliveryMonitor(payload);
        }
      } else if (editor.kind === "quality") {
        const payload = {
          batch_no: String(values.batch_no || ""),
          supplier_name: String(values.supplier_name || ""),
          material_name: String(values.material_name || ""),
          inspection_type: String(values.inspection_type || "来料检验"),
          result: (values.result || "pass") as QualityRecord["result"],
          defect_rate: Number(values.defect_rate || 0),
          inspected_at: String(values.inspected_at || ""),
          note: String(values.note || ""),
        };
        if (editor.record) {
          await api.updateQualityRecord((editor.record as QualityRecord).id, payload);
        } else {
          await api.createQualityRecord(payload);
        }
      } else if (editor.kind === "exception") {
        const payload = {
          exception_type: (values.exception_type || "delivery") as SupplyException["exception_type"],
          title: String(values.title || ""),
          supplier_name: String(values.supplier_name || ""),
          severity: (values.severity || "medium") as SupplyException["severity"],
          status: (values.status || "open") as SupplyException["status"],
          owner: String(values.owner || ""),
          due_date: String(values.due_date || ""),
          description: String(values.description || ""),
        };
        if (editor.record) {
          await api.updateSupplyException((editor.record as SupplyException).id, payload);
        } else {
          await api.createSupplyException(payload);
        }
      } else {
        const payload = {
          supplier_name: String(values.supplier_name || ""),
          period: String(values.period || ""),
          otif: Number(values.otif || 0),
          pass_rate: Number(values.pass_rate || 0),
          response_rate: Number(values.response_rate || 0),
          note: String(values.note || ""),
        };
        if (editor.record) {
          await api.updateSupplierScorecard((editor.record as SupplierScorecard).id, payload);
        } else {
          await api.createSupplierScorecard(payload);
        }
      }
      message.success("已保存");
      setEditorOpen(false);
      setEditor(null);
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (kind: EditorKind, record: unknown) => {
    try {
      if (kind === "supplier") await api.deleteSupplierProfile((record as SupplierProfile).id);
      if (kind === "delivery") await api.deleteDeliveryMonitor((record as DeliveryMonitor).id);
      if (kind === "quality") await api.deleteQualityRecord((record as QualityRecord).id);
      if (kind === "exception") await api.deleteSupplyException((record as SupplyException).id);
      if (kind === "scorecard") await api.deleteSupplierScorecard((record as SupplierScorecard).id);
      message.success("已删除");
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "删除失败");
    }
  };

  const filteredSuppliers = useMemo(
    () =>
      suppliers.filter((item) => {
        if (statusFilter && item.status !== statusFilter) return false;
        const text = `${item.supplier_code} ${item.supplier_name} ${item.category} ${item.contact_name}`;
        return text.toLowerCase().includes(keyword.trim().toLowerCase());
      }),
    [keyword, statusFilter, suppliers],
  );

  const filteredDeliveries = useMemo(
    () =>
      deliveries.filter((item) => {
        if (statusFilter && item.status !== statusFilter) return false;
        const text = `${item.po_no} ${item.supplier_name} ${item.material_name}`;
        return text.toLowerCase().includes(keyword.trim().toLowerCase());
      }),
    [deliveries, keyword, statusFilter],
  );

  const filteredQuality = useMemo(
    () =>
      quality.filter((item) => {
        if (statusFilter && item.result !== statusFilter) return false;
        const text = `${item.batch_no} ${item.supplier_name} ${item.material_name}`;
        return text.toLowerCase().includes(keyword.trim().toLowerCase());
      }),
    [keyword, quality, statusFilter],
  );

  const filteredExceptions = useMemo(
    () =>
      exceptions.filter((item) => {
        if (statusFilter && item.status !== statusFilter) return false;
        const text = `${item.exception_no} ${item.title} ${item.supplier_name} ${item.owner}`;
        return text.toLowerCase().includes(keyword.trim().toLowerCase());
      }),
    [exceptions, keyword, statusFilter],
  );

  const filteredScorecards = useMemo(
    () =>
      scorecards.filter((item) => {
        if (statusFilter && item.level !== statusFilter) return false;
        const text = `${item.supplier_name} ${item.period}`;
        return text.toLowerCase().includes(keyword.trim().toLowerCase());
      }),
    [keyword, scorecards, statusFilter],
  );

  const supplierColumns: ColumnsType<SupplierProfile> = [
    {
      title: "供应商编码",
      dataIndex: "supplier_code",
      width: 140,
      render: (value: string) => <span className="proc-code">{value}</span>,
    },
    { title: "供应商名称", dataIndex: "supplier_name", ellipsis: true },
    { title: "品类", dataIndex: "category", width: 120 },
    {
      title: "等级",
      dataIndex: "level",
      width: 80,
      render: (value: string) => <ToneTag label={value} value={value} />,
    },
    {
      title: "合作状态",
      dataIndex: "status",
      width: 110,
      render: (value: string) => <ToneTag label={SUPPLIER_STATUS[value] || value} value={value} />,
    },
    { title: "联系人", dataIndex: "contact_name", width: 100 },
    { title: "联系方式", dataIndex: "contact_phone", width: 130 },
    { title: "资质有效期", dataIndex: "qualification_expiry", width: 120 },
    {
      title: "操作",
      key: "actions",
      width: 150,
      render: (_, item) => (
        <Space size={4}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit("supplier", item)}>
            编辑
          </Button>
          <Popconfirm title="确认删除该供应商档案？" onConfirm={() => remove("supplier", item)}>
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const deliveryColumns: ColumnsType<DeliveryMonitor> = [
    {
      title: "采购订单",
      dataIndex: "po_no",
      width: 160,
      render: (value: string) => <span className="proc-code">{value}</span>,
    },
    { title: "供应商", dataIndex: "supplier_name", ellipsis: true },
    { title: "物料", dataIndex: "material_name", width: 140 },
    {
      title: "交付进度",
      key: "progress",
      width: 180,
      render: (_, item) => {
        const percent = item.quantity
          ? Math.min(100, Math.round((item.delivered_qty / item.quantity) * 100))
          : 0;
        return (
          <div className="ops-progress">
            <Progress percent={percent} size="small" />
            <span>
              {item.delivered_qty} / {item.quantity}
            </span>
          </div>
        );
      },
    },
    { title: "承诺交期", dataIndex: "promised_date", width: 110 },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (value: string) => <ToneTag label={DELIVERY_STATUS[value] || value} value={value} />,
    },
    { title: "风险说明", dataIndex: "risk_note", ellipsis: true },
    {
      title: "操作",
      key: "actions",
      width: 150,
      render: (_, item) => (
        <Space size={4}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit("delivery", item)}>
            编辑
          </Button>
          <Popconfirm title="确认删除该交付记录？" onConfirm={() => remove("delivery", item)}>
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const qualityColumns: ColumnsType<QualityRecord> = [
    {
      title: "批次号",
      dataIndex: "batch_no",
      width: 150,
      render: (value: string) => <span className="proc-code">{value}</span>,
    },
    { title: "供应商", dataIndex: "supplier_name", ellipsis: true },
    { title: "物料", dataIndex: "material_name", width: 140 },
    { title: "检验类型", dataIndex: "inspection_type", width: 110 },
    {
      title: "结果",
      dataIndex: "result",
      width: 100,
      render: (value: string) => <ToneTag label={QUALITY_RESULT[value] || value} value={value} />,
    },
    {
      title: "不良率",
      dataIndex: "defect_rate",
      width: 90,
      align: "right",
      render: (value: number) => `${value}%`,
    },
    { title: "检验日期", dataIndex: "inspected_at", width: 110 },
    { title: "备注", dataIndex: "note", ellipsis: true },
    {
      title: "操作",
      key: "actions",
      width: 150,
      render: (_, item) => (
        <Space size={4}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit("quality", item)}>
            编辑
          </Button>
          <Popconfirm title="确认删除该检验记录？" onConfirm={() => remove("quality", item)}>
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const exceptionColumns: ColumnsType<SupplyException> = [
    {
      title: "异常编号",
      dataIndex: "exception_no",
      width: 160,
      render: (value: string) => <span className="proc-code">{value}</span>,
    },
    {
      title: "类型",
      dataIndex: "exception_type",
      width: 100,
      render: (value: string) => EXCEPTION_TYPE[value] || value,
    },
    { title: "异常标题", dataIndex: "title", ellipsis: true },
    { title: "供应商", dataIndex: "supplier_name", width: 160, ellipsis: true },
    {
      title: "严重程度",
      dataIndex: "severity",
      width: 90,
      render: (value: string) => <ToneTag label={SEVERITY[value] || value} value={value} />,
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (value: string) => <ToneTag label={EXCEPTION_STATUS[value] || value} value={value} />,
    },
    { title: "责任人", dataIndex: "owner", width: 100 },
    { title: "要求完成", dataIndex: "due_date", width: 110 },
    {
      title: "操作",
      key: "actions",
      width: 150,
      render: (_, item) => (
        <Space size={4}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit("exception", item)}>
            编辑
          </Button>
          <Popconfirm title="确认删除该异常记录？" onConfirm={() => remove("exception", item)}>
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const scorecardColumns: ColumnsType<SupplierScorecard> = [
    { title: "供应商", dataIndex: "supplier_name", ellipsis: true },
    { title: "周期", dataIndex: "period", width: 100 },
    { title: "OTIF", dataIndex: "otif", width: 90, align: "right", render: (value: number) => `${value}%` },
    {
      title: "批次合格率",
      dataIndex: "pass_rate",
      width: 110,
      align: "right",
      render: (value: number) => `${value}%`,
    },
    {
      title: "响应及时率",
      dataIndex: "response_rate",
      width: 110,
      align: "right",
      render: (value: number) => `${value}%`,
    },
    {
      title: "综合得分",
      dataIndex: "score",
      width: 150,
      render: (value: number) => (
        <div className="ops-progress">
          <Progress percent={value} size="small" />
        </div>
      ),
    },
    {
      title: "等级",
      dataIndex: "level",
      width: 80,
      render: (value: string) => <ToneTag label={value} value={value} />,
    },
    { title: "评价说明", dataIndex: "note", ellipsis: true },
    {
      title: "操作",
      key: "actions",
      width: 150,
      render: (_, item) => (
        <Space size={4}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit("scorecard", item)}>
            编辑
          </Button>
          <Popconfirm title="确认删除该绩效记录？" onConfirm={() => remove("scorecard", item)}>
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const overviewPanel = (
    <div className="ops-overview">
      <div className="proc-kpi-grid">
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon">
            <TeamOutlined />
          </span>
          <div>
            <span>供应商档案</span>
            <strong>{overview?.supplier_total ?? 0}</strong>
            <small>{overview?.supplier_active ?? 0} 家在合作</small>
          </div>
        </div>
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon">
            <SwapOutlined />
          </span>
          <div>
            <span>交付监控</span>
            <strong>{overview?.delivery_total ?? 0}</strong>
            <small>{overview?.delivery_delayed ?? 0} 单延期</small>
          </div>
        </div>
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon">
            <AuditOutlined />
          </span>
          <div>
            <span>质量合格率</span>
            <strong>{overview?.quality_pass_rate ?? 0}%</strong>
            <small>共 {overview?.quality_total ?? 0} 条检验记录</small>
          </div>
        </div>
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon">
            <ApartmentOutlined />
          </span>
          <div>
            <span>异常待办</span>
            <strong>{overview?.exception_open ?? 0}</strong>
            <small>{overview?.exception_processing ?? 0} 条处理中</small>
          </div>
        </div>
      </div>
      <div className="ops-overview-grid">
        <div className="panel">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">EXCEPTIONS</span>
              <h3>近期供应链异常</h3>
            </div>
            <Button type="link" onClick={() => navigate(TAB_PATHS.exceptions)}>
              查看全部
            </Button>
          </div>
          {exceptions.length ? (
            <div className="ops-pending-list">
              {exceptions.slice(0, 5).map((item) => (
                <div key={item.id}>
                  <span className="proc-code">{item.exception_no}</span>
                  <strong>{item.title}</strong>
                  <small>
                    {item.supplier_name} · {SEVERITY[item.severity]} · {EXCEPTION_STATUS[item.status]}
                  </small>
                </div>
              ))}
            </div>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无异常" />
          )}
        </div>
        <div className="panel">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">DELIVERY</span>
              <h3>交付进度</h3>
            </div>
            <Button type="link" onClick={() => navigate(TAB_PATHS.delivery)}>
              查看全部
            </Button>
          </div>
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            columns={deliveryColumns.slice(0, 5)}
            dataSource={deliveries.slice(0, 5)}
            scroll={{ x: 720 }}
          />
        </div>
      </div>
    </div>
  );

  const statusOptions =
    activeTab === "suppliers"
      ? Object.entries(SUPPLIER_STATUS).map(([value, label]) => ({ value, label }))
      : activeTab === "delivery"
        ? Object.entries(DELIVERY_STATUS).map(([value, label]) => ({ value, label }))
        : activeTab === "quality"
          ? Object.entries(QUALITY_RESULT).map(([value, label]) => ({ value, label }))
          : activeTab === "exceptions"
            ? Object.entries(EXCEPTION_STATUS).map(([value, label]) => ({ value, label }))
            : ["A", "B", "C", "D"].map((value) => ({ value, label: `${value} 级` }));

  const editorFields =
    editor?.kind === "supplier"
      ? SUPPLIER_FIELDS
      : editor?.kind === "delivery"
        ? DELIVERY_FIELDS
        : editor?.kind === "quality"
          ? QUALITY_FIELDS
          : editor?.kind === "exception"
            ? EXCEPTION_FIELDS
            : SCORECARD_FIELDS;

  const editorInitial = editor?.record
    ? { ...(editor.record as Record<string, unknown>) }
    : editor?.kind === "supplier"
      ? { level: "B", status: "active" }
      : editor?.kind === "delivery"
        ? { status: "on_track" }
        : editor?.kind === "quality"
          ? { result: "pass", inspection_type: "来料检验" }
          : editor?.kind === "exception"
            ? { exception_type: "delivery", severity: "medium", status: "open" }
            : {};

  const toolbar = (
    <div className="ops-toolbar">
      <Space>
        <Input
          allowClear
          placeholder="搜索名称、编号、供应商"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          style={{ width: 260 }}
        />
        <Select
          allowClear
          placeholder="全部状态"
          value={statusFilter || undefined}
          onChange={(value) => setStatusFilter(value || "")}
          options={statusOptions}
          style={{ width: 140 }}
        />
      </Space>
      <Space>
        <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
          刷新
        </Button>
        {activeTab === "suppliers" && canSuppliers && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate("supplier")}>
            新增供应商
          </Button>
        )}
        {activeTab === "delivery" && canDelivery && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate("delivery")}>
            新增交付记录
          </Button>
        )}
        {activeTab === "quality" && canQuality && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate("quality")}>
            新增检验记录
          </Button>
        )}
        {activeTab === "exceptions" && canExceptions && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate("exception")}>
            新增异常
          </Button>
        )}
        {activeTab === "performance" && canPerformance && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate("scorecard")}>
            新增绩效评价
          </Button>
        )}
      </Space>
    </div>
  );

  return (
    <div className="page-stack procurement-page supplychain-page">
      <PageHeader
        eyebrow="SUPPLY CHAIN MANAGEMENT"
        title="供应链管理"
        description="面向内部供应链团队的管理视图：维护供应商档案、跟踪交付与质量、跟进异常和绩效；供应商协同执行仍由供应链 2.0 承担。"
        actions={
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新数据
          </Button>
        }
      />
      <div className="panel proc-tabs-panel">
        <Tabs
          activeKey={activeTab}
          onChange={(key) => {
            setKeyword("");
            setStatusFilter("");
            navigate(TAB_PATHS[key] || TAB_PATHS.overview);
          }}
          items={[
            { key: "overview", label: "供应链总览", children: overviewPanel },
            {
              key: "suppliers",
              label: "供应商档案",
              children: (
                <>
                  {toolbar}
                  <Table
                    rowKey="id"
                    loading={loading}
                    columns={supplierColumns}
                    dataSource={filteredSuppliers}
                    scroll={{ x: 1180 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                  />
                </>
              ),
            },
            {
              key: "delivery",
              label: "交付监控",
              children: (
                <>
                  {toolbar}
                  <Table
                    rowKey="id"
                    loading={loading}
                    columns={deliveryColumns}
                    dataSource={filteredDeliveries}
                    scroll={{ x: 1100 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                  />
                </>
              ),
            },
            {
              key: "quality",
              label: "质量看板",
              children: (
                <>
                  {toolbar}
                  <Table
                    rowKey="id"
                    loading={loading}
                    columns={qualityColumns}
                    dataSource={filteredQuality}
                    scroll={{ x: 1100 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                  />
                </>
              ),
            },
            {
              key: "exceptions",
              label: "异常待办",
              children: (
                <>
                  {toolbar}
                  <Table
                    rowKey="id"
                    loading={loading}
                    columns={exceptionColumns}
                    dataSource={filteredExceptions}
                    scroll={{ x: 1150 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                  />
                </>
              ),
            },
            {
              key: "performance",
              label: "供应商绩效",
              children: (
                <>
                  {toolbar}
                  <Table
                    rowKey="id"
                    loading={loading}
                    columns={scorecardColumns}
                    dataSource={filteredScorecards}
                    scroll={{ x: 1150 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                  />
                </>
              ),
            },
          ]}
        />
      </div>

      <RecordFormModal
        open={editorOpen}
        title={
          editor
            ? `${editor.record ? "编辑" : "新增"}${
                editor.kind === "supplier"
                  ? "供应商档案"
                  : editor.kind === "delivery"
                    ? "交付记录"
                    : editor.kind === "quality"
                      ? "检验记录"
                      : editor.kind === "exception"
                        ? "异常"
                        : "绩效评价"
              }`
            : "编辑"
        }
        fields={editorFields}
        initialValues={editorInitial}
        confirmLoading={saving}
        onCancel={() => {
          setEditorOpen(false);
          setEditor(null);
        }}
        onSubmit={saveEditor}
      />
    </div>
  );
}
