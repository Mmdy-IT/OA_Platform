import {
  DeleteOutlined,
  DownOutlined,
  PlusOutlined,
  RightOutlined,
  SaveOutlined,
  SendOutlined,
} from "@ant-design/icons";
import {
  AutoComplete,
  Button,
  Checkbox,
  DatePicker,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  message,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../api";
import type { PurchaseOrderPayload } from "../api";
import { useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import { money } from "../components/PurchaseOrderList";
import type {
  Material,
  PurchaseOrder,
  PurchaseOrderDelivery,
  PurchaseOrderLine,
  PurchaseOrderPayment,
  SupplierProfile,
} from "../types";

const BILL_TYPES = ["标准采购订单", "委外采购订单", "资产采购订单"];
const BIZ_TYPES = ["物料类采购", "服务类采购", "资产类采购"];
const LINE_TYPES = ["物资", "服务", "费用"];
const TAX_RATES = ["0%", "1%", "3%", "5%", "6%", "9%", "13%"];

const STATUS_LABEL: Record<string, string> = {
  draft: "暂存",
  pending: "已提交",
  approved: "已审核",
  rejected: "已驳回",
  canceled: "已取消",
  executing: "执行中",
  completed: "已完成",
};

const TRADE_BOOLEAN_FIELDS: { name: string; label: string }[] = [
  { name: "init_bill", label: "初始化单据" },
  { name: "internal_trade", label: "内部购销" },
  { name: "subcontract", label: "内协加工" },
  { name: "tail_bill", label: "尾单" },
  { name: "import_flag", label: "进口" },
];

const TRADE_TEXT_FIELDS: { name: string; label: string }[] = [
  { name: "trade_route", label: "贸易路线" },
  { name: "trade_summary_code", label: "贸易摘要编码" },
  { name: "trade_summary_name", label: "贸易摘要名称" },
  { name: "commodity_type", label: "商品类型" },
  { name: "settle_price_basis", label: "结算计价依据" },
  { name: "upstream_price_date", label: "上游计价日" },
  { name: "upstream_premium", label: "上游升贴水" },
  { name: "contract_month", label: "合约月份" },
  { name: "settle_qty_basis", label: "结算数量依据" },
  { name: "settle_rate_basis", label: "结算汇率依据" },
  { name: "arrival_window", label: "到货窗口" },
  { name: "tax_service", label: "计税服务" },
];

function emptyLine(): PurchaseOrderLine {
  return {
    line_type: "物资",
    material_code: "",
    material_name: "",
    supplier_material_code: "",
    supplier_material_name: "",
    spec: "",
    aux_property: "",
    material_version: "",
    unit: "",
    quantity: 0,
    unit_price: 0,
    warehouse: "",
    location: "",
    base_unit: "",
    base_qty: 0,
    aux_unit: "",
    aux_qty: 0,
    tax_rate: "",
    tax_rate_pct: 0,
    delivery_date: "",
  };
}

function emptyDelivery(lineIndex = 0): PurchaseOrderDelivery {
  return {
    line_index: lineIndex,
    plan_date: "",
    unit: "",
    plan_qty: 0,
    plan_base_qty: 0,
    delivered_qty: 0,
    undelivered_qty: 0,
    latest_delivery_date: "",
    address: "",
    place: "",
    remark: "",
  };
}

function emptyPayment(): PurchaseOrderPayment {
  return {
    settle_org: "",
    is_prepay: 0,
    pay_date: "",
    pay_rate: 0,
    pay_amount: 0,
    remark: "",
  };
}

function lineAmount(line: PurchaseOrderLine) {
  return Math.round(Number(line.quantity || 0) * Number(line.unit_price || 0) * 100) / 100;
}

export function PurchaseOrderFormPage() {
  const { orderId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [form] = Form.useForm();
  const [order, setOrder] = useState<PurchaseOrder | null>(null);
  const [lines, setLines] = useState<PurchaseOrderLine[]>([emptyLine()]);
  const [deliveries, setDeliveries] = useState<PurchaseOrderDelivery[]>([]);
  const [payments, setPayments] = useState<PurchaseOrderPayment[]>([]);
  const [payByRate, setPayByRate] = useState(true);
  const [payPlanScheme, setPayPlanScheme] = useState("");
  const [materials, setMaterials] = useState<Material[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierProfile[]>([]);
  const [loading, setLoading] = useState(Boolean(orderId));
  const [saving, setSaving] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [supplierCode, setSupplierCode] = useState("");

  useEffect(() => {
    void Promise.allSettled([
      api.materials("", "active").then((result) => setMaterials(result.items)),
      api.supplierProfiles("", "active").then((result) => setSuppliers(result.items)),
    ]);
  }, []);

  useEffect(() => {
    if (!orderId) {
      form.setFieldsValue({
        bill_type: BILL_TYPES[0],
        biz_type: BIZ_TYPES[0],
        order_date: dayjs(),
        purchase_dept: user?.department || "",
      });
      return;
    }
    setLoading(true);
    api
      .purchaseOrder(Number(orderId))
      .then((data) => {
        setOrder(data);
        setLines(data.lines.length ? data.lines : [emptyLine()]);
        setDeliveries(data.deliveries || []);
        setPayments(data.payments || []);
        setPayByRate(Boolean(data.pay_by_rate));
        setPayPlanScheme(data.pay_plan_scheme || "");
        form.setFieldsValue({
          ...data,
          order_date: data.order_date ? dayjs(data.order_date) : null,
          trade: data.trade || {},
        });
        setSupplierCode(data.supplier_code || "");
        if (data.trade && Object.keys(data.trade).length) setShowMore(true);
      })
      .catch((error) => {
        message.error(error instanceof ApiError ? error.message : "加载采购订单失败");
        navigate("/procurement/orders");
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  const totalAmount = useMemo(
    () => lines.reduce((sum, line) => sum + lineAmount(line), 0),
    [lines],
  );

  const selectedSupplier = useMemo(
    () => suppliers.find((item) => item.supplier_code === supplierCode) || null,
    [supplierCode, suppliers],
  );

  const updateLine = (index: number, patch: Partial<PurchaseOrderLine>) => {
    setLines((current) =>
      current.map((line, position) =>
        position === index ? { ...line, ...patch } : line,
      ),
    );
  };

  const updateDelivery = (
    index: number,
    patch: Partial<PurchaseOrderDelivery>,
  ) => {
    setDeliveries((current) =>
      current.map((item, position) =>
        position === index ? { ...item, ...patch } : item,
      ),
    );
  };

  const updatePayment = (index: number, patch: Partial<PurchaseOrderPayment>) => {
    setPayments((current) =>
      current.map((item, position) =>
        position === index ? { ...item, ...patch } : item,
      ),
    );
  };

  const paymentAmount = (payment: PurchaseOrderPayment) =>
    payByRate
      ? Math.round(totalAmount * Number(payment.pay_rate || 0)) / 100
      : Math.round(Number(payment.pay_amount || 0) * 100) / 100;

  const paymentTotal = useMemo(
    () => payments.reduce((sum, item) => sum + paymentAmount(item), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payments, totalAmount, payByRate],
  );

  const pickMaterial = (index: number, materialCode: string) => {
    const material = materials.find((item) => item.material_code === materialCode);
    if (!material) {
      updateLine(index, { material_code: materialCode });
      return;
    }
    updateLine(index, {
      material_code: material.material_code,
      material_name: material.material_name,
      spec: material.spec,
      unit: material.unit,
      base_unit: material.unit,
      base_qty: Number(lines[index].quantity || 0),
    });
  };

  const pickSupplier = (code: string) => {
    const supplier = suppliers.find((item) => item.supplier_code === code);
    setSupplierCode(supplier?.supplier_code || "");
    form.setFieldsValue({
      supplier_code: supplier?.supplier_code || "",
      supplier_name: supplier?.supplier_name || "",
    });
  };

  const buildPayload = async (): Promise<PurchaseOrderPayload> => {
    const values = await form.validateFields();
    if (!lines.length) {
      throw new Error("请至少添加一行物料明细");
    }
    lines.forEach((line, index) => {
      if (!line.material_code.trim()) {
        throw new Error(`第 ${index + 1} 行未选择物料编码`);
      }
      if (!line.unit.trim()) {
        throw new Error(`第 ${index + 1} 行未填写采购单位`);
      }
      if (!(Number(line.quantity) > 0)) {
        throw new Error(`第 ${index + 1} 行数量必须大于 0`);
      }
    });
    const trade: Record<string, string> = {};
    for (const [key, value] of Object.entries(values.trade || {})) {
      const text = typeof value === "boolean" ? (value ? "是" : "") : String(value ?? "");
      if (text.trim()) trade[key] = text.trim();
    }
    payments.forEach((payment, index) => {
      if (!payment.settle_org.trim()) {
        throw new Error(`付款计划第 ${index + 1} 行未填写结算组织`);
      }
      if (payByRate && !(Number(payment.pay_rate) > 0)) {
        throw new Error(`付款计划第 ${index + 1} 行应付比例必须大于 0`);
      }
      if (!payByRate && !(Number(payment.pay_amount) > 0)) {
        throw new Error(`付款计划第 ${index + 1} 行应付金额必须大于 0`);
      }
    });
    return {
      org_name: String(values.org_name || ""),
      bill_type: String(values.bill_type || ""),
      biz_type: String(values.biz_type || ""),
      order_date: values.order_date
        ? dayjs(values.order_date).format("YYYY-MM-DD")
        : "",
      demand_org: String(values.demand_org || ""),
      settle_org: String(values.settle_org || ""),
      payment_terms: String(values.payment_terms || ""),
      price_list: String(values.price_list || ""),
      pay_plan_scheme: payPlanScheme,
      pay_by_rate: payByRate,
      purchase_dept: String(values.purchase_dept || ""),
      purchase_group: String(values.purchase_group || ""),
      buyer: String(values.buyer || ""),
      supplier_name: String(values.supplier_name || ""),
      supplier_code: String(values.supplier_code || ""),
      contract_no: String(values.contract_no || ""),
      delivery_date: String(values.delivery_date || ""),
      remark: String(values.remark || ""),
      trade,
      lines: lines.map((line) => ({
        line_type: line.line_type || "物资",
        material_code: line.material_code,
        material_name: line.material_name,
        supplier_material_code: line.supplier_material_code,
        supplier_material_name: line.supplier_material_name,
        spec: line.spec,
        aux_property: line.aux_property,
        material_version: line.material_version,
        unit: line.unit,
        quantity: Number(line.quantity || 0),
        unit_price: Number(line.unit_price || 0),
        warehouse: line.warehouse || "",
        location: line.location || "",
        base_unit: line.base_unit || "",
        base_qty: Number(line.base_qty || 0),
        aux_unit: line.aux_unit || "",
        aux_qty: Number(line.aux_qty || 0),
        tax_rate: line.tax_rate || "",
        tax_rate_pct: Number(line.tax_rate_pct || 0),
        delivery_date: line.delivery_date || "",
      })),
      deliveries: deliveries.map((item) => ({
        line_index: Number(item.line_index || 0),
        plan_date: item.plan_date || "",
        unit: item.unit || "",
        plan_qty: Number(item.plan_qty || 0),
        plan_base_qty: Number(item.plan_base_qty || 0),
        delivered_qty: Number(item.delivered_qty || 0),
        undelivered_qty:
          Math.round((Number(item.plan_qty || 0) - Number(item.delivered_qty || 0)) * 10000) /
          10000,
        latest_delivery_date: item.latest_delivery_date || "",
        address: item.address || "",
        place: item.place || "",
        remark: item.remark || "",
      })),
      payments: payments.map((item) => ({
        settle_org: item.settle_org || "",
        is_prepay: item.is_prepay ? 1 : 0,
        pay_date: item.pay_date || "",
        pay_rate: Number(item.pay_rate || 0),
        pay_amount: paymentAmount(item),
        remark: item.remark || "",
      })),
    };
  };

  const save = async (submitAfterSave: boolean) => {
    setSaving(true);
    try {
      const payload = await buildPayload();
      const saved = order
        ? await api.updatePurchaseOrder(order.id, payload)
        : await api.createPurchaseOrder(payload);
      setOrder(saved);
      setLines(saved.lines.length ? saved.lines : [emptyLine()]);
      setDeliveries(saved.deliveries || []);
      setPayments(saved.payments || []);
      setPayByRate(Boolean(saved.pay_by_rate));
      setPayPlanScheme(saved.pay_plan_scheme || "");
      if (submitAfterSave) {
        await api.submitPurchaseOrder(saved.id);
        message.success("已保存并提交审批");
        navigate("/procurement/orders");
        return;
      }
      message.success("采购订单已保存");
      if (!orderId) navigate(`/procurement/orders/${saved.id}/edit`, { replace: true });
    } catch (error) {
      message.error(
        error instanceof ApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : "保存失败",
      );
    } finally {
      setSaving(false);
    }
  };

  const lineColumns: ColumnsType<PurchaseOrderLine> = [
    {
      title: "#",
      key: "index",
      width: 48,
      render: (_, __, index) => index + 1,
    },
    {
      title: "行类型",
      key: "line_type",
      width: 110,
      render: (_, __, index) => (
        <AutoComplete
          value={lines[index].line_type}
          options={LINE_TYPES.map((value) => ({ value }))}
          onChange={(value) => updateLine(index, { line_type: value })}
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "物料编码",
      key: "material_code",
      width: 190,
      render: (_, __, index) => (
        <Select
          showSearch
          allowClear
          placeholder="选择物料"
          value={lines[index].material_code || undefined}
          optionFilterProp="label"
          options={materials.map((item) => ({
            value: item.material_code,
            label: `${item.material_code} ${item.material_name}`,
          }))}
          onChange={(value) => pickMaterial(index, value || "")}
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "物料名称",
      key: "material_name",
      width: 180,
      render: (_, __, index) => (
        <Input
          value={lines[index].material_name}
          onChange={(event) =>
            updateLine(index, { material_name: event.target.value })
          }
        />
      ),
    },
    {
      title: "供应商物料编码",
      key: "supplier_material_code",
      width: 150,
      render: (_, __, index) => (
        <Input
          value={lines[index].supplier_material_code}
          onChange={(event) =>
            updateLine(index, { supplier_material_code: event.target.value })
          }
        />
      ),
    },
    {
      title: "供应商物料名称",
      key: "supplier_material_name",
      width: 160,
      render: (_, __, index) => (
        <Input
          value={lines[index].supplier_material_name}
          onChange={(event) =>
            updateLine(index, { supplier_material_name: event.target.value })
          }
        />
      ),
    },
    {
      title: "规格型号",
      key: "spec",
      width: 150,
      render: (_, __, index) => (
        <Input
          value={lines[index].spec}
          onChange={(event) => updateLine(index, { spec: event.target.value })}
        />
      ),
    },
    {
      title: "辅助属性",
      key: "aux_property",
      width: 120,
      render: (_, __, index) => (
        <Input
          value={lines[index].aux_property}
          onChange={(event) =>
            updateLine(index, { aux_property: event.target.value })
          }
        />
      ),
    },
    {
      title: "物料版本",
      key: "material_version",
      width: 110,
      render: (_, __, index) => (
        <Input
          value={lines[index].material_version}
          onChange={(event) =>
            updateLine(index, { material_version: event.target.value })
          }
        />
      ),
    },
    {
      title: "采购单位",
      key: "unit",
      width: 110,
      render: (_, __, index) => (
        <Input
          value={lines[index].unit}
          onChange={(event) => updateLine(index, { unit: event.target.value })}
        />
      ),
    },
    {
      title: "数量",
      key: "quantity",
      width: 120,
      render: (_, __, index) => (
        <InputNumber
          min={0}
          value={lines[index].quantity}
          onChange={(value) => {
            const quantity = Number(value || 0);
            const baseUnit = lines[index].base_unit;
            updateLine(index, {
              quantity,
              ...(!baseUnit || baseUnit === lines[index].unit
                ? { base_qty: quantity }
                : {}),
            });
          }}
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "仓库",
      key: "warehouse",
      width: 130,
      render: (_, __, index) => (
        <Input
          value={lines[index].warehouse}
          onChange={(event) => updateLine(index, { warehouse: event.target.value })}
        />
      ),
    },
    {
      title: "仓位",
      key: "location",
      width: 120,
      render: (_, __, index) => (
        <Input
          value={lines[index].location}
          onChange={(event) => updateLine(index, { location: event.target.value })}
        />
      ),
    },
    {
      title: "基本单位",
      key: "base_unit",
      width: 110,
      render: (_, __, index) => (
        <Input
          value={lines[index].base_unit}
          onChange={(event) => updateLine(index, { base_unit: event.target.value })}
        />
      ),
    },
    {
      title: "基本数量",
      key: "base_qty",
      width: 120,
      align: "right",
      render: (_, __, index) => (
        <InputNumber
          min={0}
          value={lines[index].base_qty}
          onChange={(value) => updateLine(index, { base_qty: Number(value || 0) })}
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "辅助单位",
      key: "aux_unit",
      width: 110,
      render: (_, __, index) => (
        <Input
          value={lines[index].aux_unit}
          onChange={(event) => updateLine(index, { aux_unit: event.target.value })}
        />
      ),
    },
    {
      title: "辅助数量",
      key: "aux_qty",
      width: 120,
      align: "right",
      render: (_, __, index) => (
        <InputNumber
          min={0}
          value={lines[index].aux_qty}
          onChange={(value) => updateLine(index, { aux_qty: Number(value || 0) })}
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "单价",
      key: "unit_price",
      width: 120,
      render: (_, __, index) => (
        <InputNumber
          min={0}
          value={lines[index].unit_price}
          onChange={(value) => updateLine(index, { unit_price: Number(value || 0) })}
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "税率",
      key: "tax_rate",
      width: 110,
      render: (_, __, index) => (
        <Select
          allowClear
          placeholder="请选择税率"
          value={lines[index].tax_rate || undefined}
          options={TAX_RATES.map((value) => ({ value, label: value }))}
          onChange={(value) =>
            updateLine(index, {
              tax_rate: value || "",
              tax_rate_pct: Number.parseFloat(value || "0") || 0,
            })
          }
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "税率(%)",
      key: "tax_rate_pct",
      width: 100,
      align: "right",
      render: (_, __, index) => lines[index].tax_rate_pct || 0,
    },
    {
      title: "金额（含税）",
      key: "amount",
      width: 130,
      align: "right",
      render: (_, __, index) => money(lineAmount(lines[index])),
    },
    {
      title: "交货日期",
      key: "delivery_date",
      width: 150,
      render: (_, __, index) => (
        <Input
          type="date"
          value={lines[index].delivery_date}
          onChange={(event) =>
            updateLine(index, { delivery_date: event.target.value })
          }
        />
      ),
    },
    {
      title: "",
      key: "remove",
      width: 56,
      render: (_, __, index) => (
        <Button
          type="text"
          danger
          icon={<DeleteOutlined />}
          onClick={() =>
            setLines((current) => current.filter((_, position) => position !== index))
          }
        />
      ),
    },
  ];

  const deliveryColumns: ColumnsType<PurchaseOrderDelivery> = [
    {
      title: "#",
      key: "index",
      width: 48,
      render: (_, __, index) => index + 1,
    },
    {
      title: "对应明细",
      key: "line_index",
      width: 200,
      render: (_, __, index) => (
        <Select
          value={deliveries[index].line_index}
          options={lines.map((line, position) => ({
            value: position,
            label: `第 ${position + 1} 行 ${line.material_name || line.material_code || ""}`,
          }))}
          onChange={(value) => updateDelivery(index, { line_index: value })}
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "计划交货日期",
      key: "plan_date",
      width: 150,
      render: (_, __, index) => (
        <Input
          type="date"
          value={deliveries[index].plan_date}
          onChange={(event) => updateDelivery(index, { plan_date: event.target.value })}
        />
      ),
    },
    {
      title: "采购单位",
      key: "unit",
      width: 110,
      render: (_, __, index) => (
        <Input
          value={deliveries[index].unit}
          onChange={(event) => updateDelivery(index, { unit: event.target.value })}
        />
      ),
    },
    {
      title: "计划交货数量",
      key: "plan_qty",
      width: 130,
      render: (_, __, index) => (
        <InputNumber
          min={0}
          value={deliveries[index].plan_qty}
          onChange={(value) => updateDelivery(index, { plan_qty: Number(value || 0) })}
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "计划交货基本数量",
      key: "plan_base_qty",
      width: 150,
      render: (_, __, index) => (
        <InputNumber
          min={0}
          value={deliveries[index].plan_base_qty}
          onChange={(value) =>
            updateDelivery(index, { plan_base_qty: Number(value || 0) })
          }
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "已交货数量",
      key: "delivered_qty",
      width: 130,
      render: (_, __, index) => (
        <InputNumber
          min={0}
          value={deliveries[index].delivered_qty}
          onChange={(value) =>
            updateDelivery(index, { delivered_qty: Number(value || 0) })
          }
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "未交货数量",
      key: "undelivered_qty",
      width: 120,
      align: "right",
      render: (_, __, index) =>
        Number(deliveries[index].plan_qty || 0) -
        Number(deliveries[index].delivered_qty || 0),
    },
    {
      title: "最近交货日期",
      key: "latest_delivery_date",
      width: 150,
      render: (_, __, index) => (
        <Input
          type="date"
          value={deliveries[index].latest_delivery_date}
          onChange={(event) =>
            updateDelivery(index, { latest_delivery_date: event.target.value })
          }
        />
      ),
    },
    {
      title: "交货地址",
      key: "address",
      width: 160,
      render: (_, __, index) => (
        <Input
          value={deliveries[index].address}
          onChange={(event) => updateDelivery(index, { address: event.target.value })}
        />
      ),
    },
    {
      title: "交货地点",
      key: "place",
      width: 140,
      render: (_, __, index) => (
        <Input
          value={deliveries[index].place}
          onChange={(event) => updateDelivery(index, { place: event.target.value })}
        />
      ),
    },
    {
      title: "备注",
      key: "remark",
      width: 160,
      render: (_, __, index) => (
        <Input
          value={deliveries[index].remark}
          onChange={(event) => updateDelivery(index, { remark: event.target.value })}
        />
      ),
    },
    {
      title: "",
      key: "remove",
      width: 56,
      render: (_, __, index) => (
        <Button
          type="text"
          danger
          icon={<DeleteOutlined />}
          onClick={() =>
            setDeliveries((current) =>
              current.filter((_, position) => position !== index),
            )
          }
        />
      ),
    },
  ];

  const paymentColumns: ColumnsType<PurchaseOrderPayment> = [
    {
      title: "#",
      key: "index",
      width: 48,
      render: (_, __, index) => index + 1,
    },
    {
      title: "结算组织",
      key: "settle_org",
      width: 220,
      render: (_, __, index) => (
        <Input
          value={payments[index].settle_org}
          placeholder="选择结算组织"
          onChange={(event) =>
            updatePayment(index, { settle_org: event.target.value })
          }
        />
      ),
    },
    {
      title: "是否预付",
      key: "is_prepay",
      width: 100,
      align: "center",
      render: (_, __, index) => (
        <Checkbox
          checked={Boolean(payments[index].is_prepay)}
          onChange={(event) =>
            updatePayment(index, { is_prepay: event.target.checked ? 1 : 0 })
          }
        />
      ),
    },
    {
      title: "到期日",
      key: "pay_date",
      width: 150,
      render: (_, __, index) => (
        <Input
          type="date"
          value={payments[index].pay_date}
          onChange={(event) => updatePayment(index, { pay_date: event.target.value })}
        />
      ),
    },
    {
      title: "应付比例(%)",
      key: "pay_rate",
      width: 130,
      align: "right",
      render: (_, __, index) => (
        <InputNumber
          min={0}
          max={100}
          disabled={!payByRate}
          value={payments[index].pay_rate}
          onChange={(value) => updatePayment(index, { pay_rate: Number(value || 0) })}
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "应付金额",
      key: "pay_amount",
      width: 140,
      align: "right",
      render: (_, __, index) =>
        payByRate ? (
          money(paymentAmount(payments[index]))
        ) : (
          <InputNumber
            min={0}
            value={payments[index].pay_amount}
            onChange={(value) =>
              updatePayment(index, { pay_amount: Number(value || 0) })
            }
            style={{ width: "100%" }}
          />
        ),
    },
    {
      title: "备注",
      key: "remark",
      width: 180,
      render: (_, __, index) => (
        <Input
          value={payments[index].remark}
          onChange={(event) => updatePayment(index, { remark: event.target.value })}
        />
      ),
    },
    {
      title: "",
      key: "remove",
      width: 56,
      render: (_, __, index) => (
        <Button
          type="text"
          danger
          icon={<DeleteOutlined />}
          onClick={() =>
            setPayments((current) =>
              current.filter((_, position) => position !== index),
            )
          }
        />
      ),
    },
  ];

  const editable = !order || ["draft", "rejected"].includes(order.status);

  const materialTab = (
    <>
      <div className="ops-lines-head">
        <strong>物料明细</strong>
        <span>
          合计金额（含税）：{money(totalAmount)} · 单价与金额按含税口径，税率用于金蝶回写与报表
        </span>
      </div>
      <Table
        rowKey={(_, index) => String(index)}
        size="small"
        columns={lineColumns}
        dataSource={lines}
        pagination={false}
        scroll={{ x: 2200 }}
      />
      <Button
        type="dashed"
        icon={<PlusOutlined />}
        disabled={!editable}
        onClick={() => setLines((current) => [...current, emptyLine()])}
        style={{ marginTop: 12 }}
      >
        增行
      </Button>
    </>
  );

  const paymentTab = (
    <>
      <div className="po-pay-head">
        <label className="po-pay-field">
          <span>付款计划方案</span>
          <Input disabled value={payPlanScheme || "-"} style={{ width: 180 }} />
        </label>
        <label className="po-pay-field">
          <span>按比例(%)</span>
          <Switch
            checked={payByRate}
            disabled={!editable}
            onChange={(checked) => setPayByRate(checked)}
          />
        </label>
        <span className="po-readonly-hint">
          按比例开启时应付金额按订单金额 × 应付比例自动计算，关闭后可直接填写应付金额。
        </span>
      </div>
      <div className="ops-lines-head">
        <strong>付款计划</strong>
        <span>
          合计比例：{Math.round(payments.reduce((sum, item) => sum + Number(item.pay_rate || 0), 0) * 100) / 100}% ·
          合计应付：{money(paymentTotal)}
        </span>
      </div>
      <Table
        rowKey={(_, index) => String(index)}
        size="small"
        columns={paymentColumns}
        dataSource={payments}
        pagination={false}
        scroll={{ x: 1100 }}
      />
      <Button
        type="dashed"
        icon={<PlusOutlined />}
        disabled={!editable}
        onClick={() => setPayments((current) => [...current, emptyPayment()])}
        style={{ marginTop: 12 }}
      >
        增行
      </Button>
    </>
  );

  const basicTab = (
    <div className="po-form-grid">
      <Form.Item label="单据编号">
        <Input disabled value={order?.po_no || "系统自动生成"} />
      </Form.Item>
      <Form.Item
        name="org_name"
        label="采购组织"
        rules={[{ required: true, message: "请填写采购组织" }]}
      >
        <Input placeholder="例如：供应链杭州绵绵羊" />
      </Form.Item>
      <Form.Item
        name="bill_type"
        label="单据类型"
        rules={[{ required: true, message: "请选择单据类型" }]}
      >
        <AutoComplete options={BILL_TYPES.map((value) => ({ value }))} />
      </Form.Item>
      <Form.Item
        name="biz_type"
        label="业务类型"
        rules={[{ required: true, message: "请选择业务类型" }]}
      >
        <AutoComplete options={BIZ_TYPES.map((value) => ({ value }))} />
      </Form.Item>
      <Form.Item
        name="order_date"
        label="订单日期"
        rules={[{ required: true, message: "请选择订单日期" }]}
      >
        <DatePicker style={{ width: "100%" }} />
      </Form.Item>
      <Form.Item label="单据状态">
        <Input disabled value={order ? STATUS_LABEL[order.status] || order.status : "暂存"} />
      </Form.Item>
      <Form.Item name="purchase_dept" label="采购部门">
        <Input placeholder="例如：供应链中心" />
      </Form.Item>
      <Form.Item name="purchase_group" label="采购组">
        <Input placeholder="例如：供应链杭州绵绵羊采购员" />
      </Form.Item>
      <Form.Item name="buyer" label="采购员">
        <Input />
      </Form.Item>
      <Form.Item name="demand_org" label="需求组织">
        <Input />
      </Form.Item>
      <Form.Item name="remark" label="备注" className="po-form-span">
        <Input.TextArea rows={2} />
      </Form.Item>
      <div className="po-form-span">
        <Button
          type="link"
          onClick={() => setShowMore((current) => !current)}
          icon={showMore ? <DownOutlined /> : <RightOutlined />}
        >
          更多（贸易与结算）
        </Button>
        {showMore && (
          <div className="po-form-grid po-trade-grid">
            {TRADE_BOOLEAN_FIELDS.map((field) => (
              <Form.Item
                key={field.name}
                name={["trade", field.name]}
                label={field.label}
              >
                <Select
                  allowClear
                  placeholder="否"
                  options={[{ value: "是", label: "是" }]}
                />
              </Form.Item>
            ))}
            {TRADE_TEXT_FIELDS.map((field) => (
              <Form.Item key={field.name} name={["trade", field.name]} label={field.label}>
                <Input />
              </Form.Item>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const supplierTab = (
    <div className="po-form-grid">
      <Form.Item label="选择供应商">
        <Select
          showSearch
          allowClear
          placeholder="从供应商档案选择"
          optionFilterProp="label"
          value={selectedSupplier?.supplier_code || undefined}
          options={suppliers.map((item) => ({
            value: item.supplier_code,
            label: `${item.supplier_code} ${item.supplier_name}`,
          }))}
          onChange={(value) => pickSupplier(value || "")}
          style={{ width: "100%" }}
        />
      </Form.Item>
      <Form.Item
        name="supplier_name"
        label="订货供应商"
        rules={[{ required: true, message: "请填写订货供应商" }]}
      >
        <Input />
      </Form.Item>
      <Form.Item name="supplier_code" label="供应商编码">
        <Input />
      </Form.Item>
      <Form.Item label="联系人">
        <Input disabled value={selectedSupplier?.contact_name || ""} />
      </Form.Item>
      <Form.Item label="联系方式">
        <Input disabled value={selectedSupplier?.contact_phone || ""} />
      </Form.Item>
      <Form.Item name="contract_no" label="关联合同编号">
        <Input />
      </Form.Item>
    </div>
  );

  const financeTab = (
    <div className="po-form-grid">
      <Form.Item name="payment_terms" label="付款条件">
        <Input placeholder="例如：月结30天" />
      </Form.Item>
      <Form.Item name="price_list" label="价目表">
        <Input />
      </Form.Item>
      <Form.Item name="settle_org" label="结算组织">
        <Input />
      </Form.Item>
      <Form.Item name="delivery_date" label="交付日期">
        <Input type="date" />
      </Form.Item>
      <Form.Item label="订单金额">
        <Input disabled value={money(totalAmount)} />
      </Form.Item>
    </div>
  );

  const makerTab = (
    <Descriptions column={2} size="small" bordered>
      <Descriptions.Item label="创建人">
        {order?.creator_name || user?.display_name || "—"}
      </Descriptions.Item>
      <Descriptions.Item label="创建时间">
        {order?.created_at || "—"}
      </Descriptions.Item>
      <Descriptions.Item label="提交时间">
        {order?.submitted_at || "—"}
      </Descriptions.Item>
      <Descriptions.Item label="审核人">
        {order?.reviewer_name || "—"}
      </Descriptions.Item>
      <Descriptions.Item label="审核时间">
        {order?.reviewed_at || "—"}
      </Descriptions.Item>
      <Descriptions.Item label="审核意见">
        {order?.review_comment || "—"}
      </Descriptions.Item>
      <Descriptions.Item label="金蝶单号">
        {order?.kingdee_bill_no || "—"}
      </Descriptions.Item>
      <Descriptions.Item label="同步状态">
        {order?.sync_message || "未同步"}
      </Descriptions.Item>
    </Descriptions>
  );

  return (
    <div className="page-stack po-form-page">
      <PageHeader
        back
        eyebrow="PURCHASE ORDER"
        title={order ? `采购订单 · ${order.po_no}` : "新增采购订单"}
        description="单据头、物料明细与交货计划分开维护，保存后仍可继续调整。"
        actions={
          <Space>
            <Button onClick={() => navigate("/procurement/orders")}>返回列表</Button>
            <Button
              icon={<SaveOutlined />}
              loading={saving}
              disabled={!editable || loading}
              onClick={() => void save(false)}
            >
              保存
            </Button>
            <Button
              type="primary"
              icon={<SendOutlined />}
              loading={saving}
              disabled={!editable || loading}
              onClick={() => void save(true)}
            >
              保存并提交
            </Button>
          </Space>
        }
      />

      <div className="panel">
        <Form form={form} layout="vertical" disabled={!editable}>
          <Tabs
            items={[
              { key: "basic", label: "基本信息", children: basicTab },
              { key: "supplier", label: "供应商信息", children: supplierTab },
              { key: "finance", label: "财务信息", children: financeTab },
              { key: "maker", label: "制单信息", children: makerTab },
            ]}
          />
        </Form>
      </div>

      <div className="panel">
        <Tabs
          items={[
            { key: "material", label: "物料明细", children: materialTab },
            { key: "payplan", label: "付款计划", children: paymentTab },
          ]}
        />
      </div>

      <div className="panel">
        <div className="ops-lines-head">
          <strong>交货计划</strong>
          <span>按明细行拆分到货批次</span>
        </div>
        <Table
          rowKey={(_, index) => String(index)}
          size="small"
          columns={deliveryColumns}
          dataSource={deliveries}
          pagination={false}
          scroll={{ x: 1900 }}
        />
        <Button
          type="dashed"
          icon={<PlusOutlined />}
          disabled={!editable || !lines.length}
          onClick={() =>
            setDeliveries((current) => [...current, emptyDelivery(0)])
          }
          style={{ marginTop: 12 }}
        >
          增行
        </Button>
      </div>

      {!editable && order && (
        <div className="panel">
          <Tag bordered={false} className="proc-status proc-status-muted">
            当前状态不可修改
          </Tag>
          <span className="po-readonly-hint">
            只有暂存或已驳回的单据可以编辑；如需调整请先反审核或复制为新单。
          </span>
        </div>
      )}
    </div>
  );
}
