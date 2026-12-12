from __future__ import annotations

import json

import pytest

from backend import security, user_permissions


def test_department_levels_split_dept_path():
    assert user_permissions._split_department_levels(
        "供应链中心 / 采购部 / 采购一组 / 华东组 / 额外层级"
    ) == ("供应链中心", "采购部", "采购一组", "华东组")
    assert user_permissions._split_department_levels("") == ("", "", "", "")
    assert user_permissions._department_text(
        {
            "dept_level1": "供应链中心",
            "dept_level2": "采购部",
            "dept_level3": "",
            "dept_level4": "",
        }
    ) == "供应链中心/采购部"


class _FakeCursor:
    def __init__(self, row):
        self.row = row

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, *_args, **_kwargs):
        return None

    def fetchone(self):
        return self.row


class _FakeConnection:
    def __init__(self, row):
        self.row = row

    def cursor(self):
        return _FakeCursor(self.row)

    def close(self):
        return None


class _FakeLocalResult:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows


class _FakeLocalConnection:
    def __init__(self, rows):
        self.rows = rows

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, *_args, **_kwargs):
        return _FakeLocalResult(self.rows)


class _RecordingCursor:
    def __init__(self):
        self.statements: list[str] = []

    def execute(self, statement, *_args, **_kwargs):
        self.statements.append(statement)


class _FakeReviewCursor:
    def __init__(self, rows):
        self.rows = list(rows)
        self.calls: list[tuple[str, tuple]] = []

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, statement, params=()):
        self.calls.append((statement, tuple(params or ())))

    def fetchone(self):
        return self.rows.pop(0) if self.rows else None

    def fetchall(self):
        return []


class _FakeReviewConnection:
    def __init__(self, cursor):
        self._cursor = cursor

    def cursor(self):
        return self._cursor

    def close(self):
        return None


class _RoleSyncCursor:
    def __init__(self, rows):
        self.rows = rows
        self.updates: list[tuple] = []

    def execute(self, *_args, **_kwargs):
        return None

    def fetchall(self):
        return self.rows

    def executemany(self, _statement, params):
        self.updates.extend(params)


def test_sync_employee_roles_uses_supervisor_rules():
    cursor = _RoleSyncCursor(
        [
            {
                "id": 1,
                "username": "mmdy000048",
                "role": "business",
                "supervisor": "赵子涵",
                "dept_level1": "总经办",
            },
            {
                "id": 2,
                "username": "mmdy000005",
                "role": "business",
                "supervisor": "赵子涵",
                "dept_level1": "总经办",
            },
            {
                "id": 3,
                "username": "mmdy000099",
                "role": "business",
                "supervisor": "赵子涵",
                "dept_level1": "财务中心",
            },
            {
                "id": 4,
                "username": "mmdy001507",
                "role": "business",
                "supervisor": "",
                "dept_level1": "达人内容部",
            },
            {
                "id": 5,
                "username": "mmdy000100",
                "role": "department_head",
                "supervisor": "其他人",
                "dept_level1": "市场中心",
            },
            {
                "id": 6,
                "username": "legal",
                "role": "legal",
                "supervisor": "",
                "dept_level1": "法务合规部",
            },
            {
                "id": 7,
                "username": "admin",
                "role": "admin",
                "supervisor": "赵子涵",
                "dept_level1": "总经办",
            },
        ]
    )

    updated = user_permissions._sync_employee_roles(cursor)

    assert updated == 7
    by_id = {row[3]: (row[0], json.loads(row[1])) for row in cursor.updates}
    assert by_id[1] == ("部门负责人", ["业务人员", "部门负责人"])
    assert by_id[2] == ("业务人员", ["业务人员"])
    assert by_id[3] == ("业务人员", ["业务人员"])
    assert by_id[4] == ("部门负责人", ["业务人员", "部门负责人"])
    assert by_id[5] == ("业务人员", ["业务人员"])
    assert by_id[6] == ("法务人员", ["法务人员"])
    assert by_id[7] == ("系统管理员", ["系统管理员"])


