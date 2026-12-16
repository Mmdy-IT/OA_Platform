from __future__ import annotations


TABLE_OPTIONS = (
    "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
)


MYSQL_SCHEMA_STATEMENTS: tuple[str, ...] = (
    f"""
    CREATE TABLE IF NOT EXISTS oa_users (
        id BIGINT NOT NULL AUTO_INCREMENT,
        union_id VARCHAR(64) NULL,
        username VARCHAR(150) NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        display_name VARCHAR(150) NOT NULL,
        supervisor VARCHAR(150) NULL,
        role VARCHAR(40) NOT NULL DEFAULT '业务人员',
        roles_json LONGTEXT NULL,
        dept_level1 VARCHAR(100) NOT NULL DEFAULT '',
        dept_level2 VARCHAR(100) NOT NULL DEFAULT '',
        dept_level3 VARCHAR(100) NOT NULL DEFAULT '',
        dept_level4 VARCHAR(100) NOT NULL DEFAULT '',
        job_title VARCHAR(100) NOT NULL DEFAULT '',
        avatar_url VARCHAR(1000) NOT NULL DEFAULT '',
        permissions_json LONGTEXT NULL,
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        last_login_at VARCHAR(40) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_users_username (username),
        UNIQUE KEY uk_oa_users_union (union_id)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_sessions (
        token VARCHAR(64) NOT NULL,
        user_id BIGINT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        expires_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (token),
        KEY idx_oa_sessions_expires (expires_at),
        KEY idx_oa_sessions_user (user_id),
        CONSTRAINT fk_oa_sessions_user
            FOREIGN KEY (user_id) REFERENCES oa_users(id)
            ON DELETE CASCADE
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_flows (
        id BIGINT NOT NULL AUTO_INCREMENT,
        name VARCHAR(255) NOT NULL,
        code VARCHAR(100) NOT NULL DEFAULT '',
        description TEXT NOT NULL,
        catalog_id BIGINT NULL,
        applicable_template_ids_json LONGTEXT NOT NULL DEFAULT ('[]'),
        status VARCHAR(20) NOT NULL DEFAULT 'draft',
        current_version VARCHAR(50) NOT NULL DEFAULT '',
        created_by BIGINT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_approval_flows_catalog (catalog_id),
        KEY idx_oa_approval_flows_status (status),
        CONSTRAINT fk_oa_approval_flows_creator
            FOREIGN KEY (created_by) REFERENCES oa_users(id),
        CONSTRAINT chk_oa_approval_flows_status
            CHECK (status IN ('draft', 'active', 'disabled'))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_flow_versions (
        id BIGINT NOT NULL AUTO_INCREMENT,
        flow_id BIGINT NOT NULL,
        version VARCHAR(50) NOT NULL,
        definition_json LONGTEXT NOT NULL DEFAULT ('{{"nodes": []}}'),
        status VARCHAR(20) NOT NULL DEFAULT 'draft',
        published_at VARCHAR(40) NULL,
        published_by BIGINT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_approval_flow_versions (flow_id, version),
        KEY idx_oa_approval_flow_versions_flow (flow_id, status),
        CONSTRAINT fk_oa_approval_flow_versions_flow
            FOREIGN KEY (flow_id) REFERENCES oa_approval_flows(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_approval_flow_versions_publisher
            FOREIGN KEY (published_by) REFERENCES oa_users(id),
        CONSTRAINT chk_oa_approval_flow_versions_status
            CHECK (status IN ('draft', 'published', 'archived'))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_templates (
        id BIGINT NOT NULL AUTO_INCREMENT,
        name VARCHAR(255) NOT NULL,
        contract_code VARCHAR(50) NOT NULL DEFAULT 'HT',
        category VARCHAR(100) NOT NULL DEFAULT '',
        description TEXT NOT NULL,
        instructions TEXT NOT NULL,
        content LONGTEXT NOT NULL,
        fields_json LONGTEXT NOT NULL DEFAULT ('[]'),
        approval_flow_id BIGINT NULL,
        version VARCHAR(50) NOT NULL DEFAULT 'V1.0',
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        is_published TINYINT NOT NULL DEFAULT 0,
        sync_scm TINYINT NOT NULL DEFAULT 0,
        created_by BIGINT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        KEY idx_oa_templates_status (status),
        CONSTRAINT fk_oa_templates_flow
            FOREIGN KEY (approval_flow_id) REFERENCES oa_approval_flows(id)
            ON DELETE SET NULL,
        CONSTRAINT fk_oa_templates_creator
            FOREIGN KEY (created_by) REFERENCES oa_users(id),
        CONSTRAINT chk_oa_templates_status
            CHECK (status IN ('active', 'archived'))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_contract_bundles (
        id BIGINT NOT NULL AUTO_INCREMENT,
        bundle_no VARCHAR(100) NOT NULL,
        creator_id BIGINT NOT NULL,
        creator_name VARCHAR(150) NOT NULL,
        department VARCHAR(255) NOT NULL DEFAULT '',
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_contract_bundles_no (bundle_no),
        CONSTRAINT fk_oa_contract_bundles_creator
            FOREIGN KEY (creator_id) REFERENCES oa_users(id)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_contract_bundle_rules (
        id BIGINT NOT NULL AUTO_INCREMENT,
        name VARCHAR(255) NOT NULL DEFAULT '',
        trigger_template_id BIGINT NOT NULL,
        required_template_id BIGINT NOT NULL,
        enabled TINYINT NOT NULL DEFAULT 1,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_contract_bundle_rules (trigger_template_id, required_template_id),
        KEY idx_oa_contract_bundle_rules_trigger (trigger_template_id, enabled),
        CONSTRAINT fk_oa_contract_bundle_rules_trigger
            FOREIGN KEY (trigger_template_id) REFERENCES oa_templates(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_contract_bundle_rules_required
            FOREIGN KEY (required_template_id) REFERENCES oa_templates(id)
            ON DELETE CASCADE
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_contracts (
        id BIGINT NOT NULL AUTO_INCREMENT,
        contract_no VARCHAR(100) NOT NULL,
        contract_code VARCHAR(50) NOT NULL DEFAULT 'HT',
        template_id BIGINT NULL,
        template_name VARCHAR(255) NOT NULL,
        template_version VARCHAR(50) NOT NULL,
        template_category VARCHAR(100) NOT NULL DEFAULT '',
        template_content LONGTEXT NOT NULL,
        fields_schema_json LONGTEXT NOT NULL DEFAULT ('[]'),
        title VARCHAR(255) NOT NULL,
        field_values_json LONGTEXT NOT NULL DEFAULT ('{{}}'),
        table_adjustments_json LONGTEXT NOT NULL DEFAULT ('{{}}'),
        bundle_id BIGINT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'draft',
        creator_id BIGINT NOT NULL,
        creator_name VARCHAR(150) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        submitted_at VARCHAR(40) NULL,
        reviewed_at VARCHAR(40) NULL,
        reviewer_id BIGINT NULL,
        reviewer_name VARCHAR(150) NULL,
        review_comment TEXT NOT NULL DEFAULT (''),
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_contracts_no (contract_no),
        KEY idx_oa_contracts_creator (creator_id),
        KEY idx_oa_contracts_status (status),
        KEY idx_oa_contracts_updated (updated_at),
        CONSTRAINT fk_oa_contracts_template
            FOREIGN KEY (template_id) REFERENCES oa_templates(id)
            ON DELETE SET NULL,
        CONSTRAINT fk_oa_contracts_bundle
            FOREIGN KEY (bundle_id) REFERENCES oa_contract_bundles(id)
            ON DELETE SET NULL,
        CONSTRAINT fk_oa_contracts_creator
            FOREIGN KEY (creator_id) REFERENCES oa_users(id),
        CONSTRAINT fk_oa_contracts_reviewer
            FOREIGN KEY (reviewer_id) REFERENCES oa_users(id),
        CONSTRAINT chk_oa_contracts_status
            CHECK (status IN ('draft', 'pending', 'approved', 'rejected'))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_contract_events (
        id BIGINT NOT NULL AUTO_INCREMENT,
        contract_id BIGINT NOT NULL,
        action VARCHAR(50) NOT NULL,
        actor_id BIGINT NULL,
        actor_name VARCHAR(150) NOT NULL,
        from_status VARCHAR(20) NULL,
        to_status VARCHAR(20) NULL,
        comment TEXT NOT NULL DEFAULT (''),
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        KEY idx_oa_contract_events_contract (contract_id, id),
        CONSTRAINT fk_oa_contract_events_contract
            FOREIGN KEY (contract_id) REFERENCES oa_contracts(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_contract_events_actor
            FOREIGN KEY (actor_id) REFERENCES oa_users(id)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_contract_attachments (
        id BIGINT NOT NULL AUTO_INCREMENT,
        contract_id BIGINT NOT NULL,
        original_name VARCHAR(512) NOT NULL,
        stored_name VARCHAR(255) NOT NULL,
        content_type VARCHAR(255) NOT NULL DEFAULT '',
        size BIGINT NOT NULL DEFAULT 0,
        uploaded_by BIGINT NULL,
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        KEY idx_oa_contract_attachments_contract (contract_id, id),
        CONSTRAINT fk_oa_contract_attachments_contract
            FOREIGN KEY (contract_id) REFERENCES oa_contracts(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_contract_attachments_uploader
            FOREIGN KEY (uploaded_by) REFERENCES oa_users(id)
            ON DELETE SET NULL
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_contract_scm_sync_jobs (
        id BIGINT NOT NULL AUTO_INCREMENT,
        contract_id BIGINT NOT NULL,
        target_contract_id BIGINT NOT NULL,
        sync_key VARCHAR(128) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        attempt_count INT NOT NULL DEFAULT 0,
        max_attempts INT NOT NULL DEFAULT 8,
        next_retry_at VARCHAR(40) NULL,
        locked_until VARCHAR(40) NULL,
        worker_id VARCHAR(100) NOT NULL DEFAULT '',
        last_error_code VARCHAR(80) NOT NULL DEFAULT '',
        last_error_message TEXT NOT NULL,
        last_http_status INT NULL,
        scm_contract_id BIGINT NULL,
        result_json LONGTEXT NOT NULL,
        snapshot_json LONGTEXT NOT NULL,
        payload_json LONGTEXT NOT NULL,
        pdf_path VARCHAR(512) NOT NULL DEFAULT '',
        pdf_sha256 CHAR(64) NOT NULL DEFAULT '',
        created_at VARCHAR(40) NOT NULL,
        started_at VARCHAR(40) NULL,
        finished_at VARCHAR(40) NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_contract_scm_sync_key (sync_key),
        KEY idx_oa_contract_scm_sync_contract (contract_id, id),
        KEY idx_oa_contract_scm_sync_target (target_contract_id, id),
        KEY idx_oa_contract_scm_sync_due (status, next_retry_at),
        CONSTRAINT fk_oa_contract_scm_sync_contract
            FOREIGN KEY (contract_id) REFERENCES oa_contracts(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_contract_scm_sync_target
            FOREIGN KEY (target_contract_id) REFERENCES oa_contracts(id)
            ON DELETE CASCADE,
        CONSTRAINT chk_oa_contract_scm_sync_status
            CHECK (status IN (
                'pending', 'processing', 'retry_wait', 'succeeded',
                'failed', 'blocked', 'canceled'
            ))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_contract_approvals (
        id BIGINT NOT NULL AUTO_INCREMENT,
        contract_id BIGINT NOT NULL,
        flow_id BIGINT NULL,
        flow_version_id BIGINT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        current_node_key VARCHAR(100) NOT NULL DEFAULT '',
        condition_trace_json LONGTEXT NOT NULL DEFAULT ('{{}}'),
        definition_snapshot_json LONGTEXT NOT NULL DEFAULT ('{{"nodes": []}}'),
        started_at VARCHAR(40) NOT NULL,
        finished_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        KEY idx_oa_contract_approvals_contract (contract_id, status),
        CONSTRAINT fk_oa_contract_approvals_contract
            FOREIGN KEY (contract_id) REFERENCES oa_contracts(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_contract_approvals_flow
            FOREIGN KEY (flow_id) REFERENCES oa_approval_flows(id)
            ON DELETE SET NULL,
        CONSTRAINT fk_oa_contract_approvals_version
            FOREIGN KEY (flow_version_id) REFERENCES oa_approval_flow_versions(id)
            ON DELETE SET NULL,
        CONSTRAINT chk_oa_contract_approvals_status
            CHECK (status IN ('pending', 'approved', 'rejected', 'canceled'))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_contract_approval_tasks (
        id BIGINT NOT NULL AUTO_INCREMENT,
        approval_id BIGINT NOT NULL,
        contract_id BIGINT NOT NULL,
        node_key VARCHAR(100) NOT NULL,
        node_name VARCHAR(255) NOT NULL,
        approver_id BIGINT NOT NULL,
        approver_name VARCHAR(150) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        is_active TINYINT NOT NULL DEFAULT 1,
        comment TEXT NOT NULL DEFAULT (''),
        acted_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_contract_approval_tasks (approval_id, node_key, approver_id),
        KEY idx_oa_contract_approval_tasks_contract (contract_id, status),
        KEY idx_oa_contract_approval_tasks_approver (approver_id, status),
        CONSTRAINT fk_oa_contract_approval_tasks_approval
            FOREIGN KEY (approval_id) REFERENCES oa_contract_approvals(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_contract_approval_tasks_contract
            FOREIGN KEY (contract_id) REFERENCES oa_contracts(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_contract_approval_tasks_approver
            FOREIGN KEY (approver_id) REFERENCES oa_users(id),
        CONSTRAINT chk_oa_contract_approval_tasks_status
            CHECK (status IN ('pending', 'approved', 'rejected', 'skipped'))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_contract_approval_cc (
        id BIGINT NOT NULL AUTO_INCREMENT,
        approval_id BIGINT NOT NULL,
        contract_id BIGINT NOT NULL,
        node_key VARCHAR(100) NOT NULL,
        node_name VARCHAR(255) NOT NULL,
        user_id BIGINT NOT NULL,
        user_name VARCHAR(150) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_contract_approval_cc (approval_id, node_key, user_id),
        KEY idx_oa_contract_approval_cc_user (user_id, contract_id),
        CONSTRAINT fk_oa_contract_approval_cc_approval
            FOREIGN KEY (approval_id) REFERENCES oa_contract_approvals(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_contract_approval_cc_contract
            FOREIGN KEY (contract_id) REFERENCES oa_contracts(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_contract_approval_cc_user
            FOREIGN KEY (user_id) REFERENCES oa_users(id)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_requests (
        id BIGINT NOT NULL AUTO_INCREMENT,
        request_no VARCHAR(100) NOT NULL,
        catalog_id BIGINT NOT NULL,
        approval_name VARCHAR(255) NOT NULL,
        category VARCHAR(100) NOT NULL DEFAULT '',
        form_schema_json LONGTEXT NOT NULL,
        form_values_json LONGTEXT NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        flow_id BIGINT NULL,
        flow_version_id BIGINT NULL,
        current_node_key VARCHAR(100) NOT NULL DEFAULT '',
        condition_trace_json LONGTEXT NOT NULL,
        definition_snapshot_json LONGTEXT NOT NULL,
        creator_id BIGINT NOT NULL,
        creator_name VARCHAR(150) NOT NULL,
        creator_department VARCHAR(255) NOT NULL DEFAULT '',
        submitted_at VARCHAR(40) NOT NULL,
        finished_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_approval_requests_no (request_no),
        KEY idx_oa_approval_requests_creator (creator_id, status),
        KEY idx_oa_approval_requests_catalog (catalog_id, status),
        CONSTRAINT fk_oa_approval_requests_creator
            FOREIGN KEY (creator_id) REFERENCES oa_users(id)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_request_tasks (
        id BIGINT NOT NULL AUTO_INCREMENT,
        request_id BIGINT NOT NULL,
        node_key VARCHAR(100) NOT NULL,
        node_name VARCHAR(255) NOT NULL,
        approver_id BIGINT NOT NULL,
        approver_name VARCHAR(150) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        is_active TINYINT NOT NULL DEFAULT 1,
        comment TEXT NOT NULL DEFAULT (''),
        acted_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_approval_request_tasks
            (request_id, node_key, approver_id),
        KEY idx_oa_approval_request_tasks_user
            (approver_id, status, is_active),
        CONSTRAINT fk_oa_approval_request_tasks_request
            FOREIGN KEY (request_id) REFERENCES oa_approval_requests(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_approval_request_tasks_approver
            FOREIGN KEY (approver_id) REFERENCES oa_users(id)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_request_cc (
        id BIGINT NOT NULL AUTO_INCREMENT,
        request_id BIGINT NOT NULL,
        node_key VARCHAR(100) NOT NULL,
        node_name VARCHAR(255) NOT NULL,
        user_id BIGINT NOT NULL,
        user_name VARCHAR(150) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_approval_request_cc
            (request_id, node_key, user_id),
        KEY idx_oa_approval_request_cc_user (user_id, request_id),
        CONSTRAINT fk_oa_approval_request_cc_request
            FOREIGN KEY (request_id) REFERENCES oa_approval_requests(id)
            ON DELETE CASCADE,
        CONSTRAINT fk_oa_approval_request_cc_user
            FOREIGN KEY (user_id) REFERENCES oa_users(id)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_catalog (
        id BIGINT NOT NULL AUTO_INCREMENT,
        template_id BIGINT NULL,
        name VARCHAR(255) NOT NULL,
        category VARCHAR(100) NOT NULL,
        description TEXT NOT NULL,
        form_schema_json LONGTEXT NOT NULL DEFAULT ('[]'),
        settings_json LONGTEXT NOT NULL DEFAULT ('{{}}'),
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        sort_order INT NOT NULL DEFAULT 0,
        created_by BIGINT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        KEY idx_oa_approval_catalog_template (template_id),
        KEY idx_oa_approval_catalog_category (category, status, sort_order),
        CONSTRAINT fk_oa_approval_catalog_creator
            FOREIGN KEY (created_by) REFERENCES oa_users(id),
        CONSTRAINT chk_oa_approval_catalog_status
            CHECK (status IN ('active', 'disabled'))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_groups (
        id BIGINT NOT NULL AUTO_INCREMENT,
        name VARCHAR(100) NOT NULL,
        sort_order INT NOT NULL DEFAULT 0,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_oa_approval_groups_name (name)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_app_settings (
        setting_key VARCHAR(100) NOT NULL,
        value LONGTEXT NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (setting_key)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_handover_history (
        id BIGINT NOT NULL AUTO_INCREMENT,
        source_user_id BIGINT NOT NULL,
        source_user_name VARCHAR(150) NOT NULL DEFAULT '',
        target_user_id BIGINT NOT NULL,
        target_user_name VARCHAR(150) NOT NULL DEFAULT '',
        approval_names_json LONGTEXT NOT NULL DEFAULT ('[]'),
        scopes_json LONGTEXT NOT NULL DEFAULT ('[]'),
        pending_count INT NOT NULL DEFAULT 0,
        started_count INT NOT NULL DEFAULT 0,
        operator_id BIGINT NULL,
        operator_name VARCHAR(150) NOT NULL DEFAULT '',
        status VARCHAR(20) NOT NULL DEFAULT 'completed',
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_access (
        oa_user_id BIGINT NOT NULL,
        can_use TINYINT NOT NULL DEFAULT 1,
        item_scope VARCHAR(20) NOT NULL DEFAULT 'all',
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (oa_user_id),
        CONSTRAINT chk_oa_approval_access_scope
            CHECK (item_scope IN ('all', 'custom'))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_approval_item_access (
        oa_user_id BIGINT NOT NULL,
        item_type VARCHAR(20) NOT NULL,
        item_id BIGINT NOT NULL,
        PRIMARY KEY (oa_user_id, item_type, item_id),
        KEY idx_oa_approval_item_access_user (oa_user_id),
        CONSTRAINT chk_oa_approval_item_access_type
            CHECK (item_type IN ('catalog', 'template'))
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_notification_reads (
        user_id BIGINT NOT NULL,
        message_key VARCHAR(160) NOT NULL,
        read_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (user_id, message_key),
        KEY idx_oa_notification_reads_user (user_id)
    ) {TABLE_OPTIONS}
    """,
    f"""
    CREATE TABLE IF NOT EXISTS oa_bank_accounts (
        id BIGINT NOT NULL AUTO_INCREMENT,
        user_id BIGINT NOT NULL,
        account_type VARCHAR(20) NOT NULL,
        account_name VARCHAR(120) NOT NULL,
        account_number VARCHAR(32) NOT NULL,
        bank_name VARCHAR(120) NOT NULL,
        region VARCHAR(120) NOT NULL DEFAULT '',
        branch_name VARCHAR(255) NOT NULL DEFAULT '',
        remark VARCHAR(255) NOT NULL DEFAULT '',
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (id),
        KEY idx_oa_bank_accounts_user (user_id),
        CONSTRAINT chk_oa_bank_accounts_type
            CHECK (account_type IN ('personal', 'corporate'))
    ) {TABLE_OPTIONS}
    """,
)
