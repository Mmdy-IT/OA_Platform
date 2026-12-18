from __future__ import annotations

from io import BytesIO

from lxml import html as lxml_html
from PIL import Image, ImageDraw

from backend.inline_images import process_image
from backend.tables import apply_table_adjustments


TABLE_CONTENT = """
<p>产品采购清单</p>
<table>
  <thead><tr><th>产品名称</th><th>数量</th></tr></thead>
  <tbody>
    <tr><td>标准产品</td><td>1</td></tr>
  </tbody>
</table>
"""


def _image_bytes(
    size: tuple[int, int] = (1200, 800),
    image_format: str = "PNG",
) -> bytes:
    image = Image.new("RGB", size, (238, 236, 228))
    draw = ImageDraw.Draw(image)
    draw.rectangle((80, 80, 520, 460), fill=(92, 105, 72))
    draw.ellipse((600, 180, 980, 560), fill=(177, 188, 176))
    draw.text((100, 560), "MMDY PRODUCT", fill=(38, 48, 37))
    output = BytesIO()
    image.save(output, format=image_format)
    return output.getvalue()


def _create_template_and_contract(client, login_as) -> tuple[int, int]:
    login_as(client, "legal", "Legal@123")
    template_response = client.post(
        "/api/templates",
        json={
            "name": "表格图片测试模板",
            "category": "测试类",
            "description": "验证合同表格单元格图片",
            "instructions": "可通过新增行上传产品图片。",
            "content": TABLE_CONTENT,
            "fields": [],
        },
    )
    assert template_response.status_code == 201, template_response.text
    template_id = int(template_response.json()["id"])

    login_as(client, "business", "Business@123")
    contract_response = client.post(
        "/api/contracts",
        json={
            "template_id": template_id,
            "title": "表格图片测试合同",
            "field_values": {},
            "table_adjustments": {},
        },
    )
    assert contract_response.status_code == 201, contract_response.text
    return template_id, int(contract_response.json()["id"])


def test_process_image_converts_to_webp_and_limits_long_side():
    source = _image_bytes((2400, 1200), "JPEG")
    converted, width, height = process_image(source)

    assert converted[:4] == b"RIFF"
    assert converted[8:12] == b"WEBP"
    assert (width, height) == (1600, 800)
    with Image.open(BytesIO(converted)) as image:
        assert image.format == "WEBP"
        assert image.size == (1600, 800)
        assert image.mode == "RGB"
    assert len(converted) < len(source)


def test_inline_image_upload_preview_pdf_and_permissions(
    client, login_as, tmp_path
):
    _, contract_id = _create_template_and_contract(client, login_as)
    upload = client.post(
        f"/api/contracts/{contract_id}/inline-images",
        files={"file": ("产品图片.png", _image_bytes((1200, 800)), "image/png")},
    )
    assert upload.status_code == 201, upload.text
    image_meta = upload.json()["item"]
    image_id = image_meta["id"]
    assert len(image_id) == 32
    assert image_meta["name"] == "产品图片.png"
    assert image_meta["width"] == 1200
    assert image_meta["height"] == 800
    assert image_meta["size"] > 0
    stored_path = tmp_path / "contract-inline-images" / str(contract_id) / f"{image_id}.webp"
    assert stored_path.is_file()
    assert stored_path.read_bytes()[8:12] == b"WEBP"

    preview = client.get(
        f"/api/contracts/{contract_id}/inline-images/{image_id}.webp"
    )
    assert preview.status_code == 200
    assert preview.headers["content-type"] == "image/webp"
    assert preview.content == stored_path.read_bytes()

    adjustments = {
        "0": [
            0,
            {
                "id": "row-with-image",
                "cells": ["产品图片", "1"],
                "images": {"0": [image_meta]},
            },
        ]
    }
    updated = client.put(
        f"/api/contracts/{contract_id}",
        json={
            "title": "表格图片测试合同",
            "field_values": {},
            "table_adjustments": adjustments,
        },
    )
    assert updated.status_code == 200, updated.text
    saved_row = updated.json()["table_adjustments"]["0"][1]
    assert saved_row["images"]["0"][0]["id"] == image_id

    adjusted_html = apply_table_adjustments(
        TABLE_CONTENT,
        updated.json()["table_adjustments"],
    )
    document = lxml_html.fragment_fromstring(adjusted_html, create_parent="div")
    image_nodes = document.xpath(f'.//img[@data-inline-image-id="{image_id}"]')
    assert len(image_nodes) == 1

    submitted = client.post(f"/api/contracts/{contract_id}/submit")
    assert submitted.status_code == 200, submitted.text
    login_as(client, "legal", "Legal@123")
    approved = client.post(
        f"/api/contracts/{contract_id}/review",
        json={"decision": "approve", "comment": "表格图片无误。"},
    )
    assert approved.status_code == 200, approved.text
    pdf = client.get(f"/api/contracts/{contract_id}/pdf")
    assert pdf.status_code == 200
    assert pdf.content.startswith(b"%PDF")
    assert b"/Subtype /Image" in pdf.content

    assert client.post("/api/auth/logout").status_code == 200
    unauthenticated = client.get(
        f"/api/contracts/{contract_id}/inline-images/{image_id}.webp"
    )
    assert unauthenticated.status_code == 401


