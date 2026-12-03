from __future__ import annotations

from backend import user_permissions
from backend.schemas import APPROVAL_CATEGORIES


def test_admin_can_manage_approval_catalog(client, login_as):
    login_as(client, "admin", "Admin@123")

    listing = client.get("/api/approval-catalog?scope=all")
    assert listing.status_code == 200, listing.text
    payload = listing.json()
    assert payload["categories"] == list(APPROVAL_CATEGORIES)
    assert len(payload["items"]) >= len(APPROVAL_CATEGORIES)

    created = client.post(
        "/api/approval-catalog",
        json={
            "name": "测试审批",
            "category": "采购与供应链",
            "description": "用于接口测试",
            "status": "active",
            "sort_order": 99,
        },
    )
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["name"] == "测试审批"
    assert item["category"] == "采购与供应链"

    updated = client.put(
        f"/api/approval-catalog/{item['id']}",
        json={
            "name": "测试审批（已修改）",
            "category": "财务与资金",
            "description": "更新后的说明",
            "status": "disabled",
            "sort_order": 100,
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["category"] == "财务与资金"
    assert updated.json()["status"] == "disabled"

    deleted = client.delete(f"/api/approval-catalog/{item['id']}")
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["ok"] is True


def test_business_can_only_read_active_catalog(client, login_as):
    login_as(client, "business", "Business@123")

    active = client.get("/api/approval-catalog?scope=active")
    assert active.status_code == 200, active.text
    assert all(item["status"] == "active" for item in active.json()["items"])

    all_items = client.get("/api/approval-catalog?scope=all")
    assert all_items.status_code == 403

    forbidden = client.post(
        "/api/approval-catalog",
        json={
            "name": "无权新增",
            "category": "采购与供应链",
            "description": "",
            "status": "active",
            "sort_order": 0,
        },
    )
    assert forbidden.status_code == 403


def test_admin_can_toggle_approval_access(client, login_as):
    login_as(client, "business", "Business@123")
    business_id = client.get("/api/auth/me").json()["user"]["id"]
    login_as(client, "admin", "Admin@123")
    assert client.get("/api/approval-access/me").json()["can_use"] is True

    disabled = client.put(
        f"/api/approval-access/{business_id}", json={"can_use": False}
    )
    assert disabled.status_code == 200, disabled.text
    login_as(client, "business", "Business@123")
    assert client.get("/api/approval-access/me").json()["can_use"] is False

    login_as(client, "admin", "Admin@123")
    enabled = client.put(
        f"/api/approval-access/{business_id}", json={"can_use": True}
    )
    assert enabled.status_code == 200, enabled.text
    login_as(client, "business", "Business@123")
    assert client.get("/api/approval-access/me").json()["can_use"] is True


def test_admin_can_restrict_approval_items(client, login_as):
    login_as(client, "admin", "Admin@123")
    login_as(client, "business", "Business@123")
    business_id = client.get("/api/auth/me").json()["user"]["id"]
    login_as(client, "admin", "Admin@123")
    catalog = client.get("/api/approval-catalog?scope=active").json()["items"]
    templates = client.get("/api/templates", params={"status": "active"}).json()[
        "items"
    ]
    assert catalog and templates
    allowed_key = f"catalog:{catalog[0]['id']}"

    updated = client.put(
        f"/api/approval-access/{business_id}",
        json={
            "can_use": True,
            "item_scope": "custom",
            "approval_items": [allowed_key],
        },
    )
    assert updated.status_code == 200, updated.text

    login_as(client, "business", "Business@123")
    access = client.get("/api/approval-access/me").json()
    assert access["item_scope"] == "custom"
    assert access["items"] == [allowed_key]

    blocked = client.post(
        "/api/contracts",
        json={
            "template_id": templates[0]["id"],
            "title": "未授权审批项合同",
            "field_values": {},
            "table_adjustments": {},
        },
    )
    assert blocked.status_code == 403

    login_as(client, "admin", "Admin@123")
    restored = client.put(
        f"/api/approval-access/{business_id}",
        json={"can_use": True, "item_scope": "all", "approval_items": []},
    )
    assert restored.status_code == 200, restored.text


def test_approved_approval_request_grants_items(
    client, login_as, monkeypatch
):
    login_as(client, "business", "Business@123")
    business_id = client.get("/api/auth/me").json()["user"]["id"]

    login_as(client, "admin", "Admin@123")
    catalog = client.get("/api/approval-catalog?scope=active").json()["items"]
    first_key = f"catalog:{catalog[0]['id']}"
    requested_key = f"catalog:{catalog[1]['id']}"
    seeded = client.put(
        f"/api/approval-access/{business_id}",
        json={
            "can_use": True,
            "item_scope": "custom",
            "approval_items": [first_key],
        },
    )
    assert seeded.status_code == 200, seeded.text

    monkeypatch.setattr(
        user_permissions,
        "review_permission_request",
        lambda request_id, reviewer, *, decision, comment: {
            "id": request_id,
            "oa_user_id": business_id,
            "username": "business",
            "display_name": "业务人员",
            "request_type": "approval",
            "permissions": [],
            "approval_items": [requested_key],
            "reason": "测试",
            "status": "approved",
            "reviewer_id": reviewer["id"],
            "reviewer_name": reviewer["display_name"],
            "review_comment": comment,
            "reviewed_at": "2026-12-03T10:00:00",
            "created_at": "2026-12-03T09:00:00",
            "updated_at": "2026-12-03T10:00:00",
        },
    )
    approved = client.post(
        "/api/permission-requests/999/review",
        json={"decision": "approve", "comment": "同意"},
    )
    assert approved.status_code == 200, approved.text

    login_as(client, "business", "Business@123")
    access = client.get("/api/approval-access/me").json()
    assert access["item_scope"] == "custom"
    assert set(access["items"]) == {first_key, requested_key}
