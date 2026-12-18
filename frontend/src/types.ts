export type Role = string;
export type PermissionKey =
  | "dashboard"
  | "contracts"
  | "party_a"
  | "parties"
  | "reviews"
  | "templates"
  | "bundle_rules"
  | "approval_flows"
  | "approvals_launch"
  | "approvals_center"
  | "approvals_data"
  | "approvals_catalog"
  | "approvals_handover"
  | "procurement_requirements"
  | "procurement_orders"
  | "procurement_supplier_access"
  | "procurement_analysis"
  | "procurement_approvals"
  | "supplychain_suppliers"
  | "supplychain_delivery"
  | "supplychain_quality"
  | "supplychain_exceptions"
  | "supplychain_performance";

export interface User {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  roles: Role[];
  department: string;
  job_title: string;
  avatar_url: string;
  permissions: PermissionKey[];
}

export interface PermissionModule {
  key: PermissionKey;
  label: string;
  group: string;
  description: string;
}

export interface PermissionModuleRecord {
  module_key: string;
  parent_key: string;
  label: string;
  group_name: string;
  kind: "group" | "page";
  description: string;
  menu_path: string;
  icon: string;
  sort_order: number;
  configurable: boolean;
  admin_only: boolean;
  visible_scope: "all" | "permission" | "admin";
  permission_key: string;
  default_roles: Role[];
  status: "enabled" | "disabled";
}

export interface UserPermissionRecord {
  oa_user_id: number | null;
  union_id: string;
  username: string;
  display_name: string;
  role: Role;
  roles: Role[];
  department: string;
  job_title: string;
  avatar_url: string;
  permissions: PermissionKey[];
  approval_enabled: boolean;
  approval_scope: "all" | "custom";
  approval_items: string[];
  updated_at: string;
}

export interface PermissionRequestRecord {
  id: number;
  oa_user_id: number;
  username: string;
  display_name: string;
  request_type: "function" | "approval";
  permissions: PermissionKey[];
  approval_items: string[];
  reason: string;
  status: "pending" | "approved" | "rejected";
  reviewer_id: number | null;
  reviewer_name: string;
  review_comment: string;
  reviewed_at: string;
  created_at: string;
  updated_at: string;
}

export type TemplateFieldType =
  | "text"
  | "textarea"
  | "date"
  | "number"
  | "currency"
  | "select"
  | "multi_select";

export type PartySide = "party_a" | "party_b";

export type PartyAttribute =
  | "name"
  | "credit_code"
  | "account_name"
  | "bank_name"
  | "bank_branch_code"
  | "tax_number"
  | "contact_address"
  | "contact_phone";

export type PartyAutoFillRole = `${PartySide}_${PartyAttribute}`;
export type WarehouseAutoFillRole = "warehouse_short_name" | "warehouse_address";
export type AutoFillRole = PartyAutoFillRole | WarehouseAutoFillRole;

export interface PartyInfo {
  party_type: "甲方" | "乙方";
  party_code: string;
  entity_name: string;
  unified_social_credit_code: string;
  account_name: string;
  bank_name: string;
  bank_branch_code: string;
  tax_number: string;
  contact_address: string;
  contact_phone: string;
}

export interface WarehouseInfo {
  warehouse_short_name: string;
  warehouse_address: string;
}

export type BankAccountType = "personal" | "corporate";

export interface BankAccount {
  id: number;
  account_type: BankAccountType;
  account_name: string;
  account_number: string;
  bank_name: string;
  region: string;
  branch_name: string;
  remark: string;
}

export type BankAccountInput = Omit<BankAccount, "id">;

export interface ApprovalBankAccountValue extends BankAccountInput {
  account_id?: number | null;
}

export interface RelatedApprovalScope {
  catalog_id: number;
  fields: string[];
}

export interface RelatedApprovalOptionPayload {
  scopes: RelatedApprovalScope[];
  only_approved: boolean;
  query: string;
}

export interface ApprovalRelatedFieldDisplay {
  label: string;
  value: string;
}

export interface ApprovalRelatedValue {
  request_id: number;
  request_no: string;
  title: string;
  catalog_id: number;
  catalog_name: string;
  status: string;
  submitter_name: string;
  submitter_department?: string;
  submitted_at: string;
  fields: ApprovalRelatedFieldDisplay[];
}

export interface TemplateField {
  key: string;
  label: string;
  type: TemplateFieldType;
  required: boolean;
  hint: string;
  placeholder: string;
  options: string[];
  auto_fill?: AutoFillRole | "";
}

