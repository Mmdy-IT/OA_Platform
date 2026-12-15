from __future__ import annotations

import json
import os
import re
import threading
import time
from datetime import datetime
from typing import Any

import pymysql

from .config import get_database_name, get_table_name
from .db import active_backend, db_cursor
from .feishu import FeishuAuthError, get_feishu_client
from .party_db import connection_config
from .roles import (
    DEFAULT_ROLE_NAMES,
    ROLE_ADMIN,
    ROLE_BUSINESS,
    ROLE_DEPARTMENT_HEAD,
    ROLE_LEGAL,
    has_any_role,
    legacy_role_key,
    normalize_role,
    normalize_roles,
    primary_role,
    roles_from_values,
)


class UserPermissionError(RuntimeError):
    """Raised when the external permission table cannot be accessed."""


class UserPermissionNotFound(UserPermissionError):
    """Raised when a permission record does not exist."""


class UserPermissionConflict(UserPermissionError):
    """Raised when a union_id is already bound to another user."""


class UserPermissionValidationError(UserPermissionError):
    """Raised when submitted permission data is invalid."""


class FeishuProvisionError(UserPermissionError):
    """Raised when a Feishu identity cannot be mapped to an OA user."""


DEFAULT_MODULES: list[dict[str, Any]] = [
    {
        "module_key": "dashboard",
        "parent_key": "",
        "label": "工作台",
        "group_name": "工作台",
        "kind": "page",
        "description": "查看个人待办、合同概览与最近流转。",
        "menu_path": "/dashboard",
        "icon": "DashboardOutlined",
        "sort_order": 10,
        "configurable": 0,
        "admin_only": 0,
        "visible_scope": "all",
        "permission_key": "dashboard",
        "default_roles": ["admin", "legal", "business"],
        "status": "enabled",
    },
    {
        "module_key": "contract-management",
        "parent_key": "",
        "label": "合同管理",
        "group_name": "合同管理",
        "kind": "group",
        "description": "",
        "menu_path": "",
        "icon": "FileTextOutlined",
        "sort_order": 20,
        "configurable": 0,
        "admin_only": 0,
        "visible_scope": "all",
        "permission_key": "",
        "default_roles": [],
        "status": "enabled",
    },
    {
        "module_key": "contracts",
        "parent_key": "contract-management",
        "label": "合同功能（内部）",
        "group_name": "合同管理",
        "kind": "page",
        "description": "合同创建、查看、提交和下载的内部权限，不在功能权限中单独展示。",
        "menu_path": "",
        "icon": "FileTextOutlined",
        "sort_order": 10,
        "configurable": 0,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "contracts",
        "default_roles": ["admin", "legal", "business"],
        "status": "enabled",
    },
    {
        "module_key": "party_a",
        "parent_key": "contract-management",
        "label": "甲方主体信息",
        "group_name": "合同管理",
        "kind": "page",
        "description": "查看、搜索并维护甲方主体及主体编号。",
        "menu_path": "/party-a",
        "icon": "TeamOutlined",
        "sort_order": 20,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "party_a",
        "default_roles": ["admin", "legal"],
        "status": "enabled",
    },
    {
        "module_key": "parties",
        "parent_key": "contract-management",
        "label": "乙方主体信息",
        "group_name": "合同管理",
        "kind": "page",
        "description": "查看、搜索和新增公司主体信息。",
        "menu_path": "/parties",
        "icon": "TeamOutlined",
        "sort_order": 30,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "parties",
        "default_roles": ["admin", "legal"],
        "status": "enabled",
    },
    {
        "module_key": "reviews",
        "parent_key": "contract-management",
        "label": "合同审核（内部）",
        "group_name": "合同管理",
        "kind": "page",
        "description": "合同详情、审核与 PDF 下载的内部权限，不在功能权限中单独展示。",
        "menu_path": "",
        "icon": "AuditOutlined",
        "sort_order": 40,
        "configurable": 0,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "reviews",
        "default_roles": ["admin", "legal"],
        "status": "enabled",
    },
    {
        "module_key": "templates",
        "parent_key": "contract-management",
        "label": "合同模板",
        "group_name": "合同管理",
        "kind": "page",
        "description": "新增、编辑、导入、归档和删除合同模板。",
        "menu_path": "/templates",
        "icon": "FileProtectOutlined",
        "sort_order": 50,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "templates",
        "default_roles": ["admin", "legal"],
        "status": "enabled",
    },
    {
        "module_key": "bundle_rules",
        "parent_key": "contract-management",
        "label": "合同包规则",
        "group_name": "合同管理",
        "kind": "page",
        "description": "维护主合同与通用合同的配套规则。",
        "menu_path": "/bundle-rules",
        "icon": "LinkOutlined",
        "sort_order": 60,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "bundle_rules",
        "default_roles": ["admin", "legal"],
        "status": "enabled",
    },
    {
        "module_key": "approval-management",
        "parent_key": "",
        "label": "审批管理",
        "group_name": "审批管理",
        "kind": "group",
        "description": "",
        "menu_path": "",
        "icon": "AppstoreOutlined",
        "sort_order": 30,
        "configurable": 0,
        "admin_only": 0,
        "visible_scope": "all",
        "permission_key": "",
        "default_roles": [],
        "status": "enabled",
    },
    {
        "module_key": "approvals_launch",
        "parent_key": "approval-management",
        "label": "发起审批",
        "group_name": "审批管理",
        "kind": "page",
        "description": "发起合同审批和其他自定义审批。",
        "menu_path": "/approvals/launch",
        "icon": "FormOutlined",
        "sort_order": 20,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "approvals_launch",
        "default_roles": ["admin", "legal", "business"],
        "status": "enabled",
    },
    {
        "module_key": "approvals_center",
        "parent_key": "approval-management",
        "label": "审批中心",
        "group_name": "审批管理",
        "kind": "page",
        "description": "查看待办、已办、抄送和已发起审批。",
        "menu_path": "/approvals/center",
        "icon": "AuditOutlined",
        "sort_order": 30,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "approvals_center",
        "default_roles": ["admin", "legal", "business"],
        "status": "enabled",
    },
    {
        "module_key": "approvals_data",
        "parent_key": "approval-management",
        "label": "数据管理",
        "group_name": "审批管理",
        "kind": "page",
        "description": "查看和筛选审批数据。",
        "menu_path": "/approvals/data",
        "icon": "DatabaseOutlined",
        "sort_order": 40,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "approvals_data",
        "default_roles": ["admin", "legal", "business"],
        "status": "enabled",
    },
    {
        "module_key": "approvals_catalog",
        "parent_key": "approval-management",
        "label": "审批管理",
        "group_name": "审批管理",
        "kind": "page",
        "description": "维护审批目录、表单和基础配置。",
        "menu_path": "/approvals/catalog",
        "icon": "CheckSquareOutlined",
        "sort_order": 50,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "approvals_catalog",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "approvals_handover",
        "parent_key": "approval-management",
        "label": "审批交接",
        "group_name": "审批管理",
        "kind": "page",
        "description": "将待办和审批身份交接给其他人员。",
        "menu_path": "/approvals/handover",
        "icon": "SwapOutlined",
        "sort_order": 60,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "approvals_handover",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "procurement-management",
        "parent_key": "",
        "label": "采购管理",
        "group_name": "采购管理",
        "kind": "group",
        "description": "",
        "menu_path": "",
        "icon": "ShoppingCartOutlined",
        "sort_order": 40,
        "configurable": 0,
        "admin_only": 0,
        "visible_scope": "all",
        "permission_key": "",
        "default_roles": [],
        "status": "enabled",
    },
    {
        "module_key": "procurement_requirements",
        "parent_key": "procurement-management",
        "label": "采购需求",
        "group_name": "采购管理",
        "kind": "page",
        "description": "新建、编辑、提交采购需求并跟推进度。",
        "menu_path": "/procurement/requirements",
        "icon": "FormOutlined",
        "sort_order": 20,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "procurement_requirements",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "procurement_orders",
        "parent_key": "procurement-management",
        "label": "采购订单",
        "group_name": "采购管理",
        "kind": "page",
        "description": "新建、编辑、审批采购订单并预留金蝶同步。",
        "menu_path": "/procurement/orders",
        "icon": "FileTextOutlined",
        "sort_order": 30,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "procurement_orders",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "procurement_supplier_access",
        "parent_key": "procurement-management",
        "label": "供应商准入",
        "group_name": "采购管理",
        "kind": "page",
        "description": "提交和审批新供应商准入申请。",
        "menu_path": "/procurement/admissions",
        "icon": "TeamOutlined",
        "sort_order": 40,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "procurement_supplier_access",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "procurement_analysis",
        "parent_key": "procurement-management",
        "label": "采购分析",
        "group_name": "采购管理",
        "kind": "page",
        "description": "按供应商和月份查看采购金额与订单结构。",
        "menu_path": "/procurement/analysis",
        "icon": "DatabaseOutlined",
        "sort_order": 50,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "procurement_analysis",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "procurement_approvals",
        "parent_key": "procurement-management",
        "label": "采购审批",
        "group_name": "采购管理",
        "kind": "page",
        "description": "审批采购需求、采购订单和供应商准入，不在菜单中单独显示。",
        "menu_path": "",
        "icon": "AuditOutlined",
        "sort_order": 60,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "procurement_approvals",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "supplychain-management",
        "parent_key": "",
        "label": "供应链管理",
        "group_name": "供应链管理",
        "kind": "group",
        "description": "",
        "menu_path": "",
        "icon": "ApartmentOutlined",
        "sort_order": 50,
        "configurable": 0,
        "admin_only": 0,
        "visible_scope": "all",
        "permission_key": "",
        "default_roles": [],
        "status": "enabled",
    },
    {
        "module_key": "supplychain_suppliers",
        "parent_key": "supplychain-management",
        "label": "供应商档案",
        "group_name": "供应链管理",
        "kind": "page",
        "description": "维护供应商内部档案、等级和合作状态。",
        "menu_path": "/supplychain/suppliers",
        "icon": "TeamOutlined",
        "sort_order": 20,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "supplychain_suppliers",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "supplychain_delivery",
        "parent_key": "supplychain-management",
        "label": "交付监控",
        "group_name": "供应链管理",
        "kind": "page",
        "description": "跟踪采购订单交付进度、延期和风险。",
        "menu_path": "/supplychain/delivery",
        "icon": "SwapOutlined",
        "sort_order": 30,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "supplychain_delivery",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "supplychain_quality",
        "parent_key": "supplychain-management",
        "label": "质量看板",
        "group_name": "供应链管理",
        "kind": "page",
        "description": "记录和查看来料、过程、成品检验结果。",
        "menu_path": "/supplychain/quality",
        "icon": "FileProtectOutlined",
        "sort_order": 40,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "supplychain_quality",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "supplychain_exceptions",
        "parent_key": "supplychain-management",
        "label": "异常待办",
        "group_name": "供应链管理",
        "kind": "page",
        "description": "记录交付、质量和其他供应链异常并跟进关闭。",
        "menu_path": "/supplychain/exceptions",
        "icon": "AuditOutlined",
        "sort_order": 50,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "supplychain_exceptions",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "supplychain_performance",
        "parent_key": "supplychain-management",
        "label": "供应商绩效",
        "group_name": "供应链管理",
        "kind": "page",
        "description": "按周期维护供应商 OTIF、合格率和响应率评分。",
        "menu_path": "/supplychain/performance",
        "icon": "DashboardOutlined",
        "sort_order": 60,
        "configurable": 1,
        "admin_only": 0,
        "visible_scope": "permission",
        "permission_key": "supplychain_performance",
        "default_roles": ["admin"],
        "status": "enabled",
    },
    {
        "module_key": "system-management",
        "parent_key": "",
        "label": "系统管理",
        "group_name": "系统管理",
        "kind": "group",
        "description": "",
        "menu_path": "",
        "icon": "SettingOutlined",
        "sort_order": 60,
        "configurable": 0,
        "admin_only": 0,
        "visible_scope": "all",
        "permission_key": "",
        "default_roles": [],
        "status": "enabled",
    },
    {
        "module_key": "permission_requests",
        "parent_key": "system-management",
        "label": "权限申请",
        "group_name": "系统管理",
        "kind": "page",
        "description": "提交功能权限和审批权限申请。",
        "menu_path": "/permission-requests",
        "icon": "FormOutlined",
        "sort_order": 10,
        "configurable": 0,
        "admin_only": 0,
        "visible_scope": "all",
        "permission_key": "",
        "default_roles": ["admin", "legal", "business"],
        "status": "enabled",
    },
    {
        "module_key": "admin_permissions",
        "parent_key": "system-management",
        "label": "员工管理",
        "group_name": "系统管理",
        "kind": "page",
        "description": "配置人员功能权限和审批权限。",
        "menu_path": "/admin/permissions",
        "icon": "SafetyCertificateOutlined",
        "sort_order": 20,
        "configurable": 0,
        "admin_only": 1,
        "visible_scope": "admin",
        "permission_key": "",
        "default_roles": ["admin"],
        "status": "enabled",
    },
]

MODULES = DEFAULT_MODULES

V2_MODULE_KEYS = frozenset(
    {
        "approvals_launch",
        "approvals_center",
        "approvals_data",
    }
)

INTERNAL_PERMISSION_KEYS = frozenset({"dashboard", "contracts", "reviews"})

ROLE_DEFAULT_PERMISSIONS: dict[str, tuple[str, ...]] = {
    "admin": (
        "dashboard", "contracts", "party_a", "parties", "reviews", "templates",
        "approvals_launch", "approvals_center",
        "approvals_data", "approvals_catalog", "approvals_handover",
        "procurement_requirements", "procurement_orders",
        "procurement_supplier_access", "procurement_analysis",
        "procurement_approvals",
        "supplychain_suppliers", "supplychain_delivery",
        "supplychain_quality", "supplychain_exceptions", "supplychain_performance",
    ),
    "legal": (
        "dashboard", "contracts", "party_a", "parties", "reviews", "templates",
        "approvals_launch", "approvals_center",
        "approvals_data",
    ),
    "business": (
        "dashboard", "contracts", "approvals_launch", "approvals_center",
        "approvals_data",
    ),
}