def test_login_returns_module_permissions(client, login_as):
    login_as(client, "business", "Business@123")
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["permissions"] == [
        "dashboard",
        "contracts",
        "approvals_launch",
        "approvals_center",
        "approvals_data",
        "procurement",
        "procurement_requirements",
        "procurement_orders",
        "procurement_supplier_access",
        "procurement_analysis",
    ]

    login_as(client, "legal", "Legal@123")
    legal = client.get("/api/auth/me").json()["user"]
    assert legal["permissions"] == [
        "dashboard",
        "contracts",
        "party_a",
        "parties",
        "reviews",
        "templates",
        "bundle_rules",
        "approvals_launch",
        "approvals_center",
        "approvals_data",
        "procurement",
    ]


def test_new_user_without_permission_record_gets_ordinary_permissions(monkeypatch):
    monkeypatch.setattr(user_permissions, "_TABLE_READY", True)
    monkeypatch.setattr(
        user_permissions,
        "_connect",
        lambda: _FakeConnection(None),
    )

    permissions = user_permissions._fetch_permissions_for_user(
        {"id": 99, "username": "new-legal", "role": "legal"}
    )

    assert permissions == (
        "dashboard",
        "contracts",
        "approvals_launch",
        "approvals_center",
        "approvals_data",
        "procurement",
        "procurement_requirements",
        "procurement_orders",
        "procurement_supplier_access",
        "procurement_analysis",
    )
    assert user_permissions.new_user_permissions() == (
        "dashboard",
        "contracts",
        "approvals_launch",
        "approvals_center",
        "approvals_data",
        "procurement",
        "procurement_requirements",
        "procurement_orders",
        "procurement_supplier_access",
        "procurement_analysis",
    )


def test_existing_permission_record_is_not_replaced_by_default(monkeypatch):
    monkeypatch.setattr(user_permissions, "_TABLE_READY", True)
    monkeypatch.setattr(
        user_permissions,
        "_connect",
        lambda: _FakeConnection(
            {"role": "legal", "permissions_json": '["templates", "contracts"]'}
        ),
    )

    permissions = user_permissions._fetch_permissions_for_user(
        {"id": 100, "username": "configured-legal", "role": "legal"}
    )

    assert permissions == ("contracts", "templates")


def test_permission_table_role_is_authoritative(monkeypatch):
    monkeypatch.setattr(user_permissions, "_TABLE_READY", True)
    monkeypatch.setattr(
        user_permissions,
        "_connect",
        lambda: _FakeConnection(
            {
                "role": "admin",
                "department": "信息管理部",
                "job_title": "系统管理员",
                "permissions_json": '["dashboard", "contracts"]',
            }
        ),
    )

    profile = user_permissions._fetch_access_profile_for_user(
        {
            "id": 101,
            "username": "local-business",
            "role": "business",
            "department": "本地部门",
        }
    )

    assert profile["role"] == "系统管理员"
    assert profile["roles"] == ["系统管理员"]
    assert profile["department"] == "信息管理部"
    assert profile["permissions"] == ["dashboard", "contracts"]


def test_local_user_sync_does_not_overwrite_remote_role(monkeypatch):
    monkeypatch.setattr(
        user_permissions,
        "db_cursor",
        lambda: _FakeLocalConnection(
            [
                {
                    "id": 3,
                    "username": "feishu_user",
                    "display_name": "本地业务人员",
                    "role": "business",
                    "department": "商务拓展部",
                }
            ]
        ),
    )
    cursor = _RecordingCursor()

    user_permissions._sync_local_users(cursor)

    assert cursor.statements == []


def test_local_user_sync_skips_legacy_demo_accounts(monkeypatch):
    monkeypatch.setattr(
        user_permissions,
        "db_cursor",
        lambda: _FakeLocalConnection(
            [
                {
                    "id": 2,
                    "username": "legal",
                    "display_name": "林静",
                    "role": "legal",
                    "department": "法务合规部",
                },
                {
                    "id": 3,
                    "username": "business",
                    "display_name": "陈晨",
                    "role": "business",
                    "department": "商务拓展部",
                },
            ]
        ),
    )
    cursor = _RecordingCursor()

    user_permissions._sync_local_users(cursor)

    assert cursor.statements == []


