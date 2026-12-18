import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ContractTableAdjustments, TemplateField } from "../types";
import {
  CONTRACT_NUMBER_PLACEHOLDER,
  applyTableAdjustments,
  contractInlineImageUrl,
  escapeHtml,
  renderPlaceholderHtml,
  stripRichHeading,
} from "../richtext";
import { applyTableSummaryTotals, calculateSystemPaymentValues } from "../money";
import { paginateContractHtml } from "../pagination";

interface ContractPaperProps {
  title: string;
  content: string;
  values: Record<string, string>;
  fields?: TemplateField[];
  tableAdjustments?: ContractTableAdjustments;
  contractNo?: string;
  imageContractId?: number | string;
  hideContractNumber?: boolean;
  templateName?: string;
  highlight?: boolean;
  compact?: boolean;
  activeFieldKey?: string;
  footer?: ReactNode;
}

export function ContractPaper({
  title,
  content,
  values,
  fields = [],
  tableAdjustments,
  contractNo,
  imageContractId,
  hideContractNumber = false,
  templateName,
  highlight = true,
  compact = false,
  activeFieldKey,
  footer,
}: ContractPaperProps) {
  const paymentValues = useMemo(
    () => calculateSystemPaymentValues(content, tableAdjustments, fields, values),
    [content, tableAdjustments, fields, values],
  );
  const renderedValues = useMemo(
    () => ({
      ...values,
      ...paymentValues,
      [CONTRACT_NUMBER_PLACEHOLDER]: hideContractNumber
        ? "\u200b"
        : contractNo?.trim() || "系统自动生成",
    }),
    [values, paymentValues, contractNo, hideContractNumber],
  );
  const bodyHtml = useMemo(
    () =>
      renderPlaceholderHtml(
        applyTableSummaryTotals(
          applyTableAdjustments(
            stripRichHeading(content),
            tableAdjustments,
            imageContractId
              ? (imageId) => contractInlineImageUrl(imageContractId, imageId)
              : undefined,
          ),
        ),
        renderedValues,
        fields,
        highlight,
        activeFieldKey,
      ),
    [
      content,
      renderedValues,
      fields,
      highlight,
      tableAdjustments,
      activeFieldKey,
      imageContractId,
    ],
  );
  const firstHeaderHtml = useMemo(() => {
    return [
      '<div class="paper-topline"><span>MMDY · CONTRACT</span><span>内部合同文件</span></div>',
      `<h2 class="paper-title">${escapeHtml(title)}</h2>`,
    ].join("");
  }, [title]);
  const nextHeaderHtml = useMemo(
    () =>
      [
        '<div class="paper-continuation-head">',
        `<span>${escapeHtml(title)}（续）</span>`,
        `<span>${escapeHtml(hideContractNumber ? "" : contractNo || "MMDY · CONTRACT")}</span>`,
        "</div>",
      ].join(""),
    [contractNo, hideContractNumber, title],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const lastActiveFieldRef = useRef<string | undefined>(undefined);
  const [pageWidth, setPageWidth] = useState(780);
  const [pages, setPages] = useState<string[]>(() => [bodyHtml]);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const updateWidth = () => {
      const next = Math.max(320, Math.min(780, element.clientWidth || 780));
      setPageWidth((current) => (Math.abs(current - next) > 1 ? next : current));
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const next = paginateContractHtml(bodyHtml, {
      pageWidth,
      firstHeaderHtml,
      nextHeaderHtml,
      footerLeft: "本文件由绵绵聚道合同管理模块生成",
    });
    setPages(next.length ? next : [""]);
  }, [bodyHtml, firstHeaderHtml, nextHeaderHtml, pageWidth]);

  useEffect(() => {
    if (!activeFieldKey) {
      lastActiveFieldRef.current = undefined;
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const target = Array.from(
      container.querySelectorAll<HTMLElement>("[data-field-key]"),
    ).find((element) => element.dataset.fieldKey === activeFieldKey);
    if (!target) return;

    const scroller = container.closest<HTMLElement>(".paper-scroll");
    if (!scroller) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const targetRect = target.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const inView =
      targetRect.top >= scrollerRect.top + 12 &&
      targetRect.bottom <= scrollerRect.bottom - 12;
    const changed = lastActiveFieldRef.current !== activeFieldKey;
    lastActiveFieldRef.current = activeFieldKey;
    if (!changed && inView) return;

    const top =
      scroller.scrollTop +
      (targetRect.top - scrollerRect.top) -
      scroller.clientHeight / 2 +
      targetRect.height / 2;
    scroller.scrollTo({
      top: Math.max(0, top),
      behavior: changed ? "smooth" : "auto",
    });
  }, [activeFieldKey, pages]);

  return (
    <div
      ref={containerRef}
      className={`contract-paper-pages ${compact ? "contract-paper-pages-compact" : ""}`}
    >
      {pages.map((pageHtml, index) => (
        <div
          className={`contract-paper contract-paper-page ${compact ? "contract-paper-compact" : ""}`}
          key={index}
          data-page={index + 1}
        >
          <div
            className="paper-page-head"
            dangerouslySetInnerHTML={{
              __html: index === 0 ? firstHeaderHtml : nextHeaderHtml,
            }}
          />
          <div className="paper-page-body">
            <div
              className="paper-body paper-body-rich"
              dangerouslySetInnerHTML={{ __html: pageHtml }}
            />
          </div>
          <div className="paper-footer">
            <span>本文件由绵绵聚道合同管理模块生成</span>
            <span>第 {index + 1} 页 / 共 {pages.length} 页</span>
          </div>
          {index === pages.length - 1 ? footer : null}
        </div>
      ))}
    </div>
  );
}
