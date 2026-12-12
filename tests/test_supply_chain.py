from __future__ import annotations


def _supplier_payload() -> dict:
    return {
        "supplier_code": "SUP-SC-001",
        "supplier_name": "浙江青禾包装有限公司",
        "category": "包装材料",
        "level": "A",
        "status": "active",
        "contact_name": "王经理",
        "contact_phone": "13800000000",
        "qualification_expiry": "2027-12-31",
        "note": "年度框架供应商",
    }


def test_supply_chain_crud_and_overview(client, login_as):
    login_as(client, "admin", "Admin@123")

    supplier = client.post("/api/supplychain/suppliers", json=_supplier_payload())
    assert supplier.status_code == 201, supplier.text
    supplier_id = supplier.json()["id"]

    listed = client.get("/api/supplychain/suppliers")
    assert listed.status_code == 200, listed.text
    assert any(item["id"] == supplier_id for item in listed.json()["items"])

    updated_payload = {**_supplier_payload(), "level": "B", "status": "paused"}
    updated = client.put(
        f"/api/supplychain/suppliers/{supplier_id}", json=updated_payload
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["level"] == "B"

    delivery = client.post(
        "/api/supplychain/deliveries",
        json={
            "po_no": "PO-20261212-0001",
            "supplier_name": "浙江青禾包装有限公司",
            "material_name": "外箱",
            "quantity": 1000,
            "delivered_qty": 600,
            "promised_date": "2027-01-15",
            "actual_date": "",
            "status": "on_track",
            "risk_note": "首批交付正常",
        },
    )
    assert delivery.status_code == 201, delivery.text

    quality = client.post(
        "/api/supplychain/quality",
        json={
            "batch_no": "BATCH-001",
            "supplier_name": "浙江青禾包装有限公司",
            "material_name": "外箱",
            "inspection_type": "来料检验",
            "result": "pass",
            "defect_rate": 0.5,
            "inspected_at": "2026-12-12",
            "note": "抽检合格",
        },
    )
    assert quality.status_code == 201, quality.text

    exception = client.post(
        "/api/supplychain/exceptions",
        json={
            "exception_type": "delivery",
            "title": "首批交付延期风险",
            "supplier_name": "浙江青禾包装有限公司",
            "severity": "medium",
            "status": "open",
            "owner": "陈耀威",
            "due_date": "2027-01-10",
            "description": "原材料到货延迟，需跟进",
        },
    )
    assert exception.status_code == 201, exception.text
    assert exception.json()["exception_no"].startswith("EX-")

    scorecard = client.post(
        "/api/supplychain/scorecards",
        json={
            "supplier_name": "浙江青禾包装有限公司",
            "period": "2026-12",
            "otif": 92,
            "pass_rate": 96,
            "response_rate": 88,
            "note": "整体表现稳定",
        },
    )
    assert scorecard.status_code == 201, scorecard.text
    payload = scorecard.json()
    assert payload["score"] == round(92 * 0.4 + 96 * 0.4 + 88 * 0.2, 2)
    assert payload["level"] == "A"

    overview = client.get("/api/supplychain/overview")
    assert overview.status_code == 200, overview.text
    data = overview.json()
    assert data["supplier_total"] >= 1
    assert data["exception_open"] >= 1

    deleted = client.delete(f"/api/supplychain/suppliers/{supplier_id}")
    assert deleted.status_code == 200, deleted.text


def test_supply_chain_requires_permission(client, login_as):
    login_as(client, "business", "Business@123")
    response = client.get("/api/supplychain/suppliers")
    assert response.status_code == 403