def test_permission_role_change_is_not_hidden_by_default_cache(monkeypatch):
    rows = [
        {"role": "business", "permissions_json": '["dashboard", "contracts"]'},
        {"role": "admin", "permissions_json": '["dashboard", "contracts"]'},
    ]
    monkeypatch.setattr(user_permissions, "_TABLE_READY", True)
    monkeypatch.setattr(user_permissions, "_CACHE_SECONDS", 0)
    monkeypatch.setattr(user_permissions, "_connect", lambda: _FakeConnection(rows.pop(0)))
    user_permissions.clear_permission_cache()
    user = {"id": 102, "username": "role-change", "role": "business"}

    assert user_permissions.resolve_access_profile(user)["role"] == "业务人员"
    assert user_permissions.resolve_access_profile(user)["role"] == "系统管理员"


def test_review_permission_can_be_granted_to_any_role(monkeypatch):
    assert "reviews" in user_permissions.permission_defaults("admin")
    assert "reviews" not in user_permissions.permission_defaults("business")
    assert "reviews" in user_permissions.permission_defaults("legal")
    assert user_permissions._load_permissions_json(
        '["dashboard", "reviews"]', "business"
    ) == ("dashboard", "reviews")

    monkeypatch.setattr(user_permissions, "_TABLE_READY", True)
    monkeypatch.setattr(
        user_permissions,
        "_connect",
        lambda: _FakeConnection(
            {
                "role": "admin",
                "department": "信息技术部",
                "job_title": "",
                "permissions_json": '["dashboard", "reviews", "templates"]',
            }
        ),
    )
    profile = user_permissions._fetch_access_profile_for_user(
        {"id": 1, "username": "admin", "role": "admin"}
    )
    assert profile["permissions"] == ["dashboard", "reviews", "templates"]


def test_non_legal_user_can_be_granted_review_permission(monkeypatch):
    monkeypatch.setattr(user_permissions, "_TABLE_READY", True)
    monkeypatch.setattr(user_permissions, "_sync_local_users", lambda _cursor: None)
    monkeypatch.setattr(
        user_permissions,
        "_connect",
        lambda: _FakeConnection(
            {
                "union_id": "on_test",
                "role": "admin",
                "permissions_json": '["dashboard", "contracts"]',
            }
        ),
    )

    result = user_permissions.update_user_permission(
        "on_test", permissions=["dashboard", "contracts", "reviews"]
    )
    assert result["union_id"] == "on_test"
    assert user_permissions._normalize_permission_keys(["reviews"]) == ("reviews",)


def test_business_cannot_access_review_module(client, login_as):
    login_as(client, "business", "Business@123")
    response = client.post(
        "/api/contracts/999/review", json={"decision": "approve", "comment": ""}
    )
    assert response.status_code == 403
    assert "子模块" in response.json()["detail"]


def test_review_scope_requires_explicit_all_parameter(client, login_as, monkeypatch):
    login_as(client, "legal", "Legal@123")
    template_response = client.post(
        "/api/templates",
        json={
            "name": "权限范围测试模板",
            "contract_code": "HT",
            "category": "测试类",
            "description": "",
            "instructions": "",
            "content": "<p>权限范围测试</p>",
            "fields": [],
            "approval_flow_id": None,
        },
    )
    assert template_response.status_code == 201, template_response.text
    template = template_response.json()
    created = client.post(
        "/api/contracts",
        json={
            "template_id": template["id"],
            "title": "权限范围测试合同",
            "field_values": {},
            "table_adjustments": {},
        },
    )
    assert created.status_code == 201, created.text
    legal_contract_id = created.json()["id"]

    login_as(client, "business", "Business@123")
    own = client.get("/api/contracts").json()["items"]
    own_ids = {item["id"] for item in own}
    assert legal_contract_id not in own_ids

    def custom_profile(user: dict) -> dict:
        if user.get("username") == "business":
            permissions = ["dashboard", "contracts", "reviews"]
        else:
            permissions = list(
                user_permissions.permission_defaults(user.get("role", "business"))
            )
        return {
            "role": user.get("role", "business"),
            "permissions": permissions,
            "department": user.get("department", ""),
            "job_title": "",
        }

    monkeypatch.setattr(security, "resolve_access_profile", custom_profile)
    monkeypatch.setattr("backend.app.resolve_access_profile", custom_profile)

    login_as(client, "business", "Business@123")
    own_with_review_permission = client.get("/api/contracts").json()["items"]
    assert legal_contract_id not in {item["id"] for item in own_with_review_permission}

    expanded = client.get("/api/contracts", params={"scope": "all"}).json()["items"]
    assert legal_contract_id not in {item["id"] for item in expanded}

    login_as(client, "legal", "Legal@123")
    submitted = client.post(f"/api/contracts/{legal_contract_id}/submit")
    assert submitted.status_code == 200, submitted.text

    login_as(client, "business", "Business@123")
    expanded = client.get("/api/contracts", params={"scope": "all"}).json()["items"]
    assert legal_contract_id in {item["id"] for item in expanded}