NEW_USER_PERMISSIONS: tuple[str, ...] = ROLE_DEFAULT_PERMISSIONS["business"]

DEPARTMENT_HEAD_ROLE = ROLE_DEPARTMENT_HEAD
DEPARTMENT_HEAD_TARGET_SUPERVISOR = "赵子涵"
DEPARTMENT_HEAD_EXCLUDED_DEPARTMENTS = frozenset({"财务中心", "IP部"})
DEPARTMENT_HEAD_EXCLUDED_USERNAMES = frozenset({"mmdy000005"})  # 马骏
DEPARTMENT_HEAD_FIXED_USERNAMES = frozenset({"mmdy001507"})  # 陈子凡

_IDENTIFIER_RE = re.compile(r"^[A-Za-z0-9_]+$")
_TABLE_READY = False
_REQUEST_TABLE_READY = False
_DEPARTMENT_READY = False
_EMPLOYEE_SYNC_READY = False
_CACHE_LOCK = threading.Lock()
_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_CACHE_SECONDS = max(float(os.getenv("OA_PERMISSION_CACHE_SECONDS", "0")), 0.0)
_MODULE_CACHE: list[dict[str, Any]] = []
_MODULE_CACHE_AT = 0.0
_MODULE_CACHE_SECONDS = 30.0

DEPARTMENT_LEVEL_COLUMNS = (
    ("dept_level1", "一级部门"),
    ("dept_level2", "二级部门"),
    ("dept_level3", "三级部门"),
    ("dept_level4", "四级部门"),
)


def permission_defaults(role: str) -> tuple[str, ...]:
    role_name = normalize_role(role)
    modules = module_definitions()
    if modules:
        order = module_order_map()
        keys = [
            str(item["module_key"])
            for item in modules
            if item.get("kind") == "page"
            and item.get("status") == "enabled"
            and (
                item.get("configurable")
                or item.get("module_key") in INTERNAL_PERMISSION_KEYS
            )
            and role_name
            in normalize_roles(item.get("default_roles") or [])
        ]
        if keys:
            return tuple(
                sorted(set(keys), key=lambda key: order.get(key, 9999))
            )
    return ROLE_DEFAULT_PERMISSIONS.get(
        legacy_role_key(role_name), ROLE_DEFAULT_PERMISSIONS["business"]
    )


def new_user_permissions() -> tuple[str, ...]:
    return permission_defaults("business")


def _identifier(value: str, label: str) -> str:
    if not _IDENTIFIER_RE.fullmatch(value):
        raise UserPermissionError(f"{label}配置不正确")
    return f"`{value}`"


def _full_table() -> str:
    database = get_database_name()
    table = get_table_name("users", "OA_USERS_TABLE", "oa_users")
    return f"{_identifier(database, '人员数据库')}.{_identifier(table, '人员数据表')}"


def _legacy_permission_table() -> str:
    database = get_database_name()
    table = get_table_name(
        "user_permission",
        "OA_USER_PERMISSION_TABLE",
        "oa_user_permission",
    )
    return f"{_identifier(database, '旧人员权限数据库')}.{_identifier(table, '旧人员权限数据表')}"


def _employee_table() -> str:
    database = get_database_name()
    table = get_table_name("employee", "OA_EMPLOYEE_TABLE", "mmdy_employee_info")
    return f"{_identifier(database, '员工数据库')}.{_identifier(table, '员工数据表')}"


def _approval_task_table() -> str:
    database = get_database_name()
    table = get_table_name(
        "contract_approval_tasks",
        "OA_CONTRACT_APPROVAL_TASKS_TABLE",
        "oa_contract_approval_tasks",
    )
    return f"{_identifier(database, '审批任务数据库')}.{_identifier(table, '审批任务数据表')}"


def _request_table() -> str:
    database = get_database_name()
    table = get_table_name(
        "permission_request",
        "OA_PERMISSION_REQUEST_TABLE",
        "oa_permission_request",
    )
    return f"{_identifier(database, '权限申请数据库')}.{_identifier(table, '权限申请数据表')}"


def _connect():
    return pymysql.connect(**connection_config())


def _permission_module_table() -> str:
    database = get_database_name()
    table = get_table_name(
        "permission_module",
        "OA_PERMISSION_MODULE_TABLE",
        "oa_permission_module",
    )
    return f"{_identifier(database, '模块权限数据库')}.{_identifier(table, '模块权限数据表')}"


