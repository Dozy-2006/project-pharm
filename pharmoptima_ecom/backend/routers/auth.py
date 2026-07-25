"""
Patient authentication via OTP on phone number.
POST /api/auth/send-otp   → sends OTP (SMS in prod, returns it in dev)
POST /api/auth/verify-otp → verifies OTP, returns JWT
POST /api/auth/register   → create account + send OTP
GET  /api/auth/me         → current patient from token
"""
import os, random, hashlib
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlmodel import Session, select
from jose import jwt, JWTError
from loguru import logger
from slowapi import Limiter
from slowapi.util import get_remote_address

from models.schema import Patient, get_session
from services.sms import send_otp as sms_send_otp, expose_dev_otp
from services.privacy import mask_phone

router = APIRouter()
limiter = Limiter(key_func=get_remote_address)

_JWT_SECRET  = os.getenv("PHARMOPTIMA_JWT_SECRET", "pharmoptima-dev-secret-change-in-prod-2024")
_JWT_ALGO    = "HS256"
_JWT_EXPIRE  = int(os.getenv("PHARMOPTIMA_JWT_EXPIRE_HOURS", "24"))


def _hash_otp(otp: str) -> str:
    return hashlib.sha256(otp.encode()).hexdigest()

def _create_token(patient_id: int, phone: str) -> str:
    payload = {
        "sub": str(patient_id),
        "phone": phone,
        "exp": datetime.utcnow() + timedelta(hours=_JWT_EXPIRE),
    }
    return jwt.encode(payload, _JWT_SECRET, algorithm=_JWT_ALGO)

