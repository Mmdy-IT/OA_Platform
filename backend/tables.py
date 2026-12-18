from __future__ import annotations

from copy import deepcopy

from lxml import etree, html

from .inline_images import (
    INLINE_IMAGE_ID_RE,
    MAX_INLINE_IMAGES_PER_CELL,
)

MAX_TABLES = 40
MAX_BODY_ROWS = 200


def _parse_fragment(content: str):
    try:
        return html.fragment_fromstring(content, create_parent="div")
    except (etree.ParserError, ValueError):
        return None


def _serialize_fragment(root) -> str:
    parts: list[str] = []
    if root.text:
        parts.append(root.text)
    for child in root:
        parts.append(html.tostring(child, encoding="unicode", method="html"))
    return "".join(parts)


def _direct_rows(table) -> list:
    return table.xpath("./thead/tr | ./tbody/tr | ./tfoot/tr | ./tr")


def _is_header_row(row) -> bool:
    parent = row.getparent()
    if parent is not None and str(parent.tag).lower() == "thead":
        return True
    cells = row.xpath("./td | ./th")
    return bool(cells) and all(str(cell.tag).lower() == "th" for cell in cells)


def _table_models(root) -> list[dict]:
    models: list[dict] = []
    for index, table in enumerate(root.xpath(".//table")):
        rows = _direct_rows(table)
        header_count = 0
        while header_count < len(rows) and _is_header_row(rows[header_count]):
            header_count += 1
        body_rows = rows[header_count:]
        header_rows = rows[:header_count]
        column_count = max(
            [len(row.xpath("./td | ./th")) for row in body_rows]
            + [len(row.xpath("./td | ./th")) for row in header_rows]
            + [1]
        )
        models.append(
            {
                "index": index,
                "table": table,
                "header_count": header_count,
                "body_rows": body_rows,
                "column_count": column_count,
            }
        )
    return models


def _row_dict(item) -> dict | None:
    if hasattr(item, "model_dump"):
        item = item.model_dump()
    return item if isinstance(item, dict) else None


def _normalize_row_images(
    raw_images,
    column_count: int,
) -> dict[str, list[dict]]:
    if not isinstance(raw_images, dict):
        return {}
    normalized: dict[str, list[dict]] = {}
    for raw_column, raw_items in list(raw_images.items())[:column_count]:
        try:
            column = int(str(raw_column).strip())
        except (TypeError, ValueError):
            continue
        if column < 0 or column >= column_count or not isinstance(raw_items, list):
            continue
        items: list[dict] = []
        for raw_item in raw_items[:MAX_INLINE_IMAGES_PER_CELL]:
            if not isinstance(raw_item, dict):
                continue
            image_id = str(raw_item.get("id") or "").strip().lower()
            if not INLINE_IMAGE_ID_RE.fullmatch(image_id):
                continue
            try:
                size = max(0, int(raw_item.get("size") or 0))
            except (TypeError, ValueError):
                size = 0
            try:
                width = max(0, int(raw_item.get("width") or 0))
            except (TypeError, ValueError):
                width = 0
            try:
                height = max(0, int(raw_item.get("height") or 0))
            except (TypeError, ValueError):
                height = 0
            name = str(raw_item.get("name") or "图片").strip()[:255] or "图片"
            items.append(
                {
                    "id": image_id,
                    "name": name,
                    "size": size,
                    "width": width,
                    "height": height,
                }
            )
        if items:
            normalized[str(column)] = items
    return normalized


def _new_row(item: dict, table_index: int, position: int, column_count: int, seen_ids: set[str]) -> dict:
    cells = item.get("cells") if isinstance(item.get("cells"), list) else []
    normalized_cells = [str(value or "")[:2000] for value in cells[:column_count]]
    normalized_cells.extend([""] * (column_count - len(normalized_cells)))
    row_id = str(item.get("id") or "").strip()[:80] or f"table-{table_index}-row-{position}"
    while row_id in seen_ids:
        row_id = f"{row_id[:72]}-{position}-{len(seen_ids)}"
    seen_ids.add(row_id)
    normalized: dict = {"id": row_id, "cells": normalized_cells}
    images = _normalize_row_images(item.get("images"), column_count)
    if images:
        normalized["images"] = images
    return normalized