export interface Template {
  id: number;
  name: string;
  contract_code: string;
  category: string;
  description: string;
  instructions: string;
  content: string;
  fields: TemplateField[];
  approval_flow_id: number | null;
  approval_catalog_id: number | null;
  version: string;
  status: "active" | "archived";
  is_published: boolean;
  sync_scm: boolean;
  created_by: number;
  created_at: string;
  updated_at: string;
  creator_name: string;
  usage_count: number;
}

export type ContractStatus =
  | "draft"
  | "pending"
  | "approved"
  | "rejected"
  | "canceled";

export interface ContractTableNewRow {
  id: string;
  cells: string[];
  images?: Record<string, ContractTableImage[]>;
}

export interface ContractTableImage {
  id: string;
  name: string;
  size: number;
  width: number;
  height: number;
}

export type ContractTableRow = number | null | ContractTableNewRow;
export type ContractTableAdjustments = Record<string, ContractTableRow[]>;

export interface ContractSummary {
  id: number;
  source?: "contract" | "generic";
  contract_no: string;
  contract_code: string;
  title: string;
  template_name: string;
  template_version: string;
  template_category: string;
  bundle_id: number | null;
  status: ContractStatus;
  creator_id: number;
  creator_name: string;
  creator_department?: string;
  reviewer_id?: number | null;
  reviewer_name?: string | null;
  current_handler?: string;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  review_comment: string;
}

export interface ContractEvent {
  id: number;
  action: string;
  actor_name: string;
  from_status: string | null;
  to_status: string | null;
  comment: string;
  created_at: string;
}

export interface ContractAttachment {
  id: number;
  contract_id: number;
  original_name: string;
  content_type: string;
  size: number;
  created_at: string;
}

export interface ContractApprovalTask {
  id: number;
  node_key: string;
  node_name: string;
  approver_id: number;
  approver_name: string;
  status: "pending" | "approved" | "rejected" | "skipped";
  is_active: boolean;
  comment: string;
  acted_at: string | null;
}

export interface ContractApprovalCc {
  id: number;
  node_key: string;
  node_name: string;
  user_id: number;
  user_name: string;
  created_at: string;
}

export interface ContractApproverRequirement {
  node_key: string;
  node_name: string;
  mode: "single" | "multiple";
  scope: "all" | "users" | "roles";
  min_count: number;
  max_count: number;
  candidates: {
    id: number;
    display_name: string;
    job_title: string;
    department: string;
  }[];
}

export interface ApprovalRequestTask {
  id: number;
  node_key: string;
  node_name: string;
  approver_id: number;
  approver_name: string;
  status: "pending" | "approved" | "rejected" | "skipped";
  is_active: boolean;
  comment: string;
  acted_at: string | null;
}

export interface ApprovalRequestCc {
  id: number;
  node_key: string;
  node_name: string;
  user_id: number;
  user_name: string;
  created_at: string;
}

export interface GenericApprovalDefinition {
  id: number;
  name: string;
  category: string;
  description: string;
  form_schema: ApprovalFormField[];
  flow_ready: boolean;
  flow_id: number | null;
}

