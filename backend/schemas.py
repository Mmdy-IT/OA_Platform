from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from .contract_number import normalize_contract_code, normalize_party_code
from .inline_images import (
    INLINE_IMAGE_ID_RE,
    MAX_INLINE_IMAGES_PER_CELL,
    MAX_INLINE_IMAGES_PER_CONTRACT,
)
from .richtext import (
    AUTO_PLACEHOLDER_KEYS,
    FIELD_KEY_RE,
    SYSTEM_PLACEHOLDER_KEYS,
    extract_placeholders,
)

APPROVAL_CATEGORIES = (
    "采购与供应链",
    "财务与资金",
    "合同及用章",
    "产品信息与设计",
    "账号与权限",
    "人事与绩效",
    "行政与资产",
)


class TableCellImage(BaseModel):
    id: str = Field(min_length=32, max_length=32)
    name: str = Field(default="图片", max_length=255)
    size: int = Field(default=0, ge=0)
    width: int = Field(default=0, ge=0, le=100000)
    height: int = Field(default=0, ge=0, le=100000)

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        value = value.strip().lower()
        if not INLINE_IMAGE_ID_RE.fullmatch(value):
            raise ValueError("图片标识格式不正确")
        return value

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        return str(value or "图片").strip()[:255] or "图片"


class NewTableRow(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    cells: list[str] = Field(default_factory=list, max_length=60)
    images: dict[str, list[TableCellImage]] = Field(default_factory=dict)

    @field_validator("cells")
    @classmethod
    def normalize_cells(cls, values: list[str]) -> list[str]:
        return [str(value or "")[:2000] for value in values]

    @field_validator("images")
    @classmethod
    def normalize_images(
        cls, values: dict[str, list[TableCellImage]]
    ) -> dict[str, list[TableCellImage]]:
        normalized: dict[str, list[TableCellImage]] = {}
        for raw_column, items in values.items():
            column = str(raw_column).strip()
            if not column.isdigit() or int(column) >= 60:
                raise ValueError("图片列索引格式不正确")
            if len(items) > MAX_INLINE_IMAGES_PER_CELL:
                raise ValueError(
                    f"每个单元格最多上传 {MAX_INLINE_IMAGES_PER_CELL} 张图片"
                )
            if items:
                normalized[column] = items
        return normalized


TableRowSelection = list[int | None | NewTableRow]
TableAdjustments = dict[str, TableRowSelection]

PARTY_ATTRIBUTES = (
    "name",
    "credit_code",
    "account_name",
    "bank_name",
    "bank_branch_code",
    "tax_number",
    "contact_address",
    "contact_phone",
)
PARTY_AUTO_FILL_ROLES = frozenset(
    f"party_{side}_{attribute}" for side in ("a", "b") for attribute in PARTY_ATTRIBUTES
)
WAREHOUSE_AUTO_FILL_ROLES = frozenset({"warehouse_short_name", "warehouse_address"})
AUTO_FILL_ROLES = PARTY_AUTO_FILL_ROLES | WAREHOUSE_AUTO_FILL_ROLES


def validate_table_adjustments(value: TableAdjustments | None) -> TableAdjustments | None:
    if value is None:
        return None
    if len(value) > 40:
        raise ValueError("单份合同最多支持调整 40 张表格")
    total_images = 0
    for key, rows in value.items():
        if not str(key).strip().isdigit():
            raise ValueError("表格编号格式不正确")
        if len(rows) > 200:
            raise ValueError("单张表格最多支持 200 行")
        for row in rows:
            if isinstance(row, NewTableRow):
                total_images += sum(len(items) for items in row.images.values())
    if total_images > MAX_INLINE_IMAGES_PER_CONTRACT:
        raise ValueError(
            f"单份合同最多上传 {MAX_INLINE_IMAGES_PER_CONTRACT} 张表格图片"
        )
    return value


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=1, max_length=200)