def get_current_patient(request: Request, session: Session = Depends(get_session)) -> Patient:
    token = (request.headers.get("Authorization") or "").removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        payload = jwt.decode(token, _JWT_SECRET, algorithms=[_JWT_ALGO])
        patient_id = int(payload["sub"])
    except (JWTError, KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    patient = session.get(Patient, patient_id)
    if not patient or not patient.is_active:
        raise HTTPException(status_code=401, detail="Account not found or deactivated")
    return patient


class SendOTPRequest(BaseModel):
    phone: str

class VerifyOTPRequest(BaseModel):
    phone: str
    otp: str

class RegisterRequest(BaseModel):
    name: str
    phone: str
    email: str | None = None

@router.post("/send-otp")
@limiter.limit("5/minute")
def send_otp(payload: SendOTPRequest, request: Request, session: Session = Depends(get_session)):
    phone = payload.phone.strip().replace(" ", "")
    otp = str(random.randint(100000, 999999))
    patient = session.exec(select(Patient).where(Patient.phone == phone)).first()
    if not patient:
        # Auto-create placeholder account
        patient = Patient(name="", phone=phone)
        session.add(patient)
        session.commit()
        session.refresh(patient)

    patient.otp_hash = _hash_otp(otp)
    patient.otp_expires_at = datetime.utcnow() + timedelta(minutes=5)
    session.add(patient)
    session.commit()
    sms_send_otp(phone, otp)
    logger.info(f"OTP sent to {mask_phone(phone)}")
    resp = {"status": "sent", "phone": phone}
    if expose_dev_otp():
        resp["otp_dev"] = otp   # only without SMS gateway AND ECOM_EXPOSE_DEV_OTP=1
    return resp

@router.post("/verify-otp")
@limiter.limit("10/minute")
def verify_otp(payload: VerifyOTPRequest, request: Request, session: Session = Depends(get_session)):
    phone = payload.phone.strip().replace(" ", "")
    patient = session.exec(select(Patient).where(Patient.phone == phone)).first()
    if not patient or not patient.otp_hash:
        raise HTTPException(status_code=400, detail="No OTP sent for this number")
    if patient.otp_expires_at and patient.otp_expires_at < datetime.utcnow():
        raise HTTPException(status_code=400, detail="OTP expired. Request a new one.")
    if patient.otp_hash != _hash_otp(payload.otp.strip()):
        raise HTTPException(status_code=400, detail="Incorrect OTP")

    patient.otp_hash = None
    patient.otp_expires_at = None
    patient.last_login_at = datetime.utcnow()
    session.add(patient)
    session.commit()
    token = _create_token(patient.id, phone)
    logger.info(f"Patient login: id={patient.id} phone={mask_phone(phone)}")
    return {"token": token, "patient": _patient_dict(patient), "is_new": not patient.name}

@router.post("/register")
def register(payload: RegisterRequest, session: Session = Depends(get_session)):
    phone = payload.phone.strip().replace(" ", "")
    existing = session.exec(select(Patient).where(Patient.phone == phone)).first()
    if existing and existing.name:
        raise HTTPException(status_code=409, detail="Account already exists. Use login instead.")
    if existing:
        existing.name = payload.name.strip()
        existing.email = payload.email
        session.add(existing)
        session.commit()
        patient = existing
    else:
        patient = Patient(name=payload.name.strip(), phone=phone, email=payload.email)
        session.add(patient)
        session.commit()
        session.refresh(patient)
    return {"status": "registered", "patient_id": patient.id}

@router.get("/me")
def me(patient: Patient = Depends(get_current_patient)):
    return _patient_dict(patient)

@router.patch("/me")
def update_profile(
    data: dict,
    patient: Patient = Depends(get_current_patient),
    session: Session = Depends(get_session),
):
    allowed = {"name", "email", "address_line1", "address_line2", "city", "state", "pincode", "date_of_birth"}
    for k, v in data.items():
        if k in allowed:
            setattr(patient, k, v)
    session.add(patient)
    session.commit()
    return _patient_dict(patient)

# ── Data rights (DPDP Act): export + erasure ───────────────────────────────────

@router.get("/me/export")
def export_my_data(patient: Patient = Depends(get_current_patient),
                   session: Session = Depends(get_session)):
    """Everything we hold about this patient, as JSON (right to access)."""
    from models.schema import OnlineOrder, OnlineOrderItem, PrescriptionUpload
    orders = session.exec(
        select(OnlineOrder).where(OnlineOrder.patient_id == patient.id)
        .order_by(OnlineOrder.placed_at)).all()
    order_dump = []
    for o in orders:
        items = session.exec(
            select(OnlineOrderItem).where(OnlineOrderItem.order_id == o.id)).all()
        order_dump.append({
            "order_no": o.order_no, "status": o.status, "total": o.total,
            "payment_method": o.payment_method, "payment_status": o.payment_status,
            "placed_at": o.placed_at.isoformat() if o.placed_at else None,
            "delivered_at": o.delivered_at.isoformat() if o.delivered_at else None,
            "delivery_address": f"{o.delivery_address}, {o.delivery_city} - {o.delivery_pincode}",
            "items": [{"medicine": i.medicine_name, "qty": i.quantity,
                       "rate": i.rate, "subtotal": i.subtotal} for i in items],
        })
    rxs = session.exec(
        select(PrescriptionUpload).where(PrescriptionUpload.patient_id == patient.id)).all()
    return {
        "profile": _patient_dict(patient),
        "orders": order_dump,
        "prescriptions": [{"id": r.id, "status": r.status,
                           "uploaded_at": r.uploaded_at.isoformat()} for r in rxs],
        "exported_at": datetime.utcnow().isoformat(),
    }


@router.delete("/me")
def delete_my_account(patient: Patient = Depends(get_current_patient),
                      session: Session = Depends(get_session)):
    """
    Right to erasure. Personal identifiers are removed immediately; order
    financial rows are retained (GST law) but anonymised, and prescription
    files are deleted from disk.
    """
    from models.schema import OnlineOrder, PrescriptionUpload
    if session.exec(select(OnlineOrder).where(
            OnlineOrder.patient_id == patient.id,
            OnlineOrder.status == "OUT_FOR_DELIVERY")).first():
        raise HTTPException(status_code=409,
                            detail="A delivery is in progress — try again after it completes")

    for o in session.exec(select(OnlineOrder).where(OnlineOrder.patient_id == patient.id)).all():
        o.delivery_name = "[deleted]"
        o.delivery_phone = ""
        o.delivery_address = "[deleted]"
        o.notes = None
        session.add(o)

    for rx in session.exec(select(PrescriptionUpload).where(
            PrescriptionUpload.patient_id == patient.id)).all():
        try:
            if rx.file_path and os.path.exists(rx.file_path):
                os.remove(rx.file_path)
        except OSError:
            pass
        rx.file_path = ""
        rx.ocr_text = None
        rx.doctor_name = None
        rx.hospital_name = None
        session.add(rx)

    pid = patient.id
    patient.name = "[deleted]"
    patient.phone = f"deleted-{pid}"     # unique constraint-safe, unreachable for OTP
    patient.email = None
    patient.address_line1 = None
    patient.address_line2 = None
    patient.city = None
    patient.state = None
    patient.pincode = None
    patient.date_of_birth = None
    patient.abha_id = None
    patient.otp_hash = None
    patient.otp_expires_at = None
    patient.is_active = False
    session.add(patient)
    session.commit()
    logger.info(f"Patient id={pid} erased on request")
    return {"status": "deleted",
            "note": "Personal data removed. Order financial records are retained "
                    "in anonymised form as required by tax law."}


def _patient_dict(p: Patient) -> dict:
    return {
        "id": p.id, "name": p.name, "phone": p.phone, "email": p.email,
        "address_line1": p.address_line1, "city": p.city, "state": p.state, "pincode": p.pincode,
        "abha_id": p.abha_id,
    }