export interface GenericApprovalRequest {
  id: number;
  source: "generic";
  request_no: string;
  catalog_id: number;
  approval_name: string;
  category: string;
  form_schema: ApprovalFormField[];
  form_values: Record<string, unknown>;
  status: "draft" | "pending" | "approved" | "rejected" | "canceled";
  creator_id: number;
  creator_name: string;
  creator_department: string;
  current_node_key: string;
  current_handler: string;
  allow_withdraw: boolean;
  definition: ApprovalFlowDefinition;
  tasks: ApprovalRequestTask[];
  cc: ApprovalRequestCc[];
  submitted_at: string;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContractApproval {
  id: number;
  contract_id: number;
  flow_id: number | null;
  flow_version_id: number | null;
  status: "pending" | "approved" | "rejected" | "canceled";
  current_node_key: string;
  definition: ApprovalFlowDefinition;
  condition_trace: {
    nodes?: Array<{
      node_key: string;
      node_name: string;
      passed: boolean;
      reason: string;
    }>;
    active_node_keys?: string[];
  };
  tasks: ContractApprovalTask[];
  cc: ContractApprovalCc[];
  started_at: string;
  finished_at: string | null;
}

export interface ContractScmSync {
  id: number | null;
  status:
    | "not_required"
    | "not_queued"
    | "pending"
    | "processing"
    | "retry_wait"
    | "succeeded"
    | "failed"
    | "blocked"
    | "canceled";
  attempt_count: number;
  max_attempts: number;
  next_retry_at: string | null;
  last_error_code: string;
  last_error_message: string;
  last_http_status: number | null;
  scm_contract_id: number | null;
  created_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string | null;
  can_retry: boolean;
}

export interface Contract extends ContractSummary {
  template_id: number;
  template_content: string;
  fields_schema: TemplateField[];
  field_values: Record<string, string>;
  table_adjustments: ContractTableAdjustments;
  creator_id: number;
  reviewer_name: string | null;
  events: ContractEvent[];
  bundle: ContractBundle | null;
  attachments: ContractAttachment[];
  approval: ContractApproval | null;
  scm_sync: ContractScmSync;
}

export interface ContractBundleMember {
  id: number;
  contract_no: string;
  title: string;
  template_name: string;
  template_category: string;
  status: ContractStatus;
  updated_at: string;
}

export interface ContractBundle {
  id: number;
  bundle_no: string;
  creator_name: string;
  department: string;
  members: ContractBundleMember[];
  all_approved: boolean;
}

export interface BundleRule {
  id: number;
  name: string;
  trigger_template_id: number;
  trigger_template_name: string;
  required_template_id: number;
  required_template_name: string;
  enabled: boolean;
  updated_at: string;
}

export interface BundleRulePayload {
  name: string;
  trigger_template_id: number;
  required_template_id: number;
  enabled: boolean;
}

export interface BundleRequirement {
  rule_id: number;
  rule_name: string;
  id: number;
  name: string;
  category: string;
  version: string;
}

export interface DashboardData {
  scope: "mine" | "all";
  stats: {
    total: number;
    draft: number;
    pending: number;
    approved: number;
    rejected: number;
    templates: number;
  };
  recent_contracts: ContractSummary[];
  pending_contracts: ContractSummary[];
}

export type NotificationKind = "todo" | "approved" | "rejected";

export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  title: string;
  description: string;
  count: number;
  keys: string[];
  link: string;
  link_state?: { from?: string; tab?: string };
  created_at: string;
  read: boolean;
}

export interface ListResponse<T> {
  items: T[];
  total: number;
}

export interface TemplatePayload {
  name: string;
  contract_code: string;
  category: string;
  description: string;
  instructions: string;
  content: string;
  fields: TemplateField[];
  sync_scm: boolean;
}

export type ApprovalConditionOperator =
  | "eq"
  | "ne"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "in";

export interface ApprovalCondition {
  field: string;
  operator: ApprovalConditionOperator;
  value: string;
}

export type ApprovalNodeType =
  | "approval"
  | "cc"
  | "handler"
  | "condition"
  | "parallel";

export interface ApprovalBranch {
  key: string;
  name: string;
  condition: ApprovalCondition | null;
  nodes: ApprovalNode[];
}

export interface ApprovalNode {
  key: string;
  name: string;
  type: ApprovalNodeType;
  approver_type:
    | "role"
    | "user"
    | "submitter_select"
    | "creator"
    | "supervisor"
    | "department_head";
  roles: Role[];
  user_ids: number[];
  submitter_select_mode: "single" | "multiple";
  submitter_select_scope: "all" | "users" | "roles";
  submitter_select_user_ids: number[];
  submitter_select_roles: Role[];
  mode: "any" | "all" | "sequential";
  empty_approver_action: "auto_pass" | "assign_user" | "transfer_admin";
  empty_approver_user_id: number | null;
  same_submitter_action: "self" | "skip" | "supervisor" | "department_head";
  condition: ApprovalCondition | null;
  cc_type:
    | "role"
    | "user"
    | "creator"
    | "supervisor"
    | "department_head";
  cc_roles: Role[];
  cc_user_ids: number[];
  branches: ApprovalBranch[];
}

export interface ApprovalFlowDefinition {
  nodes: ApprovalNode[];
  duplicate_approver_policy: "skip" | "repeat";
}

export interface ApprovalFlowPayload {
  name: string;
  code: string;
  description: string;
  catalog_id: number | null;
  applicable_template_ids: number[];
  definition: ApprovalFlowDefinition;
}