class TemplateField(BaseModel):
    key: str
    label: str = Field(min_length=1, max_length=80)
    type: Literal[
        "text", "textarea", "date", "number", "currency", "select", "multi_select"
    ] = "text"
    required: bool = False
    hint: str = Field(default="", max_length=500)
    placeholder: str = Field(default="", max_length=200)
    options: list[str] = Field(default_factory=list)
    auto_fill: str = Field(default="", max_length=40)

    @field_validator("key")
    @classmethod
    def validate_key(cls, value: str) -> str:
        value = value.strip()
        if not FIELD_KEY_RE.match(value):
            raise ValueError("字段标识须以中文或字母开头，仅可包含中文、字母、数字和下划线")
        return value

    @field_validator("options")
    @classmethod
    def normalize_options(cls, values: list[str]) -> list[str]:
        return [item.strip() for item in values if item and item.strip()]

    @field_validator("auto_fill")
    @classmethod
    def validate_auto_fill(cls, value: str) -> str:
        value = value.strip()
        if value and value not in AUTO_FILL_ROLES:
            raise ValueError("数据来源配置不正确")
        return value


class TemplatePayload(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    contract_code: str = Field(default="HT", max_length=20)
    category: str = Field(default="通用", max_length=40)
    description: str = Field(default="", max_length=1000)
    instructions: str = Field(default="", max_length=5000)
    content: str = Field(min_length=1, max_length=100_000)
    fields: list[TemplateField] = Field(default_factory=list)
    approval_flow_id: int | None = None
    sync_scm: bool = False

    @model_validator(mode="after")
    def validate_template(self):
        self.name = self.name.strip()
        self.contract_code = normalize_contract_code(self.contract_code)
        self.category = self.category.strip() or "通用"
        if not self.name:
            raise ValueError("模板名称不能为空")
        keys = [field.key for field in self.fields]
        if len(keys) != len(set(keys)):
            raise ValueError("空白项标识不能重复")
        reserved = sorted(set(keys) & SYSTEM_PLACEHOLDER_KEYS)
        if reserved:
            raise ValueError(f"{', '.join(reserved)} 由系统自动生成，无需配置空白项")
        defined = set(keys)
        used = (
            set(extract_placeholders(self.content))
            - SYSTEM_PLACEHOLDER_KEYS
            - AUTO_PLACEHOLDER_KEYS
        )
        missing = sorted(used - defined)
        if missing:
            raise ValueError(f"模板正文使用了未定义的空白项：{', '.join(missing)}")
        return self


class ContractCreate(BaseModel):
    template_id: int
    title: str = Field(min_length=1, max_length=200)
    field_values: dict[str, Any] = Field(default_factory=dict)
    table_adjustments: TableAdjustments = Field(default_factory=dict)

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("合同名称不能为空")
        return value

    @field_validator("table_adjustments")
    @classmethod
    def check_table_adjustments(cls, value: TableAdjustments) -> TableAdjustments:
        return validate_table_adjustments(value) or {}


class BundleRulePayload(BaseModel):
    name: str = Field(default="", max_length=120)
    trigger_template_id: int
    required_template_id: int
    enabled: bool = True


class ApprovalCondition(BaseModel):
    field: str = Field(min_length=1, max_length=80)
    operator: Literal["eq", "ne", "gt", "gte", "lt", "lte", "contains", "in"] = "eq"
    value: str = Field(default="", max_length=200)


class ApprovalBranch(BaseModel):
    key: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=100)
    condition: ApprovalCondition | None = None
    nodes: list["ApprovalNode"] = Field(default_factory=list, max_length=30)

    model_config = {"extra": "ignore"}

    @model_validator(mode="after")
    def strip_fields(self):
        self.key = self.key.strip()
        self.name = self.name.strip()
        return self


