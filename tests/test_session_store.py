from __future__ import annotations

from backend import session_store
from backend.db import _translate_mysql


def test_memory_session_roundtrip(monkeypatch):
    monkeypatch.setenv("OA_SESSION_BACKEND", "memory")
    session_store.reset_for_tests()

    token, ttl = session_store.create_session(7)
    assert ttl > 0
    assert session_store.get_session_user_id(token) == 7

    session_store.delete_session(token)
    assert session_store.get_session_user_id(token) is None


def test_mysql_statement_translation():
    assert (
        _translate_mysql("SELECT * FROM users WHERE id = ?", has_params=True)
        == "SELECT * FROM oa_users WHERE id = %s"
    )
    assert (
        _translate_mysql(
            "INSERT OR IGNORE INTO oa_approval_groups(name) VALUES (?)",
            has_params=True,
        )
        == "INSERT IGNORE INTO oa_approval_groups(name) VALUES (%s)"
    )
    translated = _translate_mysql(
        """
        INSERT INTO oa_app_settings(key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = excluded.updated_at
        """,
        has_params=True,
    )
    assert "setting_key" in translated
    assert "ON DUPLICATE KEY UPDATE" in translated
    assert "VALUES(updated_at)" in translated
    assert "ON CONFLICT" not in translated
