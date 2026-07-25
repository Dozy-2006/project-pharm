"""
Pharmacy-owned hyperlocal delivery (Swiggy-style).

Pharmacy staff (core-ERP JWT, tenant-scoped):
  GET  /api/delivery/agents                  → list this pharmacy's riders
  POST /api/delivery/agents                  → add rider
  PATCH /api/delivery/agents/{id}            → toggle active/available

Rider (OTP login on registered phone → rider JWT):
  POST /api/delivery/rider/request-otp       → send login OTP to rider's phone
  POST /api/delivery/rider/verify-otp        → verify, returns rider token
  GET  /api/delivery/rider/orders            → active assignments (Bearer rider)
  POST /api/delivery/{order_id}/location     → live GPS ping {lat, lng}
  POST /api/delivery/{order_id}/complete     → finish with patient's 4-digit OTP

Patient (Bearer patient token):
  GET  /api/delivery/{order_id}/track        → rider + live location for the order
"""
import os
import random
import hashlib
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Request
from jose import jwt, JWTError
from pydantic import BaseModel
from sqlmodel import Session, select
from loguru import logger

from models.schema import OnlineOrder, DeliveryAgent, DeliveryEvent, Patient, get_session
from routers.auth import get_current_patient
from routers.staff_auth import get_current_staff, org_filter, check_org
from services.sms import send_otp as sms_send_otp, expose_dev_otp
from services.privacy import mask_phone

router = APIRouter()

_JWT_SECRET = os.getenv("PHARMOPTIMA_JWT_SECRET", "pharmoptima-dev-secret-change-in-prod-2024")
_JWT_ALGO = "HS256"
_RIDER_TOKEN_HOURS = int(os.getenv("RIDER_JWT_EXPIRE_HOURS", "12"))


def _agent_dict(a: DeliveryAgent) -> dict:
    return {"id": a.id, "name": a.name, "phone": a.phone, "vehicle": a.vehicle,
            "is_active": a.is_active, "is_available": a.is_available,
            "deliveries_done": a.deliveries_done}


# ── Pharmacy: rider management (tenant-scoped) ─────────────────────────────────

@router.get("/agents")
def list_agents(staff: tuple = Depends(get_current_staff),
                session: Session = Depends(get_session)):
    org, role = staff
    stmt = select(DeliveryAgent)
    tenant = org_filter(org, role)
    if tenant is not None:
        stmt = stmt.where(DeliveryAgent.pharmacy_org == tenant)
    agents = session.exec(stmt.order_by(DeliveryAgent.name)).all()
    return [_agent_dict(a) for a in agents]

class AgentCreate(BaseModel):
    name: str
    phone: str
    vehicle: str = "Bike"

@router.post("/agents")
def create_agent(payload: AgentCreate, staff: tuple = Depends(get_current_staff),
                 session: Session = Depends(get_session)):
    org, role = staff
    phone = payload.phone.strip().replace(" ", "")
    if session.exec(select(DeliveryAgent).where(DeliveryAgent.phone == phone)).first():
        raise HTTPException(status_code=409, detail="Rider with this phone already exists")
    a = DeliveryAgent(name=payload.name.strip(), phone=phone, vehicle=payload.vehicle,
                      pharmacy_org=org if role != "company" else
                      os.getenv("DEFAULT_PHARMACY_ORG", "SENTHIL MEDICAL STORES"))
    session.add(a); session.commit(); session.refresh(a)
    return _agent_dict(a)

class AgentUpdate(BaseModel):
    is_active: bool | None = None
    is_available: bool | None = None

@router.patch("/agents/{agent_id}")
def update_agent(agent_id: int, payload: AgentUpdate,
                 staff: tuple = Depends(get_current_staff),
                 session: Session = Depends(get_session)):
    a = session.get(DeliveryAgent, agent_id)
    if not a:
        raise HTTPException(status_code=404, detail="Rider not found")
    check_org(a.pharmacy_org, *staff)
    if payload.is_active is not None:
        a.is_active = payload.is_active
    if payload.is_available is not None:
        a.is_available = payload.is_available
    session.add(a); session.commit()
    return _agent_dict(a)


