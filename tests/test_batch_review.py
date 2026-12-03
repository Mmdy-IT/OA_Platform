from __future__ import annotations


def create_template(client) -> dict:
    response = client.post(
        "/api/templates",
        json={
            "name": "批量审批测试模板",
            "contract_code": "BATCH",
            "category": "测试类",
            "description": "",
            "instructions": "",
            "content": "<p>批量审批测试</p>",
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


def test_batch_review_approves_pending_and_reports_failures(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_template(client)

    login_as(client, "business", "Business@123")
    first = create_contract(client, template["id"], "批量审批合同一")
    second = create_contract(client, template["id"], "批量审批合同二")
    draft = create_contract(client, template["id"], "未提交草稿")
    for contract in (first, second):
        submitted = client.post(f"/api/contracts/{contract['id']}/submit")
        assert submitted.status_code == 200, submitted.text

    login_as(client, "legal", "Legal@123")
    result = client.post(
        "/api/contracts/batch-review",
        json={
            "contract_ids": [first["id"], second["id"], draft["id"]],
            "decision": "approve",
            "comment": "批量通过",
        },
    )
    assert result.status_code == 200, result.text
    payload = result.json()
    assert payload["succeeded"] == 2
    assert payload["failed"] == 1
    assert [item["ok"] for item in payload["results"]] == [True, True, False]

    for contract in (first, second):
        detail = client.get(f"/api/contracts/{contract['id']}").json()
        assert detail["status"] == "approved"


def test_batch_reject_requires_comment(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_template(client)
    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "批量驳回合同")
    submitted = client.post(f"/api/contracts/{contract['id']}/submit")
    assert submitted.status_code == 200, submitted.text

    login_as(client, "legal", "Legal@123")
    response = client.post(
        "/api/contracts/batch-review",
        json={
            "contract_ids": [contract["id"]],
            "decision": "reject",
            "comment": "",
        },
    )
    assert response.status_code == 422
