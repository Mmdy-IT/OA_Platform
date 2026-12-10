from __future__ import annotations

from test_generic_approvals import create_flow

PERSONAL_ACCOUNT = {
    "account_type": "personal",
    "account_name": "张伟",
    "account_number": "6222021234567890",
    "bank_name": "中国工商银行",
    "region": "上海市",
    "branch_name": "中国工商银行上海市南京西路支行",
    "remark": "",
}

CORPORATE_ACCOUNT = {
    "account_type": "corporate",
    "account_name": "绵绵聚道科技有限公司",
    "account_number": "1001234567890123",
    "bank_name": "中国农业银行",
    "region": "深圳市",
    "branch_name": "",
    "remark": "货款结算",
}


def create_bank_catalog(client) -> dict:
    response = client.post(
        "/api/approval-catalog",
        json={
            "name": "付款审批测试",
            "category": "财务与资金",
            "description": "验证收款账户控件",
            "form_schema": [
                {
                    "key": "payee",
                    "label": "收款账户",
                    "type": "bank_account",
                    "required": True,
                    "placeholder": "",
                    "options": [],
                    "settings": {"require_branch": True},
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
    catalog = response.json()
    create_flow(client, catalog["id"])
    return catalog


def test_bank_accounts_are_saved_per_user(client, login_as):
    login_as(client, "business", "Business@123")
    assert client.get("/api/bank-accounts").json() == {"items": []}

    created = client.post("/api/bank-accounts", json=PERSONAL_ACCOUNT)
    assert created.status_code == 201, created.text
    account = created.json()
    assert account["id"] > 0
    assert account["account_name"] == "张伟"

    login_as(client, "legal", "Legal@123")
    assert client.get("/api/bank-accounts").json() == {"items": []}
    assert client.put(f"/api/bank-accounts/{account['id']}", json=CORPORATE_ACCOUNT).status_code == 404
    assert client.delete(f"/api/bank-accounts/{account['id']}").status_code == 404

    login_as(client, "business", "Business@123")
    items = client.get("/api/bank-accounts").json()["items"]
    assert [item["account_number"] for item in items] == ["6222021234567890"]

    updated = client.put(
        f"/api/bank-accounts/{account['id']}",
        json={**PERSONAL_ACCOUNT, "account_name": "张伟明"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["account_name"] == "张伟明"

    assert client.delete(f"/api/bank-accounts/{account['id']}").status_code == 200
    assert client.get("/api/bank-accounts").json() == {"items": []}


def test_bank_account_rejects_duplicate_number(client, login_as):
    login_as(client, "business", "Business@123")
    assert client.post("/api/bank-accounts", json=PERSONAL_ACCOUNT).status_code == 201
    conflict = client.post(
        "/api/bank-accounts",
        json={**PERSONAL_ACCOUNT, "account_name": "李四"},
    )
    assert conflict.status_code == 409
    assert "已保存" in conflict.json()["detail"]


def test_bank_account_requires_digit_number(client, login_as):
    login_as(client, "business", "Business@123")
    response = client.post(
        "/api/bank-accounts",
        json={**PERSONAL_ACCOUNT, "account_number": "6222abcd"},
    )
    assert response.status_code == 422
    assert "8-32 位数字" in str(response.json())


def test_bank_account_limit_per_user(client, login_as):
    login_as(client, "business", "Business@123")
    for index in range(50):
        response = client.post(
            "/api/bank-accounts",
            json={
                **PERSONAL_ACCOUNT,
                "account_number": f"6222{index:04d}1234567",
            },
        )
        assert response.status_code == 201, response.text
    overflow = client.post(
        "/api/bank-accounts",
        json={**PERSONAL_ACCOUNT, "account_number": "6222999988887777"},
    )
    assert overflow.status_code == 400
    assert "最多保存" in overflow.json()["detail"]


def test_bank_account_form_value_requires_selection(client, login_as):
    login_as(client, "admin", "Admin@123")
    catalog = create_bank_catalog(client)

    login_as(client, "business", "Business@123")
    blank = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {"payee": {**PERSONAL_ACCOUNT, "account_number": ""}},
            "approver_selections": {},
        },
    )
    assert blank.status_code == 422, blank.text
    assert "收款账户" in blank.json()["detail"]

    created = client.post(
        "/api/approval-requests",
        json={
            "catalog_id": catalog["id"],
            "form_values": {"payee": PERSONAL_ACCOUNT},
            "approver_selections": {},
        },
    )
    assert created.status_code == 201, created.text
    detail = client.get(f"/api/approval-requests/{created.json()['id']}").json()
    assert detail["form_values"]["payee"]["account_number"] == "6222021234567890"
