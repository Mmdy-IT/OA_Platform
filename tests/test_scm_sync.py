from __future__ import annotations

from backend import scm_sync


def _template_payload(*, sync_scm: bool | None = None):
    payload = {
        "name": "供应链同步测试模板",
        "contract_code": "SCM",
        "category": "采购类",
        "description": "",
        "instructions": "",
        "content": (
            "<p>乙方：{{乙方主体}}</p>"
            "<p>订单号：{{采购订单号}}</p>"
            "<p>总金额：{{总金额}}</p>"
            "<p>生效日期：{{生效日期}}</p>"
            "<p>到期日期：{{到期日期}}</p>"
        ),
        "fields": [
            {
                "key": "乙方主体",
                "label": "乙方主体",
                "type": "text",
                "required": True,
                "hint": "",
                "placeholder": "",
                "options": [],
                "auto_fill": "party_b_name",
            },
            {
                "key": "采购订单号",
                "label": "采购订单号",
                "type": "text",
                "required": False,
                "hint": "",
                "placeholder": "",
                "options": [],
            },
            {
                "key": "总金额",
                "label": "总金额",
                "type": "currency",
                "required": True,
                "hint": "",
                "placeholder": "",
                "options": [],
            },
            {
                "key": "生效日期",
                "label": "生效日期",
                "type": "date",
                "required": False,
                "hint": "",
                "placeholder": "",
                "options": [],
            },
            {
                "key": "到期日期",
                "label": "到期日期",
                "type": "date",
                "required": False,
                "hint": "",
                "placeholder": "",
                "options": [],
            },
        ],
        "approval_flow_id": None,
    }
    if sync_scm is not None:
        payload["sync_scm"] = sync_scm
    return payload


def _create_approved_contract(client, login_as) -> dict:
    login_as(client, "legal", "Legal@123")
    template_response = client.post(
        "/api/templates", json=_template_payload(sync_scm=True)
    )
    assert template_response.status_code == 201, template_response.text
    template = template_response.json()

    login_as(client, "business", "Business@123")
    created = client.post(
        "/api/contracts",
        json={
            "template_id": template["id"],
            "title": "供应链同步测试合同",
            "field_values": {
                "乙方主体": "苏州清源食品科技有限公司",
                "采购订单号": "PO-2026-001",
                "总金额": "3000",
                "生效日期": "2026-12-01",
                "到期日期": "2027-12-01",
            },
        },
    )
    assert created.status_code == 201, created.text
    contract = created.json()
    submitted = client.post(f"/api/contracts/{contract['id']}/submit")
    assert submitted.status_code == 200, submitted.text

    login_as(client, "legal", "Legal@123")
    approved = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "同意"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    return approved.json()


def test_extract_publish_payload_maps_contract_fields():
    contract = {
        "id": 18,
        "contract_no": "FLP202612150001",
        "contract_code": "FLP",
        "title": "福利品采购合同",
        "template_id": 13,
        "template_name": "福利品采购合同模板",
        "template_version": "V1.12",
        "template_category": "采购类",
        "creator_name": "林静",
        "reviewer_name": "系统管理员",
        "reviewed_at": "2026-12-15T08:30:00+00:00",
        "review_comment": "条款无误",
        "fields_schema": [
            {"key": "乙方主体", "label": "乙方主体", "type": "text", "auto_fill": "party_b_name"},
            {"key": "采购订单号", "label": "采购订单号", "type": "text"},
            {"key": "总金额", "label": "总金额", "type": "currency"},
            {"key": "总金额大写", "label": "总金额大写", "type": "text"},
            {"key": "生效日期", "label": "生效日期", "type": "date"},
            {"key": "到期日期", "label": "到期日期", "type": "date"},
        ],
        "field_values": {
            "乙方主体": "苏州清源食品科技有限公司",
            "采购订单号": "PO-2026-123",
            "总金额": "3,000.00",
            "总金额大写": "叁仟元整",
            "生效日期": "2026-12-01",
            "到期日期": "2027-12-01",
        },
        "template_content": "<p>测试</p>",
        "table_adjustments": {},
    }
    payload = scm_sync.extract_publish_payload(contract)
    assert payload["oa_contract_id"] == 18
    assert payload["contract_no"] == "FLP202612150001"
    assert payload["supplier_name"] == "苏州清源食品科技有限公司"
    assert payload["po_no"] == "PO-2026-123"
    assert payload["amount"] == "3000.00"
    assert payload["version_no"] == 1
    assert payload["effective_date"] == "2026-12-01"
    assert payload["expiry_date"] == "2027-12-01"
    assert "OA合同ID：18" in payload["remark"]


def test_contract_eligible_requires_template_sync_scm():
    contract = {
        "status": "approved",
        "bundle_id": None,
        "template_id": 13,
        "template_category": "采购类",
        "template_sync_scm": True,
    }
    assert scm_sync.contract_eligible(contract)
    assert not scm_sync.contract_eligible({**contract, "template_sync_scm": False})
    assert not scm_sync.contract_eligible({**contract, "template_sync_scm": None})
    assert not scm_sync.contract_eligible(
        {**contract, "status": "pending"},
    )
    assert not scm_sync.contract_eligible(
        {**contract, "bundle_id": 1, "template_category": "通用类"},
    )