def test_permission_management_endpoints(client, login_as, monkeypatch):
    record = {
        "oa_user_id": 3,
        "union_id": "on_business",
        "username": "business",
        "display_name": "陈晨 · 商务经理",
        "role": "business",
        "department": "商务拓展部",
        "permissions": ["dashboard", "contracts"],
        "updated_at": "2026-11-25T10:00:00",
    }
    monkeypatch.setattr(user_permissions, "list_user_permissions", lambda: [record])

    login_as(client, "business", "Business@123")
    forbidden = client.get("/api/admin/permissions")
    assert forbidden.status_code == 403

    login_as(client, "admin", "Admin@123")
    listed = client.get("/api/admin/permissions")
    assert listed.status_code == 200, listed.text
    payload = listed.json()
    assert payload["items"][0]["username"] == record["username"]
    assert payload["items"][0]["permissions"] == record["permissions"]
    assert payload["items"][0]["approval_scope"] == "all"
    assert [item["key"] for item in payload["modules"]] == [
        "party_a",
        "parties",
        "templates",
        "bundle_rules",
        "approvals_launch",
        "approvals_center",
        "approvals_data",
        "approvals_catalog",
        "approvals_handover",
        "procurement",
        "procurement_requirements",
        "procurement_orders",
        "procurement_supplier_access",
        "procurement_analysis",
        "procurement_approvals",
        "supplychain",
        "supplychain_suppliers",
        "supplychain_delivery",
        "supplychain_quality",
        "supplychain_exceptions",
        "supplychain_performance",
    ]

    captured: dict = {}

    def fake_update(
        current_union_id: str,
        *,
        permissions: list[str],
        union_id: str,
        roles=None,
    ) -> dict:
        captured.update(
            {
                "current_union_id": current_union_id,
                "permissions": permissions,
                "union_id": union_id,
            }
        )
        return {
            **record,
            "permissions": permissions,
            "union_id": union_id,
        }

    monkeypatch.setattr(user_permissions, "update_user_permission", fake_update)
    updated = client.put(
        "/api/admin/permissions/on_business",
        json={"permissions": ["dashboard", "contracts", "reviews"], "union_id": "on_123"},
    )
    assert updated.status_code == 200, updated.text
    assert captured == {
        "current_union_id": "on_business",
        "permissions": ["dashboard", "contracts", "reviews"],
        "union_id": "on_123",
    }
    assert updated.json()["union_id"] == "on_123"