class ApprovalNode(BaseModel):
    key: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=100)
    type: Literal["approval", "cc", "handler", "condition", "parallel"] = "approval"
    approver_type: Literal[
        "role",
        "user",
        "submitter_select",
        "creator",
        "supervisor",
        "department_head",
    ] = "role"
    roles: list[str] = Field(default_factory=list, max_length=20)
    user_ids: list[int] = Field(default_factory=list)
    submitter_select_mode: Literal["single", "multiple"] = "single"
    submitter_select_scope: Literal["all", "users", "roles"] = "all"
    submitter_select_user_ids: list[int] = Field(
        default_factory=list, max_length=25
    )
    submitter_select_roles: list[str] = Field(
        default_factory=list, max_length=20
    )
    mode: Literal["any", "all", "sequential"] = "sequential"
    empty_approver_action: Literal[
        "auto_pass", "assign_user", "transfer_admin"
    ] = "transfer_admin"
    empty_approver_user_id: int | None = None
    same_submitter_action: Literal[
        "self", "skip", "supervisor", "department_head"
    ] = "skip"
    condition: ApprovalCondition | None = None
    cc_type: Literal[
        "role", "user", "creator", "supervisor", "department_head"
    ] = "user"
    cc_roles: list[str] = Field(default_factory=list, max_length=20)
    cc_user_ids: list[int] = Field(default_factory=list, max_length=100)
    branches: list[ApprovalBranch] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def validate_approver(self):
        self.key = self.key.strip()
        self.name = self.name.strip()
        self.roles = [
            str(role).strip()
            for role in self.roles
            if str(role).strip()
        ][:20]
        self.user_ids = [int(user_id) for user_id in self.user_ids if int(user_id) > 0]
        self.submitter_select_user_ids = [
            int(user_id)
            for user_id in self.submitter_select_user_ids
            if int(user_id) > 0
        ][:25]
        self.submitter_select_roles = [
            str(role).strip()
            for role in self.submitter_select_roles
            if str(role).strip()
        ][:20]
        self.cc_roles = [
            str(role).strip()
            for role in self.cc_roles
            if str(role).strip()
        ][:20]
        self.cc_user_ids = [
            int(user_id) for user_id in self.cc_user_ids if int(user_id) > 0
        ]
        if self.type in {"approval", "handler"}:
            if self.approver_type == "role" and not self.roles:
                raise ValueError("请选择审批角色")
            if self.approver_type == "user" and not self.user_ids:
                raise ValueError("请选择审批人员")
            if self.approver_type == "submitter_select":
                if (
                    self.submitter_select_scope == "users"
                    and not self.submitter_select_user_ids
                ):
                    raise ValueError("请选择提交人可选成员范围")
                if (
                    self.submitter_select_scope == "roles"
                    and not self.submitter_select_roles
                ):
                    raise ValueError("请选择提交人可选角色范围")
            if (
                self.empty_approver_action == "assign_user"
                and not self.empty_approver_user_id
            ):
                raise ValueError("请选择审批人为空时的处理人员")
            if (
                self.empty_approver_user_id is not None
                and int(self.empty_approver_user_id) <= 0
            ):
                self.empty_approver_user_id = None
        if self.type in {"condition", "parallel"} and not self.branches:
            raise ValueError("请至少添加一个分支")
        return self


ApprovalBranch.model_rebuild()


def _iter_approval_nodes(nodes: list[ApprovalNode]):
    for node in nodes:
        yield node
        for branch in node.branches:
            yield from _iter_approval_nodes(branch.nodes)


class ApprovalFlowDefinition(BaseModel):
    nodes: list[ApprovalNode] = Field(default_factory=list, max_length=30)
    duplicate_approver_policy: Literal["skip", "repeat"] = "skip"

    @model_validator(mode="after")
    def validate_nodes(self):
        if not self.nodes:
            raise ValueError("审批流程至少需要一个节点")
        all_nodes = list(_iter_approval_nodes(self.nodes))
        keys = [node.key for node in all_nodes]
        if len(keys) != len(set(keys)):
            raise ValueError("审批节点标识不能重复")
        if not any(node.type in {"approval", "handler"} for node in all_nodes):
            raise ValueError("审批流程至少需要一个审批人或办理人节点")
        return self


