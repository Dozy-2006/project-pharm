"""
JWT token creation and verification for PharmOptima.
Tokens carry: sub (org_name), role (role_type), plan (subscription_plan).
"""
import os
from datetime import datetime, timedelta, timezone
from typing import Optional
from jose import JWTError, jwt
from fastapi import HTTPException, Request, status

_SECRET = os.getenv("PHARMOPTIMA_JWT_SECRET", "pharmoptima-dev-secret-change-in-prod-2024")
_ALGORITHM = "HS256"
_EXPIRE_HOURS = int(os.getenv("PHARMOPTIMA_JWT_EXPIRE_HOURS", "12"))

# Company / internal bypass key — allows access without a registered customer record.
_COMPANY_KEY = os.getenv("PHARMOPTIMA_COMPANY_KEY", "PHARMOPTIMA@INTERNAL")


def create_access_token(org_name: str, role_type: str, plan: str = "STARTER") -> str:
    expire = datetime.now(timezone.utc) + timedelta(hours=_EXPIRE_HOURS)
    payload = {
        "sub": org_name,
        "role": role_type,
        "plan": plan,
        "exp": expire,
        "iat": datetime.now(timezone.utc),
    }
    return jwt.encode(payload, _SECRET, algorithm=_ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        payload = jwt.decode(token, _SECRET, algorithms=[_ALGORITHM])
        return payload
    except JWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid or expired token: {exc}",
            headers={"WWW-Authenticate": "Bearer"},
        )


def _bearer(request: Request) -> Optional[str]:
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        return auth[7:]
    return None


def get_current_actor(request: Request) -> tuple[str, str]:
    """
    Returns (role_type, org_name) from JWT.
    Falls back to legacy X-ACTOR-* headers for backwards compat during migration.
    """
    token = _bearer(request)
    if token:
        payload = decode_token(token)
        return payload.get("role", "pharmacy"), payload.get("sub", "")

    # Legacy header fallback (remove after full migration)
    role = (request.headers.get("X-ACTOR-TYPE", "") or "").lower()
    name = " ".join((request.headers.get("X-ACTOR-NAME", "") or "").upper().split())
    return role, name


def require_roles(*allowed_roles: str):
    """Dependency factory — raises 403 if actor role not in allowed_roles."""
    def _dep(request: Request):
        role, name = get_current_actor(request)
        if role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{role}' is not allowed for this action. Required: {list(allowed_roles)}",
            )
        return role, name
    return _dep
