from __future__ import annotations

from backend import db
from backend.approval_flows import _resolve_approvers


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


def test_resolve_supervisor_and_department_head_approvers(client):
    with db.db_cursor(commit=True) as conn:
        creator = conn.execute(
            "SELECT id FROM users WHERE username = 'business'"
        ).fetchone()
        creator_id = int(creator["id"])
        conn.execute(
            """
            UPDATE users
               SET supervisor = ?, dept_level1 = ?, dept_level2 = ?
             WHERE id = ?
            """,
            ("直属上级甲", "供应链中心", "采购部", creator_id),
        )
        supervisor_id = conn.execute(
            """
            INSERT INTO users(
                username, password_hash, display_name, role, created_at
            ) VALUES (?, '!', ?, 'business', '2026-12-08 00:00:00')
            """,
            ("supervisor_test", "直属上级甲"),
        ).lastrowid
        center_head_id = conn.execute(
            """
            INSERT INTO users(
                username, password_hash, display_name, role,
                dept_level1, created_at
            ) VALUES (?, '!', ?, 'department_head', ?, '2026-12-08 00:00:00')
            """,
            ("center_head_test", "中心负责人", "供应链中心"),
        ).lastrowid
        dept_head_id = conn.execute(
            """
            INSERT INTO users(
                username, password_hash, display_name, role,
                dept_level1, dept_level2, created_at
            ) VALUES (
                ?, '!', ?, 'department_head', ?, ?, '2026-12-08 00:00:00'
            )
            """,
            ("dept_head_test", "采购负责人", "供应链中心", "采购部"),
        ).lastrowid

        contract = {"id": 0, "creator_id": creator_id}
        supervisors = _resolve_approvers(
            conn, {"approver_type": "supervisor"}, contract
        )
        department_heads = _resolve_approvers(
            conn, {"approver_type": "department_head"}, contract
        )

    assert [item["id"] for item in supervisors] == [supervisor_id]
    assert [item["id"] for item in department_heads] == [dept_head_id]
    assert center_head_id not in [item["id"] for item in department_heads]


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


def test_flow_condition_branch_runs_nodes_inside_matching_branch(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "分支节点审批测试模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "分支节点审批流程",
            "code": "BRANCH_NODE_APPROVAL",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "amount_route",
                        "name": "金额分流",
                        "type": "condition",
                        "branches": [
                            {
                                "key": "small_branch",
                                "name": "小额分支",
                                "condition": {
                                    "field": "contract_amount",
                                    "operator": "lt",
                                    "value": "5000",
                                },
                                "nodes": [
                                    {
                                        "key": "small_legal",
                                        "name": "小额法务审批",
                                        "type": "approval",
                                        "approver_type": "role",
                                        "roles": ["legal"],
                                        "mode": "any",
                                    }
                                ],
                            },
                            {
                                "key": "large_branch",
                                "name": "大额分支",
                                "condition": {
                                    "field": "contract_amount",
                                    "operator": "gte",
                                    "value": "5000",
                                },
                                "nodes": [
                                    {
                                        "key": "large_admin",
                                        "name": "大额管理员审批",
                                        "type": "approval",
                                        "approver_type": "role",
                                        "roles": ["admin"],
                                        "mode": "any",
                                    }
                                ],
                            },
                        ],
                    },
                    {
                        "key": "final_admin",
                        "name": "归档确认",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["admin"],
                        "mode": "any",
                    },
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "分支节点合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200

    detail = client.get(f"/api/contracts/{contract['id']}").json()["approval"]
    assert detail["current_node_key"] == "small_legal"
    assert detail["condition_trace"]["active_node_keys"] == [
        "small_legal",
        "final_admin",
    ]

    login_as(client, "legal", "Legal@123")
    advanced = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "小额分支通过"},
    )
    assert advanced.status_code == 200, advanced.text
    assert advanced.json()["status"] == "pending"
    detail = client.get(f"/api/contracts/{contract['id']}").json()["approval"]
    assert detail["current_node_key"] == "final_admin"

    login_as(client, "admin", "Admin@123")
    approved = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "归档确认通过"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"


def test_flow_supports_cc_handler_and_branch_nodes(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "多节点审批模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "多节点审批流程",
            "code": "MULTI_NODE",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "cc",
                        "name": "抄送财务",
                        "type": "cc",
                        "cc_type": "role",
                        "cc_roles": ["business"],
                    },
                    {
                        "key": "legal",
                        "name": "法务审批",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["legal"],
                        "mode": "any",
                    },
                    {
                        "key": "branch",
                        "name": "金额分支",
                        "type": "condition",
                        "branches": [
                            {
                                "key": "big",
                                "name": "大额",
                                "condition": {
                                    "field": "contract_amount",
                                    "operator": "gte",
                                    "value": "5000",
                                },
                            }
                        ],
                    },
                    {
                        "key": "handler",
                        "name": "用印办理",
                        "type": "handler",
                        "approver_type": "role",
                        "roles": ["admin"],
                        "mode": "any",
                    },
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert [node["type"] for node in flow["versions"][0]["definition"]["nodes"]] == [
        "cc",
        "approval",
        "condition",
        "handler",
    ]
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "多节点合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200

    detail = client.get(f"/api/contracts/{contract['id']}").json()
    assert detail["approval"]["current_node_key"] == "legal"

    login_as(client, "legal", "Legal@123")
    first = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "法务通过"},
    )
    assert first.status_code == 200, first.text
    detail = client.get(f"/api/contracts/{contract['id']}").json()
    assert detail["approval"]["current_node_key"] == "handler"

    login_as(client, "admin", "Admin@123")
    final = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "办理完成"},
    )
    assert final.status_code == 200, final.text
    assert final.json()["status"] == "approved"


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