class ApprovalFlowPayload(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    code: str = Field(default="", max_length=60)
    description: str = Field(default="", max_length=1000)
    catalog_id: int | None = None
    applicable_template_ids: list[int] = Field(default_factory=list, max_length=100)
    definition: ApprovalFlowDefinition

    @model_validator(mode="after")
    def strip_fields(self):
        self.name = self.name.strip()
        self.code = self.code.strip()
        self.description = self.description.strip()
        self.applicable_template_ids = sorted(
            {int(template_id) for template_id in self.applicable_template_ids if int(template_id) > 0}
        )
        if self.catalog_id is not None and self.catalog_id <= 0:
            raise ValueError("关联审批项不正确")
        if not self.catalog_id and not self.applicable_template_ids:
            raise ValueError("请选择适用合同或关联审批项")
        return self


class ApprovalVisibility(BaseModel):
    action: Literal["show", "hide"] = "show"
    field_key: str = Field(default="", max_length=80)
    operator: Literal[
        "eq", "ne", "contains", "not_empty", "empty", "gt", "gte", "lt", "lte"
    ] = "eq"
    value: str = Field(default="", max_length=200)


class ApprovalFormField(BaseModel):
    key: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=120)
    type: Literal[
        "text",
        "textarea",
        "number",
        "amount",
        "formula",
        "date",
        "date_range",
        "select",
        "multi_select",
        "attachment",
        "description",
        "table",
        "image",
        "department",
        "contact",
        "related_approval",
        "address",
        "location",
        "bank_account",
        "phone",
        "serial_number",
        "bitable",
    ] = "text"
    required: bool = True
    placeholder: str = Field(default="", max_length=200)
    options: list[str] = Field(default_factory=list, max_length=100)
    default_value: str = Field(default="", max_length=2000)
    settings: dict[str, Any] = Field(default_factory=dict)
    visibility: ApprovalVisibility | None = None

    @model_validator(mode="after")
    def normalize(self):
        self.key = self.key.strip()
        self.label = self.label.strip()
        self.placeholder = self.placeholder.strip()
        self.options = [str(item).strip() for item in self.options if str(item).strip()]
        return self


class ApprovalSettings(BaseModel):
    allow_withdraw: bool = True
    allow_edit: bool = True
    notify_approver: bool = True
    submitter_scope: Literal["all", "custom", "none"] = "all"
    submitter_departments: list[str] = Field(default_factory=list, max_length=200)
    submitter_user_ids: list[int] = Field(default_factory=list, max_length=2000)

    @model_validator(mode="after")
    def normalize_submitter_scope(self):
        self.submitter_departments = sorted(
            {
                "/".join(
                    part.strip()
                    for part in str(item).split("/")
                    if part.strip()
                )
                for item in self.submitter_departments
                if str(item).strip()
            }
        )
        self.submitter_user_ids = sorted(
            {
                int(item)
                for item in self.submitter_user_ids
                if int(item) > 0
            }
        )
        if self.submitter_scope == "custom" and not (
            self.submitter_departments or self.submitter_user_ids
        ):
            raise ValueError("请选择可提交的部门或人员")
        return self


class ApprovalCatalogPayload(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=1, max_length=40)
    description: str = Field(default="", max_length=500)
    form_schema: list[ApprovalFormField] = Field(default_factory=list, max_length=200)
    settings: ApprovalSettings = Field(default_factory=ApprovalSettings)
    status: Literal["active", "disabled"] = "active"
    sort_order: int = Field(default=0, ge=0, le=100000)

    @model_validator(mode="after")
    def validate_category(self):
        self.name = self.name.strip()
        self.category = self.category.strip()
        self.description = self.description.strip()
        if not self.category:
            raise ValueError("审批分类不能为空")
        return self


class ApprovalGroupPayload(BaseModel):
    name: str = Field(min_length=1, max_length=40)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("分组名称不能为空")
        return value


class ApprovalOrderPayload(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)


