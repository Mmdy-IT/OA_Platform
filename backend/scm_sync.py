from __future__ import annotations

import json
import logging
import re
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

import httpx

from .amounts import sum_contract_table_total
from .config import get_scm_settings
from .pdf import build_contract_pdf


logger = logging.getLogger(__name__)

_DATE_RE = re.compile(
    r"(?P<year>\d{4})\s*(?:-|/|\.|年)\s*(?P<month>\d{1,2})\s*(?:-|/|\.|月)\s*(?P<day>\d{1,2})日?"
)
_AMOUNT_CLEAN_RE = re.compile(r"[\s\u00a0,，¥￥]")
_AMOUNT_RE = re.compile(r"^[+-]?\d+(?:\.\d+)?$")
_NUMBER_RE = re.compile(r"^\d+(?:\.\d+)?$")

_EXCLUDED_AMOUNT_HINTS = (
    "大写",
    "预付款",
    "尾款",
    "税率",
    "折扣",
    "单价",
    "数量",
)
_AMOUNT_PRIORITY = (
    "总金额",
    "总额",
    "总费用",
    "合同总金额",
    "合同金额",
    "合同总价",
    "价税合计",
    "总价",
    "采购金额",
    "服务费",
    "合计金额",
    "合计",
    "金额",
)
_SUPPLIER_NON_NAME_HINTS = (
    "信用代码",
    "社会信用",
    "地址",
    "联系",
    "电话",
    "手机",
    "账户",
    "账号",
    "户名",
    "开户",
    "行号",
    "税号",
    "税",
    "法定代表",
    "邮箱",
)
_PO_EXACT = {
    "pono",
    "po编号",
    "po号",
    "采购订单号",
    "采购订单编号",
    "关联po",
    "关联po编号",
    "金蝶订单号",
    "金蝶po号",
    "purchaseorderno",
    "order_no",
    "orderno",
}
_EFFECTIVE_DATE_HINTS = (
    "合同生效日期",
    "生效日期",
    "合同生效",
    "生效日",
    "服务开始日期",
    "开始日期",
    "起始日期",
    "合同开始日期",
    "合同开始",
    "服务开始",
    "起始日",
    "effective_date",
    "start_date",
    "begindate",
)
_EXPIRY_DATE_HINTS = (
    "合同到期日期",
    "到期日期",
    "合同到期",
    "到期日",
    "服务结束日期",
    "结束日期",
    "终止日期",
    "截止日期",
    "失效日期",
    "合同结束",
    "服务结束",
    "有效期至",
    "expiry_date",
    "expire_date",
    "end_date",
    "截止日",
)


