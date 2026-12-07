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


def test_catalog_field_settings_and_visibility_are_persisted(client, login_as):
    login_as(client, "admin", "Admin@123")

    response = client.post(
        "/api/approval-catalog",
        json={
            "name": "设置持久化测试",
            "category": "财务与资金",
            "description": "",
            "form_schema": [
                {
                    "key": "amount",
                    "label": "金额",
                    "type": "amount",
                    "required": True,
                    "placeholder": "请输入金额",
                    "options": [],
                    "default_value": "100",
                    "settings": {"currency": "CNY", "uppercase": True},
                },
                {
                    "key": "reason",
                    "label": "说明",
                    "type": "text",
                    "required": False,
                    "placeholder": "请输入说明",
                    "options": [],
                    "default_value": "",
                    "settings": {"max_length": 200, "print": False},
                    "visibility": {
                        "action": "show",
                        "field_key": "amount",
                        "operator": "gt",
                        "value": "1000",
                    },
                },
            ],
            "settings": {
                "allow_withdraw": True,
                "allow_edit": True,
                "notify_approver": True,
                "submitter_scope": "all",
            },
            "status": "active",
            "sort_order": 20,
        },
    )
    assert response.status_code == 201, response.text
    item = response.json()
    reason = item["form_schema"][1]
    assert reason["settings"]["max_length"] == 200
    assert reason["visibility"]["field_key"] == "amount"
    assert reason["visibility"]["operator"] == "gt"
    assert item["form_schema"][0]["settings"]["uppercase"] is True

    client.delete(f"/api/approval-catalog/{item['id']}")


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


def test_approval_groups_and_copy(client, login_as):
    login_as(client, "admin", "Admin@123")

    groups = client.get("/api/approval-groups").json()["items"]
    assert len(groups) >= len(APPROVAL_CATEGORIES)

    created_group = client.post(
        "/api/approval-groups", json={"name": "测试分组"}
    )
    assert created_group.status_code == 201, created_group.text
    group_id = created_group.json()["id"]

    created_item = client.post(
        "/api/approval-catalog",
        json={
            "name": "测试分组审批",
            "category": "测试分组",
            "description": "",
            "status": "active",
            "sort_order": 0,
        },
    )
    assert created_item.status_code == 201, created_item.text
    item_id = created_item.json()["id"]

    renamed = client.put(
        f"/api/approval-groups/{group_id}", json={"name": "测试分组二"}
    )
    assert renamed.status_code == 200, renamed.text
    items = client.get("/api/approval-catalog?scope=all").json()["items"]
    assert next(item for item in items if item["id"] == item_id)["category"] == "测试分组二"

    copied = client.post(f"/api/approval-catalog/{item_id}/copy")
    assert copied.status_code == 201, copied.text
    copy = copied.json()
    assert copy["name"].startswith("测试分组审批（副本）")
    assert copy["status"] == "disabled"

    blocked = client.delete(f"/api/approval-groups/{group_id}")
    assert blocked.status_code == 409

    client.delete(f"/api/approval-catalog/{copy['id']}")
    client.delete(f"/api/approval-catalog/{item_id}")
    removed = client.delete(f"/api/approval-groups/{group_id}")
    assert removed.status_code == 200, removed.text


def test_approval_form_schema_is_saved(client, login_as):
    login_as(client, "admin", "Admin@123")
    created = client.post(
        "/api/approval-catalog",
        json={
            "name": "表单设计测试审批",
            "category": "采购与供应链",
            "description": "",
            "status": "active",
            "sort_order": 0,
            "form_schema": [
                {
                    "key": "amount",
                    "label": "申请金额",
                    "type": "amount",
                    "required": True,
                    "placeholder": "请输入金额",
                    "options": [],
                }
            ],
            "settings": {
                "allow_withdraw": False,
                "allow_edit": True,
                "notify_approver": True,
                "submitter_scope": "custom",
                "submitter_departments": ["采购部/采购一组"],
                "submitter_user_ids": [],
            },
        },
    )
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["form_schema"][0]["label"] == "申请金额"
    assert item["settings"]["allow_withdraw"] is False
    assert item["settings"]["submitter_scope"] == "custom"
    assert item["settings"]["submitter_departments"] == ["采购部/采购一组"]


def test_approval_handover_history(client, login_as):
    login_as(client, "business", "Business@123")
    source = client.get("/api/auth/me").json()["user"]
    login_as(client, "legal", "Legal@123")
    target = client.get("/api/auth/me").json()["user"]
    login_as(client, "admin", "Admin@123")

    summary = client.get(
        "/api/approval-handover/summary",
        params={"target_user_id": source["id"]},
    )
    assert summary.status_code == 200, summary.text

    created = client.post(
        "/api/approval-handover",
        json={
            "source_user_id": source["id"],
            "source_user_name": source["display_name"],
            "target_user_id": target["id"],
            "target_user_name": target["display_name"],
            "approval_names": ["测试审批"],
            "scopes": ["pending"],
        },
    )
    assert created.status_code == 201, created.text

    history = client.get("/api/approval-handover/history")
    assert history.status_code == 200, history.text
    assert history.json()["items"][0]["approval_names"] == ["测试审批"]
