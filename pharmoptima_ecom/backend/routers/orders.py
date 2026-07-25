"""
Order lifecycle management.
POST /api/orders/           → place order (returns Razorpay order if online payment)
GET  /api/orders/           → patient's order history
GET  /api/orders/{id}       → order detail + tracking events
POST /api/orders/{id}/cancel
POST /api/orders/pharmacy/queue     → pharmacy dashboard: pending online orders
POST /api/orders/pharmacy/{id}/pack → pharmacy marks order packed
POST /api/orders/pharmacy/{id}/dispatch → pharmacy dispatches, triggers Shiprocket
"""
import json, os
from datetime import datetime, date
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlmodel import Session, select
from loguru import logger

from models.schema import (OnlineOrder, OnlineOrderItem, DeliveryEvent,
                            Patient, PrescriptionUpload, DeliveryAgent, get_session)
from routers.auth import get_current_patient
from routers.staff_auth import get_current_staff, org_filter, check_org
from services.inventory import check_stock, needs_prescription, get_medicine
from services.payment import create_order as cf_create_order, get_order_status, verify_webhook

router = APIRouter()

_DEFAULT_ORG = os.getenv("DEFAULT_PHARMACY_ORG", "SENTHIL MEDICAL STORES")


def _order_no() -> str:
    from datetime import datetime
    import random
    return f"ORD-{datetime.utcnow().strftime('%Y%m%d')}-{random.randint(1000,9999)}"


# ── Patient: place order ───────────────────────────────────────────────────────

class CartItem(BaseModel):
    medicine_id: int
    quantity: float
    unit: str = "strips"

class PlaceOrderRequest(BaseModel):
    items: list[CartItem]
    delivery_name: str
    delivery_phone: str
    delivery_address: str
    delivery_city: str
    delivery_pincode: str
    payment_method: str = "COD"       # COD | ONLINE
    prescription_id: int | None = None
    notes: str | None = None

@router.post("")
def place_order(
    payload: PlaceOrderRequest,
    patient: Patient = Depends(get_current_patient),
    session: Session = Depends(get_session),
):
    if not payload.items:
        raise HTTPException(status_code=400, detail="Order must have at least one item")

    needs_rx = False
    order_items = []
    subtotal = 0.0

    for item in payload.items:
        med = get_medicine(item.medicine_id)
        if not med:
            raise HTTPException(status_code=404, detail=f"Medicine id={item.medicine_id} not found")
        stock = check_stock(item.medicine_id, item.quantity)
        if not stock["available"]:
            raise HTTPException(
                status_code=409,
                detail=f"'{med['name']}' is out of stock (available: {stock['qty']})"
            )
        rx_required = needs_prescription(item.medicine_id)
        if rx_required:
            needs_rx = True

        rate = float(med["sell_price"] or med["mrp"] or 0)
        line_total = round(rate * float(item.quantity), 2)
        subtotal += line_total
        order_items.append(OnlineOrderItem(
            medicine_id=item.medicine_id,
            medicine_name=med["name"],
            batch_no=med.get("batch_id", ""),
            quantity=item.quantity,
            unit=item.unit,
            mrp=float(med.get("mrp") or 0),
            rate=rate,
            gst_pct=float(med.get("gst_pct") or 0),
            subtotal=line_total,
            requires_prescription=rx_required,
        ))

    delivery_charge = 0.0 if subtotal >= 500 else 40.0
    total = round(subtotal + delivery_charge, 2)

    # Check prescription requirement
    status = "PLACED"
    if needs_rx and not payload.prescription_id:
        status = "PRESCRIPTION_PENDING"

    order = OnlineOrder(
        order_no=_order_no(),
        patient_id=patient.id,
        prescription_id=payload.prescription_id,
        pharmacy_org=_DEFAULT_ORG,      # tenant binding — pincode routing later

        delivery_name=payload.delivery_name,
        delivery_phone=payload.delivery_phone,
        delivery_address=payload.delivery_address,
        delivery_city=payload.delivery_city,
        delivery_pincode=payload.delivery_pincode,
        subtotal=subtotal,
        delivery_charge=delivery_charge,
        total=total,
        status=status,
        payment_method=payload.payment_method,
        notes=payload.notes,
    )
    session.add(order)
    session.flush()  # get order.id

    for oi in order_items:
        oi.order_id = order.id
        session.add(oi)

    _add_event(session, order, status, "Order placed successfully")
    session.commit()
    session.refresh(order)

    result = _order_dict(order, order_items)

    # Cashfree order creation for online payment
    if payload.payment_method == "ONLINE":
        try:
            cf = cf_create_order(
                amount_rupees=total,
                order_no=order.order_no,
                customer_id=patient.id,
                customer_phone=payload.delivery_phone,
                customer_name=payload.delivery_name,
            )
            order.cashfree_order_id = cf["cf_order_id"]
            session.add(order)
            session.commit()
            result["payment_session_id"] = cf["payment_session_id"]
            result["cashfree_env"] = os.getenv("CASHFREE_ENV", "sandbox")
            result["payment_mock"] = bool(cf.get("mock"))
        except Exception as e:
            logger.error(f"Cashfree order creation failed: {e}")

    logger.info(f"Order placed: {order.order_no} patient={patient.id} total=₹{total} status={status}")
    return result