def test_template_sync_scm_defaults_false_and_can_be_updated(client, login_as):
    login_as(client, "legal", "Legal@123")
    created = client.post("/api/templates", json=_template_payload())
    assert created.status_code == 201, created.text
    assert created.json()["sync_scm"] is False

    updated = client.put(
        f"/api/templates/{created.json()['id']}",
        json=_template_payload(sync_scm=True),
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["sync_scm"] is True

    fetched = client.get(f"/api/templates/{created.json()['id']}")
    assert fetched.status_code == 200, fetched.text
    assert fetched.json()["sync_scm"] is True


def test_approved_contract_triggers_scm_sync(client, login_as, monkeypatch):
    calls: list[dict] = []

    def fake_publish(contract: dict) -> dict:
        calls.append(contract)
        return {"id": 99, "contract_no": contract["contract_no"]}

    monkeypatch.setenv("OA_SCM_ENABLED", "true")
    monkeypatch.setenv("OA_SCM_BASE_URL", "http://scm.test")
    monkeypatch.setattr(scm_sync, "publish_contract", fake_publish)

    approved = _create_approved_contract(client, login_as)

    assert len(calls) == 1
    assert calls[0]["id"] == approved["id"]
    assert calls[0]["status"] == "approved"
    assert calls[0]["title"] == "供应链同步测试合同"


def test_approved_contract_without_sync_scm_does_not_sync(
    client, login_as, monkeypatch
):
    calls: list[dict] = []
    monkeypatch.setenv("OA_SCM_ENABLED", "true")
    monkeypatch.setenv("OA_SCM_BASE_URL", "http://scm.test")
    monkeypatch.setattr(
        scm_sync,
        "publish_contract",
        lambda contract: calls.append(contract) or {},
    )

    login_as(client, "legal", "Legal@123")
    template = client.post(
        "/api/templates", json=_template_payload(sync_scm=False)
    ).json()
    login_as(client, "business", "Business@123")
    contract = client.post(
        "/api/contracts",
        json={
            "template_id": template["id"],
            "title": "未开启SCM同步测试合同",
            "field_values": {
                "乙方主体": "苏州清源食品科技有限公司",
                "总金额": "100",
            },
        },
    ).json()
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200
    login_as(client, "legal", "Legal@123")
    approved = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "同意"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    assert calls == []


def test_rejected_contract_does_not_trigger_scm_sync(client, login_as, monkeypatch):
    calls: list[dict] = []
    monkeypatch.setenv("OA_SCM_ENABLED", "true")
    monkeypatch.setenv("OA_SCM_BASE_URL", "http://scm.test")
    monkeypatch.setattr(
        scm_sync,
        "publish_contract",
        lambda contract: calls.append(contract) or {},
    )

    login_as(client, "legal", "Legal@123")
    template = client.post(
        "/api/templates", json=_template_payload(sync_scm=True)
    ).json()
    login_as(client, "business", "Business@123")
    contract = client.post(
        "/api/contracts",
        json={
            "template_id": template["id"],
            "title": "驳回不同步测试合同",
            "field_values": {
                "乙方主体": "苏州清源食品科技有限公司",
                "总金额": "100",
            },
        },
    ).json()
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200
    login_as(client, "legal", "Legal@123")
    rejected = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "reject", "comment": "退回"},
    )
    assert rejected.status_code == 200, rejected.text
    assert calls == []


def test_manual_sync_endpoint_publishes_approved_contract(
    client, login_as, monkeypatch
):
    approved = _create_approved_contract(client, login_as)
    calls: list[dict] = []

    def fake_publish(contract: dict) -> dict:
        calls.append(contract)
        return {"id": 7, "contract_no": contract["contract_no"]}

    monkeypatch.setenv("OA_SCM_ENABLED", "true")
    monkeypatch.setenv("OA_SCM_BASE_URL", "http://scm.test")
    monkeypatch.setattr(scm_sync, "publish_contract", fake_publish)

    response = client.post(f"/api/contracts/{approved['id']}/sync-scm")

    assert response.status_code == 200, response.text
    assert response.json()["scm_contract"]["id"] == 7
    assert len(calls) == 1
    assert calls[0]["id"] == approved["id"]


def test_manual_sync_requires_enabled_configuration(client, login_as):
    approved = _create_approved_contract(client, login_as)
    response = client.post(f"/api/contracts/{approved['id']}/sync-scm")
    assert response.status_code == 503
    assert "供应链同步未启用" in response.json()["detail"]


def test_manual_sync_rejects_template_without_sync_scm(
    client, login_as, monkeypatch
):
    monkeypatch.setenv("OA_SCM_ENABLED", "true")
    monkeypatch.setenv("OA_SCM_BASE_URL", "http://scm.test")
    login_as(client, "legal", "Legal@123")
    template = client.post(
        "/api/templates", json=_template_payload(sync_scm=False)
    ).json()
    login_as(client, "business", "Business@123")
    contract = client.post(
        "/api/contracts",
        json={
            "template_id": template["id"],
            "title": "手工同步被拒测试合同",
            "field_values": {
                "乙方主体": "苏州清源食品科技有限公司",
                "总金额": "100",
            },
        },
    ).json()
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200
    login_as(client, "legal", "Legal@123")
    approved = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "同意"},
    )
    assert approved.status_code == 200, approved.text

    response = client.post(f"/api/contracts/{contract['id']}/sync-scm")
    assert response.status_code == 409
    assert "同步SCM" in response.json()["detail"]
