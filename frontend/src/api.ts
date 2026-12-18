import type {
  ApprovalFlowDetail,
  ApprovalFlowOption,
  ApprovalFlowPayload,
  ApprovalFlowSummary,
  ApprovalFlowUser,
  ApprovalCatalogItem,
  ApprovalCatalogPayload,
  ApprovalDepartmentNode,
  ApprovalAccessUser,
  ApprovalItemGroup,
  ApprovalGroup,
  ApprovalHandoverHistory,
  ApprovalHandoverSummary,
  BankAccount,
  BankAccountInput,
  ApprovalRelatedValue,
  RelatedApprovalOptionPayload,
  Contract,
  ContractScmSync,
  ContractAttachment,
  ContractTableImage,
  ContractApproverRequirement,
  GenericApprovalDefinition,
  GenericApprovalRequest,
  BundleRule,
  BundleRulePayload,
  BundleRequirement,
  ContractTableAdjustments,
  ContractPayload,
  ContractSummary,
  DashboardData,
  ListResponse,
  NotificationItem,
  PartyInfo,
  PermissionKey,
  PermissionModule,
  PermissionModuleRecord,
  PermissionRequestRecord,
  ProcurementAnalysis,
  PurchaseOrder,
  PurchaseOrderDelivery,
  PurchaseOrderLine,
  PurchaseOrderPayment,
  PurchaseRequirement,
  Material,
  SupplierAdmission,
  SupplierProfile,
  DeliveryMonitor,
  QualityRecord,
  SupplyException,
  SupplierScorecard,
  Template,
  TemplateImportDraft,
  TemplatePayload,
  User,
  UserPermissionRecord,
  WarehouseInfo,
} from "./types";

export class ApiError extends Error {
  status: number;
  fields?: string[];

  constructor(message: string, status: number, fields?: string[]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields;
  }
}

function extractError(payload: unknown): { message: string; fields?: string[] } {
  if (typeof payload === "string") return { message: payload };
  if (payload && typeof payload === "object") {
    const detail = (payload as { detail?: unknown }).detail;
    if (typeof detail === "string") return { message: detail };
    if (Array.isArray(detail)) {
      const first = detail[0] as { msg?: string } | undefined;
      return { message: first?.msg || "请求参数有误" };
    }
    if (detail && typeof detail === "object") {
      const value = detail as { message?: string; fields?: string[] };
      return {
        message: value.message || "请求处理失败",
        fields: value.fields,
      };
    }
  }
  return { message: "请求处理失败，请稍后重试" };
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`/api${path}`, {
    ...options,
    headers,
    credentials: "include",
  });
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();
  if (!response.ok) {
    const error = extractError(payload);
    throw new ApiError(error.message, response.status, error.fields);
  }
  return payload as T;
}

export interface PurchaseOrderFilters {
  q?: string;
  status?: string;
  org?: string;
  close_status?: string;
  date_from?: string;
  date_to?: string;
}

export interface PurchaseOrderPayload {
  org_name: string;
  bill_type: string;
  biz_type: string;
  order_date: string;
  demand_org: string;
  settle_org: string;
  payment_terms: string;
  price_list: string;
  pay_plan_scheme: string;
  pay_by_rate: boolean;
  purchase_dept: string;
  purchase_group: string;
  buyer: string;
  supplier_name: string;
  supplier_code: string;
  contract_no: string;
  delivery_date: string;
  remark: string;
  trade: Record<string, string>;
  lines: Omit<PurchaseOrderLine, "id" | "amount">[];
  deliveries: PurchaseOrderDelivery[];
  payments: PurchaseOrderPayment[];
}

export interface MaterialPayload {
  material_code: string;
  material_name: string;
  spec: string;
  unit: string;
  category: string;
  status: "active" | "inactive";
  remark: string;
}

