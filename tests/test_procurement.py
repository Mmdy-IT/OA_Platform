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


def test_procurement_analysis(client, login_as):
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
    business_analysis = client.get("/api/procurement/analysis")
    assert business_analysis.status_code == 200, business_analysis.text
    assert business_analysis.json()["by_supplier"]

    login_as(client, "admin", "Admin@123")
    analysis = client.get("/api/procurement/analysis")
    assert analysis.status_code == 200, analysis.text
    assert "by_supplier" in analysis.json()
    assert "by_month" in analysis.json()


def test_procurement_requires_module_permission(client, login_as):
    login_as(client, "legal", "Legal@123")
    assert client.get("/api/procurement/overview").status_code == 404
    assert client.get("/api/procurement/requirements").status_code == 403
    assert client.get("/api/procurement/orders").status_code == 403
    assert client.get("/api/procurement/admissions").status_code == 403


def _kingdee_order_payload() -> dict:
    payload = _order_payload()
    payload.update(
        {
            "org_name": "供应链杭州绵绵羊",
            "bill_type": "标准采购订单",
            "biz_type": "物料类采购",
            "order_date": "2026-12-12",
            "demand_org": "供应链杭州绵绵羊",
            "settle_org": "供应链杭州绵绵羊",
            "payment_terms": "月结30天",
            "price_list": "标准价目表",
            "purchase_dept": "供应链中心",
            "purchase_group": "供应链杭州绵绵羊采购员",
            "buyer": "刘采购",
            "trade": {
                "init_bill": "是",
                "internal_trade": False,
                "trade_route": "国内采购",
                "contract_month": "2026-12",
                "arrival_window": "2026-12-20 至 2026-12-25",
                "unknown_key": "忽略",
            },
            "lines": [
                {
                    "line_type": "物资",
                    "material_code": "BC0057",
                    "material_name": "气泡膜40*30",
                    "supplier_material_code": "SUP-BC0057",
                    "supplier_material_name": "供应商气泡膜",
                    "spec": "40*30",
                    "aux_property": "透明",
                    "material_version": "V1",
                    "unit": "卷",
                    "quantity": 100,
                    "unit_price": 25,
                    "warehouse": "临沂仓库",
                    "location": "A区-01",
                    "base_unit": "卷",
                    "base_qty": 100,
                    "aux_unit": "包",
                    "aux_qty": 5,
                    "tax_rate": "13%",
                    "tax_rate_pct": 13,
                    "delivery_date": "2026-12-20",
                },
                {
                    "line_type": "物资",
                    "material_code": "BC0058",
                    "material_name": "珍珠棉",
                    "spec": "2mm",
                    "unit": "张",
                    "quantity": 50,
                    "unit_price": 8,
                    "delivery_date": "2026-12-22",
                },
            ],
            "deliveries": [
                {
                    "line_index": 0,
                    "plan_date": "2026-12-20",
                    "unit": "卷",
                    "plan_qty": 60,
                    "delivered_qty": 20,
                    "address": "临沂仓库",
                    "place": "临沂",
                    "remark": "首批",
                },
                {
                    "line_index": 9,
                    "plan_date": "2026-12-25",
                    "unit": "张",
                    "plan_qty": 50,
                },
            ],
        }
    )
    return payload