class ApprovalHandoverPayload(BaseModel):
    source_user_id: int
    source_user_name: str = Field(default="", max_length=120)
    target_user_id: int
    target_user_name: str = Field(default="", max_length=120)
    approval_names: list[str] = Field(min_length=1, max_length=200)
    scopes: list[Literal["pending", "started", "identity", "cc"]] = Field(
        default_factory=lambda: ["pending", "started"], min_length=1
    )


class ApprovalAccessPayload(BaseModel):
    can_use: bool = True
    item_scope: Literal["all", "custom"] | None = None
    approval_items: list[str] | None = Field(default=None, max_length=500)


class ContractUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    field_values: dict[str, Any] | None = None
    table_adjustments: TableAdjustments | None = None

    @field_validator("table_adjustments")
    @classmethod
    def check_table_adjustments(cls, value: TableAdjustments | None) -> TableAdjustments | None:
        return validate_table_adjustments(value)


class ContractSubmitRequest(BaseModel):
    approver_selections: dict[str, list[int]] = Field(default_factory=dict)


class GenericApprovalRequirementsRequest(BaseModel):
    catalog_id: int
    form_values: dict[str, Any] = Field(default_factory=dict)


class GenericApprovalCreate(BaseModel):
    catalog_id: int
    form_values: dict[str, Any] = Field(default_factory=dict)
    approver_selections: dict[str, list[int]] = Field(default_factory=dict)
    status: Literal["draft", "pending"] = "pending"


class GenericApprovalDraftUpdate(BaseModel):
    form_values: dict[str, Any] = Field(default_factory=dict)


class GenericApprovalDraftSubmit(BaseModel):
    form_values: dict[str, Any] = Field(default_factory=dict)
    approver_selections: dict[str, list[int]] = Field(default_factory=dict)


class ReviewRequest(BaseModel):
    decision: Literal["approve", "reject"]
    comment: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def validate_rejection(self):
        self.comment = self.comment.strip()
        if self.decision == "reject" and not self.comment:
            raise ValueError("驳回时请填写审核意见")
        return self


class BatchReviewRequest(ReviewRequest):
    contract_ids: list[int] = Field(min_length=1, max_length=100)


class NotificationReadRequest(BaseModel):
    keys: list[str] = Field(default_factory=list, max_length=200)


class BankAccountInput(BaseModel):
    account_type: Literal["personal", "corporate"]
    account_name: str = Field(min_length=1, max_length=120)
    account_number: str = Field(min_length=8, max_length=32)
    bank_name: str = Field(min_length=1, max_length=120)
    region: str = Field(default="", max_length=120)
    branch_name: str = Field(default="", max_length=255)
    remark: str = Field(default="", max_length=255)

    @model_validator(mode="after")
    def normalize_account(self):
        for name in (
            "account_name",
            "account_number",
            "bank_name",
            "region",
            "branch_name",
            "remark",
        ):
            setattr(self, name, str(getattr(self, name) or "").strip())
        self.account_number = "".join(self.account_number.split())
        if not self.account_name or not self.bank_name:
            raise ValueError("户名与开户银行不能为空")
        if not (
            self.account_number.isascii()
            and self.account_number.isdigit()
            and 8 <= len(self.account_number) <= 32
        ):
            raise ValueError("银行账号需为 8-32 位数字")
        return self


class RelatedApprovalScope(BaseModel):
    catalog_id: int = Field(ge=1)
    fields: list[str] = Field(default_factory=list, max_length=40)

    @field_validator("fields")
    @classmethod
    def clean_fields(cls, value: list[str]) -> list[str]:
        return [str(item or "").strip()[:64] for item in value if str(item or "").strip()]


class RelatedApprovalQuery(BaseModel):
    scopes: list[RelatedApprovalScope] = Field(default_factory=list, max_length=20)
    only_approved: bool = False
    query: str = Field(default="", max_length=120)


class PermissionUpdate(BaseModel):
    permissions: list[str] = Field(default_factory=list, max_length=20)
    union_id: str = Field(default="", max_length=64)
    roles: list[str] | None = Field(default=None, max_length=20)
    approval_enabled: bool | None = None
    approval_scope: Literal["all", "custom"] | None = None
    approval_items: list[str] | None = Field(default=None, max_length=500)

    @field_validator("union_id")
    @classmethod
    def strip_union_id(cls, value: str) -> str:
        return value.strip()