def _ensure_permission_module_table(cursor) -> None:
    table = _permission_module_table()
    cursor.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {table} (
          `module_key` VARCHAR(64) NOT NULL,
          `parent_key` VARCHAR(64) NOT NULL DEFAULT '',
          `label` VARCHAR(100) NOT NULL,
          `group_name` VARCHAR(100) NOT NULL DEFAULT '',
          `kind` VARCHAR(20) NOT NULL DEFAULT 'page',
          `description` VARCHAR(500) NOT NULL DEFAULT '',
          `menu_path` VARCHAR(255) NOT NULL DEFAULT '',
          `icon` VARCHAR(64) NOT NULL DEFAULT '',
          `sort_order` INT NOT NULL DEFAULT 0,
          `configurable` TINYINT NOT NULL DEFAULT 1,
          `admin_only` TINYINT NOT NULL DEFAULT 0,
          `visible_scope` VARCHAR(20) NOT NULL DEFAULT 'permission',
          `permission_key` VARCHAR(64) NOT NULL DEFAULT '',
          `default_roles_json` VARCHAR(200) NOT NULL DEFAULT '[]',
          `status` VARCHAR(20) NOT NULL DEFAULT 'enabled',
          `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`module_key`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='OA 功能模块注册表'
        """
    )
    cursor.execute(f"SELECT COUNT(*) AS total FROM {table}")
    total = int((cursor.fetchone() or {}).get("total") or 0)
    cursor.execute(
        f"""
        UPDATE {table}
           SET `label` = '合同功能（内部）',
               `description` = '合同创建、查看、提交和下载的内部权限，不在功能权限中单独展示。',
               `configurable` = 0
         WHERE `module_key` = 'contracts' AND `configurable` = 1
        """
    )
    cursor.execute(
        f"""
        UPDATE {table}
           SET `label` = '合同审核（内部）',
               `description` = '合同详情、审核与 PDF 下载的内部权限，不在功能权限中单独展示。',
               `configurable` = 0
         WHERE `module_key` = 'reviews' AND `configurable` = 1
        """
    )
    cursor.execute(
        f"""
        UPDATE {table}
           SET `configurable` = 1,
               `admin_only` = 0,
               `visible_scope` = 'permission',
               `permission_key` = 'bundle_rules'
         WHERE `module_key` = 'bundle_rules'
        """
    )
    cursor.execute(
        f"""
        UPDATE {table}
           SET `configurable` = 1,
               `admin_only` = 0,
               `visible_scope` = 'permission'
         WHERE `module_key` IN ('approvals_catalog', 'approvals_handover')
        """
    )
    cursor.execute(
        f"""
        UPDATE {table}
           SET `default_roles_json` = '["admin"]'
         WHERE `module_key` IN (
            'procurement_requirements',
            'procurement_orders',
            'procurement_supplier_access',
            'procurement_analysis',
            'procurement_approvals',
            'supplychain_suppliers',
            'supplychain_delivery',
            'supplychain_quality',
            'supplychain_exceptions',
            'supplychain_performance'
         )
        """
    )
    cursor.execute(
        f"""
        UPDATE {table}
           SET `status` = 'disabled'
         WHERE `module_key` = 'approval_flows'
        """
    )
    cursor.execute(
        f"""
        UPDATE {table}
           SET `label` = '员工管理',
               `description` = '管理员工角色、功能权限和审批权限。'
         WHERE `module_key` = 'admin_permissions'
        """
    )
    cursor.execute(
        f"SELECT `module_key`, `default_roles_json` FROM {table}"
    )
    for row in cursor.fetchall():
        current = _parse_json_list(row.get("default_roles_json"))
        normalized = normalize_roles(current)
        if current == normalized:
            continue
        cursor.execute(
            f"UPDATE {table} SET `default_roles_json` = %s "
            "WHERE `module_key` = %s",
            (
                json.dumps(normalized, ensure_ascii=False),
                str(row.get("module_key") or ""),
            ),
        )
    cursor.execute(
        f"""
        DELETE FROM {table}
         WHERE `module_key` IN ('procurement', 'supplychain')
        """
    )
    for item in DEFAULT_MODULES:
        cursor.execute(
            f"""
            INSERT IGNORE INTO {table} (
                `module_key`, `parent_key`, `label`, `group_name`, `kind`,
                `description`, `menu_path`, `icon`, `sort_order`,
                `configurable`, `admin_only`, `visible_scope`,
                `permission_key`, `default_roles_json`, `status`
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                item["module_key"],
                item.get("parent_key") or "",
                item["label"],
                item.get("group_name") or "",
                item.get("kind") or "page",
                item.get("description") or "",
                item.get("menu_path") or "",
                item.get("icon") or "",
                int(item.get("sort_order") or 0),
                1 if item.get("configurable") else 0,
                1 if item.get("admin_only") else 0,
                item.get("visible_scope") or "permission",
                item.get("permission_key") or "",
                json.dumps(
                    normalize_roles(item.get("default_roles") or []),
                    ensure_ascii=False,
                ),
                item.get("status") or "enabled",
            ),
        )


def _module_record(row: dict) -> dict[str, Any]:
    try:
        roles = json.loads(str(row.get("default_roles_json") or "[]"))
    except (json.JSONDecodeError, TypeError):
        roles = []
    return {
        "module_key": str(row.get("module_key") or ""),
        "parent_key": str(row.get("parent_key") or ""),
        "label": str(row.get("label") or ""),
        "group_name": str(row.get("group_name") or ""),
        "kind": str(row.get("kind") or "page"),
        "description": str(row.get("description") or ""),
        "menu_path": str(row.get("menu_path") or ""),
        "icon": str(row.get("icon") or ""),
        "sort_order": int(row.get("sort_order") or 0),
        "configurable": bool(row.get("configurable")),
        "admin_only": bool(row.get("admin_only")),
        "visible_scope": str(row.get("visible_scope") or "permission"),
        "permission_key": str(row.get("permission_key") or ""),
        "default_roles": normalize_roles(roles),
        "status": str(row.get("status") or "enabled"),
    }


def clear_module_cache() -> None:
    global _MODULE_CACHE, _MODULE_CACHE_AT
    _MODULE_CACHE = []
    _MODULE_CACHE_AT = 0.0


def list_permission_modules(include_disabled: bool = False) -> list[dict[str, Any]]:
    global _MODULE_CACHE, _MODULE_CACHE_AT
    now = time.monotonic()
    if not _MODULE_CACHE or now - _MODULE_CACHE_AT > _MODULE_CACHE_SECONDS:
        table = _permission_module_table()
        connection = None
        try:
            connection = _connect()
            with connection.cursor() as cursor:
                _ensure_permission_module_table(cursor)
                cursor.execute(
                    f"""
                    SELECT `module_key`, `parent_key`, `label`, `group_name`,
                           `kind`, `description`, `menu_path`, `icon`,
                           `sort_order`, `configurable`, `admin_only`,
                           `visible_scope`, `permission_key`,
                           `default_roles_json`, `status`
                      FROM {table}
                     ORDER BY `sort_order` ASC, `module_key` ASC
                    """
                )
                rows = cursor.fetchall()
        except pymysql.MySQLError as exc:
            raise UserPermissionError("功能模块表连接失败，请稍后重试") from exc
        finally:
            if connection is not None:
                connection.close()
        _MODULE_CACHE = [_module_record(row) for row in rows]
        _MODULE_CACHE_AT = now
    return [
        dict(item)
        for item in _MODULE_CACHE
        if include_disabled or item.get("status") == "enabled"
    ]


def module_definitions() -> list[dict[str, Any]]:
    try:
        return list_permission_modules(include_disabled=False)
    except UserPermissionError:
        return [
            {
                **item,
                "status": item.get("status") or "enabled",
                "default_roles": normalize_roles(item.get("default_roles") or []),
            }
            for item in DEFAULT_MODULES
        ]


def module_key_set() -> set[str]:
    return {
        str(item["module_key"])
        for item in module_definitions()
        if item.get("kind") == "page"
        and (
            item.get("configurable")
            or item.get("module_key") in INTERNAL_PERMISSION_KEYS
        )
    }


def module_order_map() -> dict[str, int]:
    modules = module_definitions()
    by_key = {str(item["module_key"]): item for item in modules}

    def rank(item: dict[str, Any]) -> tuple[int, int, str]:
        if item.get("kind") == "group":
            return (
                int(item.get("sort_order") or 0),
                0,
                str(item.get("module_key") or ""),
            )
        parent = by_key.get(str(item.get("parent_key") or ""))
        group_order = (
            int(parent.get("sort_order") or 0)
            if parent
            else int(item.get("sort_order") or 0)
        )
        return (
            group_order,
            int(item.get("sort_order") or 0),
            str(item.get("module_key") or ""),
        )

    ordered = sorted(modules, key=rank)
    return {
        str(item["module_key"]): index
        for index, item in enumerate(ordered)
    }


def configurable_modules() -> list[dict[str, Any]]:
    order = module_order_map()
    items = [
        {
            "key": item["module_key"],
            "label": item["label"],
            "group": item["group_name"],
            "description": item["description"],
        }
        for item in module_definitions()
        if item.get("kind") == "page" and item.get("configurable")
    ]
    return sorted(items, key=lambda item: order.get(str(item["key"]), 9999))


def _select_module(cursor, module_key: str) -> dict | None:
    table = _permission_module_table()
    cursor.execute(
        f"""
        SELECT `module_key`, `parent_key`, `label`, `group_name`, `kind`,
               `description`, `menu_path`, `icon`, `sort_order`,
               `configurable`, `admin_only`, `visible_scope`,
               `permission_key`, `default_roles_json`, `status`
          FROM {table}
         WHERE `module_key` = %s
         LIMIT 1
        """,
        (module_key,),
    )
    row = cursor.fetchone()
    return _module_record(row) if row else None


def _validate_module_payload(payload: dict, *, creating: bool) -> dict:
    module_key = str(payload.get("module_key") or "").strip()
    if creating:
        if not re.fullmatch(r"[a-z][a-z0-9_]{1,63}", module_key):
            raise UserPermissionValidationError(
                "模块标识须以小写字母开头，仅可包含小写字母、数字和下划线"
            )
    label = str(payload.get("label") or "").strip()
    if not label:
        raise UserPermissionValidationError("模块名称不能为空")
    kind = str(payload.get("kind") or "page")
    if kind not in {"group", "page"}:
        raise UserPermissionValidationError("模块类型只能是 group 或 page")
    visible_scope = str(payload.get("visible_scope") or "permission")
    if visible_scope not in {"all", "permission", "admin"}:
        raise UserPermissionValidationError("可见范围不正确")
    status = str(payload.get("status") or "enabled")
    if status not in {"enabled", "disabled"}:
        raise UserPermissionValidationError("模块状态不正确")
    roles = normalize_roles(payload.get("default_roles") or [])
    permission_key = str(payload.get("permission_key") or "").strip()
    configurable = bool(payload.get("configurable")) and kind == "page"
    if kind == "page" and configurable and not permission_key:
        permission_key = module_key
    return {
        "module_key": module_key,
        "parent_key": str(payload.get("parent_key") or "").strip(),
        "label": label,
        "group_name": str(payload.get("group_name") or "").strip(),
        "kind": kind,
        "description": str(payload.get("description") or "").strip(),
        "menu_path": str(payload.get("menu_path") or "").strip(),
        "icon": str(payload.get("icon") or "").strip(),
        "sort_order": int(payload.get("sort_order") or 0),
        "configurable": 1 if configurable else 0,
        "admin_only": 1 if payload.get("admin_only") else 0,
        "visible_scope": visible_scope,
        "permission_key": permission_key,
        "default_roles": roles,
        "status": status,
    }


def create_permission_module(payload: dict) -> dict:
    data = _validate_module_payload(payload, creating=True)
    table = _permission_module_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_permission_module_table(cursor)
            try:
                cursor.execute(
                    f"""
                    INSERT INTO {table} (
                        `module_key`, `parent_key`, `label`, `group_name`, `kind`,
                        `description`, `menu_path`, `icon`, `sort_order`,
                        `configurable`, `admin_only`, `visible_scope`,
                        `permission_key`, `default_roles_json`, `status`
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        data["module_key"],
                        data["parent_key"],
                        data["label"],
                        data["group_name"],
                        data["kind"],
                        data["description"],
                        data["menu_path"],
                        data["icon"],
                        data["sort_order"],
                        data["configurable"],
                        data["admin_only"],
                        data["visible_scope"],
                        data["permission_key"],
                        json.dumps(data["default_roles"], ensure_ascii=False),
                        data["status"],
                    ),
                )
            except pymysql.IntegrityError as exc:
                raise UserPermissionConflict("模块标识已存在") from exc
            row = _select_module(cursor, data["module_key"])
    except pymysql.MySQLError as exc:
        raise UserPermissionError("功能模块保存失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    clear_module_cache()
    return row or {}


def update_permission_module(module_key: str, payload: dict) -> dict:
    key = str(module_key or "").strip()
    if not key:
        raise UserPermissionValidationError("模块标识不能为空")
    data = _validate_module_payload({**payload, "module_key": key}, creating=False)
    table = _permission_module_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_permission_module_table(cursor)
            if not _select_module(cursor, key):
                raise UserPermissionNotFound("功能模块不存在")
            cursor.execute(
                f"""
                UPDATE {table}
                   SET `parent_key` = %s,
                       `label` = %s,
                       `group_name` = %s,
                       `kind` = %s,
                       `description` = %s,
                       `menu_path` = %s,
                       `icon` = %s,
                       `sort_order` = %s,
                       `configurable` = %s,
                       `admin_only` = %s,
                       `visible_scope` = %s,
                       `permission_key` = %s,
                       `default_roles_json` = %s,
                       `status` = %s
                 WHERE `module_key` = %s
                """,
                (
                    data["parent_key"],
                    data["label"],
                    data["group_name"],
                    data["kind"],
                    data["description"],
                    data["menu_path"],
                    data["icon"],
                    data["sort_order"],
                    data["configurable"],
                    data["admin_only"],
                    data["visible_scope"],
                    data["permission_key"],
                    json.dumps(data["default_roles"], ensure_ascii=False),
                    data["status"],
                    key,
                ),
            )
            row = _select_module(cursor, key)
    except pymysql.MySQLError as exc:
        raise UserPermissionError("功能模块保存失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    clear_module_cache()
    return row or {}


def disable_permission_module(module_key: str) -> dict:
    key = str(module_key or "").strip()
    if not key:
        raise UserPermissionValidationError("模块标识不能为空")
    if key in INTERNAL_PERMISSION_KEYS:
        raise UserPermissionValidationError("系统内置模块不可停用")
    table = _permission_module_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_permission_module_table(cursor)
            if not _select_module(cursor, key):
                raise UserPermissionNotFound("功能模块不存在")
            cursor.execute(
                f"UPDATE {table} SET `status` = 'disabled' WHERE `module_key` = %s",
                (key,),
            )
            row = _select_module(cursor, key)
    except pymysql.MySQLError as exc:
        raise UserPermissionError("功能模块停用失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    clear_module_cache()
    return row or {}


def _split_department_levels(value: str | None) -> tuple[str, str, str, str]:
    parts = [part.strip() for part in str(value or "").split("/") if part.strip()]
    parts = parts[:4]
    parts.extend([""] * (4 - len(parts)))
    return tuple(parts)  # type: ignore[return-value]


def _department_text(row: dict) -> str:
    def value(key: str) -> str:
        try:
            return str(row[key] or "").strip()
        except (KeyError, IndexError, TypeError):
            getter = getattr(row, "get", None)
            return str(getter(key) or "").strip() if getter else ""

    levels = [
        value(f"dept_level{index}")
        for index in range(1, 5)
    ]
    return "/".join(level for level in levels if level) or str(
        value("department")
    )


def department_text(row) -> str:
    """Return the department display name from the four department levels."""
    return _department_text(row)


def _user_now() -> str:
    """Local datetime text for the oa_users DATETIME columns."""
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _ensure_department_columns(cursor) -> None:
    table = _full_table()
    cursor.execute(f"SHOW COLUMNS FROM {table}")
    columns = {str(row.get("Field") or "") for row in cursor.fetchall()}
    previous = "department" if "department" in columns else "role"
    for column, label in DEPARTMENT_LEVEL_COLUMNS:
        if column not in columns:
            cursor.execute(
                f"ALTER TABLE {table} "
                f"ADD COLUMN `{column}` VARCHAR(100) NOT NULL DEFAULT '' "
                f"COMMENT '{label}' AFTER `{previous}`"
            )
        previous = column


def _backfill_department_levels(cursor) -> None:
    global _DEPARTMENT_READY
    if _DEPARTMENT_READY:
        return
    table = _full_table()
    employee_table = _employee_table()
    rows: list[dict] = []
    try:
        cursor.execute(
            f"""
            SELECT `union_id`, `dept_path`
              FROM {employee_table}
             WHERE `union_id` IS NOT NULL
               AND `union_id` <> ''
               AND `dept_path` IS NOT NULL
               AND `dept_path` <> ''
            """
        )
        rows = list(cursor.fetchall())
    except pymysql.MySQLError:
        rows = []

    if rows:
        params = []
        for row in rows:
            union_id = str(row.get("union_id") or "").strip()
            if not union_id:
                continue
            levels = _split_department_levels(row.get("dept_path"))
            params.append((*levels, union_id))
        if params:
            cursor.executemany(
                f"""
                UPDATE {table}
                   SET `dept_level1` = %s,
                       `dept_level2` = %s,
                       `dept_level3` = %s,
                       `dept_level4` = %s
                 WHERE `union_id` = %s
                """,
                params,
            )
    _DEPARTMENT_READY = True


_USER_REF_TABLES: tuple[tuple[str, str], ...] = (
    ("oa_sessions", "user_id"),
    ("oa_templates", "created_by"),
    ("oa_contracts", "creator_id"),
    ("oa_contracts", "reviewer_id"),
    ("oa_contract_events", "actor_id"),
    ("oa_contract_attachments", "uploaded_by"),
    ("oa_contract_bundles", "creator_id"),
    ("oa_contract_approval_tasks", "approver_id"),
    ("oa_approval_flows", "created_by"),
    ("oa_approval_flow_versions", "published_by"),
    ("oa_approval_catalog", "created_by"),
    ("oa_approval_access", "oa_user_id"),
    ("oa_approval_item_access", "oa_user_id"),
    ("oa_approval_handover_history", "source_user_id"),
    ("oa_approval_handover_history", "target_user_id"),
    ("oa_permission_request", "oa_user_id"),
    ("oa_permission_request", "reviewer_id"),
)


def _migrate_user_datetime_columns(cursor) -> None:
    """Convert oa_users timestamp columns from ISO text to DATETIME."""
    table = _full_table()
    cursor.execute(f"SHOW COLUMNS FROM {table}")
    columns = {
        str(row.get("Field") or ""): str(row.get("Type") or "").lower()
        for row in cursor.fetchall()
    }
    for column in ("created_at", "updated_at"):
        if not columns.get(column):
            continue
        if "datetime" in columns[column]:
            continue
        cursor.execute(
            f"""
            UPDATE {table}
               SET `{column}` = DATE_ADD(
                       STR_TO_DATE(
                           REPLACE(LEFT(`{column}`, 19), 'T', ' '),
                           '%Y-%m-%d %H:%i:%s'
                       ),
                       INTERVAL 8 HOUR
                   )
             WHERE `{column}` IS NOT NULL
               AND `{column}` <> ''
               AND `{column}` LIKE '%T%'
            """
        )
        cursor.execute(
            f"UPDATE {table} SET `{column}` = NOW() "
            f"WHERE `{column}` IS NULL OR `{column}` = ''"
        )
        cursor.execute(
            f"ALTER TABLE {table} MODIFY `{column}` DATETIME NOT NULL"
        )


def _drop_department_column(cursor) -> None:
    """Remove the legacy department column now that dept_level* is authoritative."""
    table = _full_table()
    cursor.execute(f"SHOW COLUMNS FROM {table}")
    columns = {str(row.get("Field") or "") for row in cursor.fetchall()}
    if "department" in columns:
        cursor.execute(f"ALTER TABLE {table} DROP COLUMN `department`")


def _ensure_role_storage(cursor) -> None:
    """Store Chinese, multi-role values while keeping legacy English data usable."""
    table = _full_table()
    cursor.execute(f"SHOW COLUMNS FROM {table}")
    columns = {str(row.get("Field") or "") for row in cursor.fetchall()}
    if "roles_json" not in columns:
        cursor.execute(
            f"ALTER TABLE {table} "
            "ADD COLUMN `roles_json` LONGTEXT NULL "
            "COMMENT '员工角色 JSON 数组（中文）' AFTER `role`"
        )
    for statement in (
        f"ALTER TABLE {table} DROP CHECK `chk_oa_users_role`",
        f"ALTER TABLE {table} DROP CONSTRAINT `chk_oa_users_role`",
    ):
        try:
            cursor.execute(statement)
            break
        except pymysql.MySQLError:
            continue
    try:
        cursor.execute(
            f"ALTER TABLE {table} MODIFY `role` VARCHAR(40) NOT NULL "
            "DEFAULT '业务人员' COMMENT '主角色（中文）'"
        )
    except pymysql.MySQLError:
        pass

    cursor.execute(f"SELECT `id`, `role`, `roles_json` FROM {table}")
    updates: list[tuple[str, str, int]] = []
    for row in cursor.fetchall():
        roles = roles_from_values(row.get("role"), row.get("roles_json"))
        normalized = normalize_roles(roles, default=ROLE_BUSINESS)
        current = _parse_json_list(row.get("roles_json"))
        current_primary = str(row.get("role") or "")
        new_primary = primary_role(normalized)
        if current == normalized and current_primary == new_primary:
            continue
        updates.append(
            (
                new_primary,
                json.dumps(normalized, ensure_ascii=False),
                int(row.get("id")),
            )
        )
    if updates:
        cursor.executemany(
            f"UPDATE {table} SET `role` = %s, `roles_json` = %s WHERE `id` = %s",
            updates,
        )


def _remap_catalog_user_ids(cursor, mapping: dict[int, int]) -> None:
    if not mapping:
        return
    try:
        cursor.execute(
            """
            SELECT `id`, `settings_json`
              FROM `oa_approval_catalog`
             WHERE `settings_json` LIKE '%submitter_user_ids%'
            """
        )
        rows = list(cursor.fetchall())
    except pymysql.MySQLError:
        return
    for row in rows:
        raw = row.get("settings_json")
        try:
            settings = json.loads(raw or "{}")
        except (json.JSONDecodeError, TypeError):
            continue
        ids = settings.get("submitter_user_ids")
        if not isinstance(ids, list):
            continue
        remapped: list[int] = []
        for item in ids:
            try:
                value = int(item)
            except (TypeError, ValueError):
                continue
            remapped.append(mapping.get(value, value))
        settings["submitter_user_ids"] = remapped
        cursor.execute(
            "UPDATE `oa_approval_catalog` SET `settings_json` = %s WHERE `id` = %s",
            (json.dumps(settings, ensure_ascii=False), row.get("id")),
        )


_ORPHAN_DELETE_TABLES: tuple[tuple[str, str], ...] = (
    ("oa_approval_access", "oa_user_id"),
    ("oa_approval_item_access", "oa_user_id"),
    ("oa_permission_request", "oa_user_id"),
    ("oa_permission_request", "reviewer_id"),
)


def _cleanup_orphan_user_refs(cursor, valid_ids: set[int]) -> None:
    for table, column in _ORPHAN_DELETE_TABLES:
        try:
            if valid_ids:
                placeholders = ", ".join(["%s"] * len(valid_ids))
                cursor.execute(
                    f"DELETE FROM `{table}` WHERE `{column}` IS NOT NULL "
                    f"AND `{column}` NOT IN ({placeholders})",
                    tuple(valid_ids),
                )
            else:
                cursor.execute(
                    f"DELETE FROM `{table}` WHERE `{column}` IS NOT NULL"
                )
        except pymysql.MySQLError:
            continue


_ID_COMPACT_SETTING = "oa_users_id_compact_v1"


def _apply_user_id_mapping(cursor, mapping: dict[int, int]) -> None:
    """Apply an old_id -> new_id remap across oa_users and its references."""
    if not mapping:
        return
    table = _full_table()
    cursor.execute("SET FOREIGN_KEY_CHECKS=0")
    cursor.execute("START TRANSACTION")
    try:
        for old_id in mapping:
            cursor.execute(
                f"UPDATE {table} SET `id` = %s WHERE `id` = %s",
                (-old_id, old_id),
            )
        for old_id in mapping:
            for ref_table, ref_column in _USER_REF_TABLES:
                try:
                    cursor.execute(
                        f"UPDATE `{ref_table}` SET `{ref_column}` = %s "
                        f"WHERE `{ref_column}` = %s",
                        (-old_id, old_id),
                    )
                except pymysql.MySQLError:
                    continue
        _remap_catalog_user_ids(cursor, mapping)
        for old_id, new_id in mapping.items():
            cursor.execute(
                f"UPDATE {table} SET `id` = %s WHERE `id` = %s",
                (new_id, -old_id),
            )
        for old_id, new_id in mapping.items():
            for ref_table, ref_column in _USER_REF_TABLES:
                try:
                    cursor.execute(
                        f"UPDATE `{ref_table}` SET `{ref_column}` = %s "
                        f"WHERE `{ref_column}` = %s",
                        (new_id, -old_id),
                    )
                except pymysql.MySQLError:
                    continue
        cursor.execute("COMMIT")
    except Exception:
        cursor.execute("ROLLBACK")
        raise
    finally:
        cursor.execute("SET FOREIGN_KEY_CHECKS=1")


def _compact_user_ids(cursor) -> None:
    """One-time compaction of oa_users.id to 1..N, then rely on AUTO_INCREMENT."""
    table = _full_table()
    try:
        cursor.execute(
            "SELECT `value` FROM `oa_app_settings` WHERE `setting_key` = %s",
            (_ID_COMPACT_SETTING,),
        )
        row = cursor.fetchone()
        if row and str(row.get("value") or "") == "1":
            return
    except pymysql.MySQLError:
        pass

    cursor.execute(f"SELECT `id` FROM {table} ORDER BY `id` ASC")
    ids = [int(row.get("id")) for row in cursor.fetchall()]
    if not ids:
        return
    expected = list(range(1, len(ids) + 1))
    mapping = {
        old: new for old, new in zip(ids, expected) if old != new
    }
    if mapping:
        _cleanup_orphan_user_refs(cursor, set(ids))
        _apply_user_id_mapping(cursor, mapping)
    cursor.execute(f"ALTER TABLE {table} AUTO_INCREMENT = {len(ids) + 1}")
    try:
        cursor.execute(
            """
            INSERT INTO `oa_app_settings` (`setting_key`, `value`, `updated_at`)
            VALUES (%s, '1', %s)
            ON DUPLICATE KEY UPDATE
                `value` = '1',
                `updated_at` = VALUES(`updated_at`)
            """,
            (_ID_COMPACT_SETTING, _user_now()),
        )
    except pymysql.MySQLError:
        pass


def _table_indexes(cursor, table: str) -> set[str]:
    cursor.execute(f"SHOW INDEX FROM {table}")
    return {
        str(row.get("Key_name") or "")
        for row in cursor.fetchall()
        if str(row.get("Key_name") or "")
    }


def _merge_legacy_permission_table(cursor) -> None:
    """Move the old permission table into oa_users, then remove it."""
    users_table = _full_table()
    legacy_table = _legacy_permission_table()
    legacy_name = legacy_table.rsplit(".", 1)[-1].strip("`")
    cursor.execute("SHOW TABLES LIKE %s", (legacy_name,))
    if not cursor.fetchone():
        return

    cursor.execute(f"SELECT * FROM {legacy_table}")
    rows = list(cursor.fetchall())
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    for row in rows:
        union_id = str(row.get("union_id") or "").strip()
        username = str(row.get("username") or "").strip()
        if not union_id and not username:
            continue
        role = normalize_role(row.get("role"), default=ROLE_BUSINESS)
        roles_json = json.dumps([role], ensure_ascii=False)
        display_name = str(row.get("display_name") or "").strip()
        department = str(row.get("department") or "").strip()
        levels = [
            str(row.get(f"dept_level{index}") or "").strip()
            for index in range(1, 5)
        ]
        if not any(levels):
            levels = list(_split_department_levels(department))
        job_title = str(row.get("job_title") or "").strip()
        avatar_url = str(row.get("avatar_url") or "").strip()
        permissions_json = row.get("permissions_json")
        if permissions_json is None or str(permissions_json).strip() == "":
            permissions_json = json.dumps(
                permission_defaults(role),
                ensure_ascii=False,
            )

        existing = None
        clauses: list[str] = []
        params: list[Any] = []
        if username:
            clauses.append("`username` = %s")
            params.append(username)
        if union_id:
            clauses.append("`union_id` = %s")
            params.append(union_id)
        cursor.execute(
            f"""
            SELECT `id`
              FROM {users_table}
             WHERE {' OR '.join(clauses)}
             LIMIT 1
            """,
            params,
        )
        existing = cursor.fetchone()

        if existing:
            cursor.execute(
                f"""
                UPDATE {users_table}
                   SET `union_id` = COALESCE(NULLIF(%s, ''), `union_id`),
                       `display_name` = COALESCE(NULLIF(%s, ''), `display_name`),
                       `role` = %s,
                       `roles_json` = %s,
                       `dept_level1` = %s,
                       `dept_level2` = %s,
                       `dept_level3` = %s,
                       `dept_level4` = %s,
                       `job_title` = COALESCE(NULLIF(%s, ''), `job_title`),
                       `avatar_url` = COALESCE(NULLIF(%s, ''), `avatar_url`),
                       `permissions_json` = %s,
                       `updated_at` = %s
                 WHERE `id` = %s
                """,
                (
                    union_id,
                    display_name,
                    role,
                    roles_json,
                    *levels,
                    job_title,
                    avatar_url,
                    permissions_json,
                    now,
                    int(existing["id"]),
                ),
            )
            continue

        fallback_username = username or (
            f"feishu_{union_id}" if union_id else ""
        )
        if not fallback_username:
            continue
        cursor.execute(
            f"""
            INSERT INTO {users_table} (
                `union_id`, `username`, `password_hash`, `display_name`,
                `role`, `roles_json`, `dept_level1`, `dept_level2`,
                `dept_level3`, `dept_level4`, `job_title`, `avatar_url`,
                `permissions_json`, `created_at`, `updated_at`
            ) VALUES (%s, %s, '!', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                union_id or None,
                fallback_username,
                display_name or fallback_username,
                role,
                roles_json,
                *levels,
                job_title,
                avatar_url,
                permissions_json,
                now,
                now,
            ),
        )

    cursor.execute(f"DROP TABLE {legacy_table}")


def _migrate_module_permissions(cursor) -> None:
    table = _full_table()
    try:
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS oa_app_settings (
              setting_key VARCHAR(100) NOT NULL,
              value LONGTEXT NOT NULL,
              updated_at VARCHAR(40) NOT NULL,
              PRIMARY KEY (setting_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
            """
        )
        cursor.execute(
            "SELECT value FROM oa_app_settings "
            "WHERE setting_key = 'permission_modules_v2'"
        )
        seeded = cursor.fetchone()
        if seeded and str(seeded.get("value")) == "1":
            return

        cursor.execute(
            f"""
            SELECT `union_id`, `role`, `roles_json`, `permissions_json`
              FROM {table}
             WHERE `union_id` IS NOT NULL AND `union_id` <> ''
            """
        )
        rows = cursor.fetchall()
        for row in rows:
            role = primary_role(roles_from_values(row.get("role"), row.get("roles_json")))
            existing = set(
                _parse_permission_keys(row.get("permissions_json")) or ()
            )
            existing.update(set(permission_defaults(role)) & V2_MODULE_KEYS)
            order = module_order_map()
            normalized = tuple(sorted(existing, key=lambda key: order.get(key, 9999)))
            cursor.execute(
                f"UPDATE {table} SET `permissions_json` = %s "
                "WHERE `union_id` = %s",
                (
                    json.dumps(normalized, ensure_ascii=False),
                    row["union_id"],
                ),
            )
        cursor.execute(
            """
            INSERT INTO oa_app_settings (setting_key, value, updated_at)
            VALUES ('permission_modules_v2', '1', %s)
            ON DUPLICATE KEY UPDATE
                value = '1',
                updated_at = VALUES(updated_at)
            """,
            (datetime.now().strftime("%Y-%m-%d %H:%M:%S"),),
        )
    except pymysql.MySQLError:
        return


def _migrate_contract_approval_permissions(cursor) -> None:
    table = _full_table()
    try:
        cursor.execute(
            "SELECT value FROM oa_app_settings "
            "WHERE setting_key = 'permission_contract_approval_v1'"
        )
        seeded = cursor.fetchone()
        if seeded and str(seeded.get("value")) == "1":
            return

        cursor.execute(
            f"""
            SELECT `union_id`, `role`, `roles_json`, `permissions_json`
              FROM {table}
             WHERE `union_id` IS NOT NULL AND `union_id` <> ''
            """
        )
        rows = cursor.fetchall()
        order = module_order_map()
        for row in rows:
            existing = set(
                _parse_permission_keys(row.get("permissions_json")) or ()
            )
            changed = False
            if "templates" in existing and "bundle_rules" not in existing:
                existing.add("bundle_rules")
                changed = True
            if has_any_role(row, "admin"):
                for key in ("approvals_catalog", "approvals_handover"):
                    if key not in existing:
                        existing.add(key)
                        changed = True
            if not changed:
                continue
            normalized = tuple(
                sorted(existing, key=lambda key: order.get(key, 9999))
            )
            cursor.execute(
                f"UPDATE {table} SET `permissions_json` = %s "
                "WHERE `union_id` = %s",
                (
                    json.dumps(normalized, ensure_ascii=False),
                    row["union_id"],
                ),
            )
        cursor.execute(
            """
            INSERT INTO oa_app_settings (setting_key, value, updated_at)
            VALUES ('permission_contract_approval_v1', '1', %s)
            ON DUPLICATE KEY UPDATE
                value = '1',
                updated_at = VALUES(updated_at)
            """,
            (datetime.now().strftime("%Y-%m-%d %H:%M:%S"),),
        )
    except pymysql.MySQLError:
        return


def _migrate_procurement_supplychain_permissions(cursor) -> None:
    table = _full_table()
    try:
        cursor.execute(
            "SELECT value FROM oa_app_settings "
            "WHERE setting_key = 'permission_procurement_supplychain_v2'"
        )
        seeded = cursor.fetchone()
        if seeded and str(seeded.get("value")) == "1":
            return

        cursor.execute(
            f"""
            SELECT `union_id`, `role`, `roles_json`, `permissions_json`
              FROM {table}
             WHERE `union_id` IS NOT NULL AND `union_id` <> ''
            """
        )
        rows = cursor.fetchall()
        order = module_order_map()
        procurement_keys = (
            "procurement_requirements",
            "procurement_orders",
            "procurement_supplier_access",
            "procurement_analysis",
            "procurement_approvals",
        )
        supplychain_keys = (
            "supplychain",
            "supplychain_suppliers",
            "supplychain_delivery",
            "supplychain_quality",
            "supplychain_exceptions",
            "supplychain_performance",
        )
        for row in rows:
            parsed = _parse_permission_keys(row.get("permissions_json"))
            if parsed is None:
                continue
            existing = set(parsed)
            roles = roles_from_values(row.get("role"), row.get("roles_json"))
            is_admin = ROLE_ADMIN in roles
            changed = False

            if is_admin:
                for key in (*procurement_keys, *supplychain_keys):
                    if key not in existing:
                        existing.add(key)
                        changed = True

            if not changed:
                continue
            normalized = tuple(
                sorted(existing, key=lambda key: order.get(key, 9999))
            )
            cursor.execute(
                f"UPDATE {table} SET `permissions_json` = %s "
                "WHERE `union_id` = %s",
                (
                    json.dumps(normalized, ensure_ascii=False),
                    row["union_id"],
                ),
            )
        cursor.execute(
            """
            INSERT INTO oa_app_settings (setting_key, value, updated_at)
            VALUES ('permission_procurement_supplychain_v2', '1', %s)
            ON DUPLICATE KEY UPDATE
                value = '1',
                updated_at = VALUES(updated_at)
            """,
            (datetime.now().strftime("%Y-%m-%d %H:%M:%S"),),
        )
    except pymysql.MySQLError:
        return


def _migrate_remove_overview_permissions(cursor) -> None:
    table = _full_table()
    try:
        cursor.execute(
            "SELECT value FROM oa_app_settings "
            "WHERE setting_key = 'permission_remove_overview_v1'"
        )
        seeded = cursor.fetchone()
        if seeded and str(seeded.get("value")) == "1":
            return

        cursor.execute(
            f"""
            SELECT `union_id`, `permissions_json`
              FROM {table}
             WHERE `union_id` IS NOT NULL AND `union_id` <> ''
            """
        )
        for row in cursor.fetchall():
            raw = row.get("permissions_json")
            if raw is None or str(raw).strip() == "":
                continue
            parsed = tuple(_parse_json_list(raw))
            filtered = tuple(
                key
                for key in parsed
                if key not in {"procurement", "supplychain"}
            )
            if len(filtered) == len(parsed):
                continue
            cursor.execute(
                f"UPDATE {table} SET `permissions_json` = %s "
                "WHERE `union_id` = %s",
                (
                    json.dumps(filtered, ensure_ascii=False),
                    row["union_id"],
                ),
            )
        cursor.execute(
            """
            INSERT INTO oa_app_settings (setting_key, value, updated_at)
            VALUES ('permission_remove_overview_v1', '1', %s)
            ON DUPLICATE KEY UPDATE
                value = '1',
                updated_at = VALUES(updated_at)
            """,
            (datetime.now().strftime("%Y-%m-%d %H:%M:%S"),),
        )
    except pymysql.MySQLError:
        return


def _migrate_restrict_operations_permissions(cursor) -> None:
    table = _full_table()
    try:
        cursor.execute(
            "SELECT value FROM oa_app_settings "
            "WHERE setting_key = 'permission_restrict_operations_v1'"
        )
        seeded = cursor.fetchone()
        if seeded and str(seeded.get("value")) == "1":
            return

        operations_keys = {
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
        }
        order = module_order_map()
        cursor.execute(
            f"""
            SELECT `union_id`, `role`, `roles_json`, `permissions_json`
              FROM {table}
             WHERE `union_id` IS NOT NULL AND `union_id` <> ''
            """
        )
        for row in cursor.fetchall():
            if has_any_role(row, ROLE_ADMIN):
                continue
            raw_keys = _parse_json_list(row.get("permissions_json"))
            if not raw_keys:
                continue
            filtered = [
                key for key in dict.fromkeys(raw_keys) if key not in operations_keys
            ]
            if len(filtered) == len(raw_keys):
                continue
            filtered.sort(key=lambda key: order.get(key, 9999))
            cursor.execute(
                f"UPDATE {table} SET `permissions_json` = %s "
                "WHERE `union_id` = %s",
                (
                    json.dumps(filtered, ensure_ascii=False),
                    row["union_id"],
                ),
            )
        cursor.execute(
            f"""
            UPDATE {_permission_module_table()}
               SET `default_roles_json` = '["admin"]'
             WHERE `module_key` IN (
                'procurement_requirements',
                'procurement_orders',
                'procurement_supplier_access',
                'procurement_analysis',
                'procurement_approvals',
                'supplychain_suppliers',
                'supplychain_delivery',
                'supplychain_quality',
                'supplychain_exceptions',
                'supplychain_performance'
             )
            """
        )
        cursor.execute(
            """
            INSERT INTO oa_app_settings (setting_key, value, updated_at)
            VALUES ('permission_restrict_operations_v1', '1', %s)
            ON DUPLICATE KEY UPDATE
                value = '1',
                updated_at = VALUES(updated_at)
            """,
            (datetime.now().strftime("%Y-%m-%d %H:%M:%S"),),
        )
        clear_module_cache()
        clear_permission_cache()
    except pymysql.MySQLError:
        return


def _sync_employee_permissions(cursor, *, force: bool = False) -> int:
    global _EMPLOYEE_SYNC_READY
    if _EMPLOYEE_SYNC_READY and not force:
        return 0
    table = _full_table()
    employee_table = _employee_table()
    try:
        cursor.execute(
            f"""
            SELECT `union_id`, `employee_no`, `name`, `job_title`, `dept_path`
              FROM {employee_table}
             WHERE `status` = %s
               AND `union_id` IS NOT NULL
               AND `union_id` <> ''
            """,
            ("在职",),
        )
        rows = list(cursor.fetchall())
    except pymysql.MySQLError:
        return 0

    default_permissions = json.dumps(
        new_user_permissions(), ensure_ascii=False
    )
    default_roles = json.dumps([ROLE_BUSINESS], ensure_ascii=False)
    params: list[tuple[Any, ...]] = []
    for row in rows:
        union_id = str(row.get("union_id") or "").strip()
        if not union_id or len(union_id) > 64:
            continue
        employee_no = str(row.get("employee_no") or "").strip()
        username = employee_no or f"feishu_{union_id}"
        display_name = str(row.get("name") or employee_no or username).strip()[:100]
        job_title = str(row.get("job_title") or "").strip()[:100]
        levels = _split_department_levels(row.get("dept_path"))
        now = _user_now()
        params.append(
            (
                union_id,
                username[:150],
                display_name,
                default_roles,
                *(level[:100] for level in levels),
                job_title,
                default_permissions,
                now,
                now,
            )
        )

    if params:
        cursor.executemany(
            f"""
            INSERT INTO {table} (
                `union_id`, `username`, `password_hash`, `display_name`, `role`,
                `roles_json`,
                `dept_level1`, `dept_level2`, `dept_level3`, `dept_level4`,
                `job_title`, `avatar_url`, `permissions_json`,
                `created_at`, `updated_at`
            ) VALUES (
                %s, %s, '!', %s, '业务人员',
                %s,
                %s, %s, %s, %s,
                %s, '', %s,
                %s, %s
            )
            ON DUPLICATE KEY UPDATE
                `union_id` = COALESCE(NULLIF(`union_id`, ''), VALUES(`union_id`)),
                `username` = IF(
                    `username` = '' OR LEFT(`username`, 7) = 'feishu_',
                    VALUES(`username`),
                    `username`
                ),
                `display_name` = VALUES(`display_name`),
                `dept_level1` = VALUES(`dept_level1`),
                `dept_level2` = VALUES(`dept_level2`),
                `dept_level3` = VALUES(`dept_level3`),
                `dept_level4` = VALUES(`dept_level4`),
                `job_title` = VALUES(`job_title`),
                `updated_at` = VALUES(`updated_at`)
            """,
            params,
        )
    _transfer_departed_pending_tasks(cursor)
    try:
        cursor.execute(
            f"""
            DELETE FROM {table}
             WHERE `union_id` IS NOT NULL
               AND `union_id` <> ''
               AND `union_id` IN (
                   SELECT `union_id`
                     FROM {employee_table}
                    WHERE `union_id` IS NOT NULL
                      AND `union_id` <> ''
                      AND `status` <> '在职'
               )
            """
        )
    except pymysql.MySQLError:
        pass
    _EMPLOYEE_SYNC_READY = True
    clear_permission_cache()
    return len(params)


def _transfer_departed_pending_tasks(cursor) -> int:
    """Move active pending tasks away from employees who have left."""
    users_table = _full_table()
    employee_table = _employee_table()
    tasks_table = _approval_task_table()
    try:
        cursor.execute(
            f"""
            SELECT t.`id`, t.`approval_id`, t.`node_key`,
                   u.`id` AS approver_id, u.`supervisor`
              FROM {tasks_table} t
              JOIN {users_table} u ON u.`id` = t.`approver_id`
              JOIN {employee_table} e ON e.`union_id` = u.`union_id`
             WHERE t.`status` = 'pending'
               AND e.`status` <> '在职'
            """
        )
        rows = list(cursor.fetchall())
    except pymysql.MySQLError:
        return 0

    updated = 0
    for row in rows:
        approver_id = int(row.get("approver_id") or 0)
        supervisor = str(row.get("supervisor") or "").strip()
        target = None
        if supervisor:
            cursor.execute(
                f"""
                SELECT `id`, `display_name`
                  FROM {users_table}
                 WHERE `display_name` = %s
                    OR `display_name` LIKE %s
                 ORDER BY `id` ASC
                 LIMIT 1
                """,
                (supervisor, f"{supervisor} ·%"),
            )
            target = cursor.fetchone()
        if not target:
            cursor.execute(
                f"""
                SELECT `id`, `display_name`
                  FROM {users_table}
                 WHERE `role` = '系统管理员'
                    OR `roles_json` LIKE '%%系统管理员%%'
                 ORDER BY `id` ASC
                 LIMIT 1
                """
            )
            target = cursor.fetchone()
        if not target or int(target["id"]) == approver_id:
            continue
        cursor.execute(
            f"""
            SELECT `id`
              FROM {tasks_table}
             WHERE `approval_id` = %s
               AND `node_key` = %s
               AND `approver_id` = %s
             LIMIT 1
            """,
            (
                int(row["approval_id"]),
                str(row["node_key"]),
                int(target["id"]),
            ),
        )
        duplicate = cursor.fetchone()
        if duplicate:
            cursor.execute(
                f"""
                UPDATE {tasks_table}
                   SET `status` = 'skipped',
                       `comment` = CONCAT(
                           `comment`,
                           CASE WHEN `comment` = '' THEN '' ELSE '；' END,
                           '审批人离职，任务已由上级承接'
                       )
                 WHERE `id` = %s
                """,
                (int(row["id"]),),
            )
        else:
            cursor.execute(
                f"""
                UPDATE {tasks_table}
                   SET `approver_id` = %s,
                       `approver_name` = %s,
                       `comment` = CONCAT(
                           `comment`,
                           CASE WHEN `comment` = '' THEN '' ELSE '；' END,
                           '审批人离职，自动转交直属上级'
                       )
                 WHERE `id` = %s
                """,
                (
                    int(target["id"]),
                    str(target["display_name"]),
                    int(row["id"]),
                ),
            )
        updated += 1
    return updated


def _fetch_feishu_supervisors(union_ids: list[str]) -> dict[str, str | None]:
    client = get_feishu_client()
    leaders = client.fetch_employee_leaders(union_ids)
    leader_ids = sorted(
        {leader_id for leader_id in leaders.values() if leader_id}
    )
    if not leader_ids:
        return {
            union_id: None for union_id in leaders
        }

    names: dict[str, str] = {}
    connection = _connect()
    try:
        with connection.cursor() as cursor:
            employee_table = _employee_table()
            for start in range(0, len(leader_ids), 500):
                chunk = leader_ids[start : start + 500]
                placeholders = ", ".join(["%s"] * len(chunk))
                cursor.execute(
                    f"""
                    SELECT `union_id`, `name`
                      FROM {employee_table}
                     WHERE `union_id` IN ({placeholders})
                    """,
                    chunk,
                )
                for row in cursor.fetchall():
                    union_id = str(row.get("union_id") or "").strip()
                    name = str(row.get("name") or "").strip()
                    if union_id and name:
                        names[union_id] = name
            missing = [item for item in leader_ids if item not in names]
            if missing:
                users_table = _full_table()
                for start in range(0, len(missing), 500):
                    chunk = missing[start : start + 500]
                    placeholders = ", ".join(["%s"] * len(chunk))
                    cursor.execute(
                        f"""
                        SELECT `union_id`, `display_name`
                          FROM {users_table}
                         WHERE `union_id` IN ({placeholders})
                        """,
                        chunk,
                    )
                    for row in cursor.fetchall():
                        union_id = str(row.get("union_id") or "").strip()
                        name = str(row.get("display_name") or "").strip()
                        if union_id and name and union_id not in names:
                            names[union_id] = name
    finally:
        connection.close()

    result: dict[str, str | None] = {}
    for union_id, leader_id in leaders.items():
        if leader_id is None:
            result[union_id] = None
        elif names.get(leader_id):
            result[union_id] = names[leader_id]
    return result


def _apply_supervisors(
    cursor, supervisors: dict[str, str | None]
) -> int:
    if not supervisors:
        return 0
    table = _full_table()
    cursor.execute(
        f"""
        SELECT `id`, `union_id`, `supervisor`
          FROM {table}
         WHERE `union_id` IS NOT NULL
           AND `union_id` <> ''
        """
    )
    now = _user_now()
    updates: list[tuple[str | None, str, int]] = []
    for row in cursor.fetchall():
        union_id = str(row.get("union_id") or "").strip()
        if union_id not in supervisors:
            continue
        old_value = row.get("supervisor")
        old_supervisor = str(old_value) if old_value not in (None, "") else None
        new_supervisor = supervisors[union_id]
        if new_supervisor == old_supervisor:
            continue
        updates.append((new_supervisor, now, int(row.get("id"))))
    if updates:
        cursor.executemany(
            f"""
            UPDATE {table}
               SET `supervisor` = %s,
                   `updated_at` = %s
             WHERE `id` = %s
            """,
            updates,
        )
    return len(updates)


def _sync_employee_roles(cursor) -> int:
    table = _full_table()
    cursor.execute(
        f"""
        SELECT `id`, `username`, `role`, `roles_json`, `supervisor`, `dept_level1`
          FROM {table}
        """
    )
    now = _user_now()
    updates: list[tuple[str, str, str, int]] = []
    for row in cursor.fetchall():
        old_roles = roles_from_values(row.get("role"), row.get("roles_json"))
        username = str(row.get("username") or "")
        supervisor = str(row.get("supervisor") or "").strip()
        dept_level1 = str(row.get("dept_level1") or "").strip()
        new_roles = list(old_roles)
        protected = has_any_role(row, "admin", "legal")
        should_be_head = (
            username in DEPARTMENT_HEAD_FIXED_USERNAMES
            or (
                supervisor == DEPARTMENT_HEAD_TARGET_SUPERVISOR
                and dept_level1 not in DEPARTMENT_HEAD_EXCLUDED_DEPARTMENTS
                and username not in DEPARTMENT_HEAD_EXCLUDED_USERNAMES
            )
        )
        if not protected:
            if should_be_head and DEPARTMENT_HEAD_ROLE not in new_roles:
                new_roles.append(DEPARTMENT_HEAD_ROLE)
            elif not should_be_head and DEPARTMENT_HEAD_ROLE in new_roles:
                new_roles = [
                    role for role in new_roles if role != DEPARTMENT_HEAD_ROLE
                ]
        if not new_roles:
            new_roles = [ROLE_BUSINESS]
        normalized = normalize_roles(new_roles, default=ROLE_BUSINESS)
        new_role = primary_role(normalized)
        current_roles = _parse_json_list(row.get("roles_json"))
        if new_role == str(row.get("role") or "") and normalized == current_roles:
            continue
        updates.append(
            (new_role, json.dumps(normalized, ensure_ascii=False), now, int(row.get("id")))
        )
    if updates:
        cursor.executemany(
            f"""
            UPDATE {table}
               SET `role` = %s,
                   `roles_json` = %s,
                   `updated_at` = %s
             WHERE `id` = %s
            """,
            updates,
        )
    return len(updates)


def sync_employee_permissions() -> dict[str, Any]:
    table = _full_table()
    connection = None
    supervisor_warning = ""
    supervisor_updated = 0
    role_updated = 0
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            synced = _sync_employee_permissions(cursor, force=True)
            cursor.execute(
                f"""
                SELECT `union_id`
                  FROM {table}
                 WHERE `union_id` IS NOT NULL
                   AND `union_id` <> ''
                """
            )
            union_ids = [
                str(row.get("union_id") or "").strip()
                for row in cursor.fetchall()
                if str(row.get("union_id") or "").strip()
            ]

        supervisors: dict[str, str | None] | None = None
        try:
            supervisors = _fetch_feishu_supervisors(union_ids)
        except (FeishuAuthError, RuntimeError) as exc:
            supervisor_warning = str(exc)

        with connection.cursor() as cursor:
            if supervisors is not None:
                supervisor_updated = _apply_supervisors(cursor, supervisors)
            role_updated = _sync_employee_roles(cursor)
    except pymysql.MySQLError as exc:
        raise UserPermissionError("员工权限同步失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    clear_permission_cache()
    return {
        "synced": synced,
        "supervisors_updated": supervisor_updated,
        "roles_updated": role_updated,
        "supervisor_warning": supervisor_warning,
    }


def _ensure_table(cursor) -> None:
    global _TABLE_READY
    if _TABLE_READY:
        return
    table = _full_table()
    cursor.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {table} (
          `id` BIGINT NOT NULL AUTO_INCREMENT,
          `union_id` VARCHAR(64) NULL COMMENT '飞书 union_id',
          `username` VARCHAR(150) NOT NULL COMMENT 'OA 登录账号',
          `password_hash` VARCHAR(255) NOT NULL,
          `display_name` VARCHAR(150) NOT NULL,
          `supervisor` VARCHAR(150) NULL COMMENT '直属上级姓名',
          `role` VARCHAR(40) NOT NULL DEFAULT '业务人员' COMMENT '主角色（中文）',
          `roles_json` LONGTEXT NULL COMMENT '员工角色 JSON 数组（中文）',
          `dept_level1` VARCHAR(100) NOT NULL DEFAULT '' COMMENT '一级部门',
          `dept_level2` VARCHAR(100) NOT NULL DEFAULT '' COMMENT '二级部门',
          `dept_level3` VARCHAR(100) NOT NULL DEFAULT '' COMMENT '三级部门',
          `dept_level4` VARCHAR(100) NOT NULL DEFAULT '' COMMENT '四级部门',
          `job_title` VARCHAR(100) NOT NULL DEFAULT '' COMMENT '岗位',
          `avatar_url` VARCHAR(1000) NOT NULL DEFAULT '' COMMENT '飞书头像地址',
          `permissions_json` LONGTEXT NULL COMMENT '已开通的子模块权限 JSON 数组',
          `created_at` DATETIME NOT NULL,
          `updated_at` DATETIME NOT NULL,
          `last_login_at` VARCHAR(40) NULL,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uk_oa_users_username` (`username`),
          UNIQUE KEY `uk_oa_users_union` (`union_id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='OA 人员与权限表'
        """
    )
    cursor.execute(f"SHOW COLUMNS FROM {table}")
    columns = {str(row.get("Field") or "") for row in cursor.fetchall()}
    if "union_id" not in columns:
        cursor.execute(
            f"ALTER TABLE {table} "
            "ADD COLUMN `union_id` VARCHAR(64) NULL "
            "COMMENT '飞书 union_id' AFTER `id`"
        )
    if "supervisor" not in columns:
        cursor.execute(
            f"ALTER TABLE {table} "
            "ADD COLUMN `supervisor` VARCHAR(150) NULL "
            "COMMENT '直属上级姓名' AFTER `display_name`"
        )
    if "job_title" not in columns:
        cursor.execute(
            f"ALTER TABLE {table} "
            "ADD COLUMN `job_title` VARCHAR(100) NOT NULL DEFAULT '' "
            "COMMENT '岗位'"
        )
    if "avatar_url" not in columns:
        cursor.execute(
            f"ALTER TABLE {table} "
            "ADD COLUMN `avatar_url` VARCHAR(1000) NOT NULL DEFAULT '' "
            "COMMENT '飞书头像地址' AFTER `job_title`"
        )
    if "permissions_json" not in columns:
        cursor.execute(
            f"ALTER TABLE {table} "
            "ADD COLUMN `permissions_json` LONGTEXT NULL "
            "COMMENT '已开通的子模块权限 JSON 数组' AFTER `avatar_url`"
        )
    if "updated_at" not in columns:
        cursor.execute(
            f"ALTER TABLE {table} "
            "ADD COLUMN `updated_at` DATETIME NOT NULL "
            "COMMENT '更新时间' AFTER `created_at`"
        )
    indexes = _table_indexes(cursor, table)
    if "uk_oa_users_union" not in indexes:
        cursor.execute(
            f"ALTER TABLE {table} ADD UNIQUE KEY `uk_oa_users_union` (`union_id`)"
        )
    _ensure_department_columns(cursor)
    _ensure_role_storage(cursor)
    _merge_legacy_permission_table(cursor)
    _backfill_department_levels(cursor)
    _migrate_module_permissions(cursor)
    _migrate_contract_approval_permissions(cursor)
    _migrate_procurement_supplychain_permissions(cursor)
    _migrate_remove_overview_permissions(cursor)
    _migrate_restrict_operations_permissions(cursor)
    _migrate_user_datetime_columns(cursor)
    _sync_employee_permissions(cursor)
    _compact_user_ids(cursor)
    _drop_department_column(cursor)
    _TABLE_READY = True


def _ensure_request_table(cursor) -> None:
    global _REQUEST_TABLE_READY
    if _REQUEST_TABLE_READY:
        return
    table = _request_table()
    cursor.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {table} (
          `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
          `oa_user_id` BIGINT NOT NULL COMMENT '申请人 OA 用户 ID',
          `username` VARCHAR(64) NOT NULL DEFAULT '' COMMENT '申请人账号',
          `display_name` VARCHAR(100) NOT NULL DEFAULT '' COMMENT '申请人姓名',
          `request_type` VARCHAR(20) NOT NULL DEFAULT 'function' COMMENT 'function/approval',
          `permissions_json` TEXT NOT NULL COMMENT '申请开通的功能权限 JSON 数组',
          `approval_items_json` TEXT NULL COMMENT '申请开通的审批项 JSON 数组',
          `reason` VARCHAR(1000) NOT NULL COMMENT '开通事由',
          `status` VARCHAR(20) NOT NULL DEFAULT 'pending' COMMENT 'pending/approved/rejected',
          `reviewer_id` BIGINT NULL COMMENT '审批管理员 OA 用户 ID',
          `reviewer_name` VARCHAR(100) NOT NULL DEFAULT '' COMMENT '审批管理员姓名',
          `review_comment` VARCHAR(1000) NOT NULL DEFAULT '' COMMENT '审批意见',
          `reviewed_at` DATETIME NULL COMMENT '审批时间',
          `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          KEY `idx_permission_request_user` (`oa_user_id`),
          KEY `idx_permission_request_status` (`status`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='OA 权限申请表'
        """
    )
    cursor.execute(f"SHOW COLUMNS FROM {table}")
    columns = {str(row.get("Field") or "") for row in cursor.fetchall()}
    if "request_type" not in columns:
        cursor.execute(
            f"ALTER TABLE {table} "
            "ADD COLUMN `request_type` VARCHAR(20) NOT NULL DEFAULT 'function' "
            "COMMENT 'function/approval' AFTER `display_name`"
        )
    if "approval_items_json" not in columns:
        cursor.execute(
            f"ALTER TABLE {table} "
            "ADD COLUMN `approval_items_json` TEXT NULL "
            "COMMENT '申请开通的审批项 JSON 数组' AFTER `permissions_json`"
        )
    _REQUEST_TABLE_READY = True


def _sync_local_users(cursor) -> None:
    """Users and permissions now share the same oa_users table."""
    return


def _parse_permission_keys(raw: Any) -> tuple[str, ...] | None:
    if raw is None or str(raw).strip() == "":
        return None
    try:
        values = json.loads(str(raw))
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(values, list):
        return None
    keys = {str(item).strip() for item in values}
    order = module_order_map()
    return tuple(
        sorted((key for key in keys if key in order), key=order.get)
    )


def _parse_json_list(raw: Any) -> list[str]:
    if raw is None or str(raw).strip() == "":
        return []
    try:
        values = json.loads(str(raw))
    except (json.JSONDecodeError, TypeError):
        return []
    if not isinstance(values, list):
        return []
    return [str(value).strip() for value in values if str(value).strip()]


def _load_permissions_json(raw: Any, role: str = "business") -> tuple[str, ...]:
    parsed = _parse_permission_keys(raw)
    if parsed is None:
        return permission_defaults(role)
    return parsed


def _normalize_permission_keys(values: list[str]) -> tuple[str, ...]:
    keys = {str(item).strip() for item in values if str(item).strip()}
    unknown = sorted(keys - module_key_set())
    if unknown:
        raise UserPermissionValidationError(f"未知的子模块权限：{', '.join(unknown)}")
    order = module_order_map()
    return tuple(sorted(keys, key=order.get))


def _row_to_record(row: dict, oa_user_id: int | None = None) -> dict:
    roles = roles_from_values(row.get("role"), row.get("roles_json"))
    role = primary_role(roles)
    updated_at = row.get("updated_at")
    if isinstance(updated_at, datetime):
        updated_at = updated_at.isoformat(timespec="seconds")
    return {
        "union_id": str(row.get("union_id") or ""),
        "oa_user_id": oa_user_id,
        "username": str(row.get("username") or ""),
        "display_name": str(row.get("display_name") or ""),
        "role": role,
        "roles": roles,
        "department": _department_text(row),
        "job_title": str(row.get("job_title") or ""),
        "avatar_url": str(row.get("avatar_url") or ""),
        "dept_level1": str(row.get("dept_level1") or ""),
        "dept_level2": str(row.get("dept_level2") or ""),
        "dept_level3": str(row.get("dept_level3") or ""),
        "dept_level4": str(row.get("dept_level4") or ""),
        "permissions": [
            key
            for key in _load_permissions_json(row.get("permissions_json"), role)
            if key != "dashboard"
        ],
        "updated_at": updated_at or "",
    }


def _select_by_union_id(cursor, union_id: str) -> dict | None:
    table = _full_table()
    cursor.execute(
        f"""
        SELECT `union_id`, `username`, `display_name`,
               `role`, `roles_json`, `dept_level1`, `dept_level2`,
               `dept_level3`, `dept_level4`, `job_title`, `avatar_url`,
               `permissions_json`, `updated_at`
          FROM {table}
         WHERE `union_id` = %s
         LIMIT 1
        """,
        (union_id,),
    )
    row = cursor.fetchone()
    return dict(row) if row else None


def _fetch_employee_info(
    cursor,
    union_id: str,
    employee_no: str,
    open_id: str,
) -> dict:
    table = _employee_table()
    queries = [
        ("`union_id` = %s", union_id),
        ("`employee_no` = %s", employee_no),
        ("`open_id` = %s", open_id),
    ]
    for clause, value in queries:
        if not value:
            continue
        try:
            cursor.execute(
                f"""
                SELECT `union_id`, `open_id`, `employee_no`, `name`,
                       `job_title`, `dept_path`, `status`
                  FROM {table}
                 WHERE {clause}
                 LIMIT 1
                """,
                (value,),
            )
            row = cursor.fetchone()
        except pymysql.MySQLError:
            return {}
        if row:
            return dict(row)
    return {}


def _local_user_by_id(user_id: int | None) -> dict | None:
    if user_id is None:
        return None
    with db_cursor() as conn:
        row = conn.execute(
            "SELECT id, username, display_name, role, roles_json, dept_level1, dept_level2, "
            "dept_level3, dept_level4, union_id FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    if not row:
        return None
    record = dict(row)
    record["department"] = _department_text(record)
    return record


def _local_user_by_username(username: str) -> dict | None:
    if not username:
        return None
    with db_cursor() as conn:
        row = conn.execute(
            "SELECT id, username, display_name, role, roles_json, dept_level1, dept_level2, "
            "dept_level3, dept_level4 FROM users WHERE username = ?",
            (username,),
        ).fetchone()
    if not row:
        return None
    record = dict(row)
    record["department"] = _department_text(record)
    return record


def _create_or_get_local_user(
    *,
    union_id: str,
    username: str,
    display_name: str,
    role: str,
    department: str,
) -> dict:
    existing = _local_user_by_username(username)
    if existing:
        return existing

    clean_role = normalize_role(role, default=ROLE_BUSINESS)
    clean_roles = json.dumps([clean_role], ensure_ascii=False)
    clean_name = display_name or "飞书用户"
    levels = _split_department_levels(department)
    with db_cursor(commit=True) as conn:
        try:
            cursor = conn.execute(
                """
                INSERT INTO users(
                    username, password_hash, display_name, role, roles_json,
                    dept_level1, dept_level2, dept_level3, dept_level4, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (username, "!", clean_name, clean_role, clean_roles, *levels, _user_now()),
            )
            user_id = int(cursor.lastrowid)
        except Exception:
            row = conn.execute(
                "SELECT id FROM users WHERE username = ?", (username,)
            ).fetchone()
            if not row:
                raise
            user_id = int(row["id"])
        row = conn.execute(
            "SELECT id, username, display_name, role, roles_json, dept_level1, dept_level2, "
            "dept_level3, dept_level4 FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    if not row:
        raise FeishuProvisionError("无法创建飞书对应的 OA 用户")
    record = dict(row)
    record["department"] = _department_text(record)
    return record


def ensure_feishu_user(
    *,
    union_id: str,
    display_name: str,
    avatar_url: str = "",
    department: str = "",
    employee_no: str = "",
    open_id: str = "",
    auto_provision: bool = True,
) -> dict:
    """Resolve a Feishu union_id to an OA user, creating an ordinary account if needed."""
    union_value = (union_id or "").strip()
    if not union_value:
        raise FeishuProvisionError("飞书用户信息缺少 union_id")
    if len(union_value) > 64:
        raise FeishuProvisionError("飞书 union_id 超过 64 个字符")

    table = _full_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            record = _select_by_union_id(cursor, union_value)
            employee = _fetch_employee_info(
                cursor,
                union_value,
                (employee_no or "").strip(),
                (open_id or "").strip(),
            )
            if employee and str(employee.get("status") or "").strip() not in {"", "在职"}:
                raise FeishuProvisionError("该员工当前状态非在职，无法登录 OA")
            employee_department = str(employee.get("dept_path") or "").strip()
            employee_levels = _split_department_levels(employee_department)
            employee_job_title = str(employee.get("job_title") or "").strip()
            employee_account = str(
                employee.get("employee_no") or employee_no or ""
            ).strip()

            local_user = None
            if record and record.get("username"):
                local_user = _local_user_by_username(str(record["username"]))
            if not local_user and employee_account:
                local_user = _local_user_by_username(employee_account)

            if not local_user:
                if not auto_provision:
                    raise FeishuProvisionError("飞书账号尚未绑定 OA 人员，请联系管理员")
                role = (
                    primary_role(
                        roles_from_values(
                            record.get("role"), record.get("roles_json")
                        )
                    )
                    if record
                    else ROLE_BUSINESS
                )
                username = str(record.get("username") or "").strip() if record else ""
                local_user = _create_or_get_local_user(
                    union_id=union_value,
                    username=username or employee_account or f"feishu_{union_value}",
                    display_name=(
                        str(record.get("display_name") or "").strip()
                        if record
                        else display_name
                    ),
                    role=role,
                    department=employee_department or department,
                )

            if record:
                avatar_value = avatar_url.strip() or str(record.get("avatar_url") or "")
                now = _user_now()
                cursor.execute(
                    f"""
                    UPDATE {table}
                       SET `username` = %s,
                           `display_name` = %s,
                           `dept_level1` = COALESCE(NULLIF(%s, ''), `dept_level1`),
                           `dept_level2` = COALESCE(NULLIF(%s, ''), `dept_level2`),
                           `dept_level3` = COALESCE(NULLIF(%s, ''), `dept_level3`),
                           `dept_level4` = COALESCE(NULLIF(%s, ''), `dept_level4`),
                           `job_title` = IF(`job_title` = '', %s, `job_title`),
                           `avatar_url` = %s,
                           `updated_at` = %s
                     WHERE `union_id` = %s
                    """,
                    (
                        local_user["username"],
                        local_user["display_name"],
                        *employee_levels,
                        str(record.get("job_title") or "").strip()
                        or employee_job_title,
                        avatar_value,
                        now,
                        union_value,
                    ),
                )
            else:
                now = _user_now()
                cursor.execute(
                    f"""
                    INSERT INTO {table} (
                        `union_id`, `username`, `password_hash`, `display_name`,
                        `role`, `roles_json`, `dept_level1`, `dept_level2`,
                        `dept_level3`, `dept_level4`, `job_title`, `avatar_url`,
                        `permissions_json`, `created_at`, `updated_at`
                    ) VALUES (
                        %s, %s, '!', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s
                    )
                    """,
                    (
                        union_value,
                        local_user["username"],
                        local_user["display_name"],
                        local_user["role"],
                        local_user.get("roles_json")
                        or json.dumps(
                            roles_from_values(
                                local_user["role"], local_user.get("roles_json")
                            ),
                            ensure_ascii=False,
                        ),
                        *employee_levels,
                        employee_job_title,
                        avatar_url.strip(),
                        json.dumps(new_user_permissions(), ensure_ascii=False),
                        now,
                        now,
                    ),
                )
    except pymysql.IntegrityError as exc:
        raise UserPermissionConflict("该飞书账号已绑定其他 OA 人员") from exc
    except pymysql.MySQLError as exc:
        raise UserPermissionError("人员权限表连接失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()

    clear_permission_cache()
    return local_user


def _select_record(cursor, union_id: str) -> dict | None:
    table = _full_table()
    cursor.execute(
        f"""
        SELECT `union_id`, `username`, `display_name`,
               `role`, `roles_json`, `dept_level1`, `dept_level2`,
               `dept_level3`, `dept_level4`, `job_title`, `avatar_url`,
               `permissions_json`, `updated_at`
          FROM {table}
         WHERE `union_id` = %s
        """,
        (union_id,),
    )
    return cursor.fetchone()


def _select_record_by_id(cursor, user_id: int) -> dict | None:
    table = _full_table()
    cursor.execute(
        f"""
        SELECT `id`, `union_id`, `username`, `display_name`,
               `role`, `roles_json`, `dept_level1`, `dept_level2`,
               `dept_level3`, `dept_level4`, `job_title`, `avatar_url`,
               `permissions_json`, `updated_at`
          FROM {table}
         WHERE `id` = %s
         LIMIT 1
        """,
        (user_id,),
    )
    return cursor.fetchone()


def list_user_permissions() -> list[dict]:
    table = _full_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            _sync_local_users(cursor)
            cursor.execute(
                f"""
                SELECT `union_id`, `username`, `display_name`,
                       `role`, `roles_json`, `dept_level1`, `dept_level2`, `dept_level3`,
                       `dept_level4`, `job_title`, `avatar_url`,
                       `permissions_json`, `updated_at`
                  FROM {table}
                 ORDER BY FIELD(`role`, '系统管理员', '法务人员', '部门负责人', '业务人员'),
                          `display_name` ASC, `union_id` ASC
                """
            )
            rows = cursor.fetchall()
    except pymysql.MySQLError as exc:
        raise UserPermissionError("人员权限表连接失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    with db_cursor() as local:
        local_rows = local.execute("SELECT id, username FROM users").fetchall()
        local_ids = {
            str(row["username"]): int(row["id"]) for row in local_rows
        }
    return [
        _row_to_record(row, local_ids.get(str(row.get("username") or "")))
        for row in rows
    ]


def list_roles() -> list[str]:
    table = _full_table()
    roles = list(DEFAULT_ROLE_NAMES)
    seen = set(roles)
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            cursor.execute(f"SELECT `role`, `roles_json` FROM {table}")
            rows = cursor.fetchall()
    except pymysql.MySQLError as exc:
        raise UserPermissionError("员工角色加载失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    extras: set[str] = set()
    for row in rows:
        for role in roles_from_values(row.get("role"), row.get("roles_json")):
            if role not in seen:
                extras.add(role)
    return roles + sorted(extras)


def list_approval_flow_users() -> list[dict]:
    table = _full_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            cursor.execute(
                f"""
                SELECT `union_id`, `username`, `display_name`,
                       `role`, `roles_json`, `dept_level1`, `dept_level2`, `dept_level3`,
                       `dept_level4`, `job_title`, `avatar_url`
                  FROM {table}
                 WHERE `display_name` <> ''
                 ORDER BY FIELD(`role`, '系统管理员', '法务人员', '部门负责人', '业务人员'),
                          `display_name` ASC, `union_id` ASC
                """
            )
            rows = cursor.fetchall()
    except pymysql.MySQLError as exc:
        raise UserPermissionError("人员权限表连接失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    with db_cursor() as local:
        local_rows = local.execute("SELECT id, username FROM users").fetchall()
        local_ids = {
            str(row["username"]): int(row["id"]) for row in local_rows
        }
    return [
        {
            "id": local_ids[str(row.get("username") or "")],
            "display_name": str(row.get("display_name") or row.get("username") or ""),
            "username": str(row.get("username") or ""),
            "role": primary_role(roles_from_values(row.get("role"), row.get("roles_json"))),
            "roles": roles_from_values(row.get("role"), row.get("roles_json")),
            "department": _department_text(row),
            "job_title": str(row.get("job_title") or ""),
            "avatar_url": str(row.get("avatar_url") or ""),
        }
        for row in rows
        if str(row.get("username") or "") in local_ids
    ]


def employee_status_map(union_ids: list[str]) -> dict[str, str]:
    """Return employee employment status keyed by Feishu union_id."""
    values = sorted(
        {
            str(value or "").strip()
            for value in union_ids
            if str(value or "").strip()
        }
    )
    if not values or active_backend() != "mysql":
        return {}
    table = _employee_table()
    connection = None
    result: dict[str, str] = {}
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            for start in range(0, len(values), 500):
                chunk = values[start : start + 500]
                placeholders = ", ".join(["%s"] * len(chunk))
                cursor.execute(
                    f"""
                    SELECT `union_id`, `status`
                      FROM {table}
                     WHERE `union_id` IN ({placeholders})
                    """,
                    chunk,
                )
                for row in cursor.fetchall():
                    union_id = str(row.get("union_id") or "").strip()
                    if union_id:
                        result[union_id] = str(row.get("status") or "").strip()
    except pymysql.MySQLError:
        return {}
    finally:
        if connection is not None:
            connection.close()
    return result


def department_tree() -> list[dict]:
    table = _full_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            cursor.execute(
                f"""
                SELECT `union_id`, `username`, `display_name`,
                       `role`, `roles_json`, `dept_level1`, `dept_level2`, `dept_level3`,
                       `dept_level4`, `job_title`, `avatar_url`
                  FROM {table}
                 WHERE `display_name` <> ''
                 ORDER BY `display_name` ASC, `union_id` ASC
                """
            )
            rows = cursor.fetchall()
    except pymysql.MySQLError as exc:
        raise UserPermissionError("人员权限表连接失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()

    nodes: dict[str, dict] = {}
    roots: list[dict] = []
    unassigned: list[dict] = []

    with db_cursor() as local:
        local_rows = local.execute("SELECT id, username FROM users").fetchall()
        local_ids = {
            str(row["username"]): int(row["id"]) for row in local_rows
        }

    for row in rows:
        username = str(row.get("username") or "")
        local_id = local_ids.get(username)
        levels = [
            str(row.get(f"dept_level{index}") or "").strip()
            for index in range(1, 5)
        ]
        path_parts = [level for level in levels if level]
        if not path_parts:
            if local_id is not None:
                unassigned.append(
                    {
                        "id": local_id,
                        "display_name": str(
                            row.get("display_name") or row.get("username") or ""
                        ),
                        "username": username,
                        "role": primary_role(roles_from_values(row.get("role"), row.get("roles_json"))),
                        "roles": roles_from_values(row.get("role"), row.get("roles_json")),
                        "department": _department_text(row),
                        "job_title": str(row.get("job_title") or ""),
                        "avatar_url": str(row.get("avatar_url") or ""),
                    }
                )
            continue

        parent = roots
        parts: list[str] = []
        for level in path_parts:
            parts.append(level)
            key = "/".join(parts)
            node = nodes.get(key)
            if node is None:
                node = {
                    "key": f"dept:{key}",
                    "title": level,
                    "value": key,
                    "children": [],
                    "members": [],
                }
                nodes[key] = node
                parent.append(node)
            parent = node["children"]
        if local_id is not None:
            nodes["/".join(path_parts)]["members"].append(
                {
                    "id": local_id,
                    "display_name": str(
                        row.get("display_name") or row.get("username") or ""
                    ),
                    "username": username,
                    "role": primary_role(roles_from_values(row.get("role"), row.get("roles_json"))),
                    "roles": roles_from_values(row.get("role"), row.get("roles_json")),
                    "department": _department_text(row),
                    "job_title": str(row.get("job_title") or ""),
                    "avatar_url": str(row.get("avatar_url") or ""),
                }
            )

    if unassigned:
        roots.append(
            {
                "key": "dept:__unassigned__",
                "title": "未分配部门",
                "value": "",
                "children": [],
                "members": unassigned,
            }
        )

    def sort_node(node: dict) -> None:
        node["children"].sort(key=lambda item: str(item.get("title") or ""))
        node["members"].sort(
            key=lambda item: str(item.get("display_name") or "")
        )
        for child in node["children"]:
            sort_node(child)

    for node in roots:
        sort_node(node)
    roots.sort(key=lambda item: str(item.get("title") or ""))
    return roots


def list_feishu_recipients(role: str) -> list[dict]:
    target_role = normalize_role(role, default="")
    table = _full_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            cursor.execute(
                f"""
                SELECT `union_id`, `username`, `display_name`, `role`, `roles_json`
                  FROM {table}
                 WHERE `union_id` IS NOT NULL
                   AND `union_id` <> ''
                 ORDER BY `union_id` ASC
                """
            )
            rows = cursor.fetchall()
    except pymysql.MySQLError as exc:
        raise UserPermissionError("人员权限表连接失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    return [
        {
            "union_id": str(row.get("union_id") or ""),
            "username": str(row.get("username") or ""),
            "display_name": str(row.get("display_name") or ""),
        }
        for row in rows
        if target_role
        and target_role
        in roles_from_values(row.get("role"), row.get("roles_json"))
    ]


def feishu_union_id_for_oa_user(user_id: int) -> str:
    local_user = _local_user_by_id(user_id)
    if not local_user:
        return ""
    local_union_id = str(local_user.get("union_id") or "").strip()
    table = _full_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            cursor.execute(
                f"""
                SELECT `union_id`
                  FROM {table}
                 WHERE `username` = %s
                 LIMIT 1
                """,
                (str(local_user["username"]),),
            )
            row = cursor.fetchone()
    except pymysql.MySQLError as exc:
        if local_union_id:
            return local_union_id
        raise UserPermissionError("人员权限表连接失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    resolved = str(row.get("union_id") or "").strip() if row else ""
    return resolved or local_union_id


def update_user_permission(
    current_union_id: str,
    *,
    permissions: list[str],
    union_id: str = "",
    roles: list[str] | None = None,
) -> dict:
    current_key = (current_union_id or "").strip()
    if not current_key or len(current_key) > 64:
        raise UserPermissionValidationError("人员标识不正确")
    current_user_id = int(current_key) if current_key.isdigit() else None
    union_value = (union_id or current_key).strip()
    if current_user_id is not None:
        union_value = (union_id or "").strip()
    if union_value and len(union_value) > 64:
        raise UserPermissionValidationError("飞书 union_id 不能超过 64 个字符")
    table = _full_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            existing = (
                _select_record_by_id(cursor, current_user_id)
                if current_user_id is not None
                else _select_record(cursor, current_key)
            )
            if not existing:
                raise UserPermissionNotFound("人员权限记录不存在")
            existing_keys = set(
                _parse_permission_keys(existing.get("permissions_json")) or ()
            )
            if roles is None:
                normalized_roles = roles_from_values(
                    existing.get("role"), existing.get("roles_json")
                )
            else:
                normalized_roles = normalize_roles(roles)
                if not normalized_roles:
                    raise UserPermissionValidationError("请至少保留一个员工角色")
            primary = primary_role(normalized_roles)
            roles_value = json.dumps(normalized_roles, ensure_ascii=False)
            preserved_internal = existing_keys & (
                INTERNAL_PERMISSION_KEYS - {"dashboard"}
            )
            order = module_order_map()
            normalized = tuple(
                sorted(
                    set(_normalize_permission_keys(permissions))
                    | preserved_internal
                    | {"dashboard"},
                    key=lambda key: order.get(key, 9999),
                )
            )
            try:
                if current_user_id is not None:
                    cursor.execute(
                        f"""
                        UPDATE {table}
                           SET `union_id` = %s,
                               `role` = %s,
                               `roles_json` = %s,
                               `permissions_json` = %s,
                               `updated_at` = %s
                         WHERE `id` = %s
                        """,
                        (
                            union_value or None,
                            primary,
                            roles_value,
                            json.dumps(normalized, ensure_ascii=False),
                            _user_now(),
                            current_user_id,
                        ),
                    )
                else:
                    cursor.execute(
                        f"""
                        UPDATE {table}
                           SET `union_id` = %s,
                               `role` = %s,
                               `roles_json` = %s,
                               `permissions_json` = %s,
                               `updated_at` = %s
                         WHERE `union_id` = %s
                        """,
                        (
                            union_value,
                            primary,
                            roles_value,
                            json.dumps(normalized, ensure_ascii=False),
                            _user_now(),
                            current_key,
                        ),
                    )
            except pymysql.IntegrityError as exc:
                if exc.args and exc.args[0] == 1062:
                    raise UserPermissionConflict("该飞书 union_id 已绑定其他人员") from exc
                raise
            row = (
                _select_record_by_id(cursor, current_user_id)
                if current_user_id is not None
                else _select_record(cursor, union_value)
            )
    except pymysql.MySQLError as exc:
        raise UserPermissionError("人员权限表保存失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    clear_permission_cache()
    local_user = _local_user_by_username(str(row.get("username") or ""))
    return _row_to_record(
        row,
        current_user_id
        if current_user_id is not None
        else (int(local_user["id"]) if local_user else None),
    )


def _select_permission_request(cursor, request_id: int) -> dict | None:
    table = _request_table()
    cursor.execute(
        f"""
        SELECT `id`, `oa_user_id`, `username`, `display_name`, `request_type`,
               `permissions_json`, `approval_items_json`,
               `reason`, `status`, `reviewer_id`, `reviewer_name`, `review_comment`,
               `reviewed_at`, `created_at`, `updated_at`
          FROM {table}
         WHERE `id` = %s
        """,
        (request_id,),
    )
    return cursor.fetchone()


def _permission_request_record(row: dict) -> dict:
    reviewed_at = row.get("reviewed_at")
    created_at = row.get("created_at")
    updated_at = row.get("updated_at")
    for key in ("reviewed_at", "created_at", "updated_at"):
        value = row.get(key)
        if isinstance(value, datetime):
            row = {**row, key: value.isoformat(timespec="seconds")}
    return {
        "id": int(row["id"]),
        "oa_user_id": int(row["oa_user_id"]),
        "username": str(row.get("username") or ""),
        "display_name": str(row.get("display_name") or ""),
        "request_type": str(row.get("request_type") or "function"),
        "permissions": [
            key
            for key in (_parse_permission_keys(row.get("permissions_json")) or ())
            if key != "dashboard"
        ],
        "approval_items": _parse_json_list(row.get("approval_items_json")),
        "reason": str(row.get("reason") or ""),
        "status": str(row.get("status") or "pending"),
        "reviewer_id": int(row["reviewer_id"]) if row.get("reviewer_id") is not None else None,
        "reviewer_name": str(row.get("reviewer_name") or ""),
        "review_comment": str(row.get("review_comment") or ""),
        "reviewed_at": row.get("reviewed_at") or "",
        "created_at": row.get("created_at") or "",
        "updated_at": row.get("updated_at") or "",
    }


def create_permission_request(
    user: dict,
    *,
    permissions: list[str] | None = None,
    approval_items: list[str] | None = None,
    request_type: str = "function",
    granted_approval_items: set[str] | None = None,
    reason: str,
) -> dict:
    request_type = request_type if request_type in {"function", "approval"} else "function"
    normalized: tuple[str, ...] = ()
    normalized_approvals: list[str] = []
    if request_type == "function":
        normalized = _normalize_permission_keys(permissions or [])
        if not normalized:
            raise UserPermissionValidationError("请至少选择一个功能权限")
        granted = set(user.get("permissions") or [])
        if all(key in granted for key in normalized):
            raise UserPermissionValidationError("所选功能权限均已开通，无需重复申请")
    else:
        normalized_approvals = sorted(
            {str(key).strip() for key in (approval_items or []) if str(key).strip()}
        )
        if not normalized_approvals:
            raise UserPermissionValidationError("请至少选择一个审批权限")
        granted_approval_items = granted_approval_items or set()
        if all(key in granted_approval_items for key in normalized_approvals):
            raise UserPermissionValidationError("所选审批权限均已开通，无需重复申请")
    reason_value = (reason or "").strip()
    if not reason_value:
        raise UserPermissionValidationError("请填写开通事由")

    table = _request_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_request_table(cursor)
            cursor.execute(
                f"""
                SELECT `request_type`, `permissions_json`, `approval_items_json`
                  FROM {table}
                 WHERE `oa_user_id` = %s AND `status` = 'pending'
                """,
                (user["id"],),
            )
            pending_keys: set[str] = set()
            for row in cursor.fetchall():
                row_type = str(row.get("request_type") or "function")
                if row_type != request_type:
                    continue
                if request_type == "function":
                    pending_keys.update(
                        _parse_permission_keys(row.get("permissions_json")) or ()
                    )
                else:
                    pending_keys.update(_parse_json_list(row.get("approval_items_json")))
            requested_keys = set(normalized if request_type == "function" else normalized_approvals)
            duplicate = pending_keys.intersection(requested_keys)
            if duplicate:
                raise UserPermissionConflict("所选权限已有待审批申请，请勿重复提交")
            cursor.execute(
                f"""
                INSERT INTO {table} (
                    `oa_user_id`, `username`, `display_name`,
                    `request_type`, `permissions_json`, `approval_items_json`,
                    `reason`, `status`
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, 'pending')
                """,
                (
                    user["id"],
                    str(user.get("username") or ""),
                    str(user.get("display_name") or ""),
                    request_type,
                    json.dumps(normalized, ensure_ascii=False),
                    json.dumps(normalized_approvals, ensure_ascii=False),
                    reason_value,
                ),
            )
            row = _select_permission_request(cursor, int(cursor.lastrowid))
    except (UserPermissionConflict, UserPermissionValidationError):
        raise
    except pymysql.MySQLError as exc:
        raise UserPermissionError("权限申请提交失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    return _permission_request_record(row)


def list_permission_requests(user: dict) -> list[dict]:
    table = _request_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_request_table(cursor)
            where = ""
            params: tuple = ()
            if not has_any_role(user, "admin"):
                where = "WHERE `oa_user_id` = %s"
                params = (user["id"],)
            cursor.execute(
                f"""
                SELECT `id`, `oa_user_id`, `username`, `display_name`, `request_type`,
                       `permissions_json`, `approval_items_json`,
                       `reason`, `status`, `reviewer_id`, `reviewer_name`, `review_comment`,
                       `reviewed_at`, `created_at`, `updated_at`
                  FROM {table}
                  {where}
                 ORDER BY FIELD(`status`, 'pending', 'approved', 'rejected'), `id` DESC
                 LIMIT 300
                """,
                params,
            )
            rows = cursor.fetchall()
    except pymysql.MySQLError as exc:
        raise UserPermissionError("权限申请列表加载失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    return [_permission_request_record(row) for row in rows]


def review_permission_request(
    request_id: int,
    reviewer: dict,
    *,
    decision: str,
    comment: str = "",
) -> dict:
    if decision not in {"approve", "reject"}:
        raise UserPermissionValidationError("审批结果不正确")
    request_table = _request_table()
    permission_table = _full_table()
    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_request_table(cursor)
            _ensure_table(cursor)
            request_row = _select_permission_request(cursor, request_id)
            if not request_row:
                raise UserPermissionNotFound("权限申请不存在")
            if str(request_row.get("status")) != "pending":
                raise UserPermissionConflict("该权限申请已处理")
            if int(request_row["oa_user_id"]) == int(reviewer["id"]):
                raise UserPermissionConflict("不能审批本人提交的权限申请")
            request_type = str(request_row.get("request_type") or "function")
            if decision == "approve" and request_type != "approval":
                request_username = str(request_row.get("username") or "")
                if not request_username:
                    local_user = _local_user_by_id(
                        int(request_row["oa_user_id"])
                    )
                    request_username = (
                        str(local_user["username"]) if local_user else ""
                    )
                cursor.execute(
                    f"""
                    SELECT `id`, `username`, `role`, `permissions_json`
                      FROM {permission_table}
                     WHERE `username` = %s
                     LIMIT 1
                    """,
                    (request_username,),
                )
                target = cursor.fetchone()
                if not target:
                    raise UserPermissionNotFound("申请人的权限记录不存在")
                merged = set(
                    _load_permissions_json(
                        target.get("permissions_json"),
                        str(target.get("role") or ""),
                    )
                )
                requested = set(
                    _parse_permission_keys(request_row.get("permissions_json")) or ()
                )
                merged.update(requested)
                order = module_order_map()
                normalized = tuple(
                    sorted(merged, key=lambda key: order.get(key, 9999))
                )
                cursor.execute(
                    f"""
                    UPDATE {permission_table}
                       SET `permissions_json` = %s,
                           `updated_at` = %s
                     WHERE `username` = %s
                    """,
                    (
                        json.dumps(normalized, ensure_ascii=False),
                        datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                        request_username,
                    ),
                )
            cursor.execute(
                f"""
                UPDATE {request_table}
                   SET `status` = %s,
                       `reviewer_id` = %s,
                       `reviewer_name` = %s,
                       `review_comment` = %s,
                       `reviewed_at` = %s
                 WHERE `id` = %s
                """,
                (
                    "approved" if decision == "approve" else "rejected",
                    reviewer["id"],
                    str(reviewer.get("display_name") or ""),
                    (comment or "").strip(),
                    datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    request_id,
                ),
            )
            row = _select_permission_request(cursor, request_id)
    except (UserPermissionConflict, UserPermissionNotFound, UserPermissionValidationError):
        raise
    except pymysql.MySQLError as exc:
        raise UserPermissionError("权限申请审批失败，请稍后重试") from exc
    finally:
        if connection is not None:
            connection.close()
    clear_permission_cache()
    return _permission_request_record(row)


def _fallback_access_profile(user: dict, *, default_permissions: bool) -> dict[str, Any]:
    roles = roles_from_values(
        user.get("role"),
        user.get("roles_json") if "roles_json" in user else user.get("roles"),
    )
    role = primary_role(roles)
    if has_any_role(user, "admin"):
        permissions = permission_defaults("admin")
    elif default_permissions:
        permissions = new_user_permissions()
    else:
        permissions = permission_defaults(role)
    return {
        "role": role,
        "roles": roles,
        "permissions": list(permissions),
        "department": str(user.get("department") or ""),
        "department_levels": ["", "", "", ""],
        "job_title": str(user.get("job_title") or ""),
        "avatar_url": str(user.get("avatar_url") or ""),
    }


def _fetch_access_profile_for_user(user: dict) -> dict[str, Any]:
    table = _full_table()
    clauses: list[str] = []
    params: list[Any] = []
    username = str(user.get("username") or "").strip()
    union_id = str(user.get("union_id") or "").strip()
    if username:
        clauses.append("`username` = %s")
        params.append(username)
    if union_id:
        clauses.append("`union_id` = %s")
        params.append(union_id)
    if not clauses:
        return _fallback_access_profile(user, default_permissions=True)

    connection = None
    try:
        connection = _connect()
        with connection.cursor() as cursor:
            _ensure_table(cursor)
            cursor.execute(
                f"""
                SELECT `role`, `roles_json`, `dept_level1`, `dept_level2`, `dept_level3`,
                       `dept_level4`, `job_title`, `avatar_url`,
                       `permissions_json`
                  FROM {table}
                 WHERE {' OR '.join(clauses)}
                 LIMIT 1
                """,
                params,
            )
            row = cursor.fetchone()
    except pymysql.MySQLError as exc:
        raise UserPermissionError("人员权限表连接失败") from exc
    finally:
        if connection is not None:
            connection.close()
    if not row:
        return _fallback_access_profile(user, default_permissions=True)
    roles = roles_from_values(
        row.get("role") or user.get("role"),
        row.get("roles_json") if row.get("roles_json") is not None else user.get("roles"),
    )
    role = primary_role(roles)
    return {
        "role": role,
        "roles": roles,
        "permissions": list(
            _load_permissions_json(row.get("permissions_json"), role)
        ),
        "department": _department_text(row) or str(user.get("department") or ""),
        "department_levels": [
            str(row.get(f"dept_level{index}") or "")
            for index in range(1, 5)
        ],
        "job_title": str(row.get("job_title") or ""),
        "avatar_url": str(row.get("avatar_url") or user.get("avatar_url") or ""),
    }


def _fetch_permissions_for_user(user: dict) -> tuple[str, ...]:
    return tuple(_fetch_access_profile_for_user(user)["permissions"])


def resolve_access_profile(user: dict) -> dict[str, Any]:
    oa_user_id = user.get("id")
    username = str(user.get("username") or "").strip()
    union_id = str(user.get("union_id") or "").strip()
    cache_key = f"id:{oa_user_id}" if oa_user_id is not None else f"union:{union_id or username}"
    now = time.monotonic()
    if _CACHE_SECONDS > 0:
        with _CACHE_LOCK:
            cached = _CACHE.get(cache_key)
            if cached and cached[0] > now:
                return dict(cached[1])
    try:
        profile = _fetch_access_profile_for_user(user)
    except UserPermissionError:
        profile = _fallback_access_profile(user, default_permissions=False)
    if "dashboard" not in profile["permissions"]:
        profile["permissions"] = ["dashboard", *profile["permissions"]]
    if _CACHE_SECONDS > 0:
        with _CACHE_LOCK:
            _CACHE[cache_key] = (now + _CACHE_SECONDS, dict(profile))
    return profile


def resolve_permissions(user: dict) -> list[str]:
    return list(resolve_access_profile(user)["permissions"])


def clear_permission_cache() -> None:
    with _CACHE_LOCK:
        _CACHE.clear()