# ── Patient: order history ─────────────────────────────────────────────────────

@router.get("")
def my_orders(
    patient: Patient = Depends(get_current_patient),
    session: Session = Depends(get_session),
):
    orders = session.exec(
        select(OnlineOrder).where(OnlineOrder.patient_id == patient.id)
        .order_by(OnlineOrder.placed_at.desc()).limit(50)
    ).all()
    return [_order_dict(o, _load_items(session, o.id)) for o in orders]


@router.get("/{order_id}")
def order_detail(
    order_id: int,
    patient: Patient = Depends(get_current_patient),
    session: Session = Depends(get_session),
):
    order = session.get(OnlineOrder, order_id)
    if not order or order.patient_id != patient.id:
        raise HTTPException(status_code=404, detail="Order not found")
    items = _load_items(session, order_id)
    events = session.exec(
        select(DeliveryEvent).where(DeliveryEvent.order_id == order_id)
        .order_by(DeliveryEvent.timestamp.asc())
    ).all()
    d = _order_dict(order, items)
    d["tracking_events"] = [
        {"status": e.status, "description": e.description,
         "location": e.location, "timestamp": e.timestamp.isoformat()}
        for e in events
    ]
    return d


@router.post("/{order_id}/cancel")
def cancel_order(
    order_id: int,
    reason: str = "Customer request",
    patient: Patient = Depends(get_current_patient),
    session: Session = Depends(get_session),
):
    order = session.get(OnlineOrder, order_id)
    if not order or order.patient_id != patient.id:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status in ("DISPATCHED", "OUT_FOR_DELIVERY", "DELIVERED"):
        raise HTTPException(status_code=400, detail="Cannot cancel after dispatch")
    order.status = "CANCELLED"
    order.cancelled_reason = reason
    order.updated_at = datetime.utcnow()
    session.add(order)
    _add_event(session, order, "CANCELLED", f"Cancelled: {reason}")
    session.commit()
    return {"status": "cancelled", "order_no": order.order_no}


# ── Razorpay payment confirmation ──────────────────────────────────────────────

class PaymentConfirmRequest(BaseModel):
    order_id: int

@router.post("/payment/confirm")
def confirm_payment(
    payload: PaymentConfirmRequest,
    patient: Patient = Depends(get_current_patient),
    session: Session = Depends(get_session),
):
    """After cashfree-js checkout returns, verify server-side with Cashfree
    (order-status API is the source of truth — no client-trusted signature)."""
    order = session.get(OnlineOrder, payload.order_id)
    if not order or order.patient_id != patient.id:
        raise HTTPException(status_code=404, detail="Order not found")
    status = get_order_status(order.order_no)
    if not status["paid"]:
        raise HTTPException(status_code=402, detail=f"Payment not completed (status: {status['status']})")
    order.payment_status = "PAID"
    order.cashfree_payment_id = status.get("cf_payment_id")
    order.paid_at = datetime.utcnow()
    if order.status == "PLACED":
        order.status = "VERIFIED"
    session.add(order)
    _add_event(session, order, "PAID", "Payment confirmed via Cashfree")
    session.commit()
    return {"status": "paid", "order_no": order.order_no}