class PermissionModulePayload(BaseModel):
    module_key: str = Field(default="", max_length=64)
    parent_key: str = Field(default="", max_length=64)
    label: str = Field(min_length=1, max_length=100)
    group_name: str = Field(default="", max_length=100)
    kind: Literal["group", "page"] = "page"
    description: str = Field(default="", max_length=500)
    menu_path: str = Field(default="", max_length=255)
    icon: str = Field(default="", max_length=64)
    sort_order: int = Field(default=0, ge=-100000, le=100000)
    configurable: bool = True
    admin_only: bool = False
    visible_scope: Literal["all", "permission", "admin"] = "permission"
    permission_key: str = Field(default="", max_length=64)
    default_roles: list[str] = Field(default_factory=list, max_length=20)
    status: Literal["enabled", "disabled"] = "enabled"

    @model_validator(mode="after")
    def normalize(self):
        self.module_key = self.module_key.strip()
        self.parent_key = self.parent_key.strip()
        self.label = self.label.strip()
        self.group_name = self.group_name.strip()
        self.description = self.description.strip()
        self.menu_path = self.menu_path.strip()
        self.icon = self.icon.strip()
        self.permission_key = self.permission_key.strip()
        self.default_roles = sorted(set(self.default_roles))
        return self


class PermissionRequestCreate(BaseModel):
    request_type: Literal["function", "approval"] = "function"
    permissions: list[str] = Field(default_factory=list, max_length=20)
    approval_items: list[str] = Field(default_factory=list, max_length=500)
    reason: str = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def validate_items(self):
        if self.request_type == "function" and not self.permissions:
            raise ValueError("请至少选择一个功能权限")
        if self.request_type == "approval" and not self.approval_items:
            raise ValueError("请至少选择一个审批权限")
        return self

    @field_validator("reason")
    @classmethod
    def strip_reason(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("请填写开通事由")
        return value


class PermissionRequestReview(BaseModel):
    decision: Literal["approve", "reject"]
    comment: str = Field(default="", max_length=1000)

    @field_validator("comment")
    @classmethod
    def strip_comment(cls, value: str) -> str:
        return value.strip()


class PartyCreate(BaseModel):
    party_type: Literal["甲方", "乙方"] = "乙方"
    party_code: str = Field(default="", max_length=20)
    entity_name: str = Field(min_length=1, max_length=255)
    unified_social_credit_code: str = Field(min_length=1, max_length=64)
    account_name: str = Field(min_length=1, max_length=255)
    bank_name: str = Field(min_length=1, max_length=255)
    bank_branch_code: str = Field(min_length=1, max_length=64)
    tax_number: str = Field(min_length=1, max_length=64)
    contact_address: str = Field(min_length=1, max_length=500)
    contact_phone: str = Field(default="", max_length=100)

    @model_validator(mode="after")
    def validate_required_fields(self):
        self.party_code = normalize_party_code(self.party_code)
        required = (
            "entity_name",
            "unified_social_credit_code",
            "account_name",
            "bank_name",
            "bank_branch_code",
            "tax_number",
            "contact_address",
        )
        if any(not str(getattr(self, field) or "").strip() for field in required):
            raise ValueError("除联系方式外，其余主体信息均为必填")
        return self


def normalize_field_values(values: dict[str, Any] | None) -> dict[str, str]:
    if not values:
        return {}
    normalized: dict[str, str] = {}
    for key, value in values.items():
        if value is None:
            normalized[key] = ""
        elif isinstance(value, bool):
            normalized[key] = "是" if value else "否"
        elif isinstance(value, (list, tuple)):
            normalized[key] = json.dumps(
                [str(item) for item in value if str(item).strip()],
                ensure_ascii=False,
            )
        else:
            normalized[key] = str(value).strip()
    return normalized
