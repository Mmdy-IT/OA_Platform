from __future__ import annotations

from test_generic_approvals import create_flow

CATALOG_SETTINGS = {
    "allow_withdraw": True,
    "allow_edit": True,
    "notify_approver": True,
    "submitter_scope": "all",
    "submitter_departments": [],
    "submitter_user_ids": [],
}

SOURCE_SCHEMA = [
    {
        "key": "supplier",
        "label": "供应商",
        "type": "text",
        "required": True,
        "placeholder": "",
        "options": [],
        "settings": {},
    },
    {
        "key": "amount",
        "label": "结算金额",
        "type": "number",
        "required": True,
        "placeholder": "",
        "options": [],
        "settings": {},
    },
    {
        "key": "memo",
        "label": "备注",
        "type": "textarea",
        "required": False,
        "placeholder": "",
        "options": [],
        "settings": {},
    },
]


def create_catalog(client, name: str, form_schema: list) -> dict:
    response = client.post(
        "/api/approval-catalog",
        json={
            "name": name,
            "category": "采购与供应链",
            "description": "验证关联审批控件",
            "form_schema": form_schema,
            "settings": dict(CATALOG_SETTINGS),
            "status": "active",
            "sort_order": 1,
        },
    )
    assert response.status_code == 201, response.text
    catalog = response.json()
    create_flow(client, catalog["id"])
    return catalog


def related_options(
    client,
    scopes: list,
    *,
    only_approved: bool = False,
    query: str = "",
) -> list:
    response = client.post(
        "/api/approval-requests/related-options",
        json={
            "scopes": scopes,
            "only_approved": only_approved,
            "query": query,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_related_options_follow_scope_and_display_fields(client, login_as):
    login_as(client, "admin", "Admin@123")
    contract = create_catalog(client, "合同审批关联源", SOURCE_SCHEMA)
    other = create_catalog(client, "无关审批关联源", SOURCE_SCHEMA)

    login_as(client, "business", "Business@123")
    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": contract["id"],
            "form_values": {
                "supplier": "宁波某某供应有限公司",
                "amount": 12800,
                "memo": "首批备货",
            },
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    request = created.json()

    items = related_options(
        client, [{"catalog_id": contract["id"], "fields": ["supplier", "amount"]}]
    )
    assert len(items) == 1, items
    item = items[0]
    assert item["request_id"] == request["id"]
    assert item["request_no"] == request["request_no"]
    assert item["catalog_name"] == "合同审批关联源"
    assert item["status"] == "pending"
    assert item["fields"] == [
        {"label": "供应商", "value": "宁波某某供应有限公司"},
        {"label": "结算金额", "value": "12800"},
    ]

    assert related_options(
        client, [{"catalog_id": other["id"], "fields": ["supplier"]}]
    ) == []

    unscoped = related_options(client, [])
    assert [entry["request_id"] for entry in unscoped] == [request["id"]]
    assert unscoped[0]["fields"] == []

    assert [
        entry["request_id"]
        for entry in related_options(
            client,
            [{"catalog_id": contract["id"], "fields": []}],
            query=request["request_no"],
        )
    ] == [request["id"]]
    assert (
        related_options(
            client,
            [{"catalog_id": contract["id"], "fields": []}],
            query="不存在的单号",
        )
        == []
    )


def test_related_options_only_approved_filter(client, login_as):
    login_as(client, "admin", "Admin@123")
    contract = create_catalog(client, "合同审批通过筛选", SOURCE_SCHEMA)
    scopes = [{"catalog_id": contract["id"], "fields": ["supplier"]}]

    login_as(client, "business", "Business@123")
    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": contract["id"],
            "form_values": {"supplier": "杭州某某科技", "amount": 1},
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    request_id = created.json()["id"]

    assert related_options(client, scopes, only_approved=True) == []
    assert len(related_options(client, scopes)) == 1

    login_as(client, "legal", "Legal@123")
    review = client.post(
        f"/api/approval-requests/{request_id}/review",
        json={"decision": "approve", "comment": "同意"},
    )
    assert review.status_code == 200, review.text

    approved = related_options(client, scopes, only_approved=True)
    assert [item["request_id"] for item in approved] == [request_id]
    assert approved[0]["status"] == "approved"


def test_related_options_exclude_drafts_and_other_submitters(client, login_as):
    login_as(client, "admin", "Admin@123")
    contract = create_catalog(client, "合同审批可见范围", SOURCE_SCHEMA)
    scopes = [{"catalog_id": contract["id"], "fields": ["supplier"]}]

    login_as(client, "business", "Business@123")
    draft = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": contract["id"],
            "form_values": {"supplier": "草稿供应商", "amount": 1},
            "approver_selections": {},
            "status": "draft",
        },
    )
    assert draft.status_code == 201, draft.text
    assert related_options(client, scopes) == []

    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": contract["id"],
            "form_values": {"supplier": "已提交供应商", "amount": 2},
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    assert len(related_options(client, scopes)) == 1

    login_as(client, "legal", "Legal@123")
    assert len(related_options(client, scopes)) == 1
    login_as(client, "admin", "Admin@123")
    assert len(related_options(client, scopes)) == 1


def test_required_related_approval_snapshot(client, login_as):
    login_as(client, "admin", "Admin@123")
    contract = create_catalog(client, "快照来源审批", SOURCE_SCHEMA)
    payment = create_catalog(
        client,
        "付款审批快照",
        [
            {
                "key": "related",
                "label": "关联合同",
                "type": "related_approval",
                "required": True,
                "placeholder": "",
                "options": [],
                "settings": {
                    "scope_enabled": True,
                    "related_scopes": [
                        {"catalog_id": contract["id"], "fields": ["supplier", "amount"]}
                    ],
                    "only_approved": False,
                },
            }
        ],
    )

    login_as(client, "business", "Business@123")
    source = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": contract["id"],
            "form_values": {"supplier": "苏州某某材料", "amount": 99},
            "approver_selections": {},
        },
    )
    assert source.status_code == 201, source.text
    snapshot = related_options(
        client, [{"catalog_id": contract["id"], "fields": ["supplier", "amount"]}]
    )[0]

    blank = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": payment["id"],
            "form_values": {"related": None},
            "approver_selections": {},
        },
    )
    assert blank.status_code == 422, blank.text
    assert "关联合同" in blank.json()["detail"]

    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": payment["id"],
            "form_values": {"related": snapshot},
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    detail = client.get(f"/api/approval-requests/{created.json()['id']}").json()
    stored = detail["form_values"]["related"]
    assert stored["request_id"] == snapshot["request_id"]
    assert stored["title"] == snapshot["title"]
    assert stored["fields"] == [
        {"label": "供应商", "value": "苏州某某材料"},
        {"label": "结算金额", "value": "99"},
    ]
