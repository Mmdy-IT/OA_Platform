from __future__ import annotations

from backend import feishu_notify
from test_generic_approvals import create_catalog, create_flow


def create_template(client, name: str) -> dict:
    response = client.post(
        "/api/templates",
        json={
            "name": name,
            "contract_code": "MSG",
            "category": "测试类",
            "description": "",
            "instructions": "",
            "content": "<p>消息通知测试</p>",
            "fields": [],
            "approval_flow_id": None,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def create_contract(client, template_id: int, title: str) -> dict:
    response = client.post(
        "/api/contracts",
        json={
            "template_id": template_id,
            "title": title,
            "field_values": {},
            "table_adjustments": {},
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def submit_generic_approval(client, catalog_id: int, factory: str) -> dict:
    response = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog_id,
            "form_values": {"factory": factory},
            "approver_selections": {},
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_multiple_pending_approvals_collapse_into_one_message(client, login_as):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    login_as(client, "business", "Business@123")
    submit_generic_approval(client, catalog["id"], "工厂一")
    submit_generic_approval(client, catalog["id"], "工厂二")

    login_as(client, "legal", "Legal@123")
    payload = client.get("/api/notifications").json()
    todos = [item for item in payload["items"] if item["kind"] == "todo"]
    assert len(todos) == 1
    todo = todos[0]
    assert todo["count"] == 2
    assert todo["title"] == "2 项审批待处理"
    assert todo["link"] == "/approvals/center"
    assert todo["link_state"]["tab"] == "todo"
    assert todo["read"] is False
    assert payload["unread_count"] == 1


def test_single_pending_approval_links_to_its_detail(client, login_as):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    login_as(client, "business", "Business@123")
    request = submit_generic_approval(client, catalog["id"], "唯一工厂")

    login_as(client, "legal", "Legal@123")
    payload = client.get("/api/notifications").json()
    todos = [item for item in payload["items"] if item["kind"] == "todo"]
    assert len(todos) == 1
    assert todos[0]["count"] == 1
    assert todos[0]["link"] == f"/approval-requests/{request['id']}"
    assert todos[0]["link_state"] == {"from": "center"}
    assert todos[0]["title"] == "审批待处理"


def test_own_approval_results_link_to_detail_then_mark_read(client, login_as):
    login_as(client, "admin", "Admin@123")
    catalog = create_catalog(client)
    create_flow(client, catalog["id"])

    login_as(client, "business", "Business@123")
    request = submit_generic_approval(client, catalog["id"], "结果工厂")

    login_as(client, "legal", "Legal@123")
    reviewed = client.post(
        f"/api/approval-requests/{request['id']}/review",
        json={"decision": "reject", "comment": "资料不全"},
    )
    assert reviewed.status_code == 200, reviewed.text

    login_as(client, "business", "Business@123")
    payload = client.get("/api/notifications").json()
    results = [item for item in payload["items"] if item["kind"] == "rejected"]
    assert len(results) == 1
    assert results[0]["count"] == 1
    assert results[0]["link"] == f"/approval-requests/{request['id']}"
    assert "资料不全" in results[0]["description"]
    assert payload["unread_count"] >= 1

    marked = client.post(
        "/api/notifications/read", json={"keys": results[0]["keys"]}
    )
    assert marked.status_code == 200, marked.text
    assert marked.json()["marked"] == 1

    after = client.get("/api/notifications").json()
    assert after["unread_count"] == 0
    refreshed = [item for item in after["items"] if item["id"] == results[0]["id"]]
    assert refreshed and refreshed[0]["read"] is True


def test_contract_review_messages_group_by_outcome(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_template(client, "消息通知合同模板")

    login_as(client, "business", "Business@123")
    ids = []
    for title in ("消息合同一", "消息合同二"):
        contract = create_contract(client, template["id"], title)
        ids.append(contract["id"])
        assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200

    login_as(client, "legal", "Legal@123")
    for contract_id in ids:
        assert client.post(
            f"/api/contracts/{contract_id}/review",
            json={"decision": "approve", "comment": "同意"},
        ).status_code == 200

    login_as(client, "business", "Business@123")
    payload = client.get("/api/notifications").json()
    approved = [item for item in payload["items"] if item["kind"] == "approved"]
    assert len(approved) == 1
    assert approved[0]["count"] == 2
    assert approved[0]["title"] == "2 份合同审核通过"
    assert approved[0]["link"] == "/approvals/center"
    assert approved[0]["link_state"]["tab"] == "mine"

    legal_pending = client.get("/api/notifications")
    assert legal_pending.status_code == 200


def test_pending_contract_links_to_contract_detail_for_reviewer(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_template(client, "单份待审合同模板")

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "单份待审合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200

    login_as(client, "legal", "Legal@123")
    payload = client.get("/api/notifications").json()
    todos = [item for item in payload["items"] if item["kind"] == "todo"]
    assert len(todos) == 1
    assert todos[0]["link"] == f"/contracts/{contract['id']}"
    assert todos[0]["title"] == "合同待审核"
    assert todos[0]["link_state"] == {"from": "center"}


def test_feishu_bot_push_stays_disabled_until_reenabled(
    client, login_as, monkeypatch
):
    calls: list[int] = []
    monkeypatch.setattr(
        feishu_notify,
        "notify_legal_contract_pending",
        lambda contract_id: calls.append(contract_id),
    )
    monkeypatch.delenv("OA_FEISHU_BOT_NOTIFY_ENABLED", raising=False)

    login_as(client, "legal", "Legal@123")
    template = create_template(client, "机器人停用模板")
    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "机器人停用合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200
    assert calls == []

    monkeypatch.setenv("OA_FEISHU_BOT_NOTIFY_ENABLED", "true")
    second = create_contract(client, template["id"], "机器人启用合同")
    assert client.post(f"/api/contracts/{second['id']}/submit").status_code == 200
    assert calls == [second["id"]]
