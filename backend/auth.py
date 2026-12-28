from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, Optional

from fastapi import Depends, Header, HTTPException, Query, status

from backend.config_loader import PlatformConfig
from backend.db import Database, utc_now_iso

VALID_ROLES = ("driver", "citizen", "field_officer", "admin")


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return f"pbkdf2_sha256${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, salt_hex, hash_hex = stored_hash.split("$", 2)
        if algo != "pbkdf2_sha256":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def seed_demo_users(db: Database, config: PlatformConfig) -> None:
    with db.connect() as conn:
        for u in config.users_seed:
            row = conn.execute("SELECT id FROM users WHERE username=?", (u["username"],)).fetchone()
            if row is None:
                conn.execute(
                    "INSERT INTO users (username, password_hash, role, full_name, created_at) VALUES (?, ?, ?, ?, ?)",
                    (u["username"], hash_password(u["password"]), u["role"], u["full_name"], utc_now_iso()),
                )


def register_user(db: Database, username: str, password: str, role: str, full_name: str) -> Dict[str, Any]:
    clean_user = username.strip().lower()
    if len(clean_user) < 3:
        raise HTTPException(status_code=400, detail="Username must be at least 3 characters.")
    if len(password) < 4:
        raise HTTPException(status_code=400, detail="Password must be at least 4 characters.")
    if role not in VALID_ROLES:
        raise HTTPException(status_code=400, detail=f"Role must be one of: {', '.join(VALID_ROLES)}.")

    pw_hash = hash_password(password)
    with db.connect() as conn:
        existing = conn.execute("SELECT id FROM users WHERE username=?", (clean_user,)).fetchone()
        if existing is not None:
            raise HTTPException(status_code=409, detail="Username already exists.")
        cur = conn.execute(
            "INSERT INTO users (username, password_hash, role, full_name, created_at) VALUES (?, ?, ?, ?, ?)",
            (clean_user, pw_hash, role, full_name.strip() or clean_user, utc_now_iso()),
        )
        user_id = int(cur.lastrowid)

    user = {"id": user_id, "username": clean_user, "role": role, "full_name": full_name.strip() or clean_user}
    token = create_session(db, user)
    return {"token": token, "user": user}


def authenticate_user(db: Database, username: str, password: str) -> Dict[str, Any]:
    clean_user = username.strip().lower()
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (clean_user,)).fetchone()
    if row is None or not verify_password(password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password.")

    user = {
        "id": int(row["id"]),
        "username": row["username"],
        "role": row["role"],
        "full_name": row["full_name"],
    }
    token = create_session(db, user)
    return {"token": token, "user": user}


def create_session(db: Database, user: Dict[str, Any]) -> str:
    token = secrets.token_urlsafe(32)
    expires = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
    with db.connect() as conn:
        conn.execute(
            "INSERT INTO sessions (token, user_id, username, role, full_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (token, user["id"], user["username"], user["role"], user["full_name"], utc_now_iso(), expires),
        )
    return token


def revoke_session(db: Database, token: str) -> None:
    with db.connect() as conn:
        conn.execute("DELETE FROM sessions WHERE token=?", (token,))


def lookup_session(db: Database, token: str) -> Optional[Dict[str, Any]]:
    if not token:
        return None
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM sessions WHERE token=?", (token,)).fetchone()
        if row is None:
            return None
        try:
            exp = datetime.fromisoformat(row["expires_at"])
            if exp < datetime.now(timezone.utc):
                conn.execute("DELETE FROM sessions WHERE token=?", (token,))
                return None
        except Exception:
            pass
        return {
            "id": int(row["user_id"]),
            "username": row["username"],
            "role": row["role"],
            "full_name": row["full_name"],
        }


def make_auth_dependencies(get_db: Callable[[], Database]):
    def get_current_user_optional(
        authorization: Optional[str] = Header(default=None),
        token_q: Optional[str] = Query(default=None, alias="token"),
    ) -> Optional[Dict[str, Any]]:
        token = None
        if authorization and authorization.lower().startswith("bearer "):
            token = authorization.split(" ", 1)[1].strip()
        elif token_q:
            token = token_q.strip()
        if not token:
            return None
        return lookup_session(get_db(), token)

    def require_user(user: Optional[Dict[str, Any]] = Depends(get_current_user_optional)) -> Dict[str, Any]:
        if not user:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
        return user

    def require_roles(*roles: str):
        def checker(user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
            if user["role"] not in roles:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Requires role: {', '.join(roles)}. Current role: {user['role']}.",
                )
            return user

        return checker

    return get_current_user_optional, require_user, require_roles