def test_purchase_order_keeps_kingdee_header_lines_and_delivery_plan(client, login_as):
    login_as(client, "business", "Business@123")
    created = client.post("/api/procurement/orders", json=_kingdee_order_payload())
    assert created.status_code == 201, created.text
    order = created.json()

    assert order["org_name"] == "供应链杭州绵绵羊"
    assert order["bill_type"] == "标准采购订单"
    assert order["biz_type"] == "物料类采购"
    assert order["order_date"] == "2026-12-12"
    assert order["close_status"] == "normal"
    assert order["purchase_group"] == "供应链杭州绵绵羊采购员"
    assert order["buyer"] == "刘采购"
    assert order["payment_terms"] == "月结30天"
    assert order["trade"] == {
        "init_bill": "是",
        "trade_route": "国内采购",
        "contract_month": "2026-12",
        "arrival_window": "2026-12-20 至 2026-12-25",
    }

    first, second = order["lines"]
    assert first["material_code"] == "BC0057"
    assert first["supplier_material_code"] == "SUP-BC0057"
    assert first["aux_property"] == "透明"
    assert first["material_version"] == "V1"
    assert first["amount"] == 2500
    assert first["warehouse"] == "临沂仓库"
    assert first["location"] == "A区-01"
    assert first["base_unit"] == "卷"
    assert first["base_qty"] == 100
    assert first["aux_unit"] == "包"
    assert first["aux_qty"] == 5
    assert first["tax_rate"] == "13%"
    assert first["tax_rate_pct"] == 13
    assert second["material_code"] == "BC0058"
    assert order["total_amount"] == 2900

    assert len(order["deliveries"]) == 2
    assert order["deliveries"][0]["undelivered_qty"] == 40
    assert order["deliveries"][0]["address"] == "临沂仓库"
    # 越界的行号回落到第一行，不会丢数据。
    assert order["deliveries"][1]["line_index"] == 0
    assert order["deliveries"][1]["undelivered_qty"] == 50

    listed = client.get("/api/procurement/orders", params={"q": "BC0058"})
    assert [item["id"] for item in listed.json()["items"]] == [order["id"]]
    assert client.get(
        "/api/procurement/orders", params={"org": "供应链杭州绵绵羊"}
    ).json()["items"]
    assert not client.get(
        "/api/procurement/orders", params={"org": "其他组织"}
    ).json()["items"]
    assert client.get(
        "/api/procurement/orders",
        params={"date_from": "2026-12-01", "date_to": "2026-12-31"},
    ).json()["items"]
    assert not client.get(
        "/api/procurement/orders", params={"date_from": "2027-01-01"}
    ).json()["items"]

    updated = client.put(
        f"/api/procurement/orders/{order['id']}",
        json={**_kingdee_order_payload(), "buyer": "王采购", "deliveries": []},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["buyer"] == "王采购"
    assert updated.json()["deliveries"] == []


def test_purchase_order_close_status_follows_approval(client, login_as):
    login_as(client, "business", "Business@123")
    order = client.post("/api/procurement/orders", json=_order_payload()).json()
    blocked = client.post(
        f"/api/procurement/orders/{order['id']}/close", json={"closed": True}
    )
    assert blocked.status_code == 409, blocked.text

    client.post(f"/api/procurement/orders/{order['id']}/submit")
    login_as(client, "admin", "Admin@123")
    reviewed = client.post(
        f"/api/procurement/orders/{order['id']}/review",
        json={"approved": True, "comment": "同意采购"},
    )
    assert reviewed.json()["reviewer_name"]
    assert reviewed.json()["review_comment"] == "同意采购"

    closed = client.post(
        f"/api/procurement/orders/{order['id']}/close", json={"closed": True}
    )
    assert closed.status_code == 200, closed.text
    assert closed.json()["close_status"] == "closed"
    reopened = client.post(
        f"/api/procurement/orders/{order['id']}/close", json={"closed": False}
    )
    assert reopened.json()["close_status"] == "normal"


def test_material_catalog_crud(client, login_as):
    login_as(client, "business", "Business@123")
    created = client.post(
        "/api/procurement/materials",
        json={
            "material_code": "BC0057",
            "material_name": "气泡膜40*30",
            "spec": "40*30",
            "unit": "卷",
            "category": "包装材料",
        },
    )
    assert created.status_code == 201, created.text
    material = created.json()
    assert material["status"] == "active"

    duplicated = client.post(
        "/api/procurement/materials",
        json={"material_code": "BC0057", "material_name": "重复编码"},
    )
    assert duplicated.status_code == 409, duplicated.text

    listed = client.get("/api/procurement/materials", params={"q": "气泡膜"})
    assert [item["id"] for item in listed.json()["items"]] == [material["id"]]

    updated = client.put(
        f"/api/procurement/materials/{material['id']}",
        json={
            "material_code": "BC0057",
            "material_name": "气泡膜40*30",
            "spec": "40*30",
            "unit": "卷",
            "category": "包装材料",
            "status": "inactive",
        },
    )
    assert updated.json()["status"] == "inactive"
    assert not client.get(
        "/api/procurement/materials", params={"status": "active"}
    ).json()["items"]

    deleted = client.delete(f"/api/procurement/materials/{material['id']}")
    assert deleted.status_code == 200, deleted.text
    assert client.get("/api/procurement/materials").json()["items"] == []

    login_as(client, "legal", "Legal@123")
    assert client.get("/api/procurement/materials").status_code == 403


def test_purchase_order_columns_are_added_to_legacy_tables(client, login_as):
    from backend import db, procurement

    login_as(client, "business", "Business@123")
    with db.db_cursor(commit=True) as conn:
        conn.execute("ALTER TABLE oa_purchase_order DROP COLUMN org_name")
        conn.execute("ALTER TABLE oa_purchase_order DROP COLUMN trade_json")
        conn.execute("ALTER TABLE oa_purchase_order_line DROP COLUMN material_code")
        conn.execute("ALTER TABLE oa_purchase_order_line DROP COLUMN tax_rate")
    procurement.ensure_tables()
    with db.db_cursor() as conn:
        order_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(oa_purchase_order)").fetchall()
        }
        line_columns = {
            row["name"]
            for row in conn.execute(
                "PRAGMA table_info(oa_purchase_order_line)"
            ).fetchall()
        }
    assert {"org_name", "trade_json"} <= order_columns
    assert {"material_code", "tax_rate"} <= line_columns

    created = client.post("/api/procurement/orders", json=_kingdee_order_payload())
    assert created.status_code == 201, created.text
    assert created.json()["org_name"] == "供应链杭州绵绵羊"


def test_purchase_order_payment_plan_follows_ratio(client, login_as):
    login_as(client, "business", "Business@123")
    payload = _kingdee_order_payload()
    payload["pay_plan_scheme"] = "3:7"
    payload["pay_by_rate"] = True
    payload["payments"] = [
        {
            "settle_org": "供应链杭州绵绵羊",
            "is_prepay": True,
            "pay_date": "2026-12-20",
            "pay_rate": 30,
            "remark": "预付",
        },
        {
            "settle_org": "供应链杭州绵绵羊",
            "pay_date": "2027-01-20",
            "pay_rate": 70,
        },
    ]
    created = client.post("/api/procurement/orders", json=payload)
    assert created.status_code == 201, created.text
    order = created.json()

    assert order["pay_plan_scheme"] == "3:7"
    assert order["pay_by_rate"] == 1
    first, second = order["payments"]
    assert first["is_prepay"] == 1
    assert first["pay_rate"] == 30
    assert first["pay_amount"] == 870
    assert first["remark"] == "预付"
    assert second["is_prepay"] == 0
    assert second["pay_amount"] == 2030

    payload["pay_by_rate"] = False
    payload["payments"] = [
        {"settle_org": "供应链杭州绵绵羊", "pay_rate": 30, "pay_amount": 1000}
    ]
    updated = client.put(f"/api/procurement/orders/{order['id']}", json=payload)
    assert updated.status_code == 200, updated.text
    saved = updated.json()
    assert saved["pay_by_rate"] == 0
    assert len(saved["payments"]) == 1
    assert saved["payments"][0]["pay_amount"] == 1000
