import {
  AuditOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  ShoppingCartOutlined,
  SyncOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import {
  Button,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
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
import { useAuth } from "../auth";
import { hasPermission } from "../auth";
import { PageHeader } from "../components/PageHeader";
import { RecordFormModal } from "../components/RecordFormModal";
import type { RecordField } from "../components/RecordFormModal";
import type {
  ProcurementAnalysis,
  ProcurementOverview,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequirement,
  SupplierAdmission,
} from "../types";

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  pending: "待审批",
  approved: "已通过",
  rejected: "已驳回",
  canceled: "已取消",
  executing: "执行中",
  completed: "已完成",
  not_connected: "未接入",
  synced: "已同步",
  failed: "同步失败",
};

const STATUS_CLASS: Record<string, string> = {
  draft: "muted",
  pending: "pending",
  approved: "done",
  rejected: "warning",
  canceled: "muted",
  executing: "running",
  completed: "done",
  not_connected: "muted",
  synced: "done",
  failed: "warning",
};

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

function money(value: number) {
  return `¥${Number(value || 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const TAB_PATHS: Record<string, string> = {
  overview: "/procurement",
  requirements: "/procurement/requirements",
  orders: "/procurement/orders",
  admissions: "/procurement/admissions",
  analysis: "/procurement/analysis",
};

function tabForPath(pathname: string) {
  if (pathname.endsWith("/requirements")) return "requirements";
  if (pathname.endsWith("/orders")) return "orders";
  if (pathname.endsWith("/admissions")) return "admissions";
  if (pathname.endsWith("/analysis")) return "analysis";
  return "overview";
}

interface ReviewState {
  type: "requirement" | "order" | "admission";
  id: number;
  title: string;
}

function ReviewModal({
  state,
  onClose,
  onDone,
}: {
  state: ReviewState | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (state) setComment("");
  }, [state]);

  const submit = async (approved: boolean) => {
    if (!state) return;
    setLoading(true);
    try {
      if (state.type === "requirement") {
        await api.reviewPurchaseRequirement(state.id, approved, comment);
      } else if (state.type === "order") {
        await api.reviewPurchaseOrder(state.id, approved, comment);
      } else {
        await api.reviewSupplierAdmission(state.id, approved, comment);
      }
      message.success(approved ? "审批已通过" : "审批已驳回");
      onClose();
      onDone();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "审批失败");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={Boolean(state)}
      title={state ? `审批 · ${state.title}` : "审批"}
      onCancel={onClose}
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button danger loading={loading} onClick={() => submit(false)}>
            驳回
          </Button>
          <Button type="primary" loading={loading} onClick={() => submit(true)}>
            通过
          </Button>
        </Space>
      }
    >
      <Input.TextArea
        rows={4}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        placeholder="填写审批意见（驳回时建议说明原因）"
      />
    </Modal>
  );
}

function OrderEditorModal({
  open,
  order,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  order: PurchaseOrder | null;
  onCancel: () => void;
  onSubmit: (values: {
    supplier_name: string;
    supplier_code: string;
    contract_no: string;
    delivery_date: string;
    remark: string;
    lines: PurchaseOrderLine[];
  }) => Promise<void>;
}) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const lines = Form.useWatch("lines", form) as PurchaseOrderLine[] | undefined;
  const total = (lines || []).reduce(
    (sum, line) => sum + Number(line?.quantity || 0) * Number(line?.unit_price || 0),
    0,
  );

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(
      order
        ? {
            supplier_name: order.supplier_name,
            supplier_code: order.supplier_code,
            contract_no: order.contract_no,
            delivery_date: order.delivery_date,
            remark: order.remark,
            lines: order.lines.length
              ? order.lines.map((line) => ({
                  material_name: line.material_name,
                  spec: line.spec,
                  unit: line.unit,
                  quantity: line.quantity,
                  unit_price: line.unit_price,
                  delivery_date: line.delivery_date,
                }))
              : [{}],
          }
        : { lines: [{}] },
    );
  }, [form, open, order]);

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      await onSubmit({
        supplier_name: values.supplier_name,
        supplier_code: values.supplier_code || "",
        contract_no: values.contract_no || "",
        delivery_date: values.delivery_date || "",
        remark: values.remark || "",
        lines: (values.lines || []).map((line: PurchaseOrderLine) => ({
          material_name: line.material_name,
          spec: line.spec || "",
          unit: line.unit || "",
          quantity: Number(line.quantity || 0),
          unit_price: Number(line.unit_price || 0),
          delivery_date: line.delivery_date || "",
        })),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={order ? `编辑采购订单 · ${order.po_no}` : "新建采购订单"}
      width={980}
      onCancel={onCancel}
      onOk={submit}
      confirmLoading={saving}
      okText="保存"
      cancelText="取消"
      destroyOnClose
    >
      <Form form={form} layout="vertical">
        <div className="ops-form-grid">
          <Form.Item
            name="supplier_name"
            label="供应商名称"
            rules={[{ required: true, message: "请填写供应商名称" }]}
          >
            <Input placeholder="例如：浙江青禾包装有限公司" />
          </Form.Item>
          <Form.Item name="supplier_code" label="供应商编码">
            <Input placeholder="金蝶供应商编码，可暂不填写" />
          </Form.Item>
          <Form.Item name="contract_no" label="关联合同编号">
            <Input placeholder="选填" />
          </Form.Item>
          <Form.Item name="delivery_date" label="交付日期">
            <Input type="date" />
          </Form.Item>
        </div>
        <Form.Item name="remark" label="备注">
          <Input.TextArea rows={2} placeholder="选填" />
        </Form.Item>
        <div className="ops-lines-head">
          <strong>采购明细</strong>
          <span>合计金额：{money(total)}</span>
        </div>
        <Form.List name="lines">
          {(fields, { add, remove }) => (
            <div className="ops-lines">
              {fields.map((field) => (
                <div className="ops-line-row" key={field.key}>
                  <Form.Item
                    {...field}
                    name={[field.name, "material_name"]}
                    rules={[{ required: true, message: "请填写物料名称" }]}
                  >
                    <Input placeholder="物料名称" />
                  </Form.Item>
                  <Form.Item {...field} name={[field.name, "spec"]}>
                    <Input placeholder="规格" />
                  </Form.Item>
                  <Form.Item {...field} name={[field.name, "unit"]}>
                    <Input placeholder="单位" />
                  </Form.Item>
                  <Form.Item {...field} name={[field.name, "quantity"]}>
                    <InputNumber min={0} placeholder="数量" style={{ width: "100%" }} />
                  </Form.Item>
                  <Form.Item {...field} name={[field.name, "unit_price"]}>
                    <InputNumber min={0} placeholder="单价" style={{ width: "100%" }} />
                  </Form.Item>
                  <Form.Item {...field} name={[field.name, "delivery_date"]}>
                    <Input type="date" />
                  </Form.Item>
                  <Button
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => remove(field.name)}
                  />
                </div>
              ))}
              <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({})}>
                添加明细行
              </Button>
            </div>
          )}
        </Form.List>
      </Form>
    </Modal>
  );
}

export function ProcurementPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const activeTab = tabForPath(location.pathname);
  const [overview, setOverview] = useState<ProcurementOverview | null>(null);
  const [requirements, setRequirements] = useState<PurchaseRequirement[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [admissions, setAdmissions] = useState<SupplierAdmission[]>([]);
  const [analysis, setAnalysis] = useState<ProcurementAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [requirementEditing, setRequirementEditing] = useState<PurchaseRequirement | null>(null);
  const [requirementFormOpen, setRequirementFormOpen] = useState(false);
  const [admissionEditing, setAdmissionEditing] = useState<SupplierAdmission | null>(null);
  const [admissionFormOpen, setAdmissionFormOpen] = useState(false);
  const [orderEditing, setOrderEditing] = useState<PurchaseOrder | null>(null);
  const [orderFormOpen, setOrderFormOpen] = useState(false);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [saving, setSaving] = useState(false);

  const canRequirements =
    hasPermission(user, "procurement_requirements") || hasPermission(user, "procurement");
  const canOrders =
    hasPermission(user, "procurement_orders") || hasPermission(user, "procurement");
  const canAdmissions =
    hasPermission(user, "procurement_supplier_access") ||
    hasPermission(user, "procurement");
  const canAnalysis =
    hasPermission(user, "procurement_analysis") || hasPermission(user, "procurement");
  const canApprove = hasPermission(user, "procurement_approvals");

  const load = async () => {
    setLoading(true);
    const tasks: Promise<void>[] = [];
    if (hasPermission(user, "procurement")) {
      tasks.push(
        api.procurementOverview().then(setOverview).catch(() => setOverview(null)),
      );
    }
    if (canRequirements) {
      tasks.push(
        api
          .purchaseRequirements()
          .then((result) => setRequirements(result.items))
          .catch(() => setRequirements([])),
      );
    }
    if (canOrders) {
      tasks.push(
        api
          .purchaseOrders()
          .then((result) => setOrders(result.items))
          .catch(() => setOrders([])),
      );
    }
    if (canAdmissions) {
      tasks.push(
        api
          .supplierAdmissions()
          .then((result) => setAdmissions(result.items))
          .catch(() => setAdmissions([])),
      );
    }
    if (canAnalysis) {
      tasks.push(
        api.procurementAnalysis().then(setAnalysis).catch(() => setAnalysis(null)),
      );
    }
    await Promise.all(tasks);
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const filteredRequirements = useMemo(() => {
    return requirements.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false;
      const text = `${item.req_no} ${item.title} ${item.applicant_name} ${item.department}`.toLowerCase();
      return text.includes(keyword.trim().toLowerCase());
    });
  }, [keyword, requirements, statusFilter]);

  const filteredOrders = useMemo(() => {
    return orders.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false;
      const text = `${item.po_no} ${item.supplier_name} ${item.contract_no} ${item.creator_name}`.toLowerCase();
      return text.includes(keyword.trim().toLowerCase());
    });
  }, [keyword, orders, statusFilter]);

  const filteredAdmissions = useMemo(() => {
    return admissions.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false;
      const text = `${item.admission_no} ${item.supplier_name} ${item.credit_code} ${item.creator_name}`.toLowerCase();
      return text.includes(keyword.trim().toLowerCase());
    });
  }, [admissions, keyword, statusFilter]);

  const requirementFields: RecordField[] = [
    {
      name: "title",
      label: "需求名称",
      required: true,
      placeholder: "例如：包装材料年度采购",
    },
    { name: "department", label: "需求部门", placeholder: "例如：供应链中心" },
    { name: "budget_amount", label: "预算金额（元）", type: "number", min: 0, step: 0.01 },
    { name: "needed_date", label: "期望到货日期", type: "date" },
    {
      name: "reason",
      label: "需求说明",
      type: "textarea",
      placeholder: "说明采购用途、数量、规格等",
    },
  ];

  const admissionFields: RecordField[] = [
    { name: "supplier_name", label: "供应商名称", required: true },
    { name: "category", label: "供应品类" },
    { name: "credit_code", label: "统一社会信用代码" },
    { name: "contact_name", label: "联系人" },
    { name: "contact_phone", label: "联系方式" },
    { name: "qualification", label: "资质与准入说明", type: "textarea" },
  ];

  const saveRequirement = async (values: Record<string, unknown>) => {
    setSaving(true);
    try {
      const payload = {
        title: String(values.title || ""),
        department: String(values.department || ""),
        budget_amount: Number(values.budget_amount || 0),
        needed_date: String(values.needed_date || ""),
        reason: String(values.reason || ""),
      };
      if (requirementEditing) {
        await api.updatePurchaseRequirement(requirementEditing.id, payload);
      } else {
        await api.createPurchaseRequirement(payload);
      }
      message.success("采购需求已保存");
      setRequirementFormOpen(false);
      setRequirementEditing(null);
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const saveAdmission = async (values: Record<string, unknown>) => {
    setSaving(true);
    try {
      const payload = {
        supplier_name: String(values.supplier_name || ""),
        category: String(values.category || ""),
        credit_code: String(values.credit_code || ""),
        contact_name: String(values.contact_name || ""),
        contact_phone: String(values.contact_phone || ""),
        qualification: String(values.qualification || ""),
      };
      if (admissionEditing) {
        await api.updateSupplierAdmission(admissionEditing.id, payload);
      } else {
        await api.createSupplierAdmission(payload);
      }
      message.success("供应商准入记录已保存");
      setAdmissionFormOpen(false);
      setAdmissionEditing(null);
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const saveOrder = async (values: {
    supplier_name: string;
    supplier_code: string;
    contract_no: string;
    delivery_date: string;
    remark: string;
    lines: PurchaseOrderLine[];
  }) => {
    try {
      if (orderEditing) {
        await api.updatePurchaseOrder(orderEditing.id, values);
      } else {
        await api.createPurchaseOrder(values);
      }
      message.success("采购订单已保存");
      setOrderFormOpen(false);
      setOrderEditing(null);
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "保存失败");
      throw error;
    }
  };

  const submitRequirement = async (item: PurchaseRequirement) => {
    try {
      await api.submitPurchaseRequirement(item.id);
      message.success("已提交审批");
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "提交失败");
    }
  };

  const submitOrder = async (item: PurchaseOrder) => {
    try {
      await api.submitPurchaseOrder(item.id);
      message.success("已提交审批");
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "提交失败");
    }
  };

  const submitAdmission = async (item: SupplierAdmission) => {
    try {
      await api.submitSupplierAdmission(item.id);
      message.success("已提交审批");
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "提交失败");
    }
  };

  const syncOrder = async (item: PurchaseOrder) => {
    try {
      await api.syncPurchaseOrderToKingdee(item.id);
      message.success("已执行模拟同步，金蝶接口尚未接入");
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "同步失败");
    }
  };

  const removeRequirement = async (item: PurchaseRequirement) => {
    try {
      await api.deletePurchaseRequirement(item.id);
      message.success("已删除");
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "删除失败");
    }
  };

  const removeOrder = async (item: PurchaseOrder) => {
    try {
      await api.deletePurchaseOrder(item.id);
      message.success("已删除");
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "删除失败");
    }
  };

  const removeAdmission = async (item: SupplierAdmission) => {
    try {
      await api.deleteSupplierAdmission(item.id);
      message.success("已删除");
      await load();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "删除失败");
    }
  };

  const requirementColumns: ColumnsType<PurchaseRequirement> = [
    {
      title: "需求编号",
      dataIndex: "req_no",
      width: 170,
      render: (value: string) => <span className="proc-code">{value}</span>,
    },
    { title: "需求名称", dataIndex: "title", width: 220, ellipsis: true },
    { title: "需求部门", dataIndex: "department", width: 130 },
    {
      title: "预算金额",
      dataIndex: "budget_amount",
      width: 130,
      align: "right",
      render: (value: number) => money(value),
    },
    { title: "期望到货", dataIndex: "needed_date", width: 120 },
    {
      title: "状态",
      dataIndex: "status",
      width: 100,
      render: (value: string) => <StatusTag value={value} />,
    },
    { title: "申请人", dataIndex: "applicant_name", width: 110 },
    {
      title: "操作",
      key: "actions",
      width: 300,
      render: (_, item) => (
        <Space size={4} wrap>
          {["draft", "rejected"].includes(item.status) && (
            <>
              <Button
                type="link"
                size="small"
                icon={<EditOutlined />}
                onClick={() => {
                  setRequirementEditing(item);
                  setRequirementFormOpen(true);
                }}
              >
                编辑
              </Button>
              <Button type="link" size="small" onClick={() => submitRequirement(item)}>
                提交
              </Button>
            </>
          )}
          {item.status === "pending" && canApprove && (
            <Button
              type="link"
              size="small"
              icon={<AuditOutlined />}
              onClick={() => setReview({ type: "requirement", id: item.id, title: item.title })}
            >
              审批
            </Button>
          )}
          {["draft", "rejected", "canceled"].includes(item.status) && (
            <Popconfirm title="确认删除该采购需求？" onConfirm={() => removeRequirement(item)}>
              <Button type="link" size="small" danger icon={<DeleteOutlined />}>
                删除
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const orderColumns: ColumnsType<PurchaseOrder> = [
    {
      title: "订单编号",
      dataIndex: "po_no",
      width: 170,
      render: (value: string) => <span className="proc-code">{value}</span>,
    },
    { title: "供应商", dataIndex: "supplier_name", width: 220, ellipsis: true },
    {
      title: "订单金额",
      dataIndex: "total_amount",
      width: 130,
      align: "right",
      render: (value: number) => money(value),
    },
    { title: "交付日期", dataIndex: "delivery_date", width: 120 },
    {
      title: "状态",
      dataIndex: "status",
      width: 100,
      render: (value: string) => <StatusTag value={value} />,
    },
    {
      title: "金蝶同步",
      dataIndex: "sync_status",
      width: 110,
      render: (value: string, item) => (
        <div>
          <StatusTag value={value} />
          {item.kingdee_bill_no && <div className="ops-mini">{item.kingdee_bill_no}</div>}
        </div>
      ),
    },
    { title: "发起人", dataIndex: "creator_name", width: 100 },
    {
      title: "操作",
      key: "actions",
      width: 340,
      render: (_, item) => (
        <Space size={4} wrap>
          {["draft", "rejected"].includes(item.status) && (
            <>
              <Button
                type="link"
                size="small"
                icon={<EditOutlined />}
                onClick={() => {
                  setOrderEditing(item);
                  setOrderFormOpen(true);
                }}
              >
                编辑
              </Button>
              <Button type="link" size="small" onClick={() => submitOrder(item)}>
                提交
              </Button>
            </>
          )}
          {item.status === "pending" && canApprove && (
            <Button
              type="link"
              size="small"
              icon={<AuditOutlined />}
              onClick={() => setReview({ type: "order", id: item.id, title: item.po_no })}
            >
              审批
            </Button>
          )}
          {["approved", "executing"].includes(item.status) && item.sync_status !== "synced" && (
            <Button
              type="link"
              size="small"
              icon={<SyncOutlined />}
              onClick={() => syncOrder(item)}
            >
              同步金蝶
            </Button>
          )}
          {["draft", "rejected", "canceled"].includes(item.status) && (
            <Popconfirm title="确认删除该采购订单？" onConfirm={() => removeOrder(item)}>
              <Button type="link" size="small" danger icon={<DeleteOutlined />}>
                删除
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const admissionColumns: ColumnsType<SupplierAdmission> = [
    {
      title: "准入编号",
      dataIndex: "admission_no",
      width: 170,
      render: (value: string) => <span className="proc-code">{value}</span>,
    },
    { title: "供应商名称", dataIndex: "supplier_name", width: 220, ellipsis: true },
    { title: "供应品类", dataIndex: "category", width: 120 },
    { title: "联系人", dataIndex: "contact_name", width: 100 },
    { title: "联系方式", dataIndex: "contact_phone", width: 130 },
    {
      title: "状态",
      dataIndex: "status",
      width: 100,
      render: (value: string) => <StatusTag value={value} />,
    },
    { title: "发起人", dataIndex: "creator_name", width: 100 },
    {
      title: "操作",
      key: "actions",
      width: 300,
      render: (_, item) => (
        <Space size={4} wrap>
          {["draft", "rejected"].includes(item.status) && (
            <>
              <Button
                type="link"
                size="small"
                icon={<EditOutlined />}
                onClick={() => {
                  setAdmissionEditing(item);
                  setAdmissionFormOpen(true);
                }}
              >
                编辑
              </Button>
              <Button type="link" size="small" onClick={() => submitAdmission(item)}>
                提交
              </Button>
            </>
          )}
          {item.status === "pending" && canApprove && (
            <Button
              type="link"
              size="small"
              icon={<AuditOutlined />}
              onClick={() =>
                setReview({ type: "admission", id: item.id, title: item.supplier_name })
              }
            >
              审批
            </Button>
          )}
          {["draft", "rejected", "canceled"].includes(item.status) && (
            <Popconfirm title="确认删除该准入记录？" onConfirm={() => removeAdmission(item)}>
              <Button type="link" size="small" danger icon={<DeleteOutlined />}>
                删除
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const overviewPanel = (
    <div className="ops-overview">
      <div className="proc-kpi-grid">
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon">
            <ShoppingCartOutlined />
          </span>
          <div>
            <span>采购需求</span>
            <strong>{overview?.requirement_total ?? 0}</strong>
            <small>{overview?.requirement_pending ?? 0} 条待审批</small>
          </div>
        </div>
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon">
            <ClockCircleOutlined />
          </span>
          <div>
            <span>待审批订单</span>
            <strong>{overview?.order_pending ?? 0}</strong>
            <small>{overview?.order_executing ?? 0} 单执行中</small>
          </div>
        </div>
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon">
            <AuditOutlined />
          </span>
          <div>
            <span>订单总额</span>
            <strong>{money(overview?.order_amount ?? 0)}</strong>
            <small>共 {overview?.order_total ?? 0} 张订单</small>
          </div>
        </div>
        <div className="proc-kpi-card">
          <span className="proc-kpi-icon">
            <TeamOutlined />
          </span>
          <div>
            <span>供应商准入</span>
            <strong>{overview?.admission_total ?? 0}</strong>
            <small>{overview?.admission_pending ?? 0} 条待审批</small>
          </div>
        </div>
      </div>
      <div className="ops-overview-grid">
        <div className="panel">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">PENDING</span>
              <h3>待审批采购需求</h3>
            </div>
            <Button type="link" onClick={() => navigate(TAB_PATHS.requirements)}>
              查看全部
            </Button>
          </div>
          {requirements.filter((item) => item.status === "pending").length ? (
            <div className="ops-pending-list">
              {requirements
                .filter((item) => item.status === "pending")
                .slice(0, 5)
                .map((item) => (
                  <div key={item.id}>
                    <span className="proc-code">{item.req_no}</span>
                    <strong>{item.title}</strong>
                    <small>
                      {item.applicant_name} · {money(item.budget_amount)}
                    </small>
                  </div>
                ))}
            </div>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无待审批需求" />
          )}
        </div>
        <div className="panel">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">RECENT ORDERS</span>
              <h3>最近采购订单</h3>
            </div>
            <Button type="link" onClick={() => navigate(TAB_PATHS.orders)}>
              查看全部
            </Button>
          </div>
          <Table
            rowKey="id"
            size="small"
            columns={orderColumns.slice(0, 6)}
            dataSource={orders.slice(0, 5)}
            pagination={false}
            scroll={{ x: 720 }}
          />
        </div>
      </div>
    </div>
  );

  const analysisPanel = (
    <div className="ops-analysis">
      <div className="ops-overview-grid">
        <div className="panel">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">BY SUPPLIER</span>
              <h3>供应商采购金额</h3>
            </div>
          </div>
          <Table
            rowKey="supplier_name"
            size="small"
            pagination={false}
            dataSource={analysis?.by_supplier || []}
            columns={[
              { title: "供应商", dataIndex: "supplier_name" },
              { title: "订单数", dataIndex: "total", width: 80, align: "right" },
              {
                title: "采购金额",
                dataIndex: "amount",
                width: 140,
                align: "right",
                render: (value: number) => money(value),
              },
              {
                title: "占比",
                key: "share",
                width: 160,
                render: (_, item) => {
                  const max = Math.max(
                    ...(analysis?.by_supplier || []).map((row) => row.amount),
                    1,
                  );
                  return (
                    <Progress
                      percent={Math.round((item.amount / max) * 100)}
                      showInfo={false}
                    />
                  );
                },
              },
            ]}
          />
        </div>
        <div className="panel">
          <div className="panel-head">
            <div>
              <span className="panel-eyebrow">BY MONTH</span>
              <h3>月度采购趋势</h3>
            </div>
          </div>
          <Table
            rowKey="month"
            size="small"
            pagination={false}
            dataSource={analysis?.by_month || []}
            columns={[
              { title: "月份", dataIndex: "month" },
              { title: "订单数", dataIndex: "total", width: 80, align: "right" },
              {
                title: "采购金额",
                dataIndex: "amount",
                width: 140,
                align: "right",
                render: (value: number) => money(value),
              },
            ]}
          />
        </div>
      </div>
    </div>
  );

  const statusOptions =
    activeTab === "requirements"
      ? [
          { label: "草稿", value: "draft" },
          { label: "待审批", value: "pending" },
          { label: "已通过", value: "approved" },
          { label: "已驳回", value: "rejected" },
        ]
      : activeTab === "orders"
        ? [
            { label: "草稿", value: "draft" },
            { label: "待审批", value: "pending" },
            { label: "已通过", value: "approved" },
            { label: "执行中", value: "executing" },
            { label: "已完成", value: "completed" },
            { label: "已驳回", value: "rejected" },
          ]
        : [
            { label: "草稿", value: "draft" },
            { label: "待审批", value: "pending" },
            { label: "已通过", value: "approved" },
            { label: "已驳回", value: "rejected" },
          ];

  const toolbar = (
    <div className="ops-toolbar">
      <Space>
        <Input
          allowClear
          prefix={<span className="ops-search-icon">搜</span>}
          placeholder="搜索编号、名称、供应商"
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
        {activeTab === "requirements" && canRequirements && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setRequirementEditing(null);
              setRequirementFormOpen(true);
            }}
          >
            新建采购需求
          </Button>
        )}
        {activeTab === "orders" && canOrders && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setOrderEditing(null);
              setOrderFormOpen(true);
            }}
          >
            新建采购订单
          </Button>
        )}
        {activeTab === "admissions" && canAdmissions && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setAdmissionEditing(null);
              setAdmissionFormOpen(true);
            }}
          >
            新建准入申请
          </Button>
        )}
      </Space>
    </div>
  );

  return (
    <div className="page-stack procurement-page">
      <PageHeader
        eyebrow="PROCUREMENT MANAGEMENT"
        title="采购管理"
        description="从采购需求、订单审批到供应商准入的内部采购闭环；金蝶接口当前为模拟同步，后续接入真实 WebAPI。"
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
            { key: "overview", label: "采购概览", children: overviewPanel },
            {
              key: "requirements",
              label: "采购需求",
              children: (
                <>
                  {toolbar}
                  <Table
                    rowKey="id"
                    loading={loading}
                    columns={requirementColumns}
                    dataSource={filteredRequirements}
                    scroll={{ x: 1280 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                  />
                </>
              ),
            },
            {
              key: "orders",
              label: "采购订单",
              children: (
                <>
                  {toolbar}
                  <Table
                    rowKey="id"
                    loading={loading}
                    columns={orderColumns}
                    dataSource={filteredOrders}
                    scroll={{ x: 1290 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                  />
                </>
              ),
            },
            {
              key: "admissions",
              label: "供应商准入",
              children: (
                <>
                  {toolbar}
                  <Table
                    rowKey="id"
                    loading={loading}
                    columns={admissionColumns}
                    dataSource={filteredAdmissions}
                    scroll={{ x: 1240 }}
                    pagination={{ pageSize: 10, showSizeChanger: false }}
                  />
                </>
              ),
            },
            { key: "analysis", label: "采购分析", children: analysisPanel },
          ]}
        />
      </div>

      <RecordFormModal
        open={requirementFormOpen}
        title={requirementEditing ? "编辑采购需求" : "新建采购需求"}
        fields={requirementFields}
        initialValues={
          requirementEditing
            ? {
                title: requirementEditing.title,
                department: requirementEditing.department,
                budget_amount: requirementEditing.budget_amount,
                needed_date: requirementEditing.needed_date,
                reason: requirementEditing.reason,
              }
            : { department: user?.department || "" }
        }
        confirmLoading={saving}
        onCancel={() => {
          setRequirementFormOpen(false);
          setRequirementEditing(null);
        }}
        onSubmit={saveRequirement}
      />

      <RecordFormModal
        open={admissionFormOpen}
        title={admissionEditing ? "编辑供应商准入" : "新建供应商准入"}
        fields={admissionFields}
        initialValues={
          admissionEditing
            ? {
                supplier_name: admissionEditing.supplier_name,
                category: admissionEditing.category,
                credit_code: admissionEditing.credit_code,
                contact_name: admissionEditing.contact_name,
                contact_phone: admissionEditing.contact_phone,
                qualification: admissionEditing.qualification,
              }
            : undefined
        }
        confirmLoading={saving}
        onCancel={() => {
          setAdmissionFormOpen(false);
          setAdmissionEditing(null);
        }}
        onSubmit={saveAdmission}
      />

      <OrderEditorModal
        open={orderFormOpen}
        order={orderEditing}
        onCancel={() => {
          setOrderFormOpen(false);
          setOrderEditing(null);
        }}
        onSubmit={saveOrder}
      />

      <ReviewModal
        state={review}
        onClose={() => setReview(null)}
        onDone={() => void load()}
      />
    </div>
  );
}