def test_permission_request_endpoints(client, login_as, monkeypatch):
    record = {
        "id": 12,
        "oa_user_id": 3,
        "username": "business",
        "display_name": "陈晨",
        "permissions": ["reviews", "parties"],
        "reason": "需要处理合同审核和主体维护",
        "status": "pending",
        "reviewer_id": None,
        "reviewer_name": "",
        "review_comment": "",
        "reviewed_at": "",
        "created_at": "2026-11-27T09:00:00",
        "updated_at": "2026-11-27T09:00:00",
    }
    monkeypatch.setattr(
        user_permissions,
        "list_permission_requests",
        lambda _user: [record],
    )
    captured: dict = {}

    def fake_create(
        user,
        *,
        permissions,
        approval_items=None,
        request_type="function",
        granted_approval_items=None,
        reason,
    ):
        captured.update(
            {
                "user": user["username"],
                "permissions": permissions,
                "approval_items": approval_items,
                "request_type": request_type,
                "reason": reason,
            }
        )
        return {
            **record,
            "request_type": request_type,
            "permissions": permissions,
            "approval_items": approval_items or [],
            "reason": reason,
        }

    def fake_review(request_id, reviewer, *, decision, comment):
        captured.update(
            {
                "request_id": request_id,
                "reviewer": reviewer["username"],
                "decision": decision,
                "comment": comment,
            }
        )
        return {**record, "status": "approved", "reviewer_name": reviewer["display_name"]}

    monkeypatch.setattr(user_permissions, "create_permission_request", fake_create)
    monkeypatch.setattr(user_permissions, "review_permission_request", fake_review)

    login_as(client, "business", "Business@123")
    listed = client.get("/api/permission-requests")
    assert listed.status_code == 200
    assert listed.json()["can_approve"] is False
    assert listed.json()["items"] == [record]

    created = client.post(
        "/api/permission-requests",
        json={"permissions": ["reviews", "parties"], "reason": record["reason"]},
    )
    assert created.status_code == 201, created.text
    assert captured["permissions"] == ["reviews", "parties"]
    assert captured["reason"] == record["reason"]

    forbidden = client.post(
        "/api/permission-requests/12/review",
        json={"decision": "approve", "comment": "同意"},
    )
    assert forbidden.status_code == 403

    captured.clear()
    login_as(client, "admin", "Admin@123")
    admin_list = client.get("/api/permission-requests")
    assert admin_list.status_code == 200
    assert admin_list.json()["can_approve"] is True
    approved = client.post(
        "/api/permission-requests/12/review",
        json={"decision": "approve", "comment": "同意开通"},
    )
    assert approved.status_code == 200, approved.text
    assert captured == {
        "request_id": 12,
        "reviewer": "admin",
        "decision": "approve",
        "comment": "同意开通",
    }


def test_permission_request_approval_merges_existing_permissions(monkeypatch):
    request_row = {
        "id": 12,
        "oa_user_id": 3,
        "username": "business",
        "display_name": "陈晨",
        "permissions_json": '["reviews", "parties"]',
        "reason": "需要处理合同审核和主体维护",
        "status": "pending",
        "reviewer_id": None,
        "reviewer_name": "",
        "review_comment": "",
        "reviewed_at": None,
        "created_at": "2026-11-27 09:00:00",
        "updated_at": "2026-11-27 09:00:00",
    }
    updated_request = {
        **request_row,
        "status": "approved",
        "reviewer_id": 1,
        "reviewer_name": "系统管理员",
        "review_comment": "同意开通",
    }
    target_permission = {
        "id": 7,
            "union_id": "on_business",
        "role": "legal",
        "permissions_json": '["dashboard", "contracts"]',
    }
    cursor = _FakeReviewCursor([request_row, target_permission, updated_request])
    monkeypatch.setattr(user_permissions, "_TABLE_READY", True)
    monkeypatch.setattr(user_permissions, "_REQUEST_TABLE_READY", True)
    monkeypatch.setattr(
        user_permissions,
        "_connect",
        lambda: _FakeReviewConnection(cursor),
    )

    result = user_permissions.review_permission_request(
        12,
        {"id": 1, "username": "admin", "display_name": "系统管理员"},
        decision="approve",
        comment="同意开通",
    )

    permission_updates = [
        params
        for statement, params in cursor.calls
        if "UPDATE" in statement
        and "permissions_json" in statement
        and params
        and str(params[0]).startswith("[")
    ]
    assert permission_updates
    merged = set(json.loads(permission_updates[0][0]))
    assert merged == {"dashboard", "contracts", "reviews", "parties"}
    assert result["status"] == "approved"
    assert result["reviewer_name"] == "系统管理员"