export const api = {
  login: (username: string, password: string) =>
    request<{ user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  feishuConfig: () => request<{ enabled: boolean }>("/auth/feishu/config"),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
  me: () => request<{ user: User }>("/auth/me"),
  dashboard: () => request<DashboardData>("/dashboard"),
  notifications: () =>
    request<{ items: NotificationItem[]; unread_count: number }>("/notifications"),
  markNotificationsRead: (keys: string[]) =>
    request<{ marked: number }>("/notifications/read", {
      method: "POST",
      body: JSON.stringify({ keys }),
    }),
  parties: (q = "", partyType = "") => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (partyType) search.set("party_type", partyType);
    const suffix = search.toString();
    return request<{ items: PartyInfo[] }>(`/parties${suffix ? `?${suffix}` : ""}`);
  },
  createParty: (payload: PartyInfo) =>
    request<PartyInfo>("/parties", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateParty: (creditCode: string, payload: PartyInfo) =>
    request<PartyInfo>(`/parties/${encodeURIComponent(creditCode)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  bankAccounts: () => request<{ items: BankAccount[] }>("/bank-accounts"),
  createBankAccount: (payload: BankAccountInput) =>
    request<BankAccount>("/bank-accounts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateBankAccount: (accountId: number, payload: BankAccountInput) =>
    request<BankAccount>(`/bank-accounts/${accountId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteBankAccount: (accountId: number) =>
    request<{ ok: boolean }>(`/bank-accounts/${accountId}`, { method: "DELETE" }),
  relatedApprovalOptions: (payload: RelatedApprovalOptionPayload) =>
    request<{ items: ApprovalRelatedValue[] }>(
      "/approval-requests/related-options",
      { method: "POST", body: JSON.stringify(payload) },
    ),
  warehouses: () => request<{ items: WarehouseInfo[] }>("/warehouses"),

  adminPermissions: () =>
    request<{
      modules: PermissionModule[];
      items: UserPermissionRecord[];
      roles: string[];
      approval_groups: ApprovalItemGroup[];
    }>("/admin/permissions"),
  syncEmployees: () =>
    request<{
      ok: boolean;
      synced: number;
      supervisors_updated: number;
      roles_updated: number;
      supervisor_warning: string;
    }>(
      "/admin/permissions/sync-employees",
      { method: "POST" },
    ),
  permissionModules: (scope: "enabled" | "all" = "enabled") =>
    request<{ items: PermissionModuleRecord[] }>(
      `/permission-modules?scope=${scope}`,
    ),
  createPermissionModule: (payload: PermissionModuleRecord) =>
    request<PermissionModuleRecord>("/permission-modules", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePermissionModule: (
    moduleKey: string,
    payload: PermissionModuleRecord,
  ) =>
    request<PermissionModuleRecord>(
      `/permission-modules/${encodeURIComponent(moduleKey)}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    ),
  disablePermissionModule: (moduleKey: string) =>
    request<{ ok: boolean; item: PermissionModuleRecord }>(
      `/permission-modules/${encodeURIComponent(moduleKey)}`,
      { method: "DELETE" },
    ),
  updateUserPermission: (
    userKey: string | number,
    payload: {
      permissions: PermissionKey[];
      union_id: string;
      roles?: string[];
      approval_enabled?: boolean;
      approval_scope?: "all" | "custom";
      approval_items?: string[];
    },
  ) =>
    request<UserPermissionRecord>(
      `/admin/permissions/${encodeURIComponent(String(userKey))}`,
      {
      method: "PUT",
      body: JSON.stringify(payload),
      },
    ),

  permissionRequests: () =>
    request<{
      items: PermissionRequestRecord[];
      modules: PermissionModule[];
      can_approve: boolean;
      approval_groups: ApprovalItemGroup[];
      my_approval_access: {
        can_use: boolean;
        item_scope: "all" | "custom";
        items: string[];
      };
    }>("/permission-requests"),
  createPermissionRequest: (payload: {
    request_type?: "function" | "approval";
    permissions?: PermissionKey[];
    approval_items?: string[];
    reason: string;
  }) =>
    request<PermissionRequestRecord>("/permission-requests", {
      method: "POST",
      body: JSON.stringify({
        request_type: payload.request_type || "function",
        permissions: payload.permissions || [],
        approval_items: payload.approval_items || [],
        reason: payload.reason,
      }),
    }),
  reviewPermissionRequest: (
    id: number,
    payload: { decision: "approve" | "reject"; comment: string },
  ) =>
    request<PermissionRequestRecord>(`/permission-requests/${id}/review`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  templates: (params?: { q?: string; status?: string; mine?: boolean }) => {
    const search = new URLSearchParams();
    if (params?.q) search.set("q", params.q);
    if (params?.status) search.set("status", params.status);
    if (params?.mine) search.set("mine", "true");
    const query = search.toString();
    return request<ListResponse<Template>>(`/templates${query ? `?${query}` : ""}`);
  },
  templateCategories: () => request<{ items: string[] }>("/template-categories"),
  approvalFlows: () =>
    request<{ items: ApprovalFlowSummary[] }>("/approval-flows"),
  approvalFlowOptions: () =>
    request<{ items: ApprovalFlowOption[] }>("/approval-flows/options"),
  approvalFlowUsers: () =>
    request<{ items: ApprovalFlowUser[] }>("/approval-flows/users"),
  approvalCatalog: (scope: "active" | "all" = "active") =>
    request<{ categories: string[]; items: ApprovalCatalogItem[] }>(
      `/approval-catalog?scope=${scope}`,
    ),
  approvalCatalogDepartments: () =>
    request<{ items: ApprovalDepartmentNode[] }>(
      "/approval-catalog/departments",
    ),
  orgDepartments: () =>
    request<{ items: ApprovalDepartmentNode[] }>("/org/departments"),
  approvalLaunchData: () =>
    request<{
      categories: string[];
      catalog: { id: number; name: string; category: string }[];
      templates: { id: number; name: string; category: string }[];
      access: {
        can_use: boolean;
        item_scope: "all" | "custom";
        items: string[];
      };
    }>("/approval-launch-data"),
  genericApprovalDefinition: (catalogId: number | string) =>
    request<GenericApprovalDefinition>(
      `/approval-requests/catalog/${catalogId}`,
    ),
  genericApprovalRequirements: (
    catalogId: number,
    formValues: Record<string, unknown>,
  ) =>
    request<{ items: ContractApproverRequirement[] }>(
      "/approval-requests/requirements",
      {
        method: "POST",
        body: JSON.stringify({
          catalog_id: catalogId,
          form_values: formValues,
        }),
      },
    ),
  createGenericApproval: (payload: {
    catalog_id: number;
    form_values: Record<string, unknown>;
    approver_selections: Record<string, number[]>;
    status?: "draft" | "pending";
  }) =>
    request<GenericApprovalRequest>("/approval-requests", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateGenericApprovalDraft: (
    id: number | string,
    payload: { form_values: Record<string, unknown> },
  ) =>
    request<GenericApprovalRequest>(`/approval-requests/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  submitGenericApprovalDraft: (
    id: number | string,
    payload: {
      form_values: Record<string, unknown>;
      approver_selections: Record<string, number[]>;
    },
  ) =>
    request<GenericApprovalRequest>(`/approval-requests/${id}/submit`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  genericApprovalCenter: () =>
    request<{
      todo: ContractSummary[];
      done: ContractSummary[];
      cc: ContractSummary[];
      mine: ContractSummary[];
      other: ContractSummary[];
    }>("/approval-requests/center"),
  genericApproval: (id: number | string) =>
    request<GenericApprovalRequest>(`/approval-requests/${id}`),
  reviewGenericApproval: (
    id: number | string,
    payload: { decision: "approve" | "reject"; comment: string },
  ) =>
    request<GenericApprovalRequest>(`/approval-requests/${id}/review`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  withdrawGenericApproval: (id: number | string) =>
    request<GenericApprovalRequest>(`/approval-requests/${id}/withdraw`, {
      method: "POST",
    }),
  genericApprovals: (params?: {
    scope?: "mine" | "all";
    status?: string;
    q?: string;
  }) => {
    const search = new URLSearchParams();
    if (params?.scope) search.set("scope", params.scope);
    if (params?.status) search.set("status", params.status);
    if (params?.q) search.set("q", params.q);
    const query = search.toString();
    return request<ListResponse<ContractSummary>>(
      `/approval-requests${query ? `?${query}` : ""}`,
    );
  },
  deleteGenericApproval: (id: number | string) =>
    request<{ ok: boolean }>(`/approval-requests/${id}`, {
      method: "DELETE",
    }),
  uploadGenericApprovalFiles: (files: File[]) => {
    const form = new FormData();
    files.forEach((file) => form.append("files", file));
    return request<{
      items: {
        name: string;
        stored_name: string;
        size: number;
        content_type: string;
      }[];
    }>("/approval-requests/upload", { method: "POST", body: form });
  },
  fetchGenericApprovalFile: async (
    requestId: number | string,
    storedName: string,
    download = false,
  ) => {
    const suffix = download ? "?download=1" : "";
    const response = await fetch(
      `/api/approval-requests/${requestId}/files/${encodeURIComponent(storedName)}${suffix}`,
      { credentials: "include" },
    );
    if (!response.ok) {
      const contentType = response.headers.get("content-type") || "";
      const payload = contentType.includes("application/json")
        ? await response.json()
        : await response.text();
      const error = extractError(payload);
      throw new ApiError(error.message, response.status, error.fields);
    }
    return response.blob();
  },
  createApprovalCatalog: (payload: ApprovalCatalogPayload) =>
    request<ApprovalCatalogItem>("/approval-catalog", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateApprovalCatalog: (id: number, payload: ApprovalCatalogPayload) =>
    request<ApprovalCatalogItem>(`/approval-catalog/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteApprovalCatalog: (id: number) =>
    request<{ ok: boolean }>(`/approval-catalog/${id}`, { method: "DELETE" }),
  copyApprovalCatalog: (id: number) =>
    request<ApprovalCatalogItem>(`/approval-catalog/${id}/copy`, {
      method: "POST",
    }),
  reorderApprovalCatalog: (ids: number[]) =>
    request<{ ok: boolean }>("/approval-catalog/order", {
      method: "PUT",
      body: JSON.stringify({ ids }),
    }),
  approvalGroups: () =>
    request<{ items: ApprovalGroup[] }>("/approval-groups"),
  createApprovalGroup: (name: string) =>
    request<{ id: number; name: string }>("/approval-groups", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  updateApprovalGroup: (id: number, name: string) =>
    request<{ ok: boolean }>(`/approval-groups/${id}`, {
      method: "PUT",
      body: JSON.stringify({ name }),
    }),
  deleteApprovalGroup: (id: number) =>
    request<{ ok: boolean }>(`/approval-groups/${id}`, { method: "DELETE" }),
  reorderApprovalGroups: (ids: number[]) =>
    request<{ ok: boolean }>("/approval-groups/order", {
      method: "PUT",
      body: JSON.stringify({ ids }),
    }),
  approvalHandoverUsers: () =>
    request<{ items: ApprovalFlowUser[] }>("/approval-handover/users"),
  approvalHandoverSummary: (targetUserId: number, approvalNames?: string[]) => {
    const search = new URLSearchParams({
      target_user_id: String(targetUserId),
    });
    if (approvalNames?.length) {
      search.set("approval_names", approvalNames.join(","));
    }
    return request<{ items: ApprovalHandoverSummary[] }>(
      `/approval-handover/summary?${search.toString()}`,
    );
  },
  createApprovalHandover: (payload: {
    source_user_id: number;
    source_user_name: string;
    target_user_id: number;
    target_user_name: string;
    approval_names: string[];
    scopes: ("pending" | "started" | "identity" | "cc")[];
  }) =>
    request<{
      id: number;
      pending_count: number;
      started_count: number;
      identity_count: number;
    }>(
      "/approval-handover",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  approvalHandoverHistory: () =>
    request<{ items: ApprovalHandoverHistory[] }>("/approval-handover/history"),
  approvalAccess: () =>
    request<{ items: ApprovalAccessUser[] }>("/approval-access"),
  updateApprovalAccess: (oaUserId: number, canUse: boolean) =>
    request<{ ok: boolean; can_use: boolean }>(`/approval-access/${oaUserId}`, {
      method: "PUT",
      body: JSON.stringify({ can_use: canUse }),
    }),
  myApprovalAccess: () =>
    request<{
      can_use: boolean;
      item_scope: "all" | "custom";
      items: string[];
    }>("/approval-access/me"),
  approvalFlow: (id: number | string) =>
    request<ApprovalFlowDetail>(`/approval-flows/${id}`),
  approvalFlowByCatalog: (catalogId: number | string) =>
    request<ApprovalFlowDetail>(`/approval-flows/by-catalog/${catalogId}`),
  createApprovalFlow: (payload: ApprovalFlowPayload) =>
    request<ApprovalFlowDetail>("/approval-flows", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateApprovalFlow: (id: number | string, payload: ApprovalFlowPayload) =>
    request<ApprovalFlowDetail>(`/approval-flows/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  publishApprovalFlow: (id: number | string) =>
    request<ApprovalFlowDetail>(`/approval-flows/${id}/publish`, {
      method: "POST",
    }),
  disableApprovalFlow: (id: number | string) =>
    request<ApprovalFlowDetail>(`/approval-flows/${id}/disable`, {
      method: "POST",
    }),
  template: (id: number | string) => request<Template>(`/templates/${id}`),
  createTemplate: (payload: TemplatePayload) =>
    request<Template>("/templates", { method: "POST", body: JSON.stringify(payload) }),
  updateTemplate: (id: number | string, payload: TemplatePayload) =>
    request<Template>(`/templates/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  importTemplate: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<TemplateImportDraft>("/templates/import", {
      method: "POST",
      body: form,
    });
  },
  archiveTemplate: (id: number | string) =>
    request<{ ok: boolean; message: string }>(`/templates/${id}`, { method: "DELETE" }),
  publishTemplate: (id: number | string) =>
    request<Template>(`/templates/${id}/publish`, { method: "POST" }),
  permanentlyDeleteTemplate: (id: number | string) =>
    request<{ ok: boolean; message: string }>(`/templates/${id}/permanent`, {
      method: "DELETE",
    }),

  contracts: (params?: {
    q?: string;
    status?: string;
    template_id?: number;
    scope?: "mine" | "all" | "cc" | "todo";
  }) => {
    const search = new URLSearchParams();
    if (params?.q) search.set("q", params.q);
    if (params?.status) search.set("status", params.status);
    if (params?.template_id) search.set("template_id", String(params.template_id));
    if (params?.scope) search.set("scope", params.scope);
    const query = search.toString();
    return request<ListResponse<ContractSummary>>(`/contracts${query ? `?${query}` : ""}`);
  },
  contract: (id: number | string) => request<Contract>(`/contracts/${id}`),
  createContract: (payload: ContractPayload) =>
    request<Contract>("/contracts", { method: "POST", body: JSON.stringify(payload) }),
  createContractBundle: (payload: ContractPayload) =>
    request<Contract>("/contracts/bundle", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  ensureBundleCompanions: (id: number | string) =>
    request<{
      created_contract_ids: number[];
      next_contract_id: number | null;
      contract: Contract;
    }>(`/contracts/${id}/bundle-companions`, { method: "POST" }),
  bundleRequirements: (templateId: number) =>
    request<{ items: BundleRequirement[] }>(
      `/bundle-requirements?template_id=${templateId}`,
    ),
  bundleRules: () => request<{ items: BundleRule[] }>("/bundle-rules"),
  createBundleRule: (payload: BundleRulePayload) =>
    request<BundleRule>("/bundle-rules", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateBundleRule: (id: number, payload: BundleRulePayload) =>
    request<BundleRule>(`/bundle-rules/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteBundleRule: (id: number) =>
    request<{ ok: boolean }>(`/bundle-rules/${id}`, { method: "DELETE" }),
  updateContract: (
    id: number | string,
    payload: {
      title: string;
      field_values: Record<string, string>;
      table_adjustments?: ContractTableAdjustments;
    },
  ) =>
    request<Contract>(`/contracts/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  contractApproverRequirements: (id: number | string) =>
    request<{ items: ContractApproverRequirement[] }>(
      `/contracts/${id}/approver-requirements`,
    ),
  submitContract: (
    id: number | string,
    approverSelections: Record<string, number[]> = {},
  ) =>
    request<Contract>(`/contracts/${id}/submit`, {
      method: "POST",
      body: JSON.stringify({ approver_selections: approverSelections }),
    }),
  withdrawContract: (id: number | string) =>
    request<Contract>(`/contracts/${id}/withdraw`, { method: "POST" }),
  reviewContract: (
    id: number | string,
    payload: { decision: "approve" | "reject"; comment: string },
  ) =>
    request<Contract>(`/contracts/${id}/review`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  syncContractToScm: (id: number | string) =>
    request<{
      ok: boolean;
      scm_contract: Record<string, unknown>;
      scm_sync: ContractScmSync;
    }>(`/contracts/${id}/sync-scm`, { method: "POST" }),
  batchReviewContracts: (
    contractIds: number[],
    payload: { decision: "approve" | "reject"; comment: string },
  ) =>
    request<{
      results: {
        id: number;
        ok: boolean;
        title?: string;
        contract_no?: string;
        detail?: string;
      }[];
      succeeded: number;
      failed: number;
    }>("/contracts/batch-review", {
      method: "POST",
      body: JSON.stringify({ contract_ids: contractIds, ...payload }),
    }),
  deleteContract: (id: number | string) =>
    request<{ ok: boolean }>(`/contracts/${id}`, { method: "DELETE" }),
  contractAttachments: (id: number | string) =>
    request<{ items: ContractAttachment[] }>(`/contracts/${id}/attachments`),
  uploadContractAttachments: (id: number | string, files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append("files", file);
    return request<{ items: ContractAttachment[] }>(`/contracts/${id}/attachments`, {
      method: "POST",
      body: form,
    });
  },
  uploadContractInlineImage: (id: number | string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{ item: ContractTableImage }>(
      `/contracts/${id}/inline-images`,
      {
        method: "POST",
        body: form,
      },
    );
  },
  deleteContractAttachment: (id: number) =>
    request<{ ok: boolean }>(`/attachments/${id}`, { method: "DELETE" }),
  downloadContractAttachment: async (attachment: ContractAttachment) => {
    const response = await fetch(`/api/attachments/${attachment.id}/download`, {
      credentials: "include",
    });
    if (!response.ok) {
      const contentType = response.headers.get("content-type") || "";
      const payload = contentType.includes("application/json")
        ? await response.json()
        : await response.text();
      const error = extractError(payload);
      throw new ApiError(error.message, response.status, error.fields);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = attachment.original_name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
  downloadContract: async (contract: Contract) => {
    const response = await fetch(`/api/contracts/${contract.id}/pdf`, {
      credentials: "include",
    });
    if (!response.ok) {
      const contentType = response.headers.get("content-type") || "";
      const payload = contentType.includes("application/json")
        ? await response.json()
        : await response.text();
      const error = extractError(payload);
      throw new ApiError(error.message, response.status, error.fields);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${contract.contract_no}-${contract.title}.pdf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
  purchaseRequirements: (q = "", status = "") => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (status) search.set("status", status);
    const suffix = search.toString();
    return request<{ items: PurchaseRequirement[] }>(
      `/procurement/requirements${suffix ? `?${suffix}` : ""}`,
    );
  },
  createPurchaseRequirement: (payload: {
    title: string;
    department: string;
    budget_amount: number;
    needed_date: string;
    reason: string;
  }) =>
    request<PurchaseRequirement>("/procurement/requirements", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePurchaseRequirement: (
    id: number,
    payload: {
      title: string;
      department: string;
      budget_amount: number;
      needed_date: string;
      reason: string;
    },
  ) =>
    request<PurchaseRequirement>(`/procurement/requirements/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deletePurchaseRequirement: (id: number) =>
    request<{ ok: boolean }>(`/procurement/requirements/${id}`, {
      method: "DELETE",
    }),
  submitPurchaseRequirement: (id: number) =>
    request<PurchaseRequirement>(`/procurement/requirements/${id}/submit`, {
      method: "POST",
    }),
  reviewPurchaseRequirement: (id: number, approved: boolean, comment = "") =>
    request<PurchaseRequirement>(`/procurement/requirements/${id}/review`, {
      method: "POST",
      body: JSON.stringify({ approved, comment }),
    }),
  purchaseOrders: (filters: PurchaseOrderFilters = {}) => {
    const search = new URLSearchParams();
    if (filters.q) search.set("q", filters.q);
    if (filters.status) search.set("status", filters.status);
    if (filters.org) search.set("org", filters.org);
    if (filters.close_status) search.set("close_status", filters.close_status);
    if (filters.date_from) search.set("date_from", filters.date_from);
    if (filters.date_to) search.set("date_to", filters.date_to);
    const suffix = search.toString();
    return request<{ items: PurchaseOrder[] }>(
      `/procurement/orders${suffix ? `?${suffix}` : ""}`,
    );
  },
  purchaseOrder: (id: number) => request<PurchaseOrder>(`/procurement/orders/${id}`),
  createPurchaseOrder: (payload: PurchaseOrderPayload) =>
    request<PurchaseOrder>("/procurement/orders", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePurchaseOrder: (id: number, payload: PurchaseOrderPayload) =>
    request<PurchaseOrder>(`/procurement/orders/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deletePurchaseOrder: (id: number) =>
    request<{ ok: boolean }>(`/procurement/orders/${id}`, {
      method: "DELETE",
    }),
  submitPurchaseOrder: (id: number) =>
    request<PurchaseOrder>(`/procurement/orders/${id}/submit`, {
      method: "POST",
    }),
  reviewPurchaseOrder: (id: number, approved: boolean, comment = "") =>
    request<PurchaseOrder>(`/procurement/orders/${id}/review`, {
      method: "POST",
      body: JSON.stringify({ approved, comment }),
    }),
  closePurchaseOrder: (id: number, closed: boolean) =>
    request<PurchaseOrder>(`/procurement/orders/${id}/close`, {
      method: "POST",
      body: JSON.stringify({ closed }),
    }),
  syncPurchaseOrderToKingdee: (id: number) =>
    request<PurchaseOrder>(`/procurement/orders/${id}/sync-kingdee`, {
      method: "POST",
    }),
  materials: (q = "", status = "") => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (status) search.set("status", status);
    const suffix = search.toString();
    return request<{ items: Material[] }>(
      `/procurement/materials${suffix ? `?${suffix}` : ""}`,
    );
  },
  createMaterial: (payload: MaterialPayload) =>
    request<Material>("/procurement/materials", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateMaterial: (id: number, payload: MaterialPayload) =>
    request<Material>(`/procurement/materials/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteMaterial: (id: number) =>
    request<{ ok: boolean }>(`/procurement/materials/${id}`, {
      method: "DELETE",
    }),
  supplierAdmissions: (q = "", status = "") => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (status) search.set("status", status);
    const suffix = search.toString();
    return request<{ items: SupplierAdmission[] }>(
      `/procurement/admissions${suffix ? `?${suffix}` : ""}`,
    );
  },
  createSupplierAdmission: (payload: {
    supplier_name: string;
    category: string;
    credit_code: string;
    contact_name: string;
    contact_phone: string;
    qualification: string;
  }) =>
    request<SupplierAdmission>("/procurement/admissions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSupplierAdmission: (
    id: number,
    payload: {
      supplier_name: string;
      category: string;
      credit_code: string;
      contact_name: string;
      contact_phone: string;
      qualification: string;
    },
  ) =>
    request<SupplierAdmission>(`/procurement/admissions/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteSupplierAdmission: (id: number) =>
    request<{ ok: boolean }>(`/procurement/admissions/${id}`, {
      method: "DELETE",
    }),
  submitSupplierAdmission: (id: number) =>
    request<SupplierAdmission>(`/procurement/admissions/${id}/submit`, {
      method: "POST",
    }),
  reviewSupplierAdmission: (id: number, approved: boolean, comment = "") =>
    request<SupplierAdmission>(`/procurement/admissions/${id}/review`, {
      method: "POST",
      body: JSON.stringify({ approved, comment }),
    }),
  procurementAnalysis: () =>
    request<ProcurementAnalysis>("/procurement/analysis"),
  supplierProfiles: (q = "", status = "") => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (status) search.set("status", status);
    const suffix = search.toString();
    return request<{ items: SupplierProfile[] }>(
      `/supplychain/suppliers${suffix ? `?${suffix}` : ""}`,
    );
  },
  createSupplierProfile: (payload: Omit<SupplierProfile, "id" | "created_at" | "updated_at">) =>
    request<SupplierProfile>("/supplychain/suppliers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSupplierProfile: (
    id: number,
    payload: Omit<SupplierProfile, "id" | "created_at" | "updated_at">,
  ) =>
    request<SupplierProfile>(`/supplychain/suppliers/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteSupplierProfile: (id: number) =>
    request<{ ok: boolean }>(`/supplychain/suppliers/${id}`, {
      method: "DELETE",
    }),
  deliveryMonitors: (q = "", status = "") => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (status) search.set("status", status);
    const suffix = search.toString();
    return request<{ items: DeliveryMonitor[] }>(
      `/supplychain/deliveries${suffix ? `?${suffix}` : ""}`,
    );
  },
  createDeliveryMonitor: (payload: Omit<DeliveryMonitor, "id" | "created_at" | "updated_at">) =>
    request<DeliveryMonitor>("/supplychain/deliveries", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateDeliveryMonitor: (
    id: number,
    payload: Omit<DeliveryMonitor, "id" | "created_at" | "updated_at">,
  ) =>
    request<DeliveryMonitor>(`/supplychain/deliveries/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteDeliveryMonitor: (id: number) =>
    request<{ ok: boolean }>(`/supplychain/deliveries/${id}`, {
      method: "DELETE",
    }),
  qualityRecords: (q = "", result = "") => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (result) search.set("result", result);
    const suffix = search.toString();
    return request<{ items: QualityRecord[] }>(
      `/supplychain/quality${suffix ? `?${suffix}` : ""}`,
    );
  },
  createQualityRecord: (payload: Omit<QualityRecord, "id" | "created_at">) =>
    request<QualityRecord>("/supplychain/quality", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateQualityRecord: (
    id: number,
    payload: Omit<QualityRecord, "id" | "created_at">,
  ) =>
    request<QualityRecord>(`/supplychain/quality/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteQualityRecord: (id: number) =>
    request<{ ok: boolean }>(`/supplychain/quality/${id}`, {
      method: "DELETE",
    }),
  supplyExceptions: (q = "", status = "") => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (status) search.set("status", status);
    const suffix = search.toString();
    return request<{ items: SupplyException[] }>(
      `/supplychain/exceptions${suffix ? `?${suffix}` : ""}`,
    );
  },
  createSupplyException: (payload: Omit<SupplyException, "id" | "exception_no" | "created_at" | "updated_at">) =>
    request<SupplyException>("/supplychain/exceptions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSupplyException: (
    id: number,
    payload: Omit<SupplyException, "id" | "exception_no" | "created_at" | "updated_at">,
  ) =>
    request<SupplyException>(`/supplychain/exceptions/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteSupplyException: (id: number) =>
    request<{ ok: boolean }>(`/supplychain/exceptions/${id}`, {
      method: "DELETE",
    }),
  supplierScorecards: (q = "", period = "") => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (period) search.set("period", period);
    const suffix = search.toString();
    return request<{ items: SupplierScorecard[] }>(
      `/supplychain/scorecards${suffix ? `?${suffix}` : ""}`,
    );
  },
  createSupplierScorecard: (payload: {
    supplier_name: string;
    period: string;
    otif: number;
    pass_rate: number;
    response_rate: number;
    note: string;
  }) =>
    request<SupplierScorecard>("/supplychain/scorecards", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSupplierScorecard: (
    id: number,
    payload: {
      supplier_name: string;
      period: string;
      otif: number;
      pass_rate: number;
      response_rate: number;
      note: string;
    },
  ) =>
    request<SupplierScorecard>(`/supplychain/scorecards/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteSupplierScorecard: (id: number) =>
    request<{ ok: boolean }>(`/supplychain/scorecards/${id}`, {
      method: "DELETE",
    }),
};