def test_removed_inline_image_is_pruned_after_save(client, login_as, tmp_path):
    _, contract_id = _create_template_and_contract(client, login_as)
    upload = client.post(
        f"/api/contracts/{contract_id}/inline-images",
        files={"file": ("产品.png", _image_bytes((800, 600)), "image/png")},
    )
    assert upload.status_code == 201, upload.text
    image_meta = upload.json()["item"]
    image_id = image_meta["id"]
    stored_path = tmp_path / "contract-inline-images" / str(contract_id) / f"{image_id}.webp"

    with_image = {
        "0": [
            0,
            {
                "id": "row-with-image",
                "cells": ["产品", "1"],
                "images": {"0": [image_meta]},
            },
        ]
    }
    saved = client.put(
        f"/api/contracts/{contract_id}",
        json={
            "title": "表格图片测试合同",
            "field_values": {},
            "table_adjustments": with_image,
        },
    )
    assert saved.status_code == 200, saved.text
    assert stored_path.is_file()

    without_image = {
        "0": [
            0,
            {"id": "row-with-image", "cells": ["产品", "1"]},
        ]
    }
    removed = client.put(
        f"/api/contracts/{contract_id}",
        json={
            "title": "表格图片测试合同",
            "field_values": {},
            "table_adjustments": without_image,
        },
    )
    assert removed.status_code == 200, removed.text
    assert not stored_path.exists()


def test_inline_image_upload_validates_format_and_content(client, login_as):
    _, contract_id = _create_template_and_contract(client, login_as)
    wrong_extension = client.post(
        f"/api/contracts/{contract_id}/inline-images",
        files={"file": ("notes.txt", b"not an image", "text/plain")},
    )
    assert wrong_extension.status_code == 422

    invalid_content = client.post(
        f"/api/contracts/{contract_id}/inline-images",
        files={"file": ("broken.png", b"not an image", "image/png")},
    )
    assert invalid_content.status_code == 422

    gif_buffer = BytesIO()
    Image.new("RGB", (16, 16), (255, 255, 255)).save(gif_buffer, format="GIF")
    disguised_gif = client.post(
        f"/api/contracts/{contract_id}/inline-images",
        files={"file": ("renamed.png", gif_buffer.getvalue(), "image/png")},
    )
    assert disguised_gif.status_code == 422


def test_inline_image_schema_limits_cells_and_total():
    import pytest
    from pydantic import ValidationError

    from backend.schemas import NewTableRow
    from backend.inline_images import MAX_INLINE_IMAGES_PER_CELL

    image = {
        "id": "a" * 32,
        "name": "产品.png",
        "size": 100,
        "width": 100,
        "height": 100,
    }
    with pytest.raises(ValidationError):
        NewTableRow(
            id="row",
            cells=[""],
            images={"0": [image] * (MAX_INLINE_IMAGES_PER_CELL + 1)},
        )
