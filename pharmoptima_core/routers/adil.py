from datetime import datetime
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from database import get_session
from models.schema import Patient, AdherenceRequest, InventoryLock, Batch

router = APIRouter()

class AdilRequest(BaseModel):
    patient_name: str
    patient_phone: str
    medicine_id: int
    batch_id: Optional[int] = None

class AdilWebhook(BaseModel):
    request_id: int
    response: str  # YES / NO

@router.post("/request")
def create_adil_request(payload: AdilRequest, session: Session = Depends(get_session)):
    patient = session.exec(select(Patient).where(Patient.phone == payload.patient_phone)).first()
    if not patient:
        patient = Patient(name=payload.patient_name, phone=payload.patient_phone)
        session.add(patient)
        session.commit()
        session.refresh(patient)

    req = AdherenceRequest(
        patient_id=patient.id,
        medicine_id=payload.medicine_id,
        batch_id=payload.batch_id,
        status="SENT"
    )
    session.add(req)
    session.commit()
    session.refresh(req)

    return {"status": "sent", "request_id": req.id}

@router.post("/webhook")
def handle_adil_webhook(payload: AdilWebhook, session: Session = Depends(get_session)):
    req = session.exec(select(AdherenceRequest).where(AdherenceRequest.id == payload.request_id)).first()
    if not req:
        raise HTTPException(status_code=404, detail="Adherence request not found")

    response = payload.response.strip().upper()
    if response not in ("YES", "NO"):
        raise HTTPException(status_code=400, detail="Response must be YES or NO")

    req.status = response
    req.response_time = datetime.utcnow()
    req.response_text = response
    session.add(req)

    # Find batches for the medicine (lock the earliest-expiry in-stock batch)
    batch = None
    if req.batch_id:
        batch = session.exec(select(Batch).where(Batch.id == req.batch_id)).first()
    if not batch:
        batch = session.exec(
            select(Batch).where(Batch.medicine_id == req.medicine_id).order_by(Batch.expiry_date)
        ).first()

    if batch:
        if response == "YES":
            lock = InventoryLock(
                batch_id=batch.id,
                locked_qty=1,
                reason="ADIL patient intent YES",
                status="LOCKED"
            )
            session.add(lock)
        else:
            locks = session.exec(
                select(InventoryLock).where(
                    (InventoryLock.batch_id == batch.id) & (InventoryLock.status == "LOCKED")
                )
            ).all()
            for lock in locks:
                lock.status = "RELEASED"
                lock.released_at = datetime.utcnow()
                session.add(lock)

    session.commit()
    return {"status": req.status}

@router.get("/requests")
def list_requests(session: Session = Depends(get_session)):
    reqs = session.exec(select(AdherenceRequest).order_by(AdherenceRequest.request_time.desc())).all()
    return [{
        "id": r.id,
        "patient_id": r.patient_id,
        "medicine_id": r.medicine_id,
        "batch_id": r.batch_id,
        "status": r.status,
        "request_time": r.request_time.isoformat(),
        "response_time": r.response_time.isoformat() if r.response_time else None
    } for r in reqs]

@router.get("/locks")
def list_locks(session: Session = Depends(get_session)):
    locks = session.exec(select(InventoryLock).order_by(InventoryLock.created_at.desc())).all()
    return [{
        "id": l.id,
        "batch_id": l.batch_id,
        "locked_qty": l.locked_qty,
        "status": l.status,
        "created_at": l.created_at.isoformat(),
        "released_at": l.released_at.isoformat() if l.released_at else None
    } for l in locks]