export interface ApprovalFlowVersion {
  id: number;
  flow_id: number;
  version: string;
  definition: ApprovalFlowDefinition;
  status: "draft" | "published" | "archived";
  published_at: string | null;
  published_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface ApprovalFlowSummary {
  id: number;
  name: string;
  code: string;
  description: string;
  catalog_id: number | null;
  applicable_template_ids: number[];
  status: "draft" | "active" | "disabled";
  current_version: string;
  created_at: string;
  updated_at: string;
  published_count?: number;
  draft_count?: number;
}

export interface ApprovalFlowDetail extends ApprovalFlowSummary {
  versions: ApprovalFlowVersion[];
  draft: ApprovalFlowVersion | null;
  published: ApprovalFlowVersion | null;
}

export interface ApprovalFlowOption {
  id: number;
  name: string;
  code: string;
  description: string;
  version: string;
  version_id: number;
}

export interface ApprovalFlowUser {
  id: number;
  display_name: string;
  username: string;
  role: Role;
  roles: Role[];
  department: string;
  job_title: string;
  avatar_url: string;
}

export interface ApprovalCatalogItem {
  id: number;
  name: string;
  category: string;
  description: string;
  form_schema: ApprovalFormField[];
  settings: ApprovalSettings;
  status: "active" | "disabled";
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ApprovalCatalogPayload {
  name: string;
  category: string;
  description: string;
  form_schema: ApprovalFormField[];
  settings: ApprovalSettings;
  status: "active" | "disabled";
  sort_order: number;
}

export type ApprovalFieldType =
  | "text"
  | "textarea"
  | "number"
  | "amount"
  | "formula"
  | "date"
  | "date_range"
  | "select"
  | "multi_select"
  | "attachment"
  | "description"
  | "table"
  | "image"
  | "department"
  | "contact"
  | "related_approval"
  | "address"
  | "location"
  | "bank_account"
  | "phone"
  | "serial_number"
  | "bitable";

export type ApprovalVisibilityAction = "show" | "hide";

export type ApprovalVisibilityOperator =
  | "eq"
  | "ne"
  | "contains"
  | "not_empty"
  | "empty"
  | "gt"
  | "gte"
  | "lt"
  | "lte";

export interface ApprovalVisibility {
  action: ApprovalVisibilityAction;
  field_key: string;
  operator: ApprovalVisibilityOperator;
  value: string;
}

export interface ApprovalFormField {
  key: string;
  label: string;
  type: ApprovalFieldType;
  required: boolean;
  placeholder: string;
  options: string[];
  default_value?: string;
  settings?: Record<string, unknown>;
  visibility?: ApprovalVisibility | null;
}

export interface ApprovalSettings {
  allow_withdraw: boolean;
  allow_edit: boolean;
  notify_approver: boolean;
  submitter_scope: "all" | "custom" | "none";
  submitter_departments: string[];
  submitter_user_ids: number[];
}

export interface ApprovalDepartmentMember {
  id: number;
  display_name: string;
  username: string;
  role: Role;
  roles: Role[];
  department: string;
  job_title: string;
  avatar_url: string;
}

export interface ApprovalDepartmentNode {
  key: string;
  title: string;
  value: string;
  children: ApprovalDepartmentNode[];
  members: ApprovalDepartmentMember[];
}

export interface ApprovalGroup {
  id: number;
  name: string;
  sort_order: number;
  item_count: number;
}

export interface ApprovalHandoverSummary {
  name: string;
  pending_count: number;
  started_count: number;
  identity_count: number;
}

export interface ApprovalHandoverHistory {
  id: number;
  source_user_id: number;
  source_user_name: string;
  target_user_id: number;
  target_user_name: string;
  approval_names: string[];
  scopes: string[];
  pending_count: number;
  started_count: number;
  operator_name: string;
  status: string;
  created_at: string;
}

export interface ApprovalItemOption {
  key: string;
  name: string;
  item_type: "catalog" | "template";
  item_id: number;
}

export interface ApprovalItemGroup {
  category: string;
  items: ApprovalItemOption[];
}

export interface ApprovalAccessUser extends ApprovalFlowUser {
  can_use: boolean;
  approval_enabled: boolean;
  approval_scope: "all" | "custom";
  approval_items: string[];
}

export interface TemplateImportDraft {
  name: string;
  contract_code: string;
  category: string;
  description: string;
  instructions: string;
  content: string;
  fields: TemplateField[];
  source: {
    filename: string;
    type: "docx" | "pdf";
    warnings: string[];
    placeholder_count: number;
  };
}

export interface ContractPayload {
  template_id: number;
  title: string;
  field_values: Record<string, string>;
  table_adjustments?: ContractTableAdjustments;
}

export type OperationStatus = "draft" | "pending" | "approved" | "rejected" | "canceled";

export interface PurchaseRequirement {
  id: number;
  req_no: string;
  title: string;
  department: string;
  applicant_id: number | null;
  applicant_name: string;
  budget_amount: number;
  needed_date: string;
  reason: string;
  status: OperationStatus;
  reviewer_name: string;
  review_comment: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PurchaseOrderLine {
  id?: number;
  line_type: string;
  material_code: string;
  material_name: string;
  supplier_material_code: string;
  supplier_material_name: string;
  spec: string;
  aux_property: string;
  material_version: string;
  unit: string;
  quantity: number;
  unit_price: number;
  amount?: number;
  warehouse: string;
  location: string;
  base_unit: string;
  base_qty: number;
  aux_unit: string;
  aux_qty: number;
  tax_rate: string;
  tax_rate_pct: number;
  delivery_date: string;
}

export interface PurchaseOrderDelivery {
  id?: number;
  line_index: number;
  plan_date: string;
  unit: string;
  plan_qty: number;
  plan_base_qty: number;
  delivered_qty: number;
  undelivered_qty: number;
  latest_delivery_date: string;
  address: string;
  place: string;
  remark: string;
}

export type PurchaseOrderTrade = Record<string, string>;

export interface PurchaseOrderPayment {
  id?: number;
  settle_org: string;
  is_prepay: number;
  pay_date: string;
  pay_rate: number;
  pay_amount: number;
  remark: string;
}

export interface PurchaseOrder {
  id: number;
  po_no: string;
  kingdee_bill_no: string;
  org_name: string;
  bill_type: string;
  biz_type: string;
  order_date: string;
  close_status: "normal" | "closed";
  demand_org: string;
  settle_org: string;
  payment_terms: string;
  price_list: string;
  pay_plan_scheme: string;
  pay_by_rate: number;
  purchase_dept: string;
  purchase_group: string;
  buyer: string;
  supplier_name: string;
  supplier_code: string;
  contract_no: string;
  total_amount: number;
  delivery_date: string;
  status: OperationStatus | "executing" | "completed";
  sync_status: "not_connected" | "pending" | "synced" | "failed";
  sync_message: string;
  creator_id: number | null;
  creator_name: string;
  reviewer_name: string;
  review_comment: string;
  remark: string;
  trade: PurchaseOrderTrade;
  submitted_at: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  lines: PurchaseOrderLine[];
  deliveries: PurchaseOrderDelivery[];
  payments: PurchaseOrderPayment[];
}

export interface Material {
  id: number;
  material_code: string;
  material_name: string;
  spec: string;
  unit: string;
  category: string;
  status: "active" | "inactive";
  remark: string;
  created_at: string;
  updated_at: string;
}

export interface SupplierAdmission {
  id: number;
  admission_no: string;
  supplier_name: string;
  category: string;
  credit_code: string;
  contact_name: string;
  contact_phone: string;
  qualification: string;
  status: OperationStatus;
  creator_id: number | null;
  creator_name: string;
  reviewer_name: string;
  review_comment: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProcurementAnalysis {
  by_supplier: { supplier_name: string; total: number; amount: number }[];
  by_month: { month: string; total: number; amount: number }[];
}

export interface SupplierProfile {
  id: number;
  supplier_code: string;
  supplier_name: string;
  category: string;
  level: "A" | "B" | "C" | "D";
  status: "active" | "paused" | "exited";
  contact_name: string;
  contact_phone: string;
  qualification_expiry: string;
  note: string;
  created_at: string;
  updated_at: string;
}

export interface DeliveryMonitor {
  id: number;
  po_no: string;
  supplier_name: string;
  material_name: string;
  quantity: number;
  delivered_qty: number;
  promised_date: string;
  actual_date: string;
  status: "on_track" | "delayed" | "completed";
  risk_note: string;
  created_at: string;
  updated_at: string;
}

export interface QualityRecord {
  id: number;
  batch_no: string;
  supplier_name: string;
  material_name: string;
  inspection_type: string;
  result: "pass" | "fail" | "conditional";
  defect_rate: number;
  inspected_at: string;
  note: string;
  created_at: string;
}

export interface SupplyException {
  id: number;
  exception_no: string;
  exception_type: "delivery" | "quality" | "other";
  title: string;
  supplier_name: string;
  severity: "low" | "medium" | "high";
  status: "open" | "processing" | "closed";
  owner: string;
  due_date: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface SupplierScorecard {
  id: number;
  supplier_name: string;
  period: string;
  otif: number;
  pass_rate: number;
  response_rate: number;
  score: number;
  level: "A" | "B" | "C" | "D";
  note: string;
  created_at: string;
  updated_at: string;
}