class ScmSyncError(RuntimeError):
    """Raised when an approved OA contract cannot be published to SCM."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "scm_sync_failed",
        retryable: bool = False,
        http_status: int | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.retryable = retryable
        self.http_status = http_status


def _normalize_label(value: Any) -> str:
    text = re.sub(r"[\s\u00a0]+", "", str(value or ""))
    return text.replace("（", "(").replace("）", ")").lower()


def _base_label(value: str) -> str:
    return re.sub(r"\((?:元|人民币|rmb)\)$", "", value)


def _field_entries(contract: dict[str, Any]) -> list[dict[str, Any]]:
    fields = contract.get("fields_schema") or []
    values = contract.get("field_values") or {}
    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    for field in fields:
        if not isinstance(field, dict):
            continue
        key = str(field.get("key") or "").strip()
        if not key:
            continue
        seen.add(key)
        raw = values.get(key, "")
        if isinstance(raw, (list, tuple)):
            raw = "、".join(str(item) for item in raw)
        value = str(raw or "").strip()
        label = str(field.get("label") or key).strip()
        entries.append(
            {
                "key": key,
                "key_norm": _normalize_label(key),
                "label": label,
                "label_norm": _normalize_label(label),
                "type": str(field.get("type") or "").strip().lower(),
                "auto_fill": str(field.get("auto_fill") or "").strip(),
                "value": value,
            }
        )
    for key, raw in values.items():
        key_text = str(key).strip()
        if not key_text or key_text in seen or key_text == "合同编号":
            continue
        if isinstance(raw, (list, tuple)):
            raw = "、".join(str(item) for item in raw)
        value = str(raw or "").strip()
        if not value:
            continue
        entries.append(
            {
                "key": key_text,
                "key_norm": _normalize_label(key_text),
                "label": key_text,
                "label_norm": _normalize_label(key_text),
                "type": "",
                "auto_fill": "",
                "value": value,
            }
        )
    return entries


def _extract_supplier_name(entries: list[dict[str, Any]]) -> str:
    for auto_fill in ("party_b_name", "supplier_name"):
        for entry in entries:
            if entry["auto_fill"] == auto_fill and entry["value"]:
                return entry["value"]
    exact = {
        "乙方主体",
        "乙方名称",
        "乙方",
        "供应商名称",
        "供应商",
        "供方名称",
        "供方",
        "party_b",
        "party_b_name",
        "supplier_name",
        "supplier",
    }
    for entry in entries:
        if not entry["value"]:
            continue
        if (
            entry["key_norm"] in exact
            or _base_label(entry["label_norm"]) in exact
        ):
            return entry["value"]
    for entry in entries:
        if not entry["value"]:
            continue
        combined = f"{entry['label_norm']}{entry['key_norm']}"
        if not any(
            hint in combined
            for hint in ("乙方", "供应商", "供方", "party_b", "supplier")
        ):
            continue
        if any(hint in combined for hint in _SUPPLIER_NON_NAME_HINTS):
            continue
        if _NUMBER_RE.fullmatch(entry["value"]):
            continue
        return entry["value"]
    return ""


def _extract_po_no(entries: list[dict[str, Any]]) -> str | None:
    for entry in entries:
        if not entry["value"]:
            continue
        key_candidates = {entry["key_norm"], _base_label(entry["label_norm"])}
        if key_candidates & _PO_EXACT:
            return entry["value"][:64]
    for entry in entries:
        if not entry["value"]:
            continue
        combined = f"{entry['label_norm']}{entry['key_norm']}"
        if (
            "采购订单" in combined
            and ("号" in combined or "编号" in combined)
        ) or "关联po" in combined or "订单编号" in combined:
            return entry["value"][:64]
    return None


def _parse_amount(value: str) -> Decimal | None:
    cleaned = _AMOUNT_CLEAN_RE.sub("", value or "")
    cleaned = re.sub(r"元$", "", cleaned)
    if not _AMOUNT_RE.fullmatch(cleaned):
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _amount_text(value: Decimal) -> str:
    if value < 0:
        value = Decimal("0")
    return f"{value:.2f}"


def _extract_amount(
    contract: dict[str, Any],
    entries: list[dict[str, Any]],
) -> str:
    candidates: list[tuple[dict[str, Any], Decimal, str]] = []
    for entry in entries:
        if not entry["value"]:
            continue
        combined = f"{entry['label_norm']}{entry['key_norm']}"
        if any(hint in combined for hint in _EXCLUDED_AMOUNT_HINTS):
            continue
        parsed = _parse_amount(entry["value"])
        if parsed is None:
            continue
        candidates.append((entry, parsed, _base_label(entry["label_norm"])))
    if candidates:
        for priority in _AMOUNT_PRIORITY:
            for entry, parsed, label in candidates:
                if label == priority or entry["key_norm"] == priority:
                    return _amount_text(parsed)
        for entry, parsed, _ in candidates:
            if entry["type"] in {"currency", "number"}:
                combined = f"{entry['label_norm']}{entry['key_norm']}"
                if any(
                    hint in combined
                    for hint in ("总", "合计", "合同金额", "价税合计", "服务费", "金额")
                ):
                    return _amount_text(parsed)
        for entry, parsed, _ in candidates:
            if entry["type"] == "currency":
                return _amount_text(parsed)
    try:
        table_total = sum_contract_table_total(
            str(contract.get("template_content") or ""),
            contract.get("table_adjustments") or {},
        )
    except Exception:
        table_total = None
    if table_total is not None:
        return _amount_text(table_total)
    return "0.00"


def _extract_dates(value: str) -> list[str]:
    result: list[str] = []
    for match in _DATE_RE.finditer(value or ""):
        try:
            parsed = date(
                int(match.group("year")),
                int(match.group("month")),
                int(match.group("day")),
            )
        except ValueError:
            continue
        result.append(parsed.isoformat())
    return result


def _extract_dates_from_entries(
    entries: list[dict[str, Any]],
) -> tuple[str | None, str | None]:
    dated_entries: list[tuple[dict[str, Any], list[str]]] = []
    for entry in entries:
        dates = _extract_dates(entry["value"])
        if dates:
            dated_entries.append((entry, dates))

    effective_date: str | None = None
    expiry_date: str | None = None
    for hint in _EXPIRY_DATE_HINTS:
        for entry, dates in dated_entries:
            combined = f"{entry['label_norm']}{entry['key_norm']}"
            if hint in combined:
                expiry_date = dates[-1]
                break
        if expiry_date:
            break
    for hint in _EFFECTIVE_DATE_HINTS:
        for entry, dates in dated_entries:
            combined = f"{entry['label_norm']}{entry['key_norm']}"
            if hint in combined:
                effective_date = dates[0]
                break
        if effective_date:
            break
    for entry, dates in dated_entries:
        if len(dates) < 2:
            continue
        combined = f"{entry['label_norm']}{entry['key_norm']}"
        if "有效期" in combined or "期限" in combined:
            effective_date = effective_date or dates[0]
            expiry_date = expiry_date or dates[-1]
            break
    return effective_date, expiry_date


def _parse_version_number(value: Any) -> int:
    match = re.search(r"(\d+)", str(value or ""))
    if not match:
        return 1
    try:
        return max(int(match.group(1)), 1)
    except ValueError:
        return 1


def _build_remark(contract: dict[str, Any]) -> str:
    parts: list[str] = []
    initiator = str(contract.get("creator_name") or "").strip()
    reviewer = str(contract.get("reviewer_name") or "").strip()
    template_name = str(contract.get("template_name") or "").strip()
    template_version = str(contract.get("template_version") or "").strip()
    category = str(contract.get("template_category") or "").strip()
    contract_code = str(contract.get("contract_code") or "").strip()
    comment = str(contract.get("review_comment") or "").strip()
    if initiator:
        parts.append(f"发起人：{initiator}")
    if reviewer:
        parts.append(f"法务审核：{reviewer}")
    if template_name:
        parts.append(
            f"模板：{template_name}"
            + (f" {template_version}" if template_version else "")
        )
    if category:
        parts.append(f"分类：{category}")
    if contract_code:
        parts.append(f"合同编码：{contract_code}")
    if comment:
        parts.append(f"审核意见：{comment}")
    parts.append(f"OA合同ID：{contract.get('id')}")
    approved_at = str(contract.get("reviewed_at") or "").strip()
    if approved_at:
        parts.append(f"审批通过时间：{approved_at}")
    return "；".join(parts)[:1000]


def extract_publish_payload(contract: dict[str, Any]) -> dict[str, Any]:
    entries = _field_entries(contract)
    effective_date, expiry_date = _extract_dates_from_entries(entries)
    contract_no = str(contract.get("contract_no") or "").strip()[:64]
    title = str(contract.get("title") or "").strip()[:200]
    return {
        "oa_contract_id": int(contract.get("id") or 0),
        "contract_no": contract_no,
        "title": title or contract_no,
        "supplier_name": _extract_supplier_name(entries)[:200],
        "po_no": _extract_po_no(entries),
        "amount": _extract_amount(contract, entries),
        "version_no": _parse_version_number(contract.get("template_version")),
        "effective_date": effective_date,
        "expiry_date": expiry_date,
        "approved_at": str(contract.get("reviewed_at") or "").strip() or None,
        "initiator_name": str(contract.get("creator_name") or "").strip()[:100]
        or None,
        "template_name": str(contract.get("template_name") or "").strip()[:200]
        or None,
        "contract_category": str(contract.get("template_category") or "").strip()[
            :80
        ]
        or None,
        "remark": _build_remark(contract),
    }


def is_enabled() -> bool:
    return bool(get_scm_settings().get("enabled"))


def get_settings() -> dict[str, Any]:
    return get_scm_settings()


def configuration_error(
    settings: dict[str, Any] | None = None,
) -> ScmSyncError | None:
    active = settings or get_scm_settings()
    if not active.get("enabled"):
        return ScmSyncError(
            "供应链同步未启用",
            code="disabled",
        )
    if not str(active.get("base_url") or "").strip():
        return ScmSyncError(
            "未配置供应链平台地址，请检查 config.ini 的 [scm] base_url",
            code="missing_base_url",
        )
    return None


def contract_eligible(
    contract: dict[str, Any],
) -> bool:
    if str(contract.get("status") or "") != "approved":
        return False
    if contract.get("bundle_id") and contract.get("template_category") == "通用类":
        return False
    return bool(contract.get("template_sync_scm"))


def _send_publish_request(
    settings: dict[str, Any],
    payload: dict[str, Any],
    pdf_bytes: bytes,
) -> dict[str, Any]:
    base_url = str(settings.get("base_url") or "").rstrip("/")
    if not base_url:
        raise ScmSyncError(
            "未配置供应链平台地址，请检查 config.ini 的 [scm] base_url",
            code="missing_base_url",
        )
    data = {
        key: str(value)
        for key, value in payload.items()
        if value is not None
    }
    headers: dict[str, str] = {}
    integration_key = str(settings.get("integration_key") or "").strip()
    if integration_key:
        headers["X-Integration-Key"] = integration_key
    url = f"{base_url}/api/integrations/contracts/publish"
    try:
        with httpx.Client(
            timeout=float(settings.get("timeout_seconds") or 15)
        ) as client:
            response = client.post(
                url,
                data=data,
                files={
                    "file": (
                        f"{payload.get('contract_no') or 'contract'}.pdf",
                        pdf_bytes,
                        "application/pdf",
                    )
                },
                headers=headers,
            )
    except httpx.HTTPError as exc:
        raise ScmSyncError(
            f"无法连接供应链平台：{exc}",
            code="connection_error",
            retryable=True,
        ) from exc

    try:
        body = response.json()
    except ValueError as exc:
        if response.is_success:
            return {}
        raise ScmSyncError(
            f"供应链平台返回异常（HTTP {response.status_code}）",
            code="invalid_response",
            retryable=response.status_code == 429 or response.status_code >= 500,
            http_status=response.status_code,
        ) from exc
    if response.status_code >= 400 or body.get("success") is False:
        detail = body.get("detail") or body.get("message") or (
            f"HTTP {response.status_code}"
        )
        if isinstance(detail, (dict, list)):
            detail = json.dumps(detail, ensure_ascii=False)
        if response.status_code in {401, 403}:
            code = "authentication_error"
        elif response.status_code == 404:
            code = "endpoint_not_found"
        elif response.status_code == 409:
            code = "data_conflict"
        elif response.status_code == 429:
            code = "rate_limited"
        elif response.status_code >= 500:
            code = "scm_server_error"
        elif response.status_code >= 400:
            code = "request_rejected"
        else:
            code = "scm_rejected"
        raise ScmSyncError(
            f"供应链平台同步失败：{detail}",
            code=code,
            retryable=response.status_code == 429 or response.status_code >= 500,
            http_status=response.status_code,
        )
    result = body.get("data")
    return result if isinstance(result, dict) else {}


def prepare_contract_publication(
    contract: dict[str, Any],
) -> tuple[dict[str, Any], bytes]:
    if not contract_eligible(contract):
        raise ScmSyncError(
            "当前合同模板未开启「同步SCM」",
            code="not_eligible",
        )
    payload = extract_publish_payload(contract)
    if not payload["contract_no"]:
        raise ScmSyncError(
            "合同编号为空，无法同步至供应链平台",
            code="missing_contract_no",
        )
    try:
        pdf_bytes = build_contract_pdf(contract)
    except Exception as exc:
        logger.exception("Failed to build OA contract PDF for contract %s", contract.get("id"))
        raise ScmSyncError(
            "合同 PDF 生成失败",
            code="pdf_failed",
        ) from exc
    return payload, pdf_bytes


def publish_prepared_contract(
    contract: dict[str, Any],
    payload: dict[str, Any],
    pdf_bytes: bytes,
) -> dict[str, Any]:
    settings = get_scm_settings()
    config_error = configuration_error(settings)
    if config_error is not None:
        raise config_error
    if not contract_eligible(contract):
        raise ScmSyncError(
            "当前合同模板未开启「同步SCM」",
            code="not_eligible",
        )
    result = _send_publish_request(settings, payload, pdf_bytes)
    logger.info(
        "Published OA contract %s (%s) to SCM",
        payload["oa_contract_id"],
        payload["contract_no"],
    )
    return result


def publish_contract(contract: dict[str, Any]) -> dict[str, Any]:
    payload, pdf_bytes = prepare_contract_publication(contract)
    return publish_prepared_contract(contract, payload, pdf_bytes)
