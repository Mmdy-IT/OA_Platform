import {
  CheckCircleFilled,
  DeleteOutlined,
  EditOutlined,
  FileProtectOutlined,
  InfoCircleOutlined,
  PictureOutlined,
  PlusOutlined,
  SaveOutlined,
  SendOutlined,
  SwapOutlined,
  TableOutlined,
} from "@ant-design/icons";
import { Alert, Button, DatePicker, Input, Modal, Progress, Select, Tag, message } from "antd";
import dayjs from "dayjs";
import type { ChangeEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../api";
import type {
  ContractTableAdjustments,
  ContractTableImage,
  ContractTableNewRow,
  ContractTableRow,
  ContractApproverRequirement,
  PartyAutoFillRole,
  PartyInfo,
  Template,
  TemplateField,
  WarehouseInfo,
} from "../types";
import {
  contractInlineImageUrl,
  extractPlaceholderKeys,
  inspectContractTables,
  isNewContractTableRow,
  type ContractTableModel,
} from "../richtext";
import {
  PARTY_SIDE_LABEL,
  isPartyAutoFillRole,
  isPartyNameRole,
  isWarehouseAutoFillRole,
  partyValueForRole,
  resolveAutoFill,
  roleAttribute,
  roleSide,
} from "../party";
import {
  FINAL_PAYMENT_FIELD_KEY,
  PREPAYMENT_FIELD_KEY,
  TOTAL_AMOUNT_FIELD_KEY,
  TOTAL_AMOUNT_FIELD_KEYS,
  TOTAL_AMOUNT_UPPER_FIELD_KEY,
  TOTAL_AMOUNT_UPPER_FIELD_KEYS,
  amountToChineseUpper,
  amountToChineseUpperShort,
  autoAmountFieldKind,
  calculateSystemPaymentValues,
  calculateTableRowTotal,
  calculateContractTableTotal,
  uppercaseFieldBaseKey,
  type AutoAmountFieldKind,
} from "../money";
import {
  fieldTypeLabel,
  fieldValueProblem,
  invalidFieldValues,
  missingRequiredFields,
  normalizeDateValue,
  numericInputOptions,
  parseMultiSelectValue,
  sanitizeNumericInput,
  serializeMultiSelectValue,
} from "../utils";
import { ContractPaper } from "./ContractPaper";
import { ContractAttachments } from "./ContractAttachments";

const INLINE_IMAGE_ACCEPT =
  ".jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff";
const INLINE_IMAGE_EXTENSIONS =
  /\.(jpe?g|png|webp|bmp|tiff?)$/i;
const MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_INLINE_IMAGES_PER_CELL = 3;
const MAX_INLINE_IMAGES_PER_CONTRACT = 30;

function newTableRowId(): string {
  return `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function applyAutoTableRows(
  model: ContractTableModel,
  rows: ContractTableRow[],
): ContractTableRow[] {
  const { sequence: sequenceColumn, quantity, unitPrice, total } = model.columnRoles;
  let sequence = 0;
  return rows.map((source) => {
    if (!isNewContractTableRow(source)) {
      if (typeof source === "number" && model.dataRowFlags[source]) sequence += 1;
      return source;
    }
    sequence += 1;
    const cells = [...source.cells];
    if (sequenceColumn !== null) cells[sequenceColumn] = String(sequence);
    if (quantity !== null && unitPrice !== null && total !== null) {
      cells[total] = calculateTableRowTotal(cells[quantity], cells[unitPrice]);
    }
    return { ...source, cells };
  });
}

function hydrateRowImages(
  rawImages: ContractTableNewRow["images"],
  columnCount: number,
): Record<string, ContractTableImage[]> | undefined {
  if (!rawImages || typeof rawImages !== "object") return undefined;
  const next: Record<string, ContractTableImage[]> = {};
  for (const [rawColumn, rawItems] of Object.entries(rawImages)) {
    const column = Number(rawColumn);
    if (
      !Number.isInteger(column) ||
      column < 0 ||
      column >= columnCount ||
      !Array.isArray(rawItems)
    ) {
      continue;
    }
    const items: ContractTableImage[] = [];
    for (const rawItem of rawItems.slice(0, MAX_INLINE_IMAGES_PER_CELL)) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const id = String((rawItem as { id?: unknown }).id || "").toLowerCase();
      if (!/^[0-9a-f]{32}$/.test(id)) continue;
      const source = rawItem as Partial<ContractTableImage>;
      items.push({
        id,
        name: String(source.name || "图片").slice(0, 255),
        size: Number.isFinite(Number(source.size)) ? Math.max(0, Number(source.size)) : 0,
        width: Number.isFinite(Number(source.width)) ? Math.max(0, Number(source.width)) : 0,
        height: Number.isFinite(Number(source.height)) ? Math.max(0, Number(source.height)) : 0,
      });
    }
    if (items.length) next[String(column)] = items;
  }
  return Object.keys(next).length ? next : undefined;
}

function countInlineImages(adjustments: ContractTableAdjustments): number {
  let total = 0;
  for (const rows of Object.values(adjustments)) {
    for (const row of rows) {
      if (!isNewContractTableRow(row) || !row.images) continue;
      for (const images of Object.values(row.images)) {
        total += images.length;
      }
    }
  }
  return total;
}

function hydrateTableAdjustments(
  content: string,
  adjustments: ContractTableAdjustments,
): ContractTableAdjustments {
  const models = inspectContractTables(content);
  const next: ContractTableAdjustments = {};
  for (const [rawIndex, rows] of Object.entries(adjustments)) {
    const index = Number(rawIndex);
    const model = models.find((item) => item.index === index);
    if (!model || !Array.isArray(rows)) continue;
    next[rawIndex] = applyAutoTableRows(
      model,
      rows.map((row) => {
        if (isNewContractTableRow(row)) {
          const images = hydrateRowImages(row.images, model.columnCount);
          return {
            id: row.id || newTableRowId(),
            cells: Array.from(
              { length: model.columnCount },
              (_, cellIndex) => String(row.cells[cellIndex] || ""),
            ),
            ...(images ? { images } : {}),
          };
        }
        if (row === null) {
          return {
            id: newTableRowId(),
            cells: Array.from({ length: model.columnCount }, () => ""),
          };
        }
        return row;
      }),
    );
  }
  return next;
}

interface ContractComposerProps {
  template: Pick<
    Template,
    "name" | "category" | "version" | "description" | "instructions" | "content" | "fields"
  >;
  initialTitle?: string;
  initialValues?: Record<string, string>;
  initialTableAdjustments?: ContractTableAdjustments;
  contractNo?: string;
  contractId?: number;
  onEnsureAttachmentContract?: (
    title: string,
    values: Record<string, string>,
    tableAdjustments: ContractTableAdjustments,
  ) => Promise<number>;
  hideContractNumber?: boolean;
  banner?: ReactNode;
  onChangeTemplate?: () => void;
  backAction?: ReactNode;
  onSaveDraft: (
    title: string,
    values: Record<string, string>,
    tableAdjustments: ContractTableAdjustments,
  ) => Promise<void>;
  onSubmitReview: (
    title: string,
    values: Record<string, string>,
    tableAdjustments: ContractTableAdjustments,
    approverSelections: Record<string, number[]>,
  ) => Promise<void>;
  onLoadApproverOptions?: (
    title: string,
    values: Record<string, string>,
    tableAdjustments: ContractTableAdjustments,
  ) => Promise<ContractApproverRequirement[]>;
}

export function ContractComposer({
  template,
  initialTitle = "",
  initialValues = {},
  initialTableAdjustments = {},
  contractNo,
  contractId,
  onEnsureAttachmentContract,
  hideContractNumber = false,
  banner,
  onChangeTemplate,
  backAction,
  onSaveDraft,
  onSubmitReview,
  onLoadApproverOptions,
}: ContractComposerProps) {
  const [title, setTitle] = useState(initialTitle || template.name);
  const [values, setValues] = useState<Record<string, string>>(initialValues);
  const [attachmentContractId, setAttachmentContractId] = useState<number | undefined>(contractId);
  const [tableAdjustments, setTableAdjustments] = useState<ContractTableAdjustments>(() =>
    hydrateTableAdjustments(template.content, initialTableAdjustments),
  );
  const [draggedRow, setDraggedRow] = useState<{ table: number; position: number } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ table: number; position: number } | null>(null);
  const dragStateRef = useRef<{ table: number; from: number; to: number } | null>(null);
  const inlineImageInputRef = useRef<HTMLInputElement>(null);
  const [inlineImageTarget, setInlineImageTarget] = useState<{
    table: number;
    rowId: string;
    cellIndex: number;
  } | null>(null);
  const [inlineImageUploadingKey, setInlineImageUploadingKey] = useState<
    string | null
  >(null);
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const [previewFieldKey, setPreviewFieldKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<"draft" | "submit" | null>(null);
  const [parties, setParties] = useState<PartyInfo[]>([]);
  const [partyLoading, setPartyLoading] = useState(true);
  const [partyError, setPartyError] = useState("");
  const [warehouses, setWarehouses] = useState<WarehouseInfo[]>([]);
  const [warehouseLoading, setWarehouseLoading] = useState(true);
  const [warehouseError, setWarehouseError] = useState("");
  const [approverModalOpen, setApproverModalOpen] = useState(false);
  const [approverRequirements, setApproverRequirements] = useState<
    ContractApproverRequirement[]
  >([]);
  const [approverSelections, setApproverSelections] = useState<
    Record<string, number[]>
  >({});
  const [pendingSubmit, setPendingSubmit] = useState<{
    title: string;
    values: Record<string, string>;
    tableAdjustments: ContractTableAdjustments;
  } | null>(null);

  useEffect(() => {
    setAttachmentContractId(contractId);
  }, [contractId]);
  const activeFields = useMemo(() => {
    const usedKeys = new Set(extractPlaceholderKeys(template.content));
    return template.fields.filter((field) => usedKeys.has(field.key));
  }, [template.content, template.fields]);
  const hasPartyFields = useMemo(
    () =>
      activeFields.some((field) => {
        const role = resolveAutoFill(field);
        return !!role && isPartyAutoFillRole(role);
      }),
    [activeFields],
  );
  const hasWarehouseFields = useMemo(
    () =>
      activeFields.some((field) => {
        const role = resolveAutoFill(field);
        return !!role && isWarehouseAutoFillRole(role);
      }),
    [activeFields],
  );

  useEffect(() => {
    if (!hasPartyFields) {
      setPartyLoading(false);
      return;
    }
    let active = true;
    setPartyLoading(true);
    api
      .parties()
      .then((result) => {
        if (!active) return;
        setParties(result.items);
        setPartyError("");
      })
      .catch(() => {
        if (!active) return;
        setParties([]);
        setPartyError("主体信息库暂时不可用，可先手动填写主体名称，恢复后刷新页面即可自动带出。");
      })
      .finally(() => {
        if (active) setPartyLoading(false);
      });
    return () => {
      active = false;
    };
  }, [hasPartyFields]);

  const partyByName = useMemo(
    () =>
      new Map(
        parties.map((party) => [
          `${party.party_type || "甲方"}|${party.entity_name}`,
          party,
        ]),
      ),
    [parties],
  );

  useEffect(() => {
    if (!parties.length) return;
    setValues((current) => {
      const next = { ...current };
      let changed = false;
      for (const field of activeFields) {
        const role = resolveAutoFill(field);
        if (!role || !isPartyAutoFillRole(role) || !isPartyNameRole(role)) continue;
        const side = roleSide(role);
        const party = partyByName.get(
          `${side === "party_a" ? "甲方" : "乙方"}|${current[field.key] || ""}`,
        );
        if (!party) continue;
        for (const other of activeFields) {
          const otherRole = resolveAutoFill(other);
          if (
            !otherRole ||
            !isPartyAutoFillRole(otherRole) ||
            roleAttribute(otherRole) === "name" ||
            roleSide(otherRole) !== side
          ) {
            continue;
          }
          if ((current[other.key] || "").trim()) continue;
          next[other.key] = partyValueForRole(party, otherRole);
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [parties, partyByName, activeFields]);

  useEffect(() => {
    if (!hasWarehouseFields) {
      setWarehouseLoading(false);
      return;
    }
    let active = true;
    setWarehouseLoading(true);
    api
      .warehouses()
      .then((result) => {
        if (!active) return;
        setWarehouses(result.items);
        setWarehouseError("");
      })
      .catch(() => {
        if (!active) return;
        setWarehouses([]);
        setWarehouseError("仓库信息库暂时不可用，请稍后刷新页面重试。");
      })
      .finally(() => {
        if (active) setWarehouseLoading(false);
      });
    return () => {
      active = false;
    };
  }, [hasWarehouseFields]);

  const warehouseByName = useMemo(
    () => new Map(warehouses.map((item) => [item.warehouse_short_name, item])),
    [warehouses],
  );
  const warehouseByAddress = useMemo(
    () => new Map(warehouses.map((item) => [item.warehouse_address, item])),
    [warehouses],
  );

  useEffect(() => {
    if (!warehouses.length) return;
    setValues((current) => {
      const next = { ...current };
      let changed = false;
      for (const field of activeFields) {
        if (resolveAutoFill(field) !== "warehouse_short_name") continue;
        const raw = (current[field.key] || "").trim();
        const warehouse = warehouseByName.get(raw) || warehouseByAddress.get(raw);
        if (!warehouse) continue;
        if (raw !== warehouse.warehouse_address) {
          next[field.key] = warehouse.warehouse_address;
          changed = true;
        }
        for (const other of activeFields) {
          if (resolveAutoFill(other) !== "warehouse_address") continue;
          if ((current[other.key] || "").trim()) continue;
          next[other.key] = warehouse.warehouse_address;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [warehouses, warehouseByName, warehouseByAddress, activeFields]);

  const tableModels = useMemo(
    () => inspectContractTables(template.content).filter((model) => model.bodyRows.length > 0),
    [template.content],
  );

  const autoAmountState = useMemo(() => {
    const keys = new Set(activeFields.map((field) => field.key));
    const totalKeys = TOTAL_AMOUNT_FIELD_KEYS.filter((key) => keys.has(key));
    const upperKeys = TOTAL_AMOUNT_UPPER_FIELD_KEYS.filter((key) => keys.has(key));
    if (!totalKeys.length && !upperKeys.length) {
      return { values: {}, hasColumn: false };
    }
    const result = calculateContractTableTotal(template.content, tableAdjustments);
    if (!result.hasColumn) return { values: {}, hasColumn: false };
    const totalText = result.total.toFixed(2);
    const next: Record<string, string> = {};
    for (const key of totalKeys) next[key] = totalText;
    for (const key of upperKeys) next[key] = amountToChineseUpper(totalText);
    return { values: next, hasColumn: true };
  }, [template.content, activeFields, tableAdjustments]);

  const autoPaymentState = useMemo(() => {
    const keys = new Set(activeFields.map((field) => field.key));
    if (!keys.has(PREPAYMENT_FIELD_KEY) && !keys.has(FINAL_PAYMENT_FIELD_KEY)) {
      return { values: {}, hasBase: false };
    }
    const systemValues = calculateSystemPaymentValues(
      template.content,
      tableAdjustments,
      activeFields,
      values,
    );
    if (!systemValues[PREPAYMENT_FIELD_KEY]) return { values: {}, hasBase: false };
    const next: Record<string, string> = {};
    if (keys.has(PREPAYMENT_FIELD_KEY)) {
      next[PREPAYMENT_FIELD_KEY] = systemValues[PREPAYMENT_FIELD_KEY];
    }
    if (keys.has(FINAL_PAYMENT_FIELD_KEY)) {
      next[FINAL_PAYMENT_FIELD_KEY] = systemValues[FINAL_PAYMENT_FIELD_KEY];
    }
    return { values: next, hasBase: true };
  }, [template.content, activeFields, tableAdjustments, values]);

  const uppercaseSources = useMemo(() => {
    const sources: Record<string, string> = {};
    for (const field of activeFields) {
      if (
        TOTAL_AMOUNT_UPPER_FIELD_KEYS.includes(
          field.key as (typeof TOTAL_AMOUNT_UPPER_FIELD_KEYS)[number],
        )
      ) {
        continue;
      }
      const baseKey = uppercaseFieldBaseKey(activeFields, field.key);
      if (baseKey && baseKey !== field.key) sources[field.key] = baseKey;
    }
    return sources;
  }, [activeFields]);

  const autoUppercaseValues = useMemo(() => {
    const next: Record<string, string> = {};
    for (const [upperKey, baseKey] of Object.entries(uppercaseSources)) {
      const raw = String(autoAmountState.values[baseKey] ?? values[baseKey] ?? "").trim();
      next[upperKey] = raw ? amountToChineseUpperShort(raw) : "";
    }
    return next;
  }, [uppercaseSources, autoAmountState.values, values]);

  const effectiveValues = useMemo(
    () => ({
      ...values,
      ...autoAmountState.values,
      ...autoPaymentState.values,
      ...autoUppercaseValues,
    }),
    [values, autoAmountState.values, autoPaymentState.values, autoUppercaseValues],
  );

  const requiredCount = activeFields.filter((field) => field.required).length;
  const previewField = activeFields.find((field) => field.key === previewFieldKey);
  const completedRequired = activeFields.filter(
    (field) => field.required && (effectiveValues[field.key] || "").trim(),
  ).length;
  const completion = requiredCount ? Math.round((completedRequired / requiredCount) * 100) : 100;

  const missing = useMemo(
    () => missingRequiredFields(activeFields, effectiveValues),
    [activeFields, effectiveValues],
  );

  const autoKindForField = (key: string): AutoAmountFieldKind | null => {
    const kind = autoAmountFieldKind(key);
    if (!kind) return null;
    if (kind === "prepayment" || kind === "final") {
      return autoPaymentState.hasBase ? kind : null;
    }
    return autoAmountState.hasColumn ? kind : null;
  };

  const ensureAttachmentContract = async (): Promise<number> => {
    if (attachmentContractId) return attachmentContractId;
    if (!onEnsureAttachmentContract) {
      throw new Error("请先保存合同草稿后再上传附件");
    }
    const id = await onEnsureAttachmentContract(
      title.trim() || template.name,
      effectiveValues,
      tableAdjustments,
    );
    setAttachmentContractId(id);
    return id;
  };

  const rowsForTable = (model: ContractTableModel): ContractTableRow[] =>
    tableAdjustments[String(model.index)] || model.bodyRows;

  const setRowsForTable = (model: ContractTableModel, rows: ContractTableRow[]) => {
    setTableAdjustments((current) => {
      const next = { ...current };
      const key = String(model.index);
      const normalized = applyAutoTableRows(model, rows);
      const unchanged =
        normalized.length === model.bodyRows.length &&
        normalized.every((item, index) => item === model.bodyRows[index]);
      if (unchanged) delete next[key];
      else next[key] = normalized;
      return next;
    });
  };

  const addTableRow = (model: ContractTableModel) => {
    const row: ContractTableNewRow = {
      id: newTableRowId(),
      cells: Array.from({ length: model.columnCount }, () => ""),
    };
    const rows = rowsForTable(model);
    const insertAt = rows.findIndex(
      (item) =>
        typeof item === "number" &&
        /^(合计|总计|小计|备注)/.test(model.rowLabels[item] || ""),
    );
    const position = insertAt >= 0 ? insertAt : rows.length;
    setRowsForTable(model, [...rows.slice(0, position), row, ...rows.slice(position)]);
  };

  const removeTableRow = (model: ContractTableModel, position: number) => {
    const rows = rowsForTable(model);
    if (!isNewContractTableRow(rows[position])) return;
    setRowsForTable(model, rows.filter((_, index) => index !== position));
  };

  const updateTableRowCell = (
    model: ContractTableModel,
    position: number,
    cellIndex: number,
    value: string,
  ) => {
    const rows = rowsForTable(model);
    const row = rows[position];
    if (!isNewContractTableRow(row)) return;
    const cells = Array.from(
      { length: model.columnCount },
      (_, index) => (index === cellIndex ? value : row.cells[index] || ""),
    );
    const next = [...rows];
    next[position] = { ...row, cells };
    setRowsForTable(model, next);
  };

  const appendInlineImageToRow = (
    tableIndex: number,
    rowId: string,
    cellIndex: number,
    image: ContractTableImage,
  ) => {
    const model = tableModels.find((item) => item.index === tableIndex);
    if (!model) return;
    setTableAdjustments((current) => {
      const key = String(model.index);
      const currentRows = current[key] || model.bodyRows;
      const nextRows = currentRows.map((row) => {
        if (!isNewContractTableRow(row) || row.id !== rowId) return row;
        const images = { ...(row.images || {}) };
        const cellKey = String(cellIndex);
        images[cellKey] = [
          ...(images[cellKey] || []),
          image,
        ].slice(0, MAX_INLINE_IMAGES_PER_CELL);
        return { ...row, images };
      });
      return { ...current, [key]: applyAutoTableRows(model, nextRows) };
    });
  };

  const removeInlineImageFromRow = (
    model: ContractTableModel,
    position: number,
    cellIndex: number,
    imageId: string,
  ) => {
    const rows = rowsForTable(model);
    const row = rows[position];
    if (!isNewContractTableRow(row)) return;
    const nextImages = { ...(row.images || {}) };
    const cellKey = String(cellIndex);
    const remaining = (nextImages[cellKey] || []).filter(
      (image) => image.id !== imageId,
    );
    if (remaining.length) nextImages[cellKey] = remaining;
    else delete nextImages[cellKey];
    const updatedRow: ContractTableNewRow = {
      id: row.id,
      cells: row.cells,
    };
    if (Object.keys(nextImages).length) updatedRow.images = nextImages;
    const next = [...rows];
    next[position] = updatedRow;
    setRowsForTable(model, next);
  };

  const openInlineImagePicker = (
    model: ContractTableModel,
    position: number,
    cellIndex: number,
  ) => {
    const rows = rowsForTable(model);
    const row = rows[position];
    if (!isNewContractTableRow(row)) return;
    const existingCount = (row.images?.[String(cellIndex)] || []).length;
    if (existingCount >= MAX_INLINE_IMAGES_PER_CELL) {
      message.warning(
        `每个单元格最多上传 ${MAX_INLINE_IMAGES_PER_CELL} 张图片`,
      );
      return;
    }
    setInlineImageTarget({
      table: model.index,
      rowId: row.id,
      cellIndex,
    });
    inlineImageInputRef.current?.click();
  };

  const handleInlineImageFiles = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    const target = inlineImageTarget;
    setInlineImageTarget(null);
    if (!target || !files.length) return;

    const model = tableModels.find((item) => item.index === target.table);
    if (!model) return;
    const currentRows =
      tableAdjustments[String(model.index)] || model.bodyRows;
    const currentRow = currentRows.find(
      (row) => isNewContractTableRow(row) && row.id === target.rowId,
    );
    if (!currentRow || !isNewContractTableRow(currentRow)) {
      message.error("目标行已不存在，请重新操作");
      return;
    }
    const existingCount = (
      currentRow.images?.[String(target.cellIndex)] || []
    ).length;
    const remainingSlots = Math.max(
      0,
      MAX_INLINE_IMAGES_PER_CELL - existingCount,
    );
    if (!remainingSlots) {
      message.warning(
        `每个单元格最多上传 ${MAX_INLINE_IMAGES_PER_CELL} 张图片`,
      );
      return;
    }

    const validFiles: File[] = [];
    for (const file of files) {
      if (!INLINE_IMAGE_EXTENSIONS.test(file.name)) {
        message.error(
          `${file.name}：仅支持 JPG、PNG、WebP、BMP、TIFF 图片`,
        );
        continue;
      }
      if (file.size > MAX_INLINE_IMAGE_BYTES) {
        message.error(`${file.name} 超过 10MB，无法上传`);
        continue;
      }
      validFiles.push(file);
    }
    if (!validFiles.length) return;
    if (validFiles.length > remainingSlots) {
      message.warning(
        `每个单元格最多 ${MAX_INLINE_IMAGES_PER_CELL} 张图片，本次仅上传前 ${remainingSlots} 张`,
      );
    }
    const selectedFiles = validFiles.slice(0, remainingSlots);
    const totalImages = countInlineImages(tableAdjustments);
    if (totalImages + selectedFiles.length > MAX_INLINE_IMAGES_PER_CONTRACT) {
      message.warning(
        `每份合同最多上传 ${MAX_INLINE_IMAGES_PER_CONTRACT} 张表格图片`,
      );
      return;
    }

    const uploadKey = `${target.table}:${target.rowId}:${target.cellIndex}`;
    setInlineImageUploadingKey(uploadKey);
    try {
      let targetId = attachmentContractId || contractId;
      if (!targetId) {
        if (!onEnsureAttachmentContract) {
          throw new Error("请先保存合同草稿后再上传图片");
        }
        targetId = await ensureAttachmentContract();
      }
      let uploadedCount = 0;
      for (const file of selectedFiles) {
        const result = await api.uploadContractInlineImage(targetId, file);
        appendInlineImageToRow(
          target.table,
          target.rowId,
          target.cellIndex,
          result.item,
        );
        uploadedCount += 1;
      }
      if (uploadedCount) {
        message.success(`已上传 ${uploadedCount} 张图片，保存合同后生效`);
      }
    } catch (caught) {
      message.error(
        caught instanceof ApiError
          ? caught.message
          : caught instanceof Error
            ? caught.message
            : "图片上传失败",
      );
    } finally {
      setInlineImageUploadingKey(null);
    }
  };

  const rowAtPoint = (x: number, y: number) => {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-table-row]");
    if (!element) return null;
    const table = Number(element.dataset.tableIndex);
    const position = Number(element.dataset.rowPosition);
    if (!Number.isInteger(table) || !Number.isInteger(position)) return null;
    return { table, position };
  };

  const startRowDrag = (
    event: ReactPointerEvent<HTMLSpanElement>,
    model: ContractTableModel,
    position: number,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragStateRef.current = { table: model.index, from: position, to: position };
    setDraggedRow({ table: model.index, position });
    setDropTarget({ table: model.index, position });
  };

  const moveRowDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const state = dragStateRef.current;
    if (!state) return;
    const target = rowAtPoint(event.clientX, event.clientY);
    if (!target || target.table !== state.table || target.position === state.to) return;
    state.to = target.position;
    setDropTarget({ table: state.table, position: target.position });
  };

  const finishRowDrag = (event?: ReactPointerEvent<HTMLSpanElement>) => {
    const state = dragStateRef.current;
    dragStateRef.current = null;
    setDraggedRow(null);
    setDropTarget(null);
    if (!state) return;
    const target = event ? rowAtPoint(event.clientX, event.clientY) : null;
    const destination = target?.table === state.table ? target.position : state.to;
    const model = tableModels.find((item) => item.index === state.table);
    if (!model || destination === state.from) return;
    const rows = [...rowsForTable(model)];
    const [moved] = rows.splice(state.from, 1);
    if (moved !== undefined) {
      rows.splice(destination, 0, moved);
      setRowsForTable(model, rows);
    }
  };

  const updateValue = (key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    if (errors.has(key)) {
      setErrors((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  };

  const applyPartySelection = (
    field: TemplateField,
    role: PartyAutoFillRole,
    entityName: string,
  ) => {
    const side = roleSide(role);
    const party = partyByName.get(
      `${side === "party_a" ? "甲方" : "乙方"}|${entityName}`,
    );
    setValues((current) => {
      const next = { ...current, [field.key]: entityName };
      if (party) {
        for (const other of activeFields) {
          const otherRole = resolveAutoFill(other);
          if (
            !otherRole ||
            !isPartyAutoFillRole(otherRole) ||
            otherRole === role ||
            roleAttribute(otherRole) === "name" ||
            roleSide(otherRole) !== side
          ) {
            continue;
          }
          next[other.key] = partyValueForRole(party, otherRole);
        }
      }
      return next;
    });
    setErrors((current) => {
      const next = new Set(current);
      next.delete(field.key);
      for (const other of activeFields) {
        const otherRole = resolveAutoFill(other);
        if (otherRole && isPartyAutoFillRole(otherRole) && roleSide(otherRole) === side) {
          next.delete(other.key);
        }
      }
      return next;
    });
    if (party) {
      message.success(`已带出${PARTY_SIDE_LABEL[side]}「${party.entity_name}」的主体信息`);
    }
  };

  const applyWarehouseSelection = (field: TemplateField, shortName: string) => {
    const warehouse = warehouseByName.get(shortName);
    setValues((current) => {
      const next = {
        ...current,
        [field.key]: warehouse ? warehouse.warehouse_address : shortName,
      };
      if (warehouse) {
        for (const other of activeFields) {
          if (resolveAutoFill(other) !== "warehouse_address") continue;
          next[other.key] = warehouse.warehouse_address;
        }
      }
      return next;
    });
    setErrors((current) => {
      const next = new Set(current);
      next.delete(field.key);
      for (const other of activeFields) {
        if (resolveAutoFill(other) === "warehouse_address") next.delete(other.key);
      }
      return next;
    });
    if (warehouse) {
      message.success(`已选择仓库「${warehouse.warehouse_short_name}」，正文将填充完整地址`);
    }
  };

  const handleFieldChange = (field: TemplateField, value: string) => {
    setPreviewFieldKey(field.key);
    const role = resolveAutoFill(field);
    if (role === "warehouse_short_name") {
      applyWarehouseSelection(field, value);
      return;
    }
    if (role && isPartyAutoFillRole(role) && isPartyNameRole(role)) {
      applyPartySelection(field, role, value);
      return;
    }
    const nextValue =
      field.type === "number" || field.type === "currency"
        ? sanitizeNumericInput(value, numericInputOptions(field))
        : value;
    updateValue(field.key, nextValue);
  };

  const validate = (forSubmit: boolean) => {
    const next = new Set<string>();
    if (!title.trim()) next.add("__title__");
    const invalidFields = invalidFieldValues(activeFields, effectiveValues);
    invalidFields.forEach((item) => next.add(item.field.key));
    const missingFields = forSubmit ? missingRequiredFields(activeFields, effectiveValues) : [];
    missingFields.forEach((field) => next.add(field.key));
    setErrors(next);
    if (next.size) {
      message.error(
        next.has("__title__")
          ? "请填写合同名称"
          : invalidFields.length
            ? `${invalidFields[0].field.label}：${invalidFields[0].message}`
          : `还有 ${missingFields.length} 个必填项未完成，请补充后再提交`,
      );
      const firstKey = next.has("__title__")
        ? "__title__"
        : invalidFields[0]?.field.key || missingFields[0]?.key;
      if (firstKey) {
        if (firstKey !== "__title__") setPreviewFieldKey(firstKey);
        document.getElementById(`field-${firstKey}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return false;
    }
    return true;
  };

  const saveDraft = async () => {
    if (!validate(false)) return;
    setBusy("draft");
    try {
      await onSaveDraft(title.trim(), effectiveValues, tableAdjustments);
    } finally {
      setBusy(null);
    }
  };

  const executeSubmit = async (
    payload: {
      title: string;
      values: Record<string, string>;
      tableAdjustments: ContractTableAdjustments;
    },
    selections: Record<string, number[]> = {},
  ) => {
    setBusy("submit");
    try {
      await onSubmitReview(
        payload.title,
        payload.values,
        payload.tableAdjustments,
        selections,
      );
    } finally {
      setBusy(null);
    }
  };

  const showSubmitConfirm = (
    payload: {
      title: string;
      values: Record<string, string>;
      tableAdjustments: ContractTableAdjustments;
    },
    selections: Record<string, number[]> = {},
  ) => {
    Modal.confirm({
      title: "提交法务审核？",
      icon: <SendOutlined style={{ color: "#5A6A46" }} />,
      content: (
        <div className="confirm-copy">
          <p>提交后合同将进入法务审核队列，审核期间不能修改内容。</p>
          <div className="confirm-summary">
            <span>合同名称</span><strong>{payload.title}</strong>
            <span>使用模板</span><strong>{template.name} · {template.version}</strong>
          </div>
        </div>
      ),
      okText: "确认提交",
      cancelText: "再检查一下",
      onOk: async () => {
        await executeSubmit(payload, selections);
      },
    });
  };

  const submitForReview = async () => {
    if (!validate(true)) return;
    const payload = {
      title: title.trim(),
      values: effectiveValues,
      tableAdjustments,
    };
    if (!onLoadApproverOptions) {
      showSubmitConfirm(payload);
      return;
    }
    setBusy("submit");
    try {
      const requirements = await onLoadApproverOptions(
        payload.title,
        payload.values,
        payload.tableAdjustments,
      );
      if (!requirements.length) {
        showSubmitConfirm(payload);
        return;
      }
      setPendingSubmit(payload);
      setApproverRequirements(requirements);
      setApproverSelections({});
      setApproverModalOpen(true);
    } catch (caught) {
      message.error(
        caught instanceof ApiError
          ? caught.message
          : "审批人设置加载失败",
      );
    } finally {
      setBusy(null);
    }
  };

  const confirmApproverSelection = async () => {
    if (!pendingSubmit) return;
    const missing = approverRequirements.find(
      (item) => !(approverSelections[item.node_key] || []).length,
    );
    if (missing) {
      message.warning(`请选择「${missing.node_name}」的审批人`);
      return;
    }
    setApproverModalOpen(false);
    await executeSubmit(pendingSubmit, approverSelections);
  };

  return (
    <div className="composer">
      <div className="composer-grid">
        <div className="composer-form-column">
          {banner}
          <div className="panel template-brief">
            <div className="template-brief-head">
              <div className="template-brief-icon"><FileProtectOutlined /></div>
              <div className="template-brief-main">
                <div className="template-brief-tags">
                  <Tag>{template.category}</Tag>
                  <span>{template.version}</span>
                </div>
                <strong>{template.name}</strong>
                <p>{template.description}</p>
              </div>
              {onChangeTemplate && (
                <Button type="text" icon={<SwapOutlined />} onClick={onChangeTemplate}>
                  更换模板
                </Button>
              )}
            </div>
            {template.instructions && (
              <details className="instruction-details" open>
                <summary><InfoCircleOutlined /> 模板填写要求</summary>
                <div className="instruction-content">{template.instructions}</div>
              </details>
            )}
          </div>

          <div className="panel form-panel">
            <div className="form-panel-head">
              <div>
                <span className="panel-eyebrow">CONTRACT DETAILS</span>
                <h3>填写合同信息</h3>
              </div>
              <div className="completion-widget">
                <Progress
                  type="circle"
                  percent={completion}
                  size={48}
                  strokeWidth={8}
                  strokeColor="#1d9b74"
                  format={(percent) => <span className="completion-percent">{percent}%</span>}
                />
                <div>
                  <strong>必填项进度</strong>
                  <span>{completedRequired} / {requiredCount} 已完成</span>
                </div>
              </div>
            </div>

            <div className={`composer-field ${errors.has("__title__") ? "has-error" : ""}`} id="field-__title__">
              <label htmlFor="contract-title">
                合同名称 <em>*</em>
              </label>
              <Input
                id="contract-title"
                size="large"
                placeholder="请输入便于识别的合同名称，例如：2026 年度办公电脑采购合同"
                value={title}
                maxLength={200}
                showCount
                status={errors.has("__title__") ? "error" : undefined}
                onChange={(event) => {
                  setTitle(event.target.value);
                  if (errors.has("__title__")) {
                    setErrors((current) => {
                      const next = new Set(current);
                      next.delete("__title__");
                      return next;
                    });
                  }
                }}
              />
              <div className="field-help">该名称会显示在合同列表、审核工作台和 PDF 文件标题中。</div>
            </div>

            <div className="form-divider"><span>模板空白项</span><small>{activeFields.length} 个字段</small></div>

            {hasPartyFields && partyError && (
              <Alert
                type="warning"
                showIcon
                className="party-source-alert"
                message="主体信息库暂时不可用"
                description={partyError}
              />
            )}
            {hasWarehouseFields && warehouseError && (
              <Alert
                type="warning"
                showIcon
                className="party-source-alert"
                message="仓库信息库暂时不可用"
                description={warehouseError}
              />
            )}

            {activeFields.length ? (
              <div className="dynamic-fields">
                {activeFields.map((field, index) => (
                  <FieldControl
                    key={field.key}
                    field={field}
                    index={index}
                    value={effectiveValues[field.key] || ""}
                    error={errors.has(field.key)}
                    parties={parties}
                    partyLoading={partyLoading}
                    partyError={!!partyError}
                    warehouses={warehouses}
                    warehouseLoading={warehouseLoading}
                    warehouseError={!!warehouseError}
                    autoKind={
                      autoKindForField(field.key) ??
                      (uppercaseSources[field.key] ? "upper" : null)
                    }
                    active={previewFieldKey === field.key}
                    onActivate={() => setPreviewFieldKey(field.key)}
                    onChange={(value) => handleFieldChange(field, value)}
                  />
                ))}
              </div>
            ) : (
              <Alert type="warning" showIcon message="该模板尚未配置可填写的空白项，请联系法务维护模板。" />
            )}

            {tableModels.length > 0 && (
              <>
                <div className="form-divider">
                  <span>表格行调整</span>
                  <small>{tableModels.length} 张表格 · 可增删、拖拽排序</small>
                </div>
                <div className="contract-table-editor">
                  <input
                    ref={inlineImageInputRef}
                    type="file"
                    hidden
                    multiple
                    accept={INLINE_IMAGE_ACCEPT}
                    onChange={handleInlineImageFiles}
                  />
                  <div className="contract-table-editor-note">
                    <TableOutlined />
                    <span>
                      表格列与表头由法务锁定。新增正文行可直接填写各列内容；单元格右侧图片按钮可为该行上传产品图片（JPG/PNG/WebP，单张不超过 10MB，每格最多 3 张），图片会自动转为 WebP 并同步到正文预览和正式 PDF。拖拽左侧行号图标可调整行顺序。
                      {tableModels.some((model) => model.columnRoles.sequence !== null) &&
                        " 序号列会按数据行顺序自动生成。"}
                      {tableModels.some(
                        (model) =>
                          model.columnRoles.quantity !== null &&
                          model.columnRoles.unitPrice !== null &&
                          model.columnRoles.total !== null,
                      ) && " 含数量、单价和总额列时，行总额会按单价 × 数量自动计算并锁定；合计行会按所有行的总额自动累加并生成大写金额。"}
                    </span>
                  </div>
                  {tableModels.map((model) => {
                    const rows = rowsForTable(model);
                    return (
                      <div className="contract-table-card" key={model.index}>
                        <div className="contract-table-card-head">
                          <div>
                            <strong>表格 {model.index + 1}</strong>
                            <span>表头 {model.headerCount} 行 · 正文 {rows.length} 行</span>
                          </div>
                          <Button size="small" icon={<PlusOutlined />} onClick={() => addTableRow(model)}>
                            添加一行
                          </Button>
                        </div>
                        <div className="contract-table-row-list">
                          {rows.map((source, position) => {
                            const isNew = isNewContractTableRow(source);
                            const isDropTarget =
                              dropTarget?.table === model.index && dropTarget.position === position;
                            const isDragging =
                              draggedRow?.table === model.index && draggedRow.position === position;
                            const rowKey = isNew
                              ? source.id
                              : `${model.index}-original-${String(source)}`;
                            return (
                              <div
                                className={[
                                  "contract-table-row-item",
                                  isNew ? "is-new" : "",
                                  isDropTarget ? "is-drop-target" : "",
                                  isDragging ? "is-dragging" : "",
                                ].filter(Boolean).join(" ")}
                                key={rowKey}
                                data-table-row
                                data-table-index={model.index}
                                data-row-position={position}
                              >
                                <span
                                  className="contract-table-row-no"
                                  title="拖拽行号调整顺序"
                                  aria-label={`第 ${position + 1} 行，拖拽调整顺序`}
                                  onPointerDown={(event) => startRowDrag(event, model, position)}
                                  onPointerMove={moveRowDrag}
                                  onPointerUp={(event) => finishRowDrag(event)}
                                  onPointerCancel={() => finishRowDrag()}
                                >
                                  {position + 1}
                                </span>
                                {isNew ? (
                                  <div className="contract-table-new-cells">
                                    {Array.from({ length: model.columnCount }, (_, cellIndex) => {
                                      const calculatedSequence =
                                        model.columnRoles.sequence === cellIndex;
                                      const calculatedTotal =
                                        model.columnRoles.total === cellIndex &&
                                        model.columnRoles.quantity !== null &&
                                        model.columnRoles.unitPrice !== null;
                                      const cellImages =
                                        source.images?.[String(cellIndex)] || [];
                                      const uploadKey = `${model.index}:${source.id}:${cellIndex}`;
                                      const uploadingThis =
                                        inlineImageUploadingKey === uploadKey;
                                      const imageUploadDisabled =
                                        calculatedSequence ||
                                        calculatedTotal ||
                                        cellImages.length >=
                                          MAX_INLINE_IMAGES_PER_CELL ||
                                        (inlineImageUploadingKey !== null &&
                                          !uploadingThis);
                                      const imageContractRef =
                                        attachmentContractId || contractId;
                                      return (
                                        <div
                                          className="contract-table-cell-editor"
                                          key={cellIndex}
                                        >
                                          <Input
                                            size="small"
                                            value={source.cells[cellIndex] || ""}
                                            placeholder={
                                              calculatedSequence
                                                ? "自动生成"
                                                : calculatedTotal
                                                  ? "自动计算"
                                                  : model.columnLabels[cellIndex]
                                            }
                                            aria-label={`${model.columnLabels[cellIndex]}，第 ${position + 1} 行`}
                                            maxLength={500}
                                            readOnly={calculatedSequence || calculatedTotal}
                                            suffix={
                                              <Button
                                                type="text"
                                                size="small"
                                                className="contract-table-cell-image-btn"
                                                icon={<PictureOutlined />}
                                                loading={uploadingThis}
                                                disabled={imageUploadDisabled}
                                                title={
                                                  calculatedSequence || calculatedTotal
                                                    ? "自动计算列无需上传图片"
                                                    : cellImages.length >=
                                                        MAX_INLINE_IMAGES_PER_CELL
                                                      ? `每个单元格最多 ${MAX_INLINE_IMAGES_PER_CELL} 张图片`
                                                      : "上传产品图片（JPG/PNG/WebP，不超过 10MB）"
                                                }
                                                aria-label={`为${model.columnLabels[cellIndex]}上传图片`}
                                                onClick={() =>
                                                  openInlineImagePicker(
                                                    model,
                                                    position,
                                                    cellIndex,
                                                  )
                                                }
                                              />
                                            }
                                            onChange={(event) =>
                                              updateTableRowCell(
                                                model,
                                                position,
                                                cellIndex,
                                                event.target.value,
                                              )
                                            }
                                          />
                                          {cellImages.length > 0 && (
                                            <div className="contract-table-cell-images">
                                              {cellImages.map((image) => (
                                                <div
                                                  className="contract-table-cell-thumb"
                                                  key={image.id}
                                                >
                                                  <img
                                                    src={
                                                      contractInlineImageUrl(
                                                        imageContractRef,
                                                        image.id,
                                                      ) || undefined
                                                    }
                                                    alt={image.name}
                                                    width={image.width || undefined}
                                                    height={image.height || undefined}
                                                    loading="lazy"
                                                  />
                                                  <button
                                                    type="button"
                                                    className="contract-table-cell-thumb-remove"
                                                    title={`移除图片 ${image.name}`}
                                                    aria-label={`移除图片 ${image.name}`}
                                                    onClick={() =>
                                                      removeInlineImageFromRow(
                                                        model,
                                                        position,
                                                        cellIndex,
                                                        image.id,
                                                      )
                                                    }
                                                  >
                                                    <DeleteOutlined />
                                                  </button>
                                                </div>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <span className="contract-table-row-label">
                                    {model.rowLabels[source as number] || "空白行"}
                                  </span>
                                )}
                                {isNew ? (
                                  <Button
                                    type="text"
                                    danger
                                    size="small"
                                    icon={<DeleteOutlined />}
                                    disabled={rows.length <= 1}
                                    onClick={() => removeTableRow(model, position)}
                                  >
                                    删除
                                  </Button>
                                ) : (
                                  <span className="contract-table-row-locked">模板行</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            <div className="form-divider">
              <span>合同附件</span>
              <small>Excel、Word、PDF、图片</small>
            </div>
            <ContractAttachments
              contractId={attachmentContractId}
              editable
              onEnsureContract={
                onEnsureAttachmentContract ? ensureAttachmentContract : undefined
              }
            />

            <div className="composer-actions">
              <div className="composer-actions-note">
                <CheckCircleFilled />
                <span>内容自动保留在当前页面，提交前可随时预览</span>
              </div>
              <div className="composer-actions-buttons">
                {backAction}
                <Button
                  size="large"
                  icon={<SaveOutlined />}
                  loading={busy === "draft"}
                  disabled={busy === "submit"}
                  onClick={saveDraft}
                >
                  保存草稿
                </Button>
                <Button
                  type="primary"
                  size="large"
                  icon={<SendOutlined />}
                  loading={busy === "submit"}
                  disabled={busy === "draft"}
                  onClick={submitForReview}
                >
                  提交法务审核
                </Button>
              </div>
            </div>
          </div>
        </div>

        <aside className="preview-column">
          <div className="preview-toolbar">
            <div>
              <span className="panel-eyebrow">LIVE PREVIEW</span>
              <h3>合同预览</h3>
            </div>
            <Tag color={previewField ? "gold" : "blue"} bordered={false}>
              {previewField ? `定位：${previewField.label}` : "实时生成"}
            </Tag>
          </div>
          <div className="preview-note">
            <EditOutlined />
            正在填写的空白项会在右侧自动定位并高亮；表格正文行也可在左侧增删。
          </div>
          <div className="paper-scroll">
            <ContractPaper
              title={title.trim() || "未命名合同"}
              content={template.content}
              values={effectiveValues}
              fields={activeFields}
              tableAdjustments={tableAdjustments}
              contractNo={contractNo}
              imageContractId={attachmentContractId || contractId}
              hideContractNumber={hideContractNumber}
              templateName={`${template.name} · ${template.version}`}
              activeFieldKey={previewFieldKey || undefined}
              compact
            />
          </div>
        </aside>
      </div>

      <Modal
        open={approverModalOpen}
        title="选择审批人"
        width={560}
        okText="确认提交"
        cancelText="取消"
        confirmLoading={busy === "submit"}
        onOk={() => void confirmApproverSelection()}
        onCancel={() => {
          if (busy === "submit") return;
          setApproverModalOpen(false);
        }}
      >
        <Alert
          type="info"
          showIcon
          message="该审批流程有节点需要提交人自选审批人"
          description="请按节点要求选择人员，提交后将按你选择的审批人流转。"
        />
        <div className="contract-approver-selection-list">
          {approverRequirements.map((requirement) => {
            const selected =
              approverSelections[requirement.node_key] || [];
            const options = requirement.candidates.map((candidate) => ({
              value: candidate.id,
              label: `${candidate.display_name}${
                candidate.job_title ? ` · ${candidate.job_title}` : ""
              }${candidate.department ? ` · ${candidate.department}` : ""}`,
            }));
            return (
              <div
                className="contract-approver-selection-item"
                key={requirement.node_key}
              >
                <div>
                  <strong>{requirement.node_name}</strong>
                  <span>
                    {requirement.mode === "single"
                      ? "单选 1 人"
                      : `多选，最多 ${requirement.max_count} 人`}
                  </span>
                </div>
                {requirement.mode === "single" ? (
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={selected[0]}
                    options={options}
                    placeholder="请选择审批人"
                    onChange={(value: number) =>
                      setApproverSelections((current) => ({
                        ...current,
                        [requirement.node_key]: [value],
                      }))
                    }
                  />
                ) : (
                  <Select
                    mode="multiple"
                    showSearch
                    optionFilterProp="label"
                    value={selected}
                    options={options}
                    placeholder="请选择审批人"
                    onChange={(value: number[]) => {
                      if (value.length > requirement.max_count) {
                        message.warning(
                          `「${requirement.node_name}」最多选择 ${requirement.max_count} 人`,
                        );
                        return;
                      }
                      setApproverSelections((current) => ({
                        ...current,
                        [requirement.node_key]: value,
                      }));
                    }}
                  />
                )}
                {!requirement.candidates.length && (
                  <div className="contract-approver-selection-empty">
                    当前选择范围内没有可用人员，请联系流程管理员调整范围。
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Modal>
    </div>
  );
}

function FieldControl({
  field,
  index,
  value,
  error,
  parties,
  partyLoading,
  partyError,
  warehouses,
  warehouseLoading,
  warehouseError,
  autoKind,
  active,
  onActivate,
  onChange,
}: {
  field: TemplateField;
  index: number;
  value: string;
  error: boolean;
  parties: PartyInfo[];
  partyLoading: boolean;
  partyError: boolean;
  warehouses: WarehouseInfo[];
  warehouseLoading: boolean;
  warehouseError: boolean;
  autoKind: AutoAmountFieldKind | null;
  active: boolean;
  onActivate: () => void;
  onChange: (value: string) => void;
}) {
  const autoRole = resolveAutoFill(field);
  const partyRole = autoRole && isPartyAutoFillRole(autoRole) ? autoRole : "";
  const partyNameRole = !!partyRole && isPartyNameRole(partyRole);
  const warehouseNameRole = autoRole === "warehouse_short_name";
  const warehouseAddressRole = autoRole === "warehouse_address";
  const expectedPartyType =
    partyRole && roleSide(partyRole as PartyAutoFillRole) === "party_a"
      ? "甲方"
      : partyRole
        ? "乙方"
        : "";
  const partyOptions = expectedPartyType
    ? parties.filter((party) => (party.party_type || "甲方") === expectedPartyType)
    : parties;
  const warehouseLookup = value.trim();
  const selectedWarehouse = warehouseNameRole
    ? warehouses.find(
        (warehouse) =>
          warehouse.warehouse_short_name === warehouseLookup ||
          warehouse.warehouse_address === warehouseLookup,
      )
    : undefined;
  const warehouseSelectValue = selectedWarehouse?.warehouse_short_name;
  const dateValue = field.type === "date" ? normalizeDateValue(value) : "";
  const valueError = fieldValueProblem(field, value);
  const canUsePartySelect =
    partyNameRole && !partyError && (partyLoading || partyOptions.length > 0);
  const warehouseDirectoryAvailable =
    !warehouseError && (warehouseLoading || warehouses.length > 0);
  const canUseWarehouseSelect = warehouseNameRole && warehouseDirectoryAvailable;
  const commonProps = {
    status: error ? ("error" as const) : undefined,
    placeholder: field.placeholder || `请输入${field.label}`,
    value,
    readOnly: !!autoKind,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.target.value),
  };

  return (
    <div
      className={`composer-field ${error ? "has-error" : ""} ${active ? "is-preview-active" : ""}`}
      id={`field-${field.key}`}
      onFocusCapture={onActivate}
    >
      <label htmlFor={`input-${field.key}`}>
        <span className="field-index">{String(index + 1).padStart(2, "0")}</span>
        {field.label}
        {field.required ? <em>*</em> : <small>选填</small>}
        <span className="field-type-chip">
          {autoKind
            ? autoKind === "total"
              ? "自动合计"
              : autoKind === "prepayment" || autoKind === "final"
                ? "自动计算"
                : "自动生成"
            : warehouseNameRole
              ? "仓库下拉"
              : warehouseAddressRole
                ? "仓库带出"
                : partyNameRole
                  ? "主体库下拉"
                  : partyRole
                    ? "主体库带出"
                    : fieldTypeLabel(field.type)}
        </span>
      </label>
      {warehouseNameRole ? (
        canUseWarehouseSelect ? (
          <Select
            id={`input-${field.key}`}
            size="large"
            value={warehouseSelectValue}
            placeholder={field.placeholder || `请选择${field.label}`}
            options={warehouses.map((warehouse) => ({
              label: warehouse.warehouse_short_name,
              value: warehouse.warehouse_short_name,
            }))}
            loading={warehouseLoading}
            onChange={onChange}
            status={error ? "error" : undefined}
            showSearch
            optionFilterProp="label"
          />
        ) : (
          <Input
            id={`input-${field.key}`}
            size="large"
            maxLength={200}
            {...commonProps}
            placeholder={
              warehouseLoading
                ? "正在加载仓库信息…"
                : warehouseError
                  ? "仓库信息库暂不可用，可手动填写仓库简称"
                  : "仓库暂无数据，请手动输入仓库简称"
            }
          />
        )
      ) : partyNameRole ? (
        canUsePartySelect ? (
          <Select
            id={`input-${field.key}`}
            size="large"
            value={value || undefined}
            placeholder={field.placeholder || `请选择${field.label}`}
            options={partyOptions.map((party) => ({ label: party.entity_name, value: party.entity_name }))}
            loading={partyLoading}
            onChange={onChange}
            status={error ? "error" : undefined}
            showSearch
            optionFilterProp="label"
          />
        ) : (
          <Input
            id={`input-${field.key}`}
            size="large"
            maxLength={500}
            {...commonProps}
            placeholder={
              partyLoading
                ? "正在加载主体信息…"
                : partyError
                  ? "主体信息库暂不可用，可手动填写主体名称"
                  : `${expectedPartyType || "主体"}库暂无数据，请手动输入主体名称`
            }
          />
        )
      ) : warehouseAddressRole ? (
        <Input
          id={`input-${field.key}`}
          size="large"
          maxLength={500}
          {...commonProps}
          readOnly={warehouseDirectoryAvailable}
          placeholder={
            warehouseLoading
              ? "正在加载仓库信息…"
              : warehouseError
                ? "仓库信息库暂不可用，可手动填写仓库地址"
                : "请先选择仓库简称"
          }
        />
      ) : partyRole ? (
        <Input id={`input-${field.key}`} size="large" maxLength={500} {...commonProps} />
      ) : field.type === "textarea" ? (
        <Input.TextArea
          id={`input-${field.key}`}
          autoSize={{ minRows: 3, maxRows: 8 }}
          maxLength={4000}
          showCount
          {...commonProps}
        />
      ) : field.type === "select" ? (
        <Select
          id={`input-${field.key}`}
          size="large"
          value={value || undefined}
          placeholder={field.placeholder || `请选择${field.label}`}
          options={field.options.map((option) => ({ label: option, value: option, title: option }))}
          onChange={onChange}
          status={error ? "error" : undefined}
          popupMatchSelectWidth={false}
          classNames={{ popup: { root: "contract-option-dropdown" } }}
          showSearch
          optionFilterProp="label"
        />
      ) : field.type === "multi_select" ? (
        <Select
          id={`input-${field.key}`}
          mode="multiple"
          size="large"
          value={parseMultiSelectValue(value)}
          placeholder={field.placeholder || `请选择${field.label}`}
          options={field.options.map((option) => ({ label: option, value: option, title: option }))}
          onChange={(values: string[]) => onChange(serializeMultiSelectValue(values))}
          status={error ? "error" : undefined}
          popupMatchSelectWidth={false}
          classNames={{ popup: { root: "contract-option-dropdown" } }}
          showSearch
          optionFilterProp="label"
          allowClear
          maxTagCount="responsive"
        />
      ) : field.type === "date" ? (
        <DatePicker
          id={`input-${field.key}`}
          size="large"
          className="date-control"
          style={{ width: "100%" }}
          value={dateValue ? dayjs(dateValue) : null}
          format="YYYY年MM月DD日"
          inputReadOnly
          placeholder={field.placeholder || `请选择${field.label}`}
          onChange={(date) => onChange(date ? date.format("YYYY-MM-DD") : "")}
          status={error ? "error" : undefined}
          allowClear
        />
      ) : field.type === "currency" ? (
        <Input
          id={`input-${field.key}`}
          size="large"
          prefix="¥"
          suffix="CNY"
          inputMode="decimal"
          autoComplete="off"
          {...commonProps}
          placeholder={field.placeholder || `请输入${field.label}（仅限数字）`}
        />
      ) : field.type === "number" ? (
        <Input
          id={`input-${field.key}`}
          size="large"
          inputMode="decimal"
          autoComplete="off"
          {...commonProps}
          placeholder={field.placeholder || `请输入${field.label}（仅限数字）`}
        />
      ) : (
        <Input id={`input-${field.key}`} size="large" maxLength={500} {...commonProps} />
      )}
      {warehouseNameRole && selectedWarehouse && (
        <div className="party-source-card">
          <div className="party-source-card-head">
            <CheckCircleFilled /> 已选择仓库，正文将填充完整地址
          </div>
          <div className="party-source-grid">
            <div>
              <span>仓库简称</span>
              <strong>{selectedWarehouse.warehouse_short_name}</strong>
            </div>
            <div>
              <span>仓库地址</span>
              <strong>{selectedWarehouse.warehouse_address || "—"}</strong>
            </div>
          </div>
        </div>
      )}
      {autoKind ? (
        <div className="field-help auto-field-help">
          {autoKind === "total"
            ? "由表格「总额（元）」列中所有行自动求和，无需手动填写。"
            : "根据对应小写金额自动生成人民币大写，无需手动填写。"}
        </div>
      ) : warehouseAddressRole ? (
        <div className="field-help">
          {warehouseError
            ? "仓库信息库暂不可用，请手动填写仓库地址。"
            : "选择仓库简称后自动带出仓库地址，无需手动填写。"}
        </div>
      ) : field.hint ? (
        <div className={`field-help ${error ? "error-help" : ""}`}>
          {error ? valueError || "该项为必填内容，请完成填写。" : field.hint}
        </div>
      ) : null}
      {error && !autoKind && !field.hint && (
        <div className="field-help error-help">
          {valueError || "该项为必填内容，请完成填写。"}
        </div>
      )}
    </div>
  );
}
