"""
PharmOptima Solutions — Internal Admin API
Protected by X-ADMIN-KEY header. Key is set via PHARMOPTIMA_ADMIN_KEY env var.
"""
import os
import uuid
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlmodel import Session, select
from typing import Optional

from database import get_session
from platform_db import get_platform_session
from models.schema import RegisteredCustomer, Manufacturer, Supplier

router = APIRouter()

_ADMIN_KEY = os.getenv("PHARMOPTIMA_ADMIN_KEY", "PHARMOPTIMA@SECRET2024")

def _require_admin(request: Request):
    key = request.headers.get("X-ADMIN-KEY", "")
    if key != _ADMIN_KEY:
        raise HTTPException(status_code=401, detail="Unauthorized — invalid admin key")

def _norm(name: str) -> str:
    return " ".join((name or "").upper().split())

# ── Customer Registration ──────────────────────────────────────────────────────

class CustomerCreate(BaseModel):
    org_name: str
    role_type: str              # pharmacy | wholesale | supplier | manufacturer
    contact_name: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_email: Optional[str] = None
    gstin: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    subscription_plan: str = "STARTER"
    notes: Optional[str] = None

class CustomerUpdate(BaseModel):
    contact_name: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_email: Optional[str] = None
    gstin: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    subscription_plan: Optional[str] = None
    is_active: Optional[bool] = None
    notes: Optional[str] = None

@router.get("/customers")
def list_customers(
    request: Request,
    role_type: Optional[str] = None,
    active_only: bool = False,
    session: Session = Depends(get_platform_session)
):
    _require_admin(request)
    stmt = select(RegisteredCustomer)
    if role_type:
        stmt = stmt.where(RegisteredCustomer.role_type == role_type)
    if active_only:
        stmt = stmt.where(RegisteredCustomer.is_active == True)
    customers = session.exec(stmt.order_by(RegisteredCustomer.registered_at.desc())).all()
    return [_customer_dict(c) for c in customers]

@router.get("/customers/{customer_id}")
def get_customer(customer_id: int, request: Request, session: Session = Depends(get_platform_session)):
    _require_admin(request)
    c = session.get(RegisteredCustomer, customer_id)
    if not c:
        raise HTTPException(status_code=404, detail="Customer not found")
    return _customer_dict(c)

@router.post("/customers", status_code=201)
def register_customer(payload: CustomerCreate, request: Request,
                      session: Session = Depends(get_platform_session),
                      op_session: Session = Depends(get_session)):
    _require_admin(request)
    valid_roles = {"pharmacy", "wholesale", "supplier", "manufacturer", "company"}
    if payload.role_type not in valid_roles:
        raise HTTPException(status_code=400, detail=f"role_type must be one of {valid_roles}")

    normalized = _norm(payload.org_name)
    existing = session.exec(select(RegisteredCustomer).where(RegisteredCustomer.org_name == normalized)).first()
    if existing:
        raise HTTPException(status_code=409, detail=f"Customer '{normalized}' already registered")

    license_key = str(uuid.uuid4()).upper().replace("-", "")[:16]
    # Ensure uniqueness
    while session.exec(select(RegisteredCustomer).where(RegisteredCustomer.license_key == license_key)).first():
        license_key = str(uuid.uuid4()).upper().replace("-", "")[:16]

    customer = RegisteredCustomer(
        org_name=normalized,
        role_type=payload.role_type,
        contact_name=payload.contact_name,
        contact_phone=payload.contact_phone,
        contact_email=payload.contact_email,
        gstin=payload.gstin,
        city=payload.city,
        state=payload.state,
        license_key=license_key,
        subscription_plan=payload.subscription_plan,
        notes=payload.notes,
        registered_at=datetime.utcnow(),
    )
    session.add(customer)

    # Also auto-create in Supplier/Manufacturer tables (operational DB) for
    # pipeline linkage — those tables live in database.db, not platform.db
    if payload.role_type in ("wholesale", "supplier"):
        exists_sup = op_session.exec(select(Supplier).where(Supplier.name == normalized)).first()
        if not exists_sup:
            op_session.add(Supplier(
                name=normalized,
                actor_type=payload.role_type,
                gstin=payload.gstin,
                city=payload.city,
                state=payload.state,
                phone=payload.contact_phone,
            ))
            op_session.commit()
    elif payload.role_type == "manufacturer":
        exists_mfr = op_session.exec(select(Manufacturer).where(Manufacturer.name == normalized)).first()
        if not exists_mfr:
            op_session.add(Manufacturer(
                name=normalized,
                gstin=payload.gstin,
                city=payload.city,
                state=payload.state,
                phone=payload.contact_phone,
                contact_person=payload.contact_name,
            ))
            op_session.commit()

    session.commit()
    session.refresh(customer)
    return _customer_dict(customer)

