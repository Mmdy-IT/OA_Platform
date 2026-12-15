from __future__ import annotations

from backend import approval_flows, db, feishu_notify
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


def test_flow_can_be_loaded_by_catalog_and_defaults_to_sequential(
    client, login_as
):
    login_as(client, "admin", "Admin@123")
    catalog = client.get("/api/approval-catalog?scope=active").json()["items"]
    assert catalog
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "按审批回读流程",
            "code": "CATALOG_LOOKUP",
            "description": "",
            "catalog_id": catalog[0]["id"],
            "applicable_template_ids": [],
            "definition": {
                "nodes": [
                    {
                        "key": "approval",
                        "name": "审批节点",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["admin"],
                    }
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    loaded = client.get(
        f"/api/approval-flows/by-catalog/{catalog[0]['id']}"
    )
    assert loaded.status_code == 200, loaded.text
    assert loaded.json()["id"] == flow["id"]
    assert loaded.json()["draft"]["definition"]["nodes"][0]["mode"] == (
        "sequential"
    )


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


def _create_catalog_flow(client, catalog_id: int, *, publish: bool) -> dict:
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "合同模板专属审批流程",
            "code": "CATALOG_TEMPLATE_FLOW",
            "description": "",
            "catalog_id": catalog_id,
            "applicable_template_ids": [],
            "definition": {
                "nodes": [
                    {
                        "key": "admin_review",
                        "name": "管理员审批",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["系统管理员"],
                        "mode": "any",
                        "condition": None,
                    }
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    if publish:
        published = client.post(f"/api/approval-flows/{flow['id']}/publish")
        assert published.status_code == 200, published.text
        flow = published.json()
    return flow


def test_catalog_flow_binds_template_and_controls_contract_submit(
    client, login_as, monkeypatch
):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "模板专属流程合同")
    catalog_id = template["approval_catalog_id"]
    assert catalog_id

    flow = _create_catalog_flow(client, catalog_id, publish=True)
    assert client.get(f"/api/templates/{template['id']}").json()["approval_flow_id"] == flow["id"]

    with db.db_cursor(commit=True) as conn:
        conn.execute(
            "UPDATE templates SET approval_flow_id = NULL WHERE id = ?",
            (template["id"],),
        )

    legal_notifications: list[int] = []
    monkeypatch.setattr(feishu_notify, "bot_notify_enabled", lambda: True)
    monkeypatch.setattr(
        feishu_notify,
        "notify_legal_contract_pending",
        lambda contract_id: legal_notifications.append(contract_id),
    )

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "按流程审批合同")
    submitted = client.post(f"/api/contracts/{contract['id']}/submit")
    assert submitted.status_code == 200, submitted.text
    approval = submitted.json()["approval"]
    assert approval["status"] == "pending"
    assert approval["current_node_key"] == "admin_review"
    assert [task["approver_name"] for task in approval["tasks"]] == ["系统管理员"]
    assert legal_notifications == []

    login_as(client, "legal", "Legal@123")
    legal_review = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "越权审批"},
    )
    assert legal_review.status_code == 403


def test_unpublished_catalog_flow_blocks_submit_instead_of_legal_fallback(
    client, login_as, monkeypatch
):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "未发布流程合同")
    flow = _create_catalog_flow(
        client, template["approval_catalog_id"], publish=False
    )
    assert flow["status"] == "draft"
    assert client.get(f"/api/templates/{template['id']}").json()["approval_flow_id"] == flow["id"]

    legal_notifications: list[int] = []
    monkeypatch.setattr(feishu_notify, "bot_notify_enabled", lambda: True)
    monkeypatch.setattr(
        feishu_notify,
        "notify_legal_contract_pending",
        lambda contract_id: legal_notifications.append(contract_id),
    )

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "未发布流程测试合同")
    submitted = client.post(f"/api/contracts/{contract['id']}/submit")
    assert submitted.status_code == 422
    assert "尚未发布" in submitted.json()["detail"]
    assert legal_notifications == []
    assert client.get(f"/api/contracts/{contract['id']}").json()["status"] == "draft"