# ── Rider: OTP login ───────────────────────────────────────────────────────────

def _hash_otp(otp: str) -> str:
    return hashlib.sha256(otp.encode()).hexdigest()

def _rider_token(agent: DeliveryAgent) -> str:
    return jwt.encode({
        "sub": str(agent.id),
        "role": "rider",
        "phone": agent.phone,
        "exp": datetime.utcnow() + timedelta(hours=_RIDER_TOKEN_HOURS),
    }, _JWT_SECRET, algorithm=_JWT_ALGO)

def get_current_rider(request: Request,
                      session: Session = Depends(get_session)) -> DeliveryAgent:
    token = (request.headers.get("Authorization") or "").removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Rider login required")
    try:
        payload = jwt.decode(token, _JWT_SECRET, algorithms=[_JWT_ALGO])
        if payload.get("role") != "rider":
            raise JWTError("not a rider token")
        agent_id = int(payload["sub"])
    except (JWTError, KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid or expired rider token")
    agent = session.get(DeliveryAgent, agent_id)
    if not agent or not agent.is_active:
        raise HTTPException(status_code=401, detail="Rider not found or deactivated")
    return agent


class RiderPhoneRequest(BaseModel):
    phone: str

@router.post("/rider/request-otp")
def rider_request_otp(payload: RiderPhoneRequest, session: Session = Depends(get_session)):
    phone = payload.phone.strip().replace(" ", "")
    agent = session.exec(select(DeliveryAgent).where(DeliveryAgent.phone == phone)).first()
    if not agent or not agent.is_active:
        raise HTTPException(status_code=404, detail="No active rider registered with this phone")
    otp = str(random.randint(100000, 999999))
    agent.otp_hash = _hash_otp(otp)
    agent.otp_expires_at = datetime.utcnow() + timedelta(minutes=5)
    session.add(agent); session.commit()
    sms_send_otp(phone, otp)
    logger.info(f"Rider OTP sent to {mask_phone(phone)}")
    resp = {"status": "sent", "phone": phone}
    if expose_dev_otp():
        resp["otp_dev"] = otp
    return resp

class RiderVerifyRequest(BaseModel):
    phone: str
    otp: str

@router.post("/rider/verify-otp")
def rider_verify_otp(payload: RiderVerifyRequest, session: Session = Depends(get_session)):
    phone = payload.phone.strip().replace(" ", "")
    agent = session.exec(select(DeliveryAgent).where(DeliveryAgent.phone == phone)).first()
    if not agent or not agent.otp_hash:
        raise HTTPException(status_code=400, detail="No OTP sent for this number")
    if agent.otp_expires_at and agent.otp_expires_at < datetime.utcnow():
        raise HTTPException(status_code=400, detail="OTP expired. Request a new one.")
    if agent.otp_hash != _hash_otp(payload.otp.strip()):
        raise HTTPException(status_code=400, detail="Incorrect OTP")
    agent.otp_hash = None
    agent.otp_expires_at = None
    session.add(agent); session.commit()
    logger.info(f"Rider login: {agent.name} ({mask_phone(phone)})")
    return {"token": _rider_token(agent), "agent": _agent_dict(agent)}


# ── Rider: assignments ─────────────────────────────────────────────────────────

@router.get("/rider/orders")
def rider_orders(agent: DeliveryAgent = Depends(get_current_rider),
                 session: Session = Depends(get_session)):
    """Active deliveries for the logged-in rider."""
    orders = session.exec(
        select(OnlineOrder).where(
            OnlineOrder.delivery_agent_id == agent.id,
            OnlineOrder.status == "OUT_FOR_DELIVERY",
        ).order_by(OnlineOrder.dispatched_at)
    ).all()
    return {
        "agent": _agent_dict(agent),
        "orders": [{
            "id": o.id,
            "order_no": o.order_no,
            "customer_name": o.delivery_name,
            "customer_phone": o.delivery_phone,
            "address": f"{o.delivery_address}, {o.delivery_city} – {o.delivery_pincode}",
            "total": o.total,
            "collect_cash": o.payment_method == "COD" and o.payment_status != "PAID",
            "dispatched_at": o.dispatched_at.isoformat() if o.dispatched_at else None,
        } for o in orders],
    }


# ── Rider: live location + OTP completion ──────────────────────────────────────

def _order_for_rider_or_403(session: Session, order_id: int, agent: DeliveryAgent) -> OnlineOrder:
    order = session.get(OnlineOrder, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.delivery_agent_id != agent.id:
        raise HTTPException(status_code=403, detail="You are not the assigned rider for this order")
    return order

class LocationPing(BaseModel):
    lat: float
    lng: float

@router.post("/{order_id}/location")
def update_location(order_id: int, payload: LocationPing,
                    agent: DeliveryAgent = Depends(get_current_rider),
                    session: Session = Depends(get_session)):
    order = _order_for_rider_or_403(session, order_id, agent)
    if order.status != "OUT_FOR_DELIVERY":
        raise HTTPException(status_code=400, detail="Order is not out for delivery")
    order.agent_lat = payload.lat
    order.agent_lng = payload.lng
    order.agent_location_at = datetime.utcnow()
    session.add(order); session.commit()
    return {"status": "ok", "at": order.agent_location_at.isoformat()}

class CompleteDelivery(BaseModel):
    otp: str

@router.post("/{order_id}/complete")
def complete_delivery(order_id: int, payload: CompleteDelivery,
                      agent: DeliveryAgent = Depends(get_current_rider),
                      session: Session = Depends(get_session)):
    """Swiggy-style handover: rider enters the 4-digit OTP the patient shows."""
    order = _order_for_rider_or_403(session, order_id, agent)
    if order.status != "OUT_FOR_DELIVERY":
        raise HTTPException(status_code=400, detail=f"Order is {order.status}, not out for delivery")
    if (payload.otp or "").strip() != (order.delivery_otp or ""):
        raise HTTPException(status_code=400, detail="Incorrect delivery OTP")

    order.status = "DELIVERED"
    order.delivered_at = datetime.utcnow()
    order.updated_at = datetime.utcnow()
    if order.payment_method == "COD":
        order.payment_status = "PAID"       # cash collected at door
        order.paid_at = datetime.utcnow()
    # privacy: the rider's GPS trail served its purpose — don't retain it
    order.agent_lat = None
    order.agent_lng = None
    order.agent_location_at = None
    order.delivery_otp = None
    session.add(order)

    agent.is_available = True
    agent.deliveries_done += 1
    session.add(agent)

    session.add(DeliveryEvent(order_id=order.id, status="DELIVERED",
                              description=f"Delivered by {agent.name} — OTP verified"))
    session.commit()
    logger.info(f"Order {order.order_no} delivered by {agent.name}")
    return {"status": "delivered", "order_no": order.order_no}


# ── Patient: live tracking ─────────────────────────────────────────────────────

@router.get("/{order_id}/track")
def track_delivery(order_id: int,
                   patient: Patient = Depends(get_current_patient),
                   session: Session = Depends(get_session)):
    order = session.get(OnlineOrder, order_id)
    if not order or order.patient_id != patient.id:
        raise HTTPException(status_code=404, detail="Order not found")
    agent = session.get(DeliveryAgent, order.delivery_agent_id) if order.delivery_agent_id else None
    return {
        "order_no": order.order_no,
        "status": order.status,
        "delivery_otp": order.delivery_otp if order.status == "OUT_FOR_DELIVERY" else None,
        "agent": {"name": agent.name, "phone": agent.phone, "vehicle": agent.vehicle} if agent else None,
        "location": {
            "lat": order.agent_lat, "lng": order.agent_lng,
            "updated_at": order.agent_location_at.isoformat() if order.agent_location_at else None,
        } if order.agent_lat is not None else None,
        "delivered_at": order.delivered_at.isoformat() if order.delivered_at else None,
    }
