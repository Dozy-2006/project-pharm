"""
Pharmacy-staff authentication for the e-com admin surface.

The core ERP (port 8000) issues staff JWTs at login (claims: sub=org_name,
role=role_type, plan) signed with the shared PHARMOPTIMA_JWT_SECRET. Both
backends read the same secret, so the ERP UI simply forwards its existing
Bearer token — no second login and no shared X-ADMIN-KEY in frontend code.

get_current_staff → (org_name, role). role "company" (PharmOptima internal)
sees every tenant; "pharmacy" sees only its own orders/riders.
"""
import os
from fastapi import HTTPException, Request
from jose import jwt, JWTError

_JWT_SECRET = os.getenv("PHARMOPTIMA_JWT_SECRET", "pharmoptima-dev-secret-change-in-prod-2024")
_JWT_ALGO = "HS256"

_STAFF_ROLES = {"pharmacy", "company"}


def get_current_staff(request: Request) -> tuple[str, str]:
    """Returns (org_name, role) from a core-ERP staff JWT. 401/403 otherwise."""
    token = (request.headers.get("Authorization") or "").removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Staff login required")
    try:
        payload = jwt.decode(token, _JWT_SECRET, algorithms=[_JWT_ALGO])
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired staff token")
    role = payload.get("role", "")
    org = payload.get("sub", "")
    if role not in _STAFF_ROLES or not org:
        # patient/rider tokens land here — right token, wrong door
        raise HTTPException(status_code=403, detail="Pharmacy staff access required")
    return org, role


def org_filter(org: str, role: str):
    """None means 'no filter' (company sees all tenants)."""
    return None if role == "company" else org


def check_org(entity_org: str | None, staff_org: str, role: str):
    """403 unless the entity belongs to the staff's pharmacy (company bypasses)."""
    if role == "company":
        return
    if (entity_org or "") != staff_org:
        raise HTTPException(status_code=403, detail="This order belongs to another pharmacy")
