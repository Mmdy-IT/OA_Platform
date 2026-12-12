from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator

from . import procurement, supply_chain
from .roles import has_role
from .security import get_current_user


def _has_access(user: dict, *keys: str) -> bool:
    if has_role(user, "admin"):
        return True
    return bool(set(user.get("permissions") or []).intersection(keys))


def require_operations_access(*keys: str):
    def dependency(user: dict = Depends(get_current_user)) -> dict:
        if _has_access(user, *keys):
            return user
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="没有权限访问该功能",
        )

    return dependency


def _display_name(user: dict) -> str:
    return str(user.get("display_name") or user.get("username") or "")


def _is_manager(user: dict, key: str) -> bool:
    return _has_access(user, "procurement_approvals")


class RequirementPayload(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    department: str = Field(default="", max_length=200)
    budget_amount: float = Field(default=0, ge=0)
    needed_date: str = Field(default="", max_length=40)
    reason: str = Field(default="", max_length=2000)

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("需求名称不能为空")
        return value


class OrderLinePayload(BaseModel):
    line_type: str = Field(default="物资", max_length=40)
    material_code: str = Field(default="", max_length=100)
    material_name: str = Field(min_length=1, max_length=200)
    supplier_material_code: str = Field(default="", max_length=100)
    supplier_material_name: str = Field(default="", max_length=200)
    spec: str = Field(default="", max_length=200)
    aux_property: str = Field(default="", max_length=200)
    material_version: str = Field(default="", max_length=60)
    unit: str = Field(default="", max_length=40)
    quantity: float = Field(default=0, ge=0)
    unit_price: float = Field(default=0, ge=0)
    warehouse: str = Field(default="", max_length=100)
    location: str = Field(default="", max_length=100)
    base_unit: str = Field(default="", max_length=40)
    base_qty: float = Field(default=0, ge=0)
    aux_unit: str = Field(default="", max_length=40)
    aux_qty: float = Field(default=0, ge=0)
    tax_rate: str = Field(default="", max_length=40)
    tax_rate_pct: float = Field(default=0, ge=0, le=100)
    delivery_date: str = Field(default="", max_length=40)


class OrderDeliveryPayload(BaseModel):
    line_index: int = Field(default=0, ge=0)
    plan_date: str = Field(default="", max_length=40)
    unit: str = Field(default="", max_length=40)
    plan_qty: float = Field(default=0, ge=0)
    plan_base_qty: float = Field(default=0, ge=0)
    delivered_qty: float = Field(default=0, ge=0)
    undelivered_qty: float | None = None
    latest_delivery_date: str = Field(default="", max_length=40)
    address: str = Field(default="", max_length=200)
    place: str = Field(default="", max_length=200)
    remark: str = Field(default="", max_length=500)


class OrderPaymentPayload(BaseModel):
    settle_org: str = Field(default="", max_length=150)
    is_prepay: bool = False
    pay_date: str = Field(default="", max_length=40)
    pay_rate: float = Field(default=0, ge=0, le=100)
    pay_amount: float = Field(default=0, ge=0)
    remark: str = Field(default="", max_length=500)


class OrderPayload(BaseModel):
    org_name: str = Field(default="", max_length=150)
    bill_type: str = Field(default="标准采购订单", max_length=60)
    biz_type: str = Field(default="物料类采购", max_length=60)
    order_date: str = Field(default="", max_length=40)
    demand_org: str = Field(default="", max_length=150)
    settle_org: str = Field(default="", max_length=150)
    payment_terms: str = Field(default="", max_length=150)
    price_list: str = Field(default="", max_length=150)
    pay_plan_scheme: str = Field(default="", max_length=150)
    pay_by_rate: bool = True
    purchase_dept: str = Field(default="", max_length=150)
    purchase_group: str = Field(default="", max_length=150)
    buyer: str = Field(default="", max_length=150)
    supplier_name: str = Field(min_length=1, max_length=200)
    supplier_code: str = Field(default="", max_length=100)
    contract_no: str = Field(default="", max_length=100)
    delivery_date: str = Field(default="", max_length=40)
    remark: str = Field(default="", max_length=2000)
    trade: dict[str, Any] = Field(default_factory=dict)
    lines: list[OrderLinePayload] = Field(default_factory=list, max_length=200)
    deliveries: list[OrderDeliveryPayload] = Field(default_factory=list, max_length=500)
    payments: list[OrderPaymentPayload] = Field(default_factory=list, max_length=200)

    @field_validator("supplier_name")
    @classmethod
    def strip_supplier(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("供应商名称不能为空")
        return value


class OrderClosePayload(BaseModel):
    closed: bool


class MaterialPayload(BaseModel):
    material_code: str = Field(min_length=1, max_length=100)
    material_name: str = Field(min_length=1, max_length=200)
    spec: str = Field(default="", max_length=200)
    unit: str = Field(default="", max_length=40)
    category: str = Field(default="", max_length=100)
    status: Literal["active", "inactive"] = "active"
    remark: str = Field(default="", max_length=1000)

    @field_validator("material_code", "material_name")
    @classmethod
    def strip_material(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("物料编码和名称不能为空")
        return value


class AdmissionPayload(BaseModel):
    supplier_name: str = Field(min_length=1, max_length=200)
    category: str = Field(default="", max_length=100)
    credit_code: str = Field(default="", max_length=60)
    contact_name: str = Field(default="", max_length=120)
    contact_phone: str = Field(default="", max_length=60)
    qualification: str = Field(default="", max_length=2000)

    @field_validator("supplier_name")
    @classmethod
    def strip_supplier(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("供应商名称不能为空")
        return value


class ReviewPayload(BaseModel):
    approved: bool
    comment: str = Field(default="", max_length=1000)


class SupplierPayload(BaseModel):
    supplier_code: str = Field(min_length=1, max_length=100)
    supplier_name: str = Field(min_length=1, max_length=200)
    category: str = Field(default="", max_length=100)
    level: Literal["A", "B", "C", "D"] = "B"
    status: Literal["active", "paused", "exited"] = "active"
    contact_name: str = Field(default="", max_length=120)
    contact_phone: str = Field(default="", max_length=60)
    qualification_expiry: str = Field(default="", max_length=40)
    note: str = Field(default="", max_length=2000)

    @field_validator("supplier_code", "supplier_name")
    @classmethod
    def strip_value(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("供应商编码和名称不能为空")
        return value


class DeliveryPayload(BaseModel):
    po_no: str = Field(min_length=1, max_length=60)
    supplier_name: str = Field(min_length=1, max_length=200)
    material_name: str = Field(default="", max_length=200)
    quantity: float = Field(default=0, ge=0)
    delivered_qty: float = Field(default=0, ge=0)
    promised_date: str = Field(default="", max_length=40)
    actual_date: str = Field(default="", max_length=40)
    status: Literal["on_track", "delayed", "completed"] = "on_track"
    risk_note: str = Field(default="", max_length=1000)


class QualityPayload(BaseModel):
    batch_no: str = Field(min_length=1, max_length=100)
    supplier_name: str = Field(min_length=1, max_length=200)
    material_name: str = Field(default="", max_length=200)
    inspection_type: str = Field(default="来料检验", max_length=60)
    result: Literal["pass", "fail", "conditional"] = "pass"
    defect_rate: float = Field(default=0, ge=0, le=100)
    inspected_at: str = Field(default="", max_length=40)
    note: str = Field(default="", max_length=2000)


class ExceptionPayload(BaseModel):
    exception_type: Literal["delivery", "quality", "other"] = "delivery"
    title: str = Field(min_length=1, max_length=200)
    supplier_name: str = Field(default="", max_length=200)
    severity: Literal["low", "medium", "high"] = "medium"
    status: Literal["open", "processing", "closed"] = "open"
    owner: str = Field(default="", max_length=150)
    due_date: str = Field(default="", max_length=40)
    description: str = Field(default="", max_length=2000)


class ScorecardPayload(BaseModel):
    supplier_name: str = Field(min_length=1, max_length=200)
    period: str = Field(min_length=1, max_length=20)
    otif: float = Field(default=0, ge=0, le=100)
    pass_rate: float = Field(default=0, ge=0, le=100)
    response_rate: float = Field(default=0, ge=0, le=100)
    note: str = Field(default="", max_length=2000)


procurement_router = APIRouter(prefix="/api/procurement", tags=["procurement"])
supply_router = APIRouter(prefix="/api/supplychain", tags=["supply-chain"])


@procurement_router.get("/requirements")
def list_requirements(
    q: str = "",
    requirement_status: str = Query(default="", alias="status"),
    user: dict = Depends(require_operations_access("procurement_requirements")),
):
    all_scope = _is_manager(user, "procurement_requirements")
    return {
        "items": procurement.list_requirements(
            user["id"], requirement_status, q, all_scope=all_scope
        )
    }


@procurement_router.post("/requirements", status_code=status.HTTP_201_CREATED)
def create_requirement(
    payload: RequirementPayload,
    user: dict = Depends(require_operations_access("procurement_requirements")),
):
    return procurement.create_requirement(payload.model_dump(), user)


@procurement_router.put("/requirements/{requirement_id}")
def update_requirement(
    requirement_id: int,
    payload: RequirementPayload,
    user: dict = Depends(require_operations_access("procurement_requirements")),
):
    current = procurement.get_requirement(requirement_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购需求不存在")
    if current["applicant_id"] != user["id"] and not _is_manager(user, "procurement_requirements"):
        raise HTTPException(status_code=403, detail="只能修改自己发起的采购需求")
    if current["status"] not in {"draft", "rejected"}:
        raise HTTPException(status_code=409, detail="当前状态不可修改")
    return procurement.update_requirement(requirement_id, payload.model_dump())


@procurement_router.delete("/requirements/{requirement_id}")
def delete_requirement(
    requirement_id: int,
    user: dict = Depends(require_operations_access("procurement_requirements")),
):
    current = procurement.get_requirement(requirement_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购需求不存在")
    if current["applicant_id"] != user["id"] and not _is_manager(user, "procurement_requirements"):
        raise HTTPException(status_code=403, detail="只能删除自己发起的采购需求")
    if current["status"] not in {"draft", "rejected", "canceled"} and not has_role(user, "admin"):
        raise HTTPException(status_code=409, detail="已进入审批的需求不可删除")
    procurement.delete_requirement(requirement_id)
    return {"ok": True}


@procurement_router.post("/requirements/{requirement_id}/submit")
def submit_requirement(
    requirement_id: int,
    user: dict = Depends(require_operations_access("procurement_requirements")),
):
    current = procurement.get_requirement(requirement_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购需求不存在")
    if current["applicant_id"] != user["id"] and not has_role(user, "admin"):
        raise HTTPException(status_code=403, detail="只能提交自己发起的采购需求")
    if current["status"] not in {"draft", "rejected"}:
        raise HTTPException(status_code=409, detail="当前状态不可提交")
    return procurement.set_requirement_status(requirement_id, "pending")


@procurement_router.post("/requirements/{requirement_id}/review")
def review_requirement(
    requirement_id: int,
    payload: ReviewPayload,
    user: dict = Depends(require_operations_access("procurement_approvals")),
):
    current = procurement.get_requirement(requirement_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购需求不存在")
    if current["status"] != "pending":
        raise HTTPException(status_code=409, detail="只有待审批状态可以审批")
    return procurement.set_requirement_status(
        requirement_id,
        "approved" if payload.approved else "rejected",
        reviewer_name=_display_name(user),
        comment=payload.comment,
    )


@procurement_router.get("/orders")
def list_orders(
    q: str = "",
    order_status: str = Query(default="", alias="status"),
    org: str = "",
    close_status: str = "",
    date_from: str = "",
    date_to: str = "",
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    all_scope = _is_manager(user, "procurement_orders")
    return {
        "items": procurement.list_orders(
            user["id"],
            order_status,
            q,
            all_scope=all_scope,
            org=org,
            close_status=close_status,
            date_from=date_from,
            date_to=date_to,
        )
    }


@procurement_router.get("/orders/{order_id}")
def get_order(
    order_id: int,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    order = procurement.get_order(order_id)
    if not order:
        raise HTTPException(status_code=404, detail="采购订单不存在")
    if order["creator_id"] != user["id"] and not _is_manager(user, "procurement_orders"):
        raise HTTPException(status_code=403, detail="只能查看自己发起的采购订单")
    return order


@procurement_router.post("/orders", status_code=status.HTTP_201_CREATED)
def create_order(
    payload: OrderPayload,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    return procurement.create_order(payload.model_dump(), user)


@procurement_router.put("/orders/{order_id}")
def update_order(
    order_id: int,
    payload: OrderPayload,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    current = procurement.get_order(order_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购订单不存在")
    if current["creator_id"] != user["id"] and not _is_manager(user, "procurement_orders"):
        raise HTTPException(status_code=403, detail="只能修改自己发起的采购订单")
    if current["status"] not in {"draft", "rejected"}:
        raise HTTPException(status_code=409, detail="当前状态不可修改")
    return procurement.update_order(order_id, payload.model_dump())


@procurement_router.delete("/orders/{order_id}")
def delete_order(
    order_id: int,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    current = procurement.get_order(order_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购订单不存在")
    if current["creator_id"] != user["id"] and not _is_manager(user, "procurement_orders"):
        raise HTTPException(status_code=403, detail="只能删除自己发起的采购订单")
    if current["status"] not in {"draft", "rejected", "canceled"} and not has_role(user, "admin"):
        raise HTTPException(status_code=409, detail="已进入审批的订单不可删除")
    procurement.delete_order(order_id)
    return {"ok": True}


@procurement_router.post("/orders/{order_id}/submit")
def submit_order(
    order_id: int,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    current = procurement.get_order(order_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购订单不存在")
    if current["creator_id"] != user["id"] and not has_role(user, "admin"):
        raise HTTPException(status_code=403, detail="只能提交自己发起的采购订单")
    if current["status"] not in {"draft", "rejected"}:
        raise HTTPException(status_code=409, detail="当前状态不可提交")
    if not current.get("lines"):
        raise HTTPException(status_code=422, detail="请至少添加一行采购明细")
    return procurement.set_order_status(order_id, "pending")


@procurement_router.post("/orders/{order_id}/review")
def review_order(
    order_id: int,
    payload: ReviewPayload,
    user: dict = Depends(require_operations_access("procurement_approvals")),
):
    current = procurement.get_order(order_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购订单不存在")
    if current["status"] != "pending":
        raise HTTPException(status_code=409, detail="只有待审批状态可以审批")
    return procurement.set_order_status(
        order_id,
        "approved" if payload.approved else "rejected",
        reviewer_name=_display_name(user),
        comment=payload.comment,
    )


@procurement_router.post("/orders/{order_id}/sync-kingdee")
def sync_order(
    order_id: int,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    current = procurement.get_order(order_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购订单不存在")
    if current["status"] not in {"approved", "executing", "completed"}:
        raise HTTPException(status_code=409, detail="订单审批通过后才能同步金蝶")
    return procurement.sync_order_to_kingdee(order_id)


@procurement_router.post("/orders/{order_id}/close")
def close_order(
    order_id: int,
    payload: OrderClosePayload,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    current = procurement.get_order(order_id)
    if not current:
        raise HTTPException(status_code=404, detail="采购订单不存在")
    if current["creator_id"] != user["id"] and not _is_manager(user, "procurement_orders"):
        raise HTTPException(status_code=403, detail="只能关闭自己发起的采购订单")
    if current["status"] not in {"approved", "executing", "completed"}:
        raise HTTPException(status_code=409, detail="只有审批通过的订单可以关闭或反关闭")
    return procurement.set_order_close_status(
        order_id,
        "closed" if payload.closed else "normal",
    )


@procurement_router.get("/materials")
def list_materials(
    q: str = "",
    material_status: str = Query(default="", alias="status"),
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    return {"items": procurement.list_materials(q, material_status)}


@procurement_router.post("/materials", status_code=status.HTTP_201_CREATED)
def create_material(
    payload: MaterialPayload,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    if procurement.find_material_by_code(payload.material_code):
        raise HTTPException(status_code=409, detail="物料编码已存在")
    return procurement.create_material(payload.model_dump())


@procurement_router.put("/materials/{material_id}")
def update_material(
    material_id: int,
    payload: MaterialPayload,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    if not procurement.get_material(material_id):
        raise HTTPException(status_code=404, detail="物料不存在")
    existing = procurement.find_material_by_code(payload.material_code)
    if existing and int(existing["id"]) != material_id:
        raise HTTPException(status_code=409, detail="物料编码已存在")
    return procurement.update_material(material_id, payload.model_dump())


@procurement_router.delete("/materials/{material_id}")
def delete_material(
    material_id: int,
    user: dict = Depends(require_operations_access("procurement_orders")),
):
    if not procurement.get_material(material_id):
        raise HTTPException(status_code=404, detail="物料不存在")
    procurement.delete_material(material_id)
    return {"ok": True}


@procurement_router.get("/admissions")
def list_admissions(
    q: str = "",
    admission_status: str = Query(default="", alias="status"),
    user: dict = Depends(require_operations_access("procurement_supplier_access")),
):
    all_scope = _is_manager(user, "procurement_supplier_access")
    return {
        "items": procurement.list_admissions(
            user["id"], admission_status, q, all_scope=all_scope
        )
    }


@procurement_router.post("/admissions", status_code=status.HTTP_201_CREATED)
def create_admission(
    payload: AdmissionPayload,
    user: dict = Depends(require_operations_access("procurement_supplier_access")),
):
    return procurement.create_admission(payload.model_dump(), user)


@procurement_router.put("/admissions/{admission_id}")
def update_admission(
    admission_id: int,
    payload: AdmissionPayload,
    user: dict = Depends(require_operations_access("procurement_supplier_access")),
):
    current = procurement.get_admission(admission_id)
    if not current:
        raise HTTPException(status_code=404, detail="供应商准入记录不存在")
    if current["creator_id"] != user["id"] and not _is_manager(user, "procurement_supplier_access"):
        raise HTTPException(status_code=403, detail="只能修改自己发起的准入记录")
    if current["status"] not in {"draft", "rejected"}:
        raise HTTPException(status_code=409, detail="当前状态不可修改")
    return procurement.update_admission(admission_id, payload.model_dump())


@procurement_router.delete("/admissions/{admission_id}")
def delete_admission(
    admission_id: int,
    user: dict = Depends(require_operations_access("procurement_supplier_access")),
):
    current = procurement.get_admission(admission_id)
    if not current:
        raise HTTPException(status_code=404, detail="供应商准入记录不存在")
    if current["creator_id"] != user["id"] and not _is_manager(user, "procurement_supplier_access"):
        raise HTTPException(status_code=403, detail="只能删除自己发起的准入记录")
    if current["status"] not in {"draft", "rejected", "canceled"} and not has_role(user, "admin"):
        raise HTTPException(status_code=409, detail="已进入审批的准入记录不可删除")
    procurement.delete_admission(admission_id)
    return {"ok": True}


@procurement_router.post("/admissions/{admission_id}/submit")
def submit_admission(
    admission_id: int,
    user: dict = Depends(require_operations_access("procurement_supplier_access")),
):
    current = procurement.get_admission(admission_id)
    if not current:
        raise HTTPException(status_code=404, detail="供应商准入记录不存在")
    if current["creator_id"] != user["id"] and not has_role(user, "admin"):
        raise HTTPException(status_code=403, detail="只能提交自己发起的准入记录")
    if current["status"] not in {"draft", "rejected"}:
        raise HTTPException(status_code=409, detail="当前状态不可提交")
    return procurement.set_admission_status(admission_id, "pending")


@procurement_router.post("/admissions/{admission_id}/review")
def review_admission(
    admission_id: int,
    payload: ReviewPayload,
    user: dict = Depends(require_operations_access("procurement_approvals")),
):
    current = procurement.get_admission(admission_id)
    if not current:
        raise HTTPException(status_code=404, detail="供应商准入记录不存在")
    if current["status"] != "pending":
        raise HTTPException(status_code=409, detail="只有待审批状态可以审批")
    return procurement.set_admission_status(
        admission_id,
        "approved" if payload.approved else "rejected",
        reviewer_name=_display_name(user),
        comment=payload.comment,
    )


@procurement_router.get("/analysis")
def procurement_analysis(
    user: dict = Depends(require_operations_access("procurement_analysis")),
):
    all_scope = _is_manager(user, "procurement_orders")
    return procurement.analysis(user["id"], all_scope=all_scope)


@supply_router.get("/suppliers")
def list_suppliers(
    q: str = "",
    supplier_status: str = Query(default="", alias="status"),
    user: dict = Depends(require_operations_access("supplychain_suppliers")),
):
    return {"items": supply_chain.list_suppliers(q, supplier_status)}


@supply_router.post("/suppliers", status_code=status.HTTP_201_CREATED)
def create_supplier(
    payload: SupplierPayload,
    user: dict = Depends(require_operations_access("supplychain_suppliers")),
):
    return supply_chain.create_supplier(payload.model_dump())


@supply_router.put("/suppliers/{supplier_id}")
def update_supplier(
    supplier_id: int,
    payload: SupplierPayload,
    user: dict = Depends(require_operations_access("supplychain_suppliers")),
):
    return supply_chain.update_supplier(supplier_id, payload.model_dump())


@supply_router.delete("/suppliers/{supplier_id}")
def delete_supplier(
    supplier_id: int,
    user: dict = Depends(require_operations_access("supplychain_suppliers")),
):
    supply_chain.delete_supplier(supplier_id)
    return {"ok": True}


@supply_router.get("/deliveries")
def list_deliveries(
    q: str = "",
    delivery_status: str = Query(default="", alias="status"),
    user: dict = Depends(require_operations_access("supplychain_delivery")),
):
    return {"items": supply_chain.list_deliveries(q, delivery_status)}


@supply_router.post("/deliveries", status_code=status.HTTP_201_CREATED)
def create_delivery(
    payload: DeliveryPayload,
    user: dict = Depends(require_operations_access("supplychain_delivery")),
):
    return supply_chain.create_delivery(payload.model_dump())


@supply_router.put("/deliveries/{delivery_id}")
def update_delivery(
    delivery_id: int,
    payload: DeliveryPayload,
    user: dict = Depends(require_operations_access("supplychain_delivery")),
):
    return supply_chain.update_delivery(delivery_id, payload.model_dump())


@supply_router.delete("/deliveries/{delivery_id}")
def delete_delivery(
    delivery_id: int,
    user: dict = Depends(require_operations_access("supplychain_delivery")),
):
    supply_chain.delete_delivery(delivery_id)
    return {"ok": True}


@supply_router.get("/quality")
def list_quality(
    q: str = "",
    quality_result: str = Query(default="", alias="result"),
    user: dict = Depends(require_operations_access("supplychain_quality")),
):
    return {"items": supply_chain.list_quality(q, quality_result)}


@supply_router.post("/quality", status_code=status.HTTP_201_CREATED)
def create_quality(
    payload: QualityPayload,
    user: dict = Depends(require_operations_access("supplychain_quality")),
):
    return supply_chain.create_quality(payload.model_dump())


@supply_router.put("/quality/{record_id}")
def update_quality(
    record_id: int,
    payload: QualityPayload,
    user: dict = Depends(require_operations_access("supplychain_quality")),
):
    return supply_chain.update_quality(record_id, payload.model_dump())


@supply_router.delete("/quality/{record_id}")
def delete_quality(
    record_id: int,
    user: dict = Depends(require_operations_access("supplychain_quality")),
):
    supply_chain.delete_quality(record_id)
    return {"ok": True}


@supply_router.get("/exceptions")
def list_exceptions(
    q: str = "",
    exception_status: str = Query(default="", alias="status"),
    user: dict = Depends(require_operations_access("supplychain_exceptions")),
):
    return {"items": supply_chain.list_exceptions(q, exception_status)}


@supply_router.post("/exceptions", status_code=status.HTTP_201_CREATED)
def create_exception(
    payload: ExceptionPayload,
    user: dict = Depends(require_operations_access("supplychain_exceptions")),
):
    return supply_chain.create_exception(payload.model_dump())


@supply_router.put("/exceptions/{exception_id}")
def update_exception(
    exception_id: int,
    payload: ExceptionPayload,
    user: dict = Depends(require_operations_access("supplychain_exceptions")),
):
    return supply_chain.update_exception(exception_id, payload.model_dump())


@supply_router.delete("/exceptions/{exception_id}")
def delete_exception(
    exception_id: int,
    user: dict = Depends(require_operations_access("supplychain_exceptions")),
):
    supply_chain.delete_exception(exception_id)
    return {"ok": True}


@supply_router.get("/scorecards")
def list_scorecards(
    q: str = "",
    period: str = "",
    user: dict = Depends(require_operations_access("supplychain_performance")),
):
    return {"items": supply_chain.list_scorecards(q, period)}


@supply_router.post("/scorecards", status_code=status.HTTP_201_CREATED)
def create_scorecard(
    payload: ScorecardPayload,
    user: dict = Depends(require_operations_access("supplychain_performance")),
):
    return supply_chain.create_scorecard(payload.model_dump())


@supply_router.put("/scorecards/{scorecard_id}")
def update_scorecard(
    scorecard_id: int,
    payload: ScorecardPayload,
    user: dict = Depends(require_operations_access("supplychain_performance")),
):
    return supply_chain.update_scorecard(scorecard_id, payload.model_dump())


@supply_router.delete("/scorecards/{scorecard_id}")
def delete_scorecard(
    scorecard_id: int,
    user: dict = Depends(require_operations_access("supplychain_performance")),
):
    supply_chain.delete_scorecard(scorecard_id)
    return {"ok": True}