# ── Cashfree webhook — server-to-server payment confirmation ──────────────────
# Registered in the Cashfree dashboard as {BASE_URL}/api/orders/payment/webhook.
# Makes payment capture independent of the customer's browser returning.

@router.post("/payment/webhook")
async def payment_webhook(request: Request, session: Session = Depends(get_session)):
    body = await request.body()
    signature = request.headers.get("x-webhook-signature", "")
    timestamp = request.headers.get("x-webhook-timestamp", "")
    if not verify_webhook(body, signature, timestamp):
        logger.warning("Cashfree webhook rejected: bad signature")
        raise HTTPException(status_code=401, detail="Invalid webhook signature")

    try:
        event = json.loads(body)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid JSON")

    data = event.get("data", {})
    order_no = (data.get("order") or {}).get("order_id", "")
    payment = data.get("payment") or {}
    if not order_no:
        return {"status": "ignored"}

    order = session.exec(select(OnlineOrder).where(OnlineOrder.order_no == order_no)).first()
    if not order:
        logger.warning(f"Cashfree webhook for unknown order {order_no}")
        return {"status": "ignored"}

    if payment.get("payment_status") == "SUCCESS":
        if order.payment_status == "PAID":
            return {"status": "already_processed"}      # idempotent on retries
        order.payment_status = "PAID"
        order.cashfree_payment_id = str(payment.get("cf_payment_id") or "")
        order.paid_at = datetime.utcnow()
        if order.status == "PLACED":
            order.status = "VERIFIED"
        session.add(order)
        _add_event(session, order, "PAID", "Payment confirmed via Cashfree webhook")
        session.commit()
        logger.info(f"Webhook: order {order_no} marked PAID")
    elif payment.get("payment_status") in ("FAILED", "USER_DROPPED"):
        if order.payment_status == "PENDING":
            order.payment_status = "FAILED"
            order.updated_at = datetime.utcnow()
            session.add(order)
            session.commit()
        logger.info(f"Webhook: order {order_no} payment {payment.get('payment_status')}")
    return {"status": "ok"}


# ── Pharmacy dashboard ─────────────────────────────────────────────────────────

@router.get("/pharmacy/queue")
def pharmacy_queue(staff: tuple = Depends(get_current_staff),
                   session: Session = Depends(get_session)):
    org, role = staff
    stmt = select(OnlineOrder).where(
        OnlineOrder.status.in_(["PLACED", "PRESCRIPTION_PENDING", "VERIFIED", "PACKED", "OUT_FOR_DELIVERY"])
    )
    tenant = org_filter(org, role)
    if tenant is not None:
        stmt = stmt.where(OnlineOrder.pharmacy_org == tenant)
    pending = session.exec(stmt.order_by(OnlineOrder.placed_at.asc()).limit(100)).all()
    return [_order_dict(o, _load_items(session, o.id)) for o in pending]

@router.post("/pharmacy/{order_id}/verify")
def pharmacy_verify(order_id: int, staff: tuple = Depends(get_current_staff),
                    session: Session = Depends(get_session)):
    order = _get_or_404(session, order_id)
    check_org(order.pharmacy_org, *staff)
    order.status = "VERIFIED"
    order.updated_at = datetime.utcnow()
    session.add(order)
    _add_event(session, order, "VERIFIED", "Prescription verified by pharmacist")
    session.commit()
    return {"status": "verified"}

@router.post("/pharmacy/{order_id}/pack")
def pharmacy_pack(order_id: int, staff: tuple = Depends(get_current_staff),
                  session: Session = Depends(get_session)):
    order = _get_or_404(session, order_id)
    check_org(order.pharmacy_org, *staff)
    order.status = "PACKED"
    order.updated_at = datetime.utcnow()
    session.add(order)
    _add_event(session, order, "PACKED", "Order packed and ready for pickup")
    session.commit()
    return {"status": "packed"}