def _normalize_rows(
    rows,
    body_count: int,
    column_count: int,
    table_index: int,
) -> list[int | dict]:
    chosen: list[int | dict] = []
    seen: set[int] = set()
    seen_ids: set[str] = set()
    for position, item in enumerate(list(rows)[:MAX_BODY_ROWS]):
        if item is None:
            chosen.append(_new_row({}, table_index, position, column_count, seen_ids))
            continue
        row = _row_dict(item)
        if row is not None:
            chosen.append(_new_row(row, table_index, position, column_count, seen_ids))
            continue
        if isinstance(item, bool) or not isinstance(item, int):
            continue
        if 0 <= item < body_count and item not in seen:
            chosen.append(item)
            seen.add(item)
    return chosen or [_new_row({}, table_index, 0, column_count, seen_ids)]


def normalize_table_adjustments(content: str, adjustments: dict | None) -> dict[str, list[int | dict]]:
    """Keep only row selections that refer to real body rows in this template."""
    if not adjustments or not isinstance(adjustments, dict):
        return {}
    root = _parse_fragment(content)
    if root is None:
        return {}
    models = _table_models(root)
    normalized: dict[str, list[int | dict]] = {}
    for raw_key, raw_rows in list(adjustments.items())[:MAX_TABLES]:
        key = str(raw_key).strip()
        if not key.isdigit() or not isinstance(raw_rows, list):
            continue
        index = int(key)
        if index < 0 or index >= len(models):
            continue
        body_count = len(models[index]["body_rows"])
        if not body_count:
            continue
        rows = _normalize_rows(
            raw_rows,
            body_count,
            int(models[index]["column_count"]),
            index,
        )
        if rows == list(range(body_count)):
            continue
        normalized[key] = rows
    return normalized


def apply_table_adjustments(content: str, adjustments: dict | None) -> str:
    """Rebuild contract table bodies from the template snapshot and saved row selections."""
    if not content or not adjustments:
        return content
    root = _parse_fragment(content)
    if root is None:
        return content
    models = _table_models(root)
    normalized = normalize_table_adjustments(content, adjustments)
    if not normalized:
        return content

    for raw_key, chosen in normalized.items():
        model = models[int(raw_key)]
        table = model["table"]
        if root not in table.iterancestors():
            continue
        source_rows = [deepcopy(row) for row in model["body_rows"]]
        for row in model["body_rows"]:
            parent = row.getparent()
            if parent is not None:
                parent.remove(row)

        targets = table.xpath("./tbody")
        if targets:
            target = targets[0]
        else:
            target = html.Element("tbody")
            head = table.find("thead")
            if head is not None:
                head.addnext(target)
            else:
                table.insert(0, target)

        for item in chosen:
            if isinstance(item, dict):
                row = html.Element("tr")
                cells = item.get("cells") if isinstance(item.get("cells"), list) else []
                images = _normalize_row_images(item.get("images"), model["column_count"])
                for column in range(max(1, model["column_count"])):
                    value = str(cells[column] if column < len(cells) else "")
                    cell = html.Element("td")
                    lines = value.splitlines() or [""]
                    cell.text = lines[0] or "\u00a0"
                    for line in lines[1:]:
                        br = html.Element("br")
                        br.tail = line or "\u00a0"
                        cell.append(br)
                    cell_images = images.get(str(column), [])
                    if cell_images:
                        wrapper = html.Element("div")
                        wrapper.set("class", "contract-cell-images")
                        for image in cell_images:
                            img = html.Element("img")
                            img.set("src", f"inline-image:{image['id']}")
                            img.set("data-inline-image-id", image["id"])
                            img.set("alt", image["name"])
                            wrapper.append(img)
                        cell.append(wrapper)
                    row.append(cell)
                target.append(row)
            else:
                target.append(source_rows[item])

    return _serialize_fragment(root)
