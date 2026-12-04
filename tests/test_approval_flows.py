from __future__ import annotations


def create_plain_template(client, name: str = "审批流程测试模板") -> dict:
    response = client.post(
        "/api/templates",
        json={
            "name": name,
            "contract_code": "HT",
            "category": "测试类",
            "description": "",
            "instructions": "",
            "content": "<p>合同金额：{{金额}}</p>",
            "fields": [
                {
                    "key": "金额",
                    "label": "合同金额",
                    "type": "currency",
                    "required": True,
                }
            ],
            "approval_flow_id": None,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def create_flow(client, applicable_template_ids: list[int]) -> dict:
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "测试合同审批流程",
            "code": "TEST_APPROVAL",
            "description": "测试流程",
            "applicable_template_ids": applicable_template_ids,
            "definition": {
                "nodes": [
                    {
                        "key": "legal",
                        "name": "法务审批",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["legal"],
                        "mode": "any",
                        "condition": None,
                    },
                    {
                        "key": "admin",
                        "name": "管理员审批",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["admin"],
                        "mode": "any",
                        "condition": None,
                    },
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    published = client.post(f"/api/approval-flows/{flow['id']}/publish")
    assert published.status_code == 200, published.text
    return published.json()


def create_contract(client, template_id: int, title: str) -> dict:
    response = client.post(
        "/api/contracts",
        json={
            "template_id": template_id,
            "title": title,
            "field_values": {"金额": "1000.00"},
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_flow_can_bind_catalog_approval(client, login_as):
    login_as(client, "admin", "Admin@123")
    catalog = client.get("/api/approval-catalog?scope=active").json()["items"]
    assert catalog
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "采购申请审批流程",
            "code": "CATALOG_TEST",
            "description": "",
            "catalog_id": catalog[0]["id"],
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
                        "condition": None,
                    }
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert flow["catalog_id"] == catalog[0]["id"]
    published = client.post(f"/api/approval-flows/{flow['id']}/publish")
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "active"


def test_approval_flow_publish_and_template_binding(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client)
    flow = create_flow(client, [template["id"]])
    assert flow["status"] == "active"
    assert flow["current_version"] == "V1"

    options = client.get("/api/approval-flows/options")
    assert options.status_code == 200
    assert any(item["id"] == flow["id"] for item in options.json()["items"])

    assert client.get(f"/api/templates/{template['id']}").json()["approval_flow_id"] == flow["id"]


def test_flow_applicable_templates_bind_on_publish(client, login_as):
    login_as(client, "legal", "Legal@123")
    template_response = client.post(
        "/api/templates",
        json={
            "name": "适用合同绑定模板",
            "contract_code": "HT",
            "category": "测试类",
            "description": "",
            "instructions": "",
            "content": "<p>适用合同测试</p>",
            "fields": [],
            "approval_flow_id": None,
        },
    )
    assert template_response.status_code == 201, template_response.text
    template = template_response.json()

    flow_response = client.post(
        "/api/approval-flows",
        json={
            "name": "适用合同绑定流程",
            "code": "APPLICABLE_TEST",
            "description": "",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "legal",
                        "name": "法务审批",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["legal"],
                        "mode": "any",
                        "condition": None,
                    }
                ]
            },
        },
    )
    assert flow_response.status_code == 201, flow_response.text
    flow = flow_response.json()
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200
    assert client.get(f"/api/templates/{template['id']}").json()["approval_flow_id"] == flow["id"]


def test_flow_creates_tasks_and_advances_by_node(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client)
    create_flow(client, [template["id"]])

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "审批流程合同")
    submitted = client.post(f"/api/contracts/{contract['id']}/submit")
    assert submitted.status_code == 200, submitted.text

    detail = client.get(f"/api/contracts/{contract['id']}").json()
    assert detail["approval"]["status"] == "pending"
    assert detail["approval"]["current_node_key"] == "legal"
    assert any(task["approver_name"] == "林静 · 法务专员" for task in detail["approval"]["tasks"])

    login_as(client, "legal", "Legal@123")
    first = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "法务节点通过"},
    )
    assert first.status_code == 200, first.text
    assert first.json()["status"] == "pending"
    detail = client.get(f"/api/contracts/{contract['id']}").json()
    assert detail["approval"]["current_node_key"] == "admin"

    login_as(client, "admin", "Admin@123")
    final = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "管理员节点通过"},
    )
    assert final.status_code == 200, final.text
    assert final.json()["status"] == "approved"


def test_flow_condition_skips_node_when_amount_is_below_threshold(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "条件审批测试模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "条件审批流程",
            "code": "CONDITION_APPROVAL",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "legal",
                        "name": "法务审批",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["legal"],
                        "mode": "any",
                        "condition": None,
                    },
                    {
                        "key": "admin",
                        "name": "大额审批",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["admin"],
                        "mode": "any",
                        "condition": {
                            "field": "contract_amount",
                            "operator": "gte",
                            "value": "5000",
                        },
                    },
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "小额条件合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200
    login_as(client, "legal", "Legal@123")
    approved = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "法务通过，金额未触发管理员节点"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"


def test_handover_updates_running_snapshot_and_flow_definition(client, login_as):
    login_as(client, "legal", "Legal@123")
    source = client.get("/api/auth/me").json()["user"]
    template = create_plain_template(client, "交接节点测试模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "交接节点流程",
            "code": "HANDOVER_NODE",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "first",
                        "name": "第一节点",
                        "type": "approval",
                        "approver_type": "user",
                        "user_ids": [source["id"]],
                        "mode": "any",
                        "condition": None,
                    },
                    {
                        "key": "second",
                        "name": "第二节点",
                        "type": "approval",
                        "approver_type": "user",
                        "user_ids": [source["id"]],
                        "mode": "any",
                        "condition": None,
                    },
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "交接快照测试合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200

    login_as(client, "admin", "Admin@123")
    target = client.get("/api/auth/me").json()["user"]
    handed = client.post(
        "/api/approval-handover",
        json={
            "source_user_id": source["id"],
            "source_user_name": source["display_name"],
            "target_user_id": target["id"],
            "target_user_name": target["display_name"],
            "approval_names": [template["name"]],
            "scopes": ["pending", "identity"],
        },
    )
    assert handed.status_code == 201, handed.text

    login_as(client, "legal", "Legal@123")
    denied = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": ""},
    )
    assert denied.status_code != 200

    login_as(client, "admin", "Admin@123")
    first = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": ""},
    )
    assert first.status_code == 200, first.text
    assert first.json()["status"] == "pending"
    second = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": ""},
    )
    assert second.status_code == 200, second.text
    assert second.json()["status"] == "approved"

    flow_detail = client.get(f"/api/approval-flows/{flow['id']}").json()
    for node in flow_detail["published"]["definition"]["nodes"]:
        assert node["user_ids"] == [target["id"]]