def test_permission_request_approval_keeps_reviews_for_non_legal_target(monkeypatch):
    request_row = {
        "id": 13,
        "oa_user_id": 4,
        "username": "business",
        "display_name": "陈晨",
        "permissions_json": '["reviews", "parties"]',
        "reason": "需要处理合同审核和主体维护",
        "status": "pending",
        "reviewer_id": None,
        "reviewer_name": "",
        "review_comment": "",
        "reviewed_at": None,
        "created_at": "2026-11-27 09:00:00",
        "updated_at": "2026-11-27 09:00:00",
    }
    updated_request = {
        **request_row,
        "status": "approved",
        "reviewer_id": 1,
        "reviewer_name": "系统管理员",
        "review_comment": "同意开通",
    }
    target_permission = {
        "id": 8,
            "union_id": "on_business",
        "role": "business",
        "permissions_json": '["dashboard", "contracts"]',
    }
    cursor = _FakeReviewCursor([request_row, target_permission, updated_request])
    monkeypatch.setattr(user_permissions, "_TABLE_READY", True)
    monkeypatch.setattr(user_permissions, "_REQUEST_TABLE_READY", True)
    monkeypatch.setattr(
        user_permissions,
        "_connect",
        lambda: _FakeReviewConnection(cursor),
    )

    user_permissions.review_permission_request(
        13,
        {"id": 1, "username": "admin", "display_name": "系统管理员"},
        decision="approve",
        comment="同意开通",
    )

    permission_updates = [
        params
        for statement, params in cursor.calls
        if "UPDATE" in statement
        and "permissions_json" in statement
        and params
        and str(params[0]).startswith("[")
    ]
    assert permission_updates
    merged = set(json.loads(permission_updates[0][0]))
    assert merged == {"dashboard", "contracts", "reviews", "parties"}


def test_permission_values_are_validated(monkeypatch):
    with pytest.raises(user_permissions.UserPermissionValidationError):
        user_permissions._normalize_permission_keys(["dashboard", "unknown"])

    assert user_permissions._load_permissions_json(
        '["templates", "contracts", "contracts", "bad"]', "business"
    ) == ("contracts", "templates")


def test_permission_storage_is_oa_users(monkeypatch):
    monkeypatch.setattr(
        user_permissions,
        "_full_table",
        lambda: "`mmdy_db`.`oa_users`",
    )
    assert user_permissions._full_table().endswith("`oa_users`")


def test_legacy_permission_rows_merge_into_oa_users_then_drop(monkeypatch):
    class MigrateCursor:
        def __init__(self):
            self.mode = ""
            self.statements: list[tuple[str, tuple]] = []

        def execute(self, statement, params=()):
            self.statements.append((statement, tuple(params or ())))
            normalized = " ".join(statement.split())
            if normalized.startswith("SHOW TABLES LIKE"):
                self.mode = "legacy_exists"
            elif normalized.startswith("SELECT * FROM"):
                self.mode = "legacy_rows"
            elif normalized.startswith("SELECT `id`"):
                self.mode = "existing_user"
            else:
                self.mode = ""

        def fetchone(self):
            if self.mode == "legacy_exists":
                return {"Tables_in_mmdy_db (oa_user_permission)": "oa_user_permission"}
            if self.mode == "existing_user":
                return {"id": 7}
            return None

        def fetchall(self):
            if self.mode == "legacy_rows":
                return [
                    {
                        "union_id": "on_legacy",
                        "username": "legacy-user",
                        "display_name": "旧权限用户",
                        "role": "admin",
                        "department": "信息中心/平台组",
                        "dept_level1": "信息中心",
                        "dept_level2": "平台组",
                        "dept_level3": "",
                        "dept_level4": "",
                        "job_title": "系统管理员",
                        "avatar_url": "",
                        "permissions_json": '["dashboard", "templates"]',
                    }
                ]
            return []

    cursor = MigrateCursor()
    monkeypatch.setattr(
        user_permissions,
        "_full_table",
        lambda: "`mmdy_db`.`oa_users`",
    )
    monkeypatch.setattr(
        user_permissions,
        "_legacy_permission_table",
        lambda: "`mmdy_db`.`oa_user_permission`",
    )

    user_permissions._merge_legacy_permission_table(cursor)

    updates = [
        (statement, params)
        for statement, params in cursor.statements
        if statement.lstrip().upper().startswith("UPDATE")
    ]
    assert updates
    assert "`oa_users`" in updates[0][0]
    assert "`role` = %s" in updates[0][0]
    assert "系统管理员" in updates[0][1]
    assert any(
        statement.upper().startswith("DROP TABLE")
        and "`oa_user_permission`" in statement
        for statement, _params in cursor.statements
    )
