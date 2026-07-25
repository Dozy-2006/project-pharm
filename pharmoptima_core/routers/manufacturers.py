from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select
from typing import Optional

from database import get_session
from models.schema import Manufacturer, Medicine

router = APIRouter()

class ManufacturerCreate(BaseModel):
    name: str
    brand_name: Optional[str] = None
    drug_license_no: Optional[str] = None
    gstin: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    contact_person: Optional[str] = None

def _normalize(name: str) -> str:
    return " ".join((name or "").upper().split())

@router.get("")
def list_manufacturers(q: Optional[str] = None, session: Session = Depends(get_session)):
    stmt = select(Manufacturer)
    if q:
        stmt = stmt.where(Manufacturer.name.ilike(f"%{q}%"))
    mfrs = session.exec(stmt).all()
    return [
        {
            "id": m.id,
            "name": m.name,
            "brand_name": m.brand_name,
            "drug_license_no": m.drug_license_no,
            "gstin": m.gstin,
            "phone": m.phone,
            "address": m.address,
            "city": m.city,
            "state": m.state,
            "contact_person": m.contact_person,
            "medicine_count": len(session.exec(select(Medicine).where(Medicine.manufacturer_id == m.id)).all()),
        }
        for m in mfrs
    ]

@router.get("/{manufacturer_id}")
def get_manufacturer(manufacturer_id: int, session: Session = Depends(get_session)):
    m = session.get(Manufacturer, manufacturer_id)
    if not m:
        raise HTTPException(status_code=404, detail="Manufacturer not found")
    medicines = session.exec(select(Medicine).where(Medicine.manufacturer_id == m.id)).all()
    return {
        "id": m.id,
        "name": m.name,
        "brand_name": m.brand_name,
        "drug_license_no": m.drug_license_no,
        "gstin": m.gstin,
        "phone": m.phone,
        "address": m.address,
        "city": m.city,
        "state": m.state,
        "contact_person": m.contact_person,
        "medicines": [{"id": med.id, "name": med.name, "brand": med.brand} for med in medicines],
    }

@router.post("")
def create_manufacturer(payload: ManufacturerCreate, session: Session = Depends(get_session)):
    normalized = _normalize(payload.name)
    existing = session.exec(select(Manufacturer).where(Manufacturer.name == normalized)).first()
    if existing:
        return {"id": existing.id, "name": existing.name}
    mfr = Manufacturer(
        name=normalized,
        brand_name=payload.brand_name,
        drug_license_no=payload.drug_license_no,
        gstin=payload.gstin,
        phone=payload.phone,
        address=payload.address,
        city=payload.city,
        state=payload.state,
        contact_person=payload.contact_person,
    )
    session.add(mfr)
    session.commit()
    session.refresh(mfr)
    return {"id": mfr.id, "name": mfr.name}

@router.patch("/{manufacturer_id}/assign-medicine/{medicine_id}")
def assign_medicine_to_manufacturer(manufacturer_id: int, medicine_id: int, session: Session = Depends(get_session)):
    """Link an existing medicine to its drug manufacturer."""
    mfr = session.get(Manufacturer, manufacturer_id)
    if not mfr:
        raise HTTPException(status_code=404, detail="Manufacturer not found")
    med = session.get(Medicine, medicine_id)
    if not med:
        raise HTTPException(status_code=404, detail="Medicine not found")
    med.manufacturer_id = manufacturer_id
    session.add(med)
    session.commit()
    return {"status": "assigned", "medicine_id": medicine_id, "manufacturer_id": manufacturer_id}