class DispatchRequest(BaseModel):
    agent_id: int | None = None      # explicit rider, else auto-assign

@router.post("/pharmacy/{order_id}/dispatch")
def pharmacy_dispatch(order_id: int,
                      payload: DispatchRequest | None = None,
                      staff: tuple = Depends(get_current_staff),
                      session: Session = Depends(get_session)):
    """Hand the packed order to one of the pharmacy's own riders.
    Auto-assigns the first available rider unless agent_id is given.
    Generates the 4-digit delivery OTP the patient shows at the door."""
    import random
    order = _get_or_404(session, order_id)
    check_org(order.pharmacy_org, *staff)

    if payload and payload.agent_id:
        agent = session.get(DeliveryAgent, payload.agent_id)
        if not agent or not agent.is_active:
            raise HTTPException(status_code=404, detail="Rider not found or inactive")
        check_org(agent.pharmacy_org, *staff)   # can't dispatch with another pharmacy's rider
    else:
        agent = session.exec(
            select(DeliveryAgent)
            .where(DeliveryAgent.is_active == True, DeliveryAgent.is_available == True,
                   DeliveryAgent.pharmacy_org == order.pharmacy_org)
        ).first()
        if not agent:
            raise HTTPException(status_code=409,
                                detail="No rider available. Add riders or free one up.")

    order.status = "OUT_FOR_DELIVERY"
    order.delivery_agent_id = agent.id
    order.delivery_otp = f"{random.randint(0, 9999):04d}"
    order.dispatched_at = datetime.utcnow()
    order.updated_at = datetime.utcnow()
    session.add(order)

    agent.is_available = False
    session.add(agent)

    _add_event(session, order, "OUT_FOR_DELIVERY",
               f"Out for delivery with {agent.name} ({agent.vehicle})")
    session.commit()
    logger.info(f"Order {order.order_no} out for delivery with {agent.name}")
    return {"status": "out_for_delivery",
            "agent": {"id": agent.id, "name": agent.name, "phone": agent.phone, "vehicle": agent.vehicle},
            "delivery_otp": order.delivery_otp}


# ── Helpers ────────────────────────────────────────────────────────────────────

def _add_event(session, order, status, description, location=None):
    ev = DeliveryEvent(order_id=order.id, status=status,
                       description=description, location=location)
    session.add(ev)

def _get_or_404(session, order_id):
    order = session.get(OnlineOrder, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    return order

def _load_items(session, order_id) -> list:
    items = session.exec(
        select(OnlineOrderItem).where(OnlineOrderItem.order_id == order_id)
    ).all()
    return [{"medicine_id": i.medicine_id, "medicine_name": i.medicine_name,
             "batch_no": i.batch_no, "quantity": i.quantity, "unit": i.unit,
             "mrp": i.mrp, "rate": i.rate, "subtotal": i.subtotal,
             "requires_prescription": i.requires_prescription} for i in items]

def _order_dict(o: OnlineOrder, items: list) -> dict:
    return {
        "id": o.id, "order_no": o.order_no,
        "status": o.status, "payment_method": o.payment_method,
        "payment_status": o.payment_status,
        "subtotal": o.subtotal, "delivery_charge": o.delivery_charge, "total": o.total,
        "delivery_name": o.delivery_name, "delivery_phone": o.delivery_phone,
        "delivery_address": o.delivery_address, "delivery_city": o.delivery_city,
        "delivery_pincode": o.delivery_pincode,
        "tracking_url": o.tracking_url, "notes": o.notes,
        "delivery_agent_id": o.delivery_agent_id,
        "delivery_otp": o.delivery_otp,
        "agent_lat": o.agent_lat, "agent_lng": o.agent_lng,
        "agent_location_at": o.agent_location_at.isoformat() if o.agent_location_at else None,
        "placed_at": o.placed_at.isoformat() if o.placed_at else None,
        "dispatched_at": o.dispatched_at.isoformat() if o.dispatched_at else None,
        "delivered_at": o.delivered_at.isoformat() if o.delivered_at else None,
        "items": items,
    }
