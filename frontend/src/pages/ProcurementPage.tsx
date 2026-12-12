import {
  AuditOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import {
  Button,
  Input,
  Popconfirm,
  Progress,
  Select,
  Space,
  Table,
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
import {
  ProcurementReviewModal,
  type ProcurementReviewTarget,
} from "../components/ProcurementReviewModal";
import { PurchaseOrderList } from "../components/PurchaseOrderList";
import { RecordFormModal } from "../components/RecordFormModal";
import type { RecordField } from "../components/RecordFormModal";
import type {
  ProcurementAnalysis,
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

const SECTION_PATHS: Record<string, string> = {
  requirements: "/procurement/requirements",
  orders: "/procurement/orders",
  admissions: "/procurement/admissions",
  analysis: "/procurement/analysis",
};

const SECTION_META: Record<string, { label: string; description: string }> = {
  requirements: {
    label: "采购需求",
    description: "新建、编辑、提交采购需求并跟进审批进度。",
  },
  orders: {
    label: "采购订单",
    description: "维护采购订单、提交审批并跟进金蝶同步状态。",
  },
  admissions: {
    label: "供应商准入",
    description: "提交和审批新供应商准入申请。",
  },
  analysis: {
    label: "采购分析",
    description: "按供应商和月份查看采购金额与订单结构。",
  },
};

function sectionForPath(pathname: string) {
  if (pathname.endsWith("/requirements")) return "requirements";
  if (pathname.endsWith("/orders")) return "orders";
  if (pathname.endsWith("/admissions")) return "admissions";
  if (pathname.endsWith("/analysis")) return "analysis";
  return "";
}

export function ProcurementPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const section = sectionForPath(location.pathname);
  const [requirements, setRequirements] = useState<PurchaseRequirement[]>([]);
  const [admissions, setAdmissions] = useState<SupplierAdmission[]>([]);
  const [analysis, setAnalysis] = useState<ProcurementAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [requirementEditing, setRequirementEditing] = useState<PurchaseRequirement | null>(null);
  const [requirementFormOpen, setRequirementFormOpen] = useState(false);
  const [admissionEditing, setAdmissionEditing] = useState<SupplierAdmission | null>(null);
  const [admissionFormOpen, setAdmissionFormOpen] = useState(false);
  const [review, setReview] = useState<ProcurementReviewTarget | null>(null);
  const [saving, setSaving] = useState(false);

  const canRequirements = hasPermission(user, "procurement_requirements");
  const canOrders = hasPermission(user, "procurement_orders");
  const canAdmissions =
    hasPermission(user, "procurement_supplier_access");
  const canAnalysis = hasPermission(user, "procurement_analysis");
  const canApprove = hasPermission(user, "procurement_approvals");
  const allowedSections = [
    canRequirements ? "requirements" : "",
    canOrders ? "orders" : "",
    canAdmissions ? "admissions" : "",
    canAnalysis ? "analysis" : "",
  ].filter(Boolean);
  const fallbackSection = allowedSections[0] || "requirements";
  const activeTab = section || fallbackSection;

  useEffect(() => {
    if (section) return;
    navigate(SECTION_PATHS[fallbackSection], { replace: true });
  }, [fallbackSection, navigate, section]);

  const load = async () => {
    setLoading(true);
    const tasks: Promise<void>[] = [];
    if (canRequirements) {
      tasks.push(
        api
          .purchaseRequirements()
          .then((result) => setRequirements(result.items))
          .catch(() => setRequirements([])),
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


  const submitRequirement = async (item: PurchaseRequirement) => {
    try {
      await api.submitPurchaseRequirement(item.id);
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


  const removeRequirement = async (item: PurchaseRequirement) => {
    try {
      await api.deletePurchaseRequirement(item.id);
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
        title={SECTION_META[activeTab].label}
        description={SECTION_META[activeTab].description}
        actions={
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新数据
          </Button>
        }
      />
      <div className="panel proc-section-panel">
        {activeTab === "analysis" ? (
          analysisPanel
        ) : (
          <>
            {activeTab !== "orders" && toolbar}
            {activeTab === "requirements" && (
              <Table
                rowKey="id"
                loading={loading}
                columns={requirementColumns}
                dataSource={filteredRequirements}
                scroll={{ x: 1280 }}
                pagination={{ pageSize: 10, showSizeChanger: false }}
              />
            )}
            {activeTab === "orders" && <PurchaseOrderList canApprove={canApprove} />}
            {activeTab === "admissions" && (
              <Table
                rowKey="id"
                loading={loading}
                columns={admissionColumns}
                dataSource={filteredAdmissions}
                scroll={{ x: 1240 }}
                pagination={{ pageSize: 10, showSizeChanger: false }}
              />
            )}
          </>
        )}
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

      <ProcurementReviewModal
        target={review}
        onClose={() => setReview(null)}
        onDone={() => void load()}
      />
    </div>
  );
}
