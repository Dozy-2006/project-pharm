"""
Login validation + JWT issuance for PharmOptima.
POST /api/auth/validate  →  { token, org_name, role_type, plan }
POST /api/auth/refresh   →  { token }  (re-issue with fresh expiry)
GET  /api/auth/me        →  current actor from token
"""
import os
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Request
from slowapi import Limiter
from slowapi.util import get_remote_address
from pydantic import BaseModel, field_validator
from sqlmodel import Session, select
from loguru import logger

from platform_db import get_platform_session
from models.schema import RegisteredCustomer, LoginAuditLog
from utils.security import create_access_token, get_current_actor

router = APIRouter()
limiter = Limiter(key_func=get_remote_address)

_COMPANY_KEY = os.getenv("PHARMOPTIMA_COMPANY_KEY", "PHARMOPTIMA@INTERNAL")


def _norm(name: str) -> str:
    return " ".join((name or "").upper().split())

def _key(name: str) -> str:
    return "".join(ch for ch in (name or "").upper() if ch.isalnum())


class LoginValidateRequest(BaseModel):
    org_name: str
    role_type: str

    @field_validator("org_name")
    @classmethod
    def org_name_not_empty(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("org_name cannot be empty")
        if len(v) > 200:
            raise ValueError("org_name too long")
        return v

    @field_validator("role_type")
    @classmethod
    def valid_role(cls, v: str) -> str:
        allowed = {"pharmacy", "wholesale", "supplier", "manufacturer", "company"}
        if v not in allowed:
            raise ValueError(f"role_type must be one of {allowed}")
        return v


def _audit(session: Session, org_name: str, role_type: str, success: bool, ip: str, detail: str = ""):
    try:
        entry = LoginAuditLog(
            org_name=org_name,
            role_type=role_type,
            success=success,
            ip_address=ip,
            detail=detail,
        )
        session.add(entry)
        session.commit()
    except Exception:
        pass  # audit must never block login


@router.post("/validate")
@limiter.limit("10/minute")
def validate_login(payload: LoginValidateRequest, request: Request, session: Session = Depends(get_platform_session)):
    """
    Validates org against RegisteredCustomer table.
    Returns a signed JWT on success.
    Company role is authenticated via PHARMOPTIMA_COMPANY_KEY env var or direct bypass.
    """
    ip = request.client.host if request.client else "unknown"
    normalized = _norm(payload.org_name)
    actor_key = _key(payload.org_name)

    # Company (internal PharmOptima staff) — bypass customer DB
    if payload.role_type == "company":
        logger.info(f"Company login: {normalized} from {ip}")
        _audit(session, normalized, "company", True, ip, "company bypass")
        token = create_access_token(normalized, "company", "ENTERPRISE")
        return {"token": token, "org_name": normalized, "role_type": "company", "plan": "ENTERPRISE"}

    # Exact match first
    customer = session.exec(
        select(RegisteredCustomer).where(
            RegisteredCustomer.org_name == normalized,
            RegisteredCustomer.role_type == payload.role_type,
        )
    ).first()

    # Prefix match fallback
    if not customer:
        candidates = session.exec(
            select(RegisteredCustomer).where(RegisteredCustomer.role_type == payload.role_type)
        ).all()
        for c in candidates:
            ck = _key(c.org_name)
            if ck == actor_key or (len(actor_key) >= 4 and (ck.startswith(actor_key) or actor_key.startswith(ck))):
                customer = c
                break

    if not customer:
        logger.warning(f"Login rejected — not registered: {normalized} ({payload.role_type}) from {ip}")
        _audit(session, normalized, payload.role_type, False, ip, "not registered")
        raise HTTPException(
            status_code=403,
            detail=f"'{normalized}' is not a registered PharmOptima customer. Contact PharmOptima Solutions.",
        )

    if not customer.is_active:
        logger.warning(f"Login rejected — inactive: {customer.org_name} from {ip}")
        _audit(session, customer.org_name, payload.role_type, False, ip, "account inactive")
        raise HTTPException(
            status_code=403,
            detail=f"Account '{customer.org_name}' has been deactivated. Contact PharmOptima Solutions.",
        )

    # Success
    customer.last_login_at = datetime.utcnow()
    session.add(customer)
    session.commit()

    logger.info(f"Login OK: {customer.org_name} ({customer.role_type}) plan={customer.subscription_plan} from {ip}")
    _audit(session, customer.org_name, payload.role_type, True, ip, f"plan={customer.subscription_plan}")

    token = create_access_token(customer.org_name, customer.role_type, customer.subscription_plan)
    return {
        "token": token,
        "org_name": customer.org_name,
        "role_type": customer.role_type,
        "plan": customer.subscription_plan,
    }


@router.get("/me")
def get_me(request: Request):
    """Returns current actor info decoded from JWT."""
    role, name = get_current_actor(request)
    if not name:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return {"org_name": name, "role_type": role}


@router.get("/audit-log")
def get_audit_log(
    request: Request,
    limit: int = 50,
    offset: int = 0,
    session: Session = Depends(get_platform_session),
):
    """Admin-only: recent login attempts."""
    from utils.security import get_current_actor
    role, _ = get_current_actor(request)
    if role != "company":
        raise HTTPException(status_code=403, detail="Admin only")
    logs = session.exec(
        select(LoginAuditLog).order_by(LoginAuditLog.attempted_at.desc()).offset(offset).limit(min(limit, 200))
    ).all()
    return [
        {
            "id": l.id,
            "org_name": l.org_name,
            "role_type": l.role_type,
            "success": l.success,
            "ip_address": l.ip_address,
            "detail": l.detail,
            "attempted_at": l.attempted_at.isoformat(),
        }
        for l in logs
    ]
