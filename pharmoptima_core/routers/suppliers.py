from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlmodel import Session, select
from typing import Optional

from database import get_session
from models.schema import Supplier

router = APIRouter()

class SupplierCreate(BaseModel):
    name: str
    actor_type: str = "supplier"   # "supplier" | "wholesaler"
    gstin: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    manufacturer_id: Optional[int] = None

def _normalize_name(name: str) -> str:
    return " ".join((name or "").upper().split())

@router.get("")
def list_suppliers(q: Optional[str] = None, actor_type: Optional[str] = None, session: Session = Depends(get_session)):
    statement = select(Supplier)
    if q:
        statement = statement.where(Supplier.name.ilike(f"%{q}%"))
    if actor_type:
        statement = statement.where(Supplier.actor_type == actor_type)
    suppliers = session.exec(statement).all()
    return [
        {
            "id": s.id,
            "name": s.name,
            "actor_type": s.actor_type,
            "gstin": s.gstin,
            "phone": s.phone,
            "address": s.address,
            "city": s.city,
            "state": s.state,
            "manufacturer_id": s.manufacturer_id,
            "total_spend": s.total_spend,
            "last_purchase_at": s.last_purchase_at.isoformat() if s.last_purchase_at else None,
        }
        for s in suppliers
    ]

@router.post("")
def create_supplier(payload: SupplierCreate, session: Session = Depends(get_session)):
    normalized = _normalize_name(payload.name)
    existing = session.exec(select(Supplier).where(Supplier.name == normalized)).first()
    if existing:
        return {"id": existing.id, "name": existing.name, "actor_type": existing.actor_type}
    supplier = Supplier(
        name=normalized,
        actor_type=payload.actor_type,
        gstin=payload.gstin,
        phone=payload.phone,
        address=payload.address,
        city=payload.city,
        state=payload.state,
        manufacturer_id=payload.manufacturer_id,
    )
    session.add(supplier)
    session.commit()
    session.refresh(supplier)
    return {"id": supplier.id, "name": supplier.name, "actor_type": supplier.actor_type}
