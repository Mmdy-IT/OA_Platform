from __future__ import annotations

from backend.generic_approvals import _required_missing


def create_catalog(client, allow_withdraw: bool = True) -> dict:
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
                },
                {
                    "key": "files",
                    "label": "附件",
                    "type": "attachment",
                    "required": False,
                    "placeholder": "",
                    "options": [],
                }
            ],
            "settings": {
                "allow_withdraw": allow_withdraw,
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


def test_generic_approval_can_be_withdrawn_and_resubmitted(client, login_as):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    login_as(client, "business", "Business@123")
    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {"factory": "撤回工厂"},
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    request = created.json()
    assert request["allow_withdraw"] is True

    login_as(client, "legal", "Legal@123")
    denied = client.post(f"/api/approval-requests/{request['id']}/withdraw")
    assert denied.status_code == 422, denied.text
    assert "仅发起人" in denied.json()["detail"]

    login_as(client, "business", "Business@123")
    withdrawn = client.post(f"/api/approval-requests/{request['id']}/withdraw")
    assert withdrawn.status_code == 200, withdrawn.text
    payload = withdrawn.json()
    assert payload["status"] == "canceled"
    assert payload["current_node_key"] == ""
    assert payload["current_handler"] == ""
    assert [task["status"] for task in payload["tasks"]] == ["skipped"]

    login_as(client, "legal", "Legal@123")
    center = client.get("/api/approval-requests/center")
    assert all(item["id"] != request["id"] for item in center.json()["todo"])
    stale_review = client.post(
        f"/api/approval-requests/{request['id']}/review",
        json={"decision": "approve", "comment": ""},
    )
    assert stale_review.status_code == 422, stale_review.text

    login_as(client, "business", "Business@123")
    resubmitted = client.post(
        f"/api/approval-requests/{request['id']}/submit",
        json={
            "form_values": {"factory": "撤回后重新提交"},
            "approver_selections": {},
        },
    )
    assert resubmitted.status_code == 200, resubmitted.text
    pending = resubmitted.json()
    assert pending["status"] == "pending"
    assert pending["current_node_key"] == "legal"
    assert [task["status"] for task in pending["tasks"]] == ["pending"]

    login_as(client, "legal", "Legal@123")
    approved = client.post(
        f"/api/approval-requests/{request['id']}/review",
        json={"decision": "approve", "comment": "重新提交后通过"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"


def test_withdraw_respects_catalog_switch(client, login_as):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client, allow_withdraw=False)
    create_flow(client, catalog["id"])

    login_as(client, "business", "Business@123")
    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {"factory": "不可撤回工厂"},
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    request = created.json()
    assert request["allow_withdraw"] is False

    withdrawn = client.post(f"/api/approval-requests/{request['id']}/withdraw")
    assert withdrawn.status_code == 422, withdrawn.text
    assert "不允许撤回" in withdrawn.json()["detail"]


def test_only_draft_withdrawn_or_rejected_approvals_can_be_deleted(
    client, login_as
):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    login_as(client, "business", "Business@123")
    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {"factory": "待删除工厂"},
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    request = created.json()

    blocked = client.delete(f"/api/approval-requests/{request['id']}")
    assert blocked.status_code == 403, blocked.text
    assert "仅草稿、已撤回或已驳回" in blocked.json()["detail"]

    withdrawn = client.post(f"/api/approval-requests/{request['id']}/withdraw")
    assert withdrawn.status_code == 200, withdrawn.text

    login_as(client, "legal", "Legal@123")
    denied = client.delete(f"/api/approval-requests/{request['id']}")
    assert denied.status_code == 403, denied.text
    assert "无权删除" in denied.json()["detail"]

    login_as(client, "business", "Business@123")
    removed = client.delete(f"/api/approval-requests/{request['id']}")
    assert removed.status_code == 200, removed.text
    assert (
        client.get(f"/api/approval-requests/{request['id']}").status_code == 404
    )


def test_rejected_approval_can_be_resubmitted_and_deleted(
    client, login_as
):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    login_as(client, "business", "Business@123")
    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {"factory": "驳回工厂"},
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    request = created.json()

    login_as(client, "legal", "Legal@123")
    rejected = client.post(
        f"/api/approval-requests/{request['id']}/review",
        json={"decision": "reject", "comment": "资质材料不全"},
    )
    assert rejected.status_code == 200, rejected.text

    login_as(client, "business", "Business@123")
    current = client.get(f"/api/approval-requests/{request['id']}")
    assert current.status_code == 200, current.text
    assert current.json()["status"] == "rejected"

    login_as(client, "legal", "Legal@123")
    outsider = client.delete(f"/api/approval-requests/{request['id']}")
    assert outsider.status_code == 403, outsider.text
    assert "无权删除" in outsider.json()["detail"]

    login_as(client, "business", "Business@123")
    saved = client.put(
        f"/api/approval-requests/{request['id']}",
        json={"form_values": {"factory": "驳回后补充"}},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["form_values"]["factory"] == "驳回后补充"

    resubmitted = client.post(
        f"/api/approval-requests/{request['id']}/submit",
        json={
            "form_values": {"factory": "驳回后补充"},
            "approver_selections": {},
        },
    )
    assert resubmitted.status_code == 200, resubmitted.text
    pending = resubmitted.json()
    assert pending["status"] == "pending"
    assert pending["current_node_key"] == "legal"
    assert [task["status"] for task in pending["tasks"]] == ["pending"]

    login_as(client, "legal", "Legal@123")
    again = client.post(
        f"/api/approval-requests/{request['id']}/review",
        json={"decision": "reject", "comment": "仍不完整"},
    )
    assert again.status_code == 200, again.text

    login_as(client, "business", "Business@123")
    removed = client.delete(f"/api/approval-requests/{request['id']}")
    assert removed.status_code == 200, removed.text
    assert (
        client.get(f"/api/approval-requests/{request['id']}").status_code == 404
    )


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


def test_generic_approval_draft_can_be_saved_updated_and_submitted(
    client, login_as
):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    login_as(client, "business", "Business@123")
    saved = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {},
            "approver_selections": {},
            "status": "draft",
        },
    )
    assert saved.status_code == 201, saved.text
    draft = saved.json()
    assert draft["status"] == "draft"
    assert draft["tasks"] == []
    assert draft["submitted_at"] == ""

    updated = client.put(
        f"/api/approval-requests/{draft['id']}",
        json={"form_values": {"factory": "草稿工厂"}},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["form_values"]["factory"] == "草稿工厂"

    login_as(client, "admin", "Admin@123")
    assert client.get(f"/api/approval-requests/{draft['id']}").status_code == 403
    admin_list = client.get(
        "/api/approval-requests", params={"scope": "all"}
    )
    assert admin_list.status_code == 200, admin_list.text
    assert all(item["id"] != draft["id"] for item in admin_list.json()["items"])

    login_as(client, "business", "Business@123")
    center = client.get("/api/approval-requests/center")
    assert any(item["id"] == draft["id"] for item in center.json()["mine"])

    submitted = client.post(
        f"/api/approval-requests/{draft['id']}/submit",
        json={
            "form_values": {"factory": "草稿工厂"},
            "approver_selections": {},
        },
    )
    assert submitted.status_code == 200, submitted.text
    pending = submitted.json()
    assert pending["status"] == "pending"
    assert pending["current_node_key"] == "legal"
    assert pending["tasks"][0]["approver_name"] == "林静 · 法务专员"


def test_generic_approval_attachment_can_be_previewed_by_creator_only(
    client, login_as
):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    login_as(client, "business", "Business@123")
    uploaded = client.post(
        "/api/approval-requests/upload",
        files={"files": ("proof.png", b"\x89PNG\r\nsample", "image/png")},
    )
    assert uploaded.status_code == 200, uploaded.text
    file_meta = uploaded.json()["items"][0]
    draft = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {"factory": "附件工厂", "files": [file_meta]},
            "approver_selections": {},
            "status": "draft",
        },
    )
    assert draft.status_code == 201, draft.text
    draft_id = draft.json()["id"]

    preview = client.get(
        f"/api/approval-requests/{draft_id}/files/{file_meta['stored_name']}"
    )
    assert preview.status_code == 200, preview.text
    assert preview.headers["content-type"].startswith("image/png")
    assert "inline" in preview.headers["content-disposition"]
    assert preview.content.startswith(b"\x89PNG")

    login_as(client, "admin", "Admin@123")
    denied = client.get(
        f"/api/approval-requests/{draft_id}/files/{file_meta['stored_name']}"
    )
    assert denied.status_code == 403


def test_option_linkage_controls_required_field_validation():
    fields = [
        {
            "key": "bank_type",
            "label": "银行类型",
            "type": "select",
            "required": True,
            "options": ["对公", "对私"],
            "settings": {
                "option_linkages": [
                    {"option": "对公", "field_keys": ["bank_name"]}
                ]
            },
        },
        {
            "key": "bank_name",
            "label": "开户行",
            "type": "text",
            "required": True,
            "options": [],
        },
        {
            "key": "channels",
            "label": "渠道",
            "type": "multi_select",
            "required": False,
            "options": ["线上", "线下"],
            "settings": {
                "option_linkages": [
                    {"option": "线上", "field_keys": ["website"]}
                ]
            },
        },
        {
            "key": "website",
            "label": "网址",
            "type": "text",
            "required": True,
            "options": [],
        },
    ]

    assert _required_missing(fields, {"bank_type": "对私"}) == []
    assert _required_missing(fields, {"bank_type": "对公"}) == ["开户行"]
    assert _required_missing(
        fields, {"bank_type": "对私", "channels": ["线上"]}
    ) == ["网址"]
