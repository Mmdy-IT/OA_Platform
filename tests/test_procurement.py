from __future__ import annotations


def _requirement_payload() -> dict:
    return {
        "title": "包装材料年度采购",
        "department": "供应链中心",
        "budget_amount": 186000,
        "needed_date": "2026-12-31",
        "reason": "年度包装材料备货",
    }


def _order_payload() -> dict:
    return {
        "supplier_name": "浙江青禾包装有限公司",
        "supplier_code": "SUP-001",
        "contract_no": "HT-2026-001",
        "delivery_date": "2027-01-15",
        "remark": "首批交付",
        "lines": [
            {
                "material_name": "外箱",
                "spec": "60x40x40",
                "unit": "个",
                "quantity": 1000,
                "unit_price": 12.5,
                "delivery_date": "2027-01-15",
            },
            {
                "material_name": "内衬",
                "spec": "EPE",
                "unit": "套",
                "quantity": 1000,
                "unit_price": 3.2,
                "delivery_date": "2027-01-15",
            },
        ],
    }


def test_procurement_requirement_flow(client, login_as):
    login_as(client, "business", "Business@123")
    created = client.post("/api/procurement/requirements", json=_requirement_payload())
    assert created.status_code == 201, created.text
    requirement = created.json()
    assert requirement["status"] == "draft"
    assert requirement["req_no"].startswith("PR-")

    submitted = client.post(
        f"/api/procurement/requirements/{requirement['id']}/submit"
    )
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["status"] == "pending"

    forbidden = client.post(
        f"/api/procurement/requirements/{requirement['id']}/review",
        json={"approved": True, "comment": "同意"},
    )
    assert forbidden.status_code == 403

    login_as(client, "admin", "Admin@123")
    approved = client.post(
        f"/api/procurement/requirements/{requirement['id']}/review",
        json={"approved": True, "comment": "同意"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    assert approved.json()["reviewer_name"]


def test_purchase_order_flow_and_mock_kingdee_sync(client, login_as):
    login_as(client, "business", "Business@123")
    created = client.post("/api/procurement/orders", json=_order_payload())
    assert created.status_code == 201, created.text
    order = created.json()
    assert order["status"] == "draft"
    assert order["po_no"].startswith("PO-")
    assert len(order["lines"]) == 2
    assert order["total_amount"] == 15700

    submitted = client.post(f"/api/procurement/orders/{order['id']}/submit")
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["status"] == "pending"

    login_as(client, "admin", "Admin@123")
    approved = client.post(
        f"/api/procurement/orders/{order['id']}/review",
        json={"approved": True, "comment": "同意采购"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"

    synced = client.post(f"/api/procurement/orders/{order['id']}/sync-kingdee")
    assert synced.status_code == 200, synced.text
    payload = synced.json()
    assert payload["sync_status"] == "synced"
    assert payload["status"] == "executing"
    assert payload["kingdee_bill_no"].startswith("KD-")
    assert payload["sync_message"]


def test_supplier_admission_flow(client, login_as):
    login_as(client, "business", "Business@123")
    created = client.post(
        "/api/procurement/admissions",
        json={
            "supplier_name": "苏州新叶包装有限公司",
            "category": "包装材料",
            "credit_code": "91320500TEST000001",
            "contact_name": "王经理",
            "contact_phone": "13800000000",
            "qualification": "营业执照、生产许可齐全",
        },
    )
    assert created.status_code == 201, created.text
    admission = created.json()
    assert admission["status"] == "draft"
    assert admission["admission_no"].startswith("SA-")

    submitted = client.post(
        f"/api/procurement/admissions/{admission['id']}/submit"
    )
    assert submitted.status_code == 200, submitted.text

    login_as(client, "admin", "Admin@123")
    approved = client.post(
        f"/api/procurement/admissions/{admission['id']}/review",
        json={"approved": True, "comment": "准入通过"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"


def test_procurement_overview_and_analysis(client, login_as):
    login_as(client, "business", "Business@123")
    client.post("/api/procurement/requirements", json=_requirement_payload())
    client.post("/api/procurement/orders", json=_order_payload())
    client.post(
        "/api/procurement/admissions",
        json={
            "supplier_name": "宁波恒达包装有限公司",
            "category": "包装材料",
            "credit_code": "91330200TEST000002",
        },
    )
    business_overview = client.get("/api/procurement/overview")
    assert business_overview.status_code == 200, business_overview.text
    business_payload = business_overview.json()
    assert business_payload["requirement_total"] == 1
    assert business_payload["order_total"] == 1
    assert business_payload["admission_total"] == 1

    login_as(client, "admin", "Admin@123")
    overview = client.get("/api/procurement/overview")
    assert overview.status_code == 200, overview.text
    assert "order_amount" in overview.json()

    analysis = client.get("/api/procurement/analysis")
    assert analysis.status_code == 200, analysis.text
    assert "by_supplier" in analysis.json()
    assert "by_month" in analysis.json()


def test_procurement_requires_module_permission(client, login_as):
    login_as(client, "legal", "Legal@123")
    assert client.get("/api/procurement/overview").status_code == 200
    assert client.get("/api/procurement/requirements").status_code == 403
    assert client.get("/api/procurement/orders").status_code == 403
    assert client.get("/api/procurement/admissions").status_code == 403