@router.patch("/customers/{customer_id}")
def update_customer(customer_id: int, payload: CustomerUpdate, request: Request, session: Session = Depends(get_platform_session)):
    _require_admin(request)
    c = session.get(RegisteredCustomer, customer_id)
    if not c:
        raise HTTPException(status_code=404, detail="Customer not found")
    for field, value in payload.model_dump(exclude_none=True).items():
        setattr(c, field, value)
    session.add(c)
    session.commit()
    session.refresh(c)
    return _customer_dict(c)

@router.delete("/customers/{customer_id}")
def deactivate_customer(customer_id: int, request: Request, session: Session = Depends(get_platform_session)):
    """Soft delete — sets is_active=False. Customer can no longer login."""
    _require_admin(request)
    c = session.get(RegisteredCustomer, customer_id)
    if not c:
        raise HTTPException(status_code=404, detail="Customer not found")
    c.is_active = False
    session.add(c)
    session.commit()
    return {"status": "deactivated", "org_name": c.org_name}

@router.post("/customers/{customer_id}/reactivate")
def reactivate_customer(customer_id: int, request: Request, session: Session = Depends(get_platform_session)):
    _require_admin(request)
    c = session.get(RegisteredCustomer, customer_id)
    if not c:
        raise HTTPException(status_code=404, detail="Customer not found")
    c.is_active = True
    session.add(c)
    session.commit()
    return {"status": "reactivated", "org_name": c.org_name}

@router.post("/customers/{customer_id}/regenerate-key")
def regenerate_license_key(customer_id: int, request: Request, session: Session = Depends(get_platform_session)):
    _require_admin(request)
    c = session.get(RegisteredCustomer, customer_id)
    if not c:
        raise HTTPException(status_code=404, detail="Customer not found")
    new_key = str(uuid.uuid4()).upper().replace("-", "")[:16]
    c.license_key = new_key
    session.add(c)
    session.commit()
    return {"status": "regenerated", "org_name": c.org_name, "license_key": new_key}

@router.get("/stats")
def admin_stats(request: Request, session: Session = Depends(get_platform_session)):
    _require_admin(request)
    all_customers = session.exec(select(RegisteredCustomer)).all()
    by_role = {}
    for c in all_customers:
        by_role[c.role_type] = by_role.get(c.role_type, 0) + 1
    active = sum(1 for c in all_customers if c.is_active)
    by_plan = {}
    for c in all_customers:
        by_plan[c.subscription_plan] = by_plan.get(c.subscription_plan, 0) + 1
    return {
        "total_customers": len(all_customers),
        "active": active,
        "inactive": len(all_customers) - active,
        "by_role": by_role,
        "by_plan": by_plan,
    }

# ── Auth Validation (called by frontend login) ─────────────────────────────────

def _customer_dict(c: RegisteredCustomer) -> dict:
    return {
        "id": c.id,
        "org_name": c.org_name,
        "role_type": c.role_type,
        "contact_name": c.contact_name,
        "contact_phone": c.contact_phone,
        "contact_email": c.contact_email,
        "gstin": c.gstin,
        "city": c.city,
        "state": c.state,
        "license_key": c.license_key,
        "subscription_plan": c.subscription_plan,
        "is_active": c.is_active,
        "notes": c.notes,
        "registered_at": c.registered_at.isoformat() if c.registered_at else None,
        "last_login_at": c.last_login_at.isoformat() if c.last_login_at else None,
    }
