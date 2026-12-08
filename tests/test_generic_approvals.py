from __future__ import annotations


def create_catalog(client) -> dict:
    response = client.post(
        "/api/approval-catalog",
        json={
            "name": "出货放行审批测试",
            "category": "采购与供应链",
            "description": "验证通用审批发起与流转",
            "form_schema": [
                {
                    "key": "factory",
                    "label": "工厂名称",
                    "type": "text",
                    "required": True,
                    "placeholder": "",
                    "options": [],
                }
            ],
            "settings": {
                "allow_withdraw": True,
                "allow_edit": True,
                "notify_approver": True,
                "submitter_scope": "all",
                "submitter_departments": [],
                "submitter_user_ids": [],
            },
            "status": "active",
            "sort_order": 1,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def create_flow(client, catalog_id: int) -> dict:
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "出货放行审批流程",
            "code": "GENERIC_APPROVAL_TEST",
            "description": "",
            "catalog_id": catalog_id,
            "applicable_template_ids": [],
            "definition": {
                "nodes": [
                    {
                        "key": "legal",
                        "name": "法务审批",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["legal"],
                        "mode": "any",
                    }
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200
    return flow


def test_generic_approval_can_be_created_and_reviewed(client, login_as):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    missing = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {},
            "approver_selections": {},
        },
    )
    assert missing.status_code == 422
    assert "工厂名称" in missing.json()["detail"]

    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {"factory": "测试工厂"},
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    request = created.json()
    assert request["status"] == "pending"
    assert request["request_no"].startswith("AP")
    assert request["current_node_key"] == "legal"
    assert request["tasks"][0]["approver_name"] == "林静 · 法务专员"

    login_as(client, "legal", "Legal@123")
    center = client.get("/api/approval-requests/center")
    assert center.status_code == 200, center.text
    assert any(
        item["id"] == request["id"] and item["source"] == "generic"
        for item in center.json()["todo"]
    )

    detail = client.get(f"/api/approval-requests/{request['id']}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["form_values"] == {"factory": "测试工厂"}

    approved = client.post(
        f"/api/approval-requests/{request['id']}/review",
        json={"decision": "approve", "comment": "同意放行"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"


def test_copying_approval_does_not_copy_its_flow(client, login_as):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    copied = client.post(f"/api/approval-catalog/{catalog['id']}/copy")
    assert copied.status_code == 201, copied.text
    copied_item = copied.json()
    assert copied_item["id"] != catalog["id"]

    copied_flow = client.get(
        f"/api/approval-flows/by-catalog/{copied_item['id']}"
    )
    assert copied_flow.status_code == 404

    source_flow = client.get(
        f"/api/approval-flows/by-catalog/{catalog['id']}"
    )
    assert source_flow.status_code == 200, source_flow.text