def test_updating_template_keeps_catalog_flow_binding(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "保留流程绑定模板")
    flow = _create_catalog_flow(
        client, template["approval_catalog_id"], publish=True
    )

    updated = client.put(
        f"/api/templates/{template['id']}",
        json={
            "name": "保留流程绑定模板",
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
            "sync_scm": False,
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["approval_flow_id"] == flow["id"]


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


def test_flow_approver_without_review_permission_can_view_and_approve(
    client, login_as
):
    with db.db_cursor(commit=True) as conn:
        business = conn.execute(
            "SELECT id, password_hash FROM users WHERE username = 'business'"
        ).fetchone()
        business_id = int(business["id"])
        conn.execute(
            """
            INSERT INTO users(
                username, password_hash, display_name, role, roles_json, created_at
            ) VALUES (?, ?, ?, '业务人员', ?, '2026-12-15 00:00:00')
            """,
            (
                "outsider_approver_test",
                business["password_hash"],
                "旁观员工",
                '["业务人员"]',
            ),
        )

    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "任务审批人合同模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "任务审批人流程",
            "code": "TASK_APPROVER_FLOW",
            "description": "",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "business_review",
                        "name": "业务审批人",
                        "type": "approval",
                        "approver_type": "user",
                        "user_ids": [business_id],
                        "mode": "any",
                    }
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200

    contract = create_contract(client, template["id"], "任务审批人可查看合同")
    uploaded = client.post(
        f"/api/contracts/{contract['id']}/attachments",
        files=[("files", ("审批附件.pdf", b"approval-attachment", "application/pdf"))],
    )
    assert uploaded.status_code == 201, uploaded.text
    attachment_id = uploaded.json()["items"][0]["id"]
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200

    login_as(client, "business", "Business@123")
    me = client.get("/api/auth/me").json()["user"]
    assert "reviews" not in me["permissions"]

    detail = client.get(f"/api/contracts/{contract['id']}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["approval"]["current_node_key"] == "business_review"

    todo = client.get("/api/contracts", params={"scope": "todo"}).json()["items"]
    assert any(item["id"] == contract["id"] for item in todo)

    attachments = client.get(f"/api/contracts/{contract['id']}/attachments")
    assert attachments.status_code == 200, attachments.text
    downloaded = client.get(f"/api/attachments/{attachment_id}/download")
    assert downloaded.status_code == 200, downloaded.text
    assert downloaded.content == b"approval-attachment"

    notifications = client.get("/api/notifications").json()["items"]
    assert any(
        item["link"] == f"/contracts/{contract['id']}"
        for item in notifications
        if item["kind"] == "todo"
    )

    login_as(client, "outsider_approver_test", "Business@123")
    denied = client.get(f"/api/contracts/{contract['id']}")
    assert denied.status_code == 403

    login_as(client, "business", "Business@123")
    approved = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "任务审批通过"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"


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
    assert "陈晨 · 商务经理" in [
        item["user_name"] for item in detail["approval"]["cc"]
    ]
    cc_scope = client.get(
        "/api/contracts", params={"scope": "cc"}
    ).json()["items"]
    assert any(item["id"] == contract["id"] for item in cc_scope)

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
                "duplicate_approver_policy": "repeat",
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


def test_sequential_approval_activates_one_approver_at_a_time(client, login_as):
    login_as(client, "legal", "Legal@123")
    legal_id = client.get("/api/auth/me").json()["user"]["id"]
    login_as(client, "admin", "Admin@123")
    admin_id = client.get("/api/auth/me").json()["user"]["id"]
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "依次审批模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "依次审批流程",
            "code": "SEQUENTIAL_APPROVAL",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "sequential",
                        "name": "依次审批",
                        "type": "approval",
                        "approver_type": "user",
                        "user_ids": [legal_id, admin_id],
                        "mode": "sequential",
                    }
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "依次审批合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200
    detail = client.get(f"/api/contracts/{contract['id']}").json()["approval"]
    active_tasks = [task for task in detail["tasks"] if task["is_active"]]
    assert [task["approver_name"] for task in active_tasks] == [
        "林静 · 法务专员"
    ]

    login_as(client, "admin", "Admin@123")
    blocked = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "不应轮到我"},
    )
    assert blocked.status_code == 403

    login_as(client, "legal", "Legal@123")
    first = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "依次审批第一人通过"},
    )
    assert first.status_code == 200, first.text
    assert first.json()["status"] == "pending"
    detail = client.get(f"/api/contracts/{contract['id']}").json()["approval"]
    active_tasks = [task for task in detail["tasks"] if task["is_active"]]
    assert [task["approver_name"] for task in active_tasks] == ["系统管理员"]

    login_as(client, "admin", "Admin@123")
    second = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "依次审批第二人通过"},
    )
    assert second.status_code == 200, second.text
    assert second.json()["status"] == "approved"


