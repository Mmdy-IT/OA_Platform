from __future__ import annotations

import hashlib

from backend import db


def _session_digest(client) -> tuple[str, str]:
    token = client.cookies.get("oa_session")
    assert token
    return token, hashlib.sha256(token.encode("utf-8")).hexdigest()


def test_session_token_is_hashed_and_persisted(client, login_as):
    login_as(client, "admin", "Admin@123")
    token, digest = _session_digest(client)

    with db.db_cursor() as conn:
        row = conn.execute(
            "SELECT user_id, expires_at FROM sessions WHERE token = ?",
            (digest,),
        ).fetchone()
        raw = conn.execute(
            "SELECT 1 FROM sessions WHERE token = ?",
            (token,),
        ).fetchone()

    assert row is not None
    assert int(row["user_id"]) == 1
    assert raw is None


def test_expired_session_is_rejected(client, login_as):
    login_as(client, "admin", "Admin@123")
    _, digest = _session_digest(client)

    with db.db_cursor(commit=True) as conn:
        conn.execute(
            "UPDATE sessions SET expires_at = ? WHERE token = ?",
            ("2000-01-01T00:00:00+00:00", digest),
        )

    response = client.get("/api/auth/me")
    assert response.status_code == 401