def test_duplicate_approver_is_skipped_by_default(client, login_as):
    login_as(client, "legal", "Legal@123")
    legal_id = client.get("/api/auth/me").json()["user"]["id"]
    template = create_plain_template(client, "重复审批人模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "重复审批人流程",
            "code": "DUPLICATE_APPROVER_DEFAULT",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "first",
                        "name": "首次审批",
                        "type": "approval",
                        "approver_type": "user",
                        "user_ids": [legal_id],
                        "mode": "any",
                    },
                    {
                        "key": "second",
                        "name": "重复审批",
                        "type": "approval",
                        "approver_type": "user",
                        "user_ids": [legal_id],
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
    contract = create_contract(client, template["id"], "重复审批人合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200

    login_as(client, "legal", "Legal@123")
    approved = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "重复节点自动跳过"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"


def test_empty_approver_can_auto_pass(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "空审批人模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "空审批人流程",
            "code": "EMPTY_APPROVER_AUTO_PASS",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "empty",
                        "name": "空审批人节点",
                        "type": "approval",
                        "approver_type": "role",
                        "roles": ["不存在的角色"],
                        "mode": "any",
                        "empty_approver_action": "auto_pass",
                    },
                    {
                        "key": "admin",
                        "name": "管理员审批",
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
    contract = create_contract(client, template["id"], "空审批人合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200
    detail = client.get(f"/api/contracts/{contract['id']}").json()["approval"]
    assert detail["current_node_key"] == "admin"


def test_submitter_can_approve_self_when_configured(client, login_as):
    login_as(client, "admin", "Admin@123")
    template = create_plain_template(client, "本人审批模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "本人审批流程",
            "code": "SELF_APPROVAL",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "self",
                        "name": "本人审批",
                        "type": "approval",
                        "approver_type": "creator",
                        "mode": "any",
                        "same_submitter_action": "self",
                    }
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200

    contract = create_contract(client, template["id"], "本人审批合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200
    approved = client.post(
        f"/api/contracts/{contract['id']}/review",
        json={"decision": "approve", "comment": "本人确认"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"


def test_submitter_is_skipped_by_default_in_creator_nodes(client, login_as):
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "提交人自动跳过模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "提交人自动跳过流程",
            "code": "SELF_SKIP",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "self",
                        "name": "提交人节点",
                        "type": "approval",
                        "approver_type": "creator",
                        "mode": "any",
                    },
                    {
                        "key": "admin",
                        "name": "管理员审批",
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
    contract = create_contract(client, template["id"], "提交人自动跳过合同")
    assert client.post(f"/api/contracts/{contract['id']}/submit").status_code == 200
    detail = client.get(f"/api/contracts/{contract['id']}").json()["approval"]
    assert detail["current_node_key"] == "admin"


def test_departed_approver_transfers_to_supervisor(client, login_as, monkeypatch):
    login_as(client, "legal", "Legal@123")
    creator_id = client.get("/api/auth/me").json()["user"]["id"]
    with db.db_cursor(commit=True) as conn:
        supervisor_id = int(
            conn.execute(
                """
                INSERT INTO users(
                    username, password_hash, display_name, role, created_at
                ) VALUES (?, '!', ?, 'business', '2026-12-08 00:00:00')
                """,
                ("departure_supervisor", "离职人员上级"),
            ).lastrowid
        )
        departed_id = int(
            conn.execute(
                """
                INSERT INTO users(
                    username, password_hash, display_name, role,
                    union_id, supervisor, created_at
                ) VALUES (?, '!', ?, 'business', ?, ?, '2026-12-08 00:00:00')
                """,
                (
                    "departed_approver",
                    "已离职审批人",
                    "on_departed",
                    "离职人员上级",
                ),
            ).lastrowid
        )
        contract = {"id": 0, "creator_id": creator_id}
        monkeypatch.setattr(
            approval_flows,
            "employee_status_map",
            lambda union_ids: {"on_departed": "离职"},
        )
        approvers = approval_flows._resolve_approvers(
            conn,
            {
                "approver_type": "user",
                "user_ids": [departed_id],
                "same_submitter_action": "skip",
            },
            contract,
        )
    assert [item["id"] for item in approvers] == [supervisor_id]


def test_submitter_select_approver_requires_and_validates_selection(
    client, login_as
):
    login_as(client, "legal", "Legal@123")
    legal_id = client.get("/api/auth/me").json()["user"]["id"]
    login_as(client, "admin", "Admin@123")
    admin_id = client.get("/api/auth/me").json()["user"]["id"]
    login_as(client, "legal", "Legal@123")
    template = create_plain_template(client, "提交人自选审批模板")
    response = client.post(
        "/api/approval-flows",
        json={
            "name": "提交人自选审批流程",
            "code": "SUBMITTER_SELECT",
            "applicable_template_ids": [template["id"]],
            "definition": {
                "nodes": [
                    {
                        "key": "choose_legal",
                        "name": "自选法务审批人",
                        "type": "approval",
                        "approver_type": "submitter_select",
                        "submitter_select_mode": "single",
                        "submitter_select_scope": "users",
                        "submitter_select_user_ids": [legal_id],
                    }
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    flow = response.json()
    assert client.post(f"/api/approval-flows/{flow['id']}/publish").status_code == 200

    login_as(client, "business", "Business@123")
    contract = create_contract(client, template["id"], "提交人自选合同")
    requirements = client.get(
        f"/api/contracts/{contract['id']}/approver-requirements"
    )
    assert requirements.status_code == 200, requirements.text
    items = requirements.json()["items"]
    assert items[0]["node_key"] == "choose_legal"
    assert items[0]["mode"] == "single"
    assert [item["id"] for item in items[0]["candidates"]] == [legal_id]

    missing = client.post(f"/api/contracts/{contract['id']}/submit")
    assert missing.status_code == 422
    assert "请选择" in missing.json()["detail"]

    outside_range = client.post(
        f"/api/contracts/{contract['id']}/submit",
        json={"approver_selections": {"choose_legal": [admin_id]}},
    )
    assert outside_range.status_code == 422
    assert "选择范围" in outside_range.json()["detail"]

    submitted = client.post(
        f"/api/contracts/{contract['id']}/submit",
        json={"approver_selections": {"choose_legal": [legal_id]}},
    )
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["status"] == "pending"
    approval = submitted.json()["approval"]
    assert approval["current_node_key"] == "choose_legal"
    assert [task["approver_name"] for task in approval["tasks"]] == [
        "林静 · 法务专员"
    ]
