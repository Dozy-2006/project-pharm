from datetime import datetime, date, time, timedelta
import hashlib
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlmodel import Session, select
from pydantic import BaseModel
from sqlalchemy import func

from database import get_session
from models.schema import ReturnManifest, Batch, Medicine, Supplier, Manufacturer, PurchaseItem, PurchaseInvoice, ReturnTrackingEvent, SaleItem, Sale, Consignment
from engine.drop import DropEngine
from crypto.ledger_provider import LedgerProvider

router = APIRouter()

def _norm_name(name: str) -> str:
    return " ".join((name or "").upper().split())

def _key(name: str) -> str:
    return "".join(ch for ch in (name or "").upper() if ch.isalnum())

def _actor(request: Request) -> tuple[str, str]:
    actor_name = request.headers.get("X-ACTOR-NAME", "") or ""
    actor_type = (request.headers.get("X-ACTOR-TYPE", "") or "").lower()
    return actor_type, _norm_name(actor_name) if actor_name else ""

def _supplier_from_actor(request: Request, session: Session) -> Supplier | None:
    actor_name = request.headers.get("X-ACTOR-NAME", "") or ""
    if not actor_name:
        return None
    normalized = _norm_name(actor_name)
    supplier = session.exec(select(Supplier).where(Supplier.name == normalized)).first()
    if supplier:
        return supplier
    # Fallback: match even if user typed without spaces (e.g. "kumarmedicalcentre")
    actor_key = _key(actor_name)
    if not actor_key:
        return None
    for s in session.exec(select(Supplier)).all():
        sk = _key(s.name)
        # exact key match OR prefix match (e.g. "KUMAR" matches "KUMAR MEDICAL CENTRE")
        if sk == actor_key or sk.startswith(actor_key) or actor_key.startswith(sk):
            return s
    return None

_SEAL_DOMAIN = "PHARMOPTIMA-SEAL-V1"

def _seal_code(chain_hash: str | None, manifest_id: int) -> str:
    """
    One-time physical seal code derived from the custody chain state.

    seal = SHA-256(domain | chain_hash | manifest_id)[:12], grouped 4-4-4.
    The code is printed on a tamper-evident label affixed to the parcel at
    hand-off. The next tier can only advance the stage by presenting this
    code, which is re-derivable ONLY from the previous event's chain hash —
    binding the physical parcel to the digital custody record. Swapped
    parcel → no label; forged label → underivable; altered record → the
    recomputed seal no longer matches what was printed.
    """
    payload = f"{_SEAL_DOMAIN}|{chain_hash or 'GENESIS'}|{manifest_id}"
    raw = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:12].upper()
    return f"{raw[0:4]}-{raw[4:8]}-{raw[8:12]}"

def _current_seal(session: Session, manifest_id: int) -> tuple[str, str | None]:
    """Returns (seal_code, latest_event_hash) for a manifest's current state."""
    last = session.exec(
        select(ReturnTrackingEvent)
        .where(ReturnTrackingEvent.manifest_id == manifest_id)
        .order_by(ReturnTrackingEvent.timestamp.desc())
    ).first()
    chain_hash = last.hash if last else None
    return _seal_code(chain_hash, manifest_id), chain_hash

# ── Consignment (grouped carton) helpers ────────────────────────────────────────
_CARTON_DOMAIN = "PHARMOPTIMA-CARTON-V1"

def _merkle_root(hashes: list[str]) -> str:
    """
    Merkle root over the member manifests' latest chain hashes (sorted for
    determinism). One carton seal thereby covers every item inside: change
    any item's chain — or the set of items — and the root changes.
    """
    if not hashes:
        return hashlib.sha256(b"EMPTY").hexdigest()
    level = sorted(hashes)
    while len(level) > 1:
        nxt = []
        for i in range(0, len(level), 2):
            pair = level[i] + (level[i + 1] if i + 1 < len(level) else level[i])
            nxt.append(hashlib.sha256(pair.encode()).hexdigest())
        level = nxt
    return level[0]

def _consignment_members(session: Session, consignment_id: int) -> list[ReturnManifest]:
    return session.exec(
        select(ReturnManifest).where(ReturnManifest.consignment_id == consignment_id)
    ).all()

def _carton_seal(session: Session, consignment: Consignment) -> tuple[str, str]:
    """Returns (seal_code, merkle_root) for a consignment's current state."""
    members = _consignment_members(session, consignment.id)
    chain_hashes = []
    for m in members:
        _, ch = _current_seal(session, m.id)
        chain_hashes.append(ch or f"GENESIS-{m.id}")
    root = _merkle_root(chain_hashes)
    payload = f"{_CARTON_DOMAIN}|{root}|{consignment.id}"
    raw = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:12].upper()
    return f"{raw[0:4]}-{raw[4:8]}-{raw[8:12]}", root

def _consignment_no(session: Session) -> str:
    count = len(session.exec(select(Consignment)).all()) + 1
    return f"CSG-{datetime.utcnow().strftime('%Y%m%d')}-{count:04d}"

def _open_consignment_for(session: Session, supplier_id: int | None, created_by: str | None) -> Consignment:
    """Find or create the OPEN carton for this destination + dispatcher."""
    stmt = select(Consignment).where(Consignment.status == "OPEN")
    if supplier_id:
        stmt = stmt.where(Consignment.supplier_id == supplier_id)
    if created_by:
        stmt = stmt.where(Consignment.created_by == created_by)
    existing = session.exec(stmt).first()
    if existing:
        return existing
    c = Consignment(
        consignment_no=_consignment_no(session),
        supplier_id=supplier_id,
        created_by=created_by,
        status="OPEN",
    )
    session.add(c)
    session.commit()
    session.refresh(c)
    return c

def _event_hash(prev_hash: str | None, manifest_id: int, stage: str, status: str, actor_type: str, actor_name: str, timestamp: datetime, location: str | None, notes: str | None) -> str:
    payload = "|".join([
        prev_hash or "",
        str(manifest_id),
        stage,
        status,
        actor_type or "",
        actor_name or "",
        timestamp.isoformat(),
        location or "",
        notes or "",
    ])
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()

def _append_event(session: Session, manifest: ReturnManifest, stage: str, status: str, actor_type: str, actor_name: str, location: str | None = None, notes: str | None = None) -> ReturnTrackingEvent:
    last = session.exec(
        select(ReturnTrackingEvent)
        .where(ReturnTrackingEvent.manifest_id == manifest.id)
        .order_by(ReturnTrackingEvent.timestamp)
    ).all()
    prev_hash = last[-1].hash if last else None
    now = datetime.utcnow()
    h = _event_hash(prev_hash, manifest.id, stage, status, actor_type, actor_name, now, location, notes)
    ev = ReturnTrackingEvent(
        manifest_id=manifest.id,
        stage=stage,
        status=status,
        actor_type=actor_type or None,
        actor_name=actor_name or None,
        location=location,
        notes=notes,
        timestamp=now,
        prev_hash=prev_hash,
        hash=h,
    )
    session.add(ev)
    session.commit()
    session.refresh(ev)
    return ev

_STAGES = [
    "INITIATED",
    "WHOLESALER_PICKUP",
    "WHOLESALER_RECEIVED",
    "SUPPLIER_TRANSIT",
    "SUPPLIER_RECEIVED",
    "MANUFACTURER_TRANSIT",
    "MANUFACTURER_RECEIVED",
    "COMPLETED",
]

# Per-stage SLA windows (hours). A shipment sitting in a stage longer than
# its SLA is flagged BREACHED and escalated to the next tier + company.
_STAGE_SLA_HOURS = {
    "INITIATED":             48,
    "WHOLESALER_PICKUP":     72,
    "WHOLESALER_RECEIVED":   48,
    "SUPPLIER_TRANSIT":      96,
    "SUPPLIER_RECEIVED":     48,
    "MANUFACTURER_TRANSIT":  120,
    "MANUFACTURER_RECEIVED": 72,
}

def _cvpc_credit(session: Session, batch: Batch | None) -> dict:
    """Credit note valued on the Credit-Value Preservation Curve, not flat
    cost × qty. Fraction depends on how much of the vendor window is used."""
    if not batch:
        return {"credit_note_amount": 0.0, "credit_fraction": 0.0}
    from engine.drop import DropEngine
    qty = float(batch.quantity or 0)
    unit_cost = float(batch.p_rate or 0.0) or float(batch.mrp or 0.0)
    vendor_window = int(batch.vendor_return_days or 90)
    deadline = batch.return_deadline_date or (batch.expiry_date - timedelta(days=vendor_window))
    start = batch.purchase_date or date.today()
    window_total = max(1, (deadline - start).days)
    elapsed = (date.today() - start).days / window_total
    frac = DropEngine.credit_fraction(elapsed)
    return {
        "credit_note_amount": round(qty * unit_cost * frac, 2),
        "credit_fraction": round(frac, 4),
    }

def _current_stage(session: Session, manifest_id: int) -> str:
    ev = session.exec(
        select(ReturnTrackingEvent)
        .where(ReturnTrackingEvent.manifest_id == manifest_id)
        .order_by(ReturnTrackingEvent.timestamp)
    ).all()
    if not ev:
        return "INITIATED"
    return ev[-1].stage

def _progress(stage: str) -> int:
    try:
        idx = _STAGES.index(stage)
    except ValueError:
        idx = 0
    return int(round((idx / max(1, (len(_STAGES) - 1))) * 100))

def _advance_allowed(actor_type: str, current_stage: str) -> bool:
    if actor_type in ("company", "manufacturer"):
        return True
    if current_stage in ("INITIATED", "WHOLESALER_PICKUP", "WHOLESALER_RECEIVED"):
        return actor_type == "wholesale"
    if current_stage in ("SUPPLIER_TRANSIT", "SUPPLIER_RECEIVED"):
        return actor_type == "supplier"
    if current_stage in ("MANUFACTURER_TRANSIT", "MANUFACTURER_RECEIVED"):
        return actor_type == "manufacturer"
    return False

def _manufacturer_from_actor(request: Request, session: Session) -> Manufacturer | None:
    actor_name = request.headers.get("X-ACTOR-NAME", "") or ""
    if not actor_name:
        return None
    normalized = _norm_name(actor_name)
    mfr = session.exec(select(Manufacturer).where(Manufacturer.name == normalized)).first()
    if mfr:
        return mfr
    actor_key = _key(actor_name)
    for m in session.exec(select(Manufacturer)).all():
        mk = _key(m.name)
        if mk == actor_key or mk.startswith(actor_key) or actor_key.startswith(mk):
            return m
    return None

@router.get("/manifests")
def list_manifests(request: Request, session: Session = Depends(get_session)):
    actor_type, actor_name = _actor(request)

    stmt = select(ReturnManifest)
    if actor_type in ("wholesale", "supplier"):
        supplier = _supplier_from_actor(request, session)
        if supplier:
            stmt = stmt.where(ReturnManifest.supplier_id == supplier.id)
        else:
            return []
    elif actor_type == "manufacturer":
        mfr = _manufacturer_from_actor(request, session)
        if mfr:
            stmt = stmt.where(ReturnManifest.manufacturer_id == mfr.id)
        else:
            return []
    elif actor_type in ("pharmacy", "retail"):
        if not actor_name:
            return []
        stmt = stmt.where(ReturnManifest.created_by != None)

    manifests = session.exec(stmt).all()
    if actor_type in ("pharmacy", "retail") and actor_name:
        actor_key = _key(actor_name)
        manifests = [m for m in manifests if _key(m.created_by or "").startswith(actor_key) or actor_key.startswith(_key(m.created_by or ""))]
    results = []
    for m in manifests:
        batch = session.exec(select(Batch).where(Batch.id == m.batch_id)).first()
        med = session.exec(select(Medicine).where(Medicine.id == batch.medicine_id)).first() if batch else None
        if not m.supplier_id and batch:
            pi = session.exec(select(PurchaseItem).where(PurchaseItem.batch_id == batch.id)).first()
            if pi:
                inv = session.get(PurchaseInvoice, pi.invoice_id)
                if inv and inv.supplier_id:
                    m.supplier_id = inv.supplier_id
                    # also try to resolve manufacturer from medicine
                    if not m.manufacturer_id and med and med.manufacturer_id:
                        m.manufacturer_id = med.manufacturer_id
                    session.add(m)
                    session.commit()
        supplier = session.get(Supplier, m.supplier_id) if m.supplier_id else None
        mfr_obj = session.get(Manufacturer, m.manufacturer_id) if m.manufacturer_id else None
        if not mfr_obj and med and med.manufacturer_id:
            mfr_obj = session.get(Manufacturer, med.manufacturer_id)
        hash_valid = True
        if m.crypto_hash:
            hash_valid = LedgerProvider(session).verify_manifest(m)
        results.append({
            "id": m.id,
            "batch_id": batch.batch_id if batch else m.batch_id,
            "medicine_name": med.name if med else "",
            "hsn_code": med.hsn_code if med else "",
            "supplier_name": supplier.name if supplier else "",
            "manufacturer_name": mfr_obj.name if mfr_obj else "",
            "created_by": m.created_by or "",
            "reason": m.reason,
            "status": m.status,
            "tracking_status": m.tracking_status or "CREATED",
            "tamper_flag": bool(m.tamper_flag),
            "hash_valid": bool(hash_valid),
            "predicted_return_date": str(m.predicted_return_date),
            "crypto_hash": m.crypto_hash,
            "ledger_tx_id": m.ledger_tx_id,
            "created_at": m.created_at.isoformat() if m.created_at else None,
            "approved_at": m.approved_at.isoformat() if m.approved_at else None,
            "sent_at": m.sent_at.isoformat() if m.sent_at else None,
            "confirmed_at": m.confirmed_at.isoformat() if m.confirmed_at else None
        })
    return results

@router.post("/run")
def run_return_analysis(request: Request, session: Session = Depends(get_session)):
    actor_type, actor_name = _actor(request)
    created_by = _norm_name(actor_name) if (actor_name and actor_type in ("pharmacy", "retail")) else None
    engine = DropEngine(session, created_by=created_by)
    recs = engine.analyze_inventory()
    return {"created": len(recs), "recommendations": recs}

@router.post("/{manifest_id}/approve")
def approve_manifest(manifest_id: int, request: Request, session: Session = Depends(get_session)):
    actor_type, actor_name = _actor(request)
    if actor_type not in ("pharmacy", "retail", "company"):
        raise HTTPException(status_code=403, detail="Only pharmacy/company can approve returns")
    manifest = session.exec(select(ReturnManifest).where(ReturnManifest.id == manifest_id)).first()
    if not manifest:
        raise HTTPException(status_code=404, detail="Return manifest not found")
    if manifest.status not in ("PENDING", "REJECTED"):
        raise HTTPException(status_code=400, detail=f"Manifest already {manifest.status}")

    manifest.status = "APPROVED"
    manifest.approved_at = datetime.utcnow()
    manifest.tracking_status = "IN_TRANSIT"
    if actor_name and not manifest.created_by:
        manifest.created_by = _norm_name(actor_name)
    session.add(manifest)
    session.commit()

    provider = LedgerProvider(session)
    tx_id, hash_val = provider.write_manifest(manifest)
    manifest.ledger_tx_id = tx_id
    manifest.crypto_hash = hash_val
    manifest.status = "SENT"
    manifest.sent_at = datetime.utcnow()
    session.add(manifest)
    session.commit()
    _append_event(session, manifest, "WHOLESALER_PICKUP", "IN_TRANSIT", actor_type, actor_name, notes="Approved & sent")

    # ── Auto-pack into the open carton for this destination wholesaler ──
    carton = _open_consignment_for(session, manifest.supplier_id, manifest.created_by)
    manifest.consignment_id = carton.id
    session.add(manifest)
    session.commit()
    seal, _ = _carton_seal(session, carton)

    return {"status": "sent", "ledger_tx_id": tx_id, "crypto_hash": hash_val,
            "consignment_id": carton.id, "consignment_no": carton.consignment_no,
            "carton_seal": seal}

@router.post("/{manifest_id}/confirm")
def confirm_manifest(manifest_id: int, request: Request, session: Session = Depends(get_session)):
    actor_type, actor_name = _actor(request)
    if actor_type not in ("wholesale", "supplier", "company"):
        raise HTTPException(status_code=403, detail="Only supplier/company can confirm returns")
    manifest = session.exec(select(ReturnManifest).where(ReturnManifest.id == manifest_id)).first()
    if not manifest:
        raise HTTPException(status_code=404, detail="Return manifest not found")
    if actor_type in ("wholesale", "supplier"):
        supplier = _supplier_from_actor(request, session)
        if not supplier or (manifest.supplier_id and manifest.supplier_id != supplier.id):
            raise HTTPException(status_code=403, detail="Not allowed for this supplier")
    if manifest.status not in ("SENT", "APPROVED"):
        raise HTTPException(status_code=400, detail=f"Manifest already {manifest.status}")

    manifest.status = "CONFIRMED"
    manifest.confirmed_at = datetime.utcnow()
    manifest.tracking_status = "RECEIVED"
    session.add(manifest)
    session.commit()
    _append_event(session, manifest, "SUPPLIER_RECEIVED", "RECEIVED", actor_type, actor_name, notes="Confirmed received")
    return {"status": "confirmed"}

@router.post("/{manifest_id}/mark-received")
def mark_received(manifest_id: int, request: Request, session: Session = Depends(get_session)):
    actor_type, actor_name = _actor(request)
    if actor_type not in ("wholesale", "supplier", "company"):
        raise HTTPException(status_code=403, detail="Only supplier/company can mark received")
    manifest = session.exec(select(ReturnManifest).where(ReturnManifest.id == manifest_id)).first()
    if not manifest:
        raise HTTPException(status_code=404, detail="Return manifest not found")
    if actor_type in ("wholesale", "supplier"):
        supplier = _supplier_from_actor(request, session)
        if not supplier or (manifest.supplier_id and manifest.supplier_id != supplier.id):
            raise HTTPException(status_code=403, detail="Not allowed for this supplier")
    manifest.tracking_status = "RECEIVED"
    manifest.status = "CONFIRMED"
    manifest.confirmed_at = datetime.utcnow()
    session.add(manifest)
    session.commit()
    _append_event(session, manifest, "SUPPLIER_RECEIVED", "RECEIVED", actor_type, actor_name, notes="Marked received")
    return {"status": "received"}

@router.post("/{manifest_id}/mark-tampered")
def mark_tampered(manifest_id: int, request: Request, session: Session = Depends(get_session)):
    actor_type, actor_name = _actor(request)
    if actor_type not in ("wholesale", "supplier", "company"):
        raise HTTPException(status_code=403, detail="Only supplier/company can mark tampered")
    manifest = session.exec(select(ReturnManifest).where(ReturnManifest.id == manifest_id)).first()
    if not manifest:
        raise HTTPException(status_code=404, detail="Return manifest not found")
    if actor_type in ("wholesale", "supplier"):
        supplier = _supplier_from_actor(request, session)
        if not supplier or (manifest.supplier_id and manifest.supplier_id != supplier.id):
            raise HTTPException(status_code=403, detail="Not allowed for this supplier")
    manifest.tamper_flag = True
    manifest.status = "REJECTED"
    manifest.tracking_status = "REJECTED"
    session.add(manifest)
    session.commit()
    _append_event(session, manifest, "SUPPLIER_RECEIVED", "REJECTED", actor_type, actor_name, notes="Marked tampered")
    return {"status": "tampered"}

class InitiateReturnRequest(BaseModel):
    batch_id: str
    medicine_name: str | None = None
    quantity: int | None = None
    reason: str = "EXPIRY_RISK"

@router.get("/")
def list_shipments(request: Request, session: Session = Depends(get_session)):
    actor_type, actor_name = _actor(request)

    stmt = select(ReturnManifest)
    if actor_type in ("wholesale", "supplier"):
        supplier = _supplier_from_actor(request, session)
        if not supplier:
            return []
        stmt = stmt.where(ReturnManifest.supplier_id == supplier.id)
    elif actor_type == "manufacturer":
        mfr = _manufacturer_from_actor(request, session)
        if not mfr:
            return []
        stmt = stmt.where(ReturnManifest.manufacturer_id == mfr.id)
    elif actor_type in ("pharmacy", "retail"):
        if not actor_name:
            return []
        stmt = stmt.where(ReturnManifest.created_by != None)

    manifests = session.exec(stmt).all()
    if actor_type in ("pharmacy", "retail") and actor_name:
        actor_key = _key(actor_name)
        manifests = [m for m in manifests if _key(m.created_by or "").startswith(actor_key) or actor_key.startswith(_key(m.created_by or ""))]

    results = []
    for m in manifests:
        batch = session.get(Batch, m.batch_id)
        med = session.get(Medicine, batch.medicine_id) if batch else None
        supplier = session.get(Supplier, m.supplier_id) if m.supplier_id else None
        mfr_obj = session.get(Manufacturer, m.manufacturer_id) if m.manufacturer_id else None
        if not mfr_obj and med and med.manufacturer_id:
            mfr_obj = session.get(Manufacturer, med.manufacturer_id)
        stage = _current_stage(session, m.id)
        qty = batch.quantity if batch else 0
        cvpc = _cvpc_credit(session, batch)
        credit = cvpc["credit_note_amount"]
        results.append({
            "id": m.id,
            "batch_id": batch.batch_id if batch else str(m.batch_id),
            "medicine_name": med.name if med else "",
            "hsn_code": med.hsn_code if med else "",
            "quantity": qty,
            "reason": m.reason,
            "status": m.status,
            "current_stage": stage,
            "stage_label": stage,
            "progress": _progress(stage),
            "tamper_flag": bool(m.tamper_flag),
            "initiated_at": m.created_at.isoformat() if m.created_at else None,
            "credit_note_amount": credit,
        "credit_fraction": cvpc["credit_fraction"],
            "wholesaler_name": supplier.name if (supplier and supplier.actor_type == "wholesaler") else "",
            "supplier_name": supplier.name if supplier else "",
            "manufacturer_name": mfr_obj.name if mfr_obj else "",
            "ledger_tx_id": m.ledger_tx_id,
            "crypto_hash": m.crypto_hash,
        })
    return results

@router.get("/stats")
def shipment_stats(request: Request, session: Session = Depends(get_session)):
    shipments = list_shipments(request, session)
    total = len(shipments)
    active = len([s for s in shipments if s["current_stage"] not in ("COMPLETED",) and not s["tamper_flag"]])
    in_transit = len([s for s in shipments if s["current_stage"] in ("WHOLESALER_PICKUP", "SUPPLIER_TRANSIT", "MANUFACTURER_TRANSIT")])
    completed = len([s for s in shipments if s["current_stage"] == "COMPLETED"])
    tampered = len([s for s in shipments if s["tamper_flag"]])
    return {"total": total, "active": active, "in_transit": in_transit, "completed": completed, "tampered": tampered}

@router.get("/pipeline")
def pipeline_info(request: Request, session: Session = Depends(get_session)):
    shipments = list_shipments(request, session)
    counts = {s: 0 for s in _STAGES}
    for sh in shipments:
        st = sh.get("current_stage")
        if st in counts:
            counts[st] += 1
    return {"stages": _STAGES, "counts": counts}

@router.get("/confusion-matrix")
def confusion_matrix(session: Session = Depends(get_session), lookback_days: int = 180):
    """
    Confusion matrix for DROP/manifest policy.

    Predicted positive: ReturnManifest exists for batch
    Actual positive: stock remaining at return_deadline_date (deadline already passed)
    """
    try:
        today = date.today()
        start = today - timedelta(days=max(1, int(lookback_days)))

        batches = session.exec(select(Batch)).all()
        if not batches:
            return {"cohort": 0, "tp": 0, "fp": 0, "fn": 0, "tn": 0, "precision": 0.0, "recall": 0.0, "f1": 0.0}

        received_by_batch: dict[int, int] = {}
        try:
            received_rows = session.exec(
                select(PurchaseItem.batch_id, func.sum(PurchaseItem.quantity)).group_by(PurchaseItem.batch_id)
            ).all()
            for row in received_rows:
                try:
                    bid = row[0]  # Row/tuple
                    total = row[1]
                except Exception:
                    # If we got scalars, fall back to manual aggregation
                    raise TypeError("aggregate shape")
                if bid is None:
                    continue
                received_by_batch[int(bid)] = int(total or 0)
        except Exception:
            purchase_items = session.exec(select(PurchaseItem)).all()
            for pi in purchase_items:
                received_by_batch[int(pi.batch_id)] = received_by_batch.get(int(pi.batch_id), 0) + int(pi.quantity or 0)

        predicted_positive_batch_ids: set[int] = set()
        manifest_rows = session.exec(select(ReturnManifest.batch_id)).all()
        for row in manifest_rows:
            bid = None
            if isinstance(row, (int,)):
                bid = row
            else:
                try:
                    bid = row[0]
                except Exception:
                    bid = None
            if bid is not None:
                predicted_positive_batch_ids.add(int(bid))

        tp = fp = fn = tn = 0
        examples_fp = []
        examples_fn = []

        for b in batches:
            deadline = b.return_deadline_date
            if not deadline:
                try:
                    vendor_days = int(b.vendor_return_days or 90)
                    deadline = b.expiry_date - timedelta(days=vendor_days)
                except Exception:
                    deadline = None
            if not deadline:
                continue
            if deadline > today or deadline < start:
                continue

            deadline_dt = datetime.combine(deadline, time.max)
            sold = session.exec(
                select(func.sum(SaleItem.quantity))
                .join(Sale)
                .where(SaleItem.batch_id == b.id)
                .where(Sale.sale_date <= deadline_dt)
            ).first()
            sold_qty = float(sold or 0.0)

            received_qty = received_by_batch.get(b.id, 0)
            if received_qty <= 0:
                sold_total = session.exec(
                    select(func.sum(SaleItem.quantity)).where(SaleItem.batch_id == b.id)
                ).first()
                received_qty = int(round(float(sold_total or 0.0) + float(b.quantity or 0)))

            remaining_at_deadline = max(0.0, float(received_qty) - sold_qty)
            actual_positive = remaining_at_deadline > 0.0
            predicted_positive = b.id in predicted_positive_batch_ids

            if predicted_positive and actual_positive:
                tp += 1
            elif predicted_positive and not actual_positive:
                fp += 1
                if len(examples_fp) < 10:
                    examples_fp.append({"batch_id": b.batch_id, "medicine_id": b.medicine_id, "deadline": str(deadline), "remaining_at_deadline": round(remaining_at_deadline, 2)})
            elif (not predicted_positive) and actual_positive:
                fn += 1
                if len(examples_fn) < 10:
                    examples_fn.append({"batch_id": b.batch_id, "medicine_id": b.medicine_id, "deadline": str(deadline), "remaining_at_deadline": round(remaining_at_deadline, 2)})
            else:
                tn += 1

        precision = float(tp) / float(tp + fp) if (tp + fp) > 0 else 0.0
        recall = float(tp) / float(tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0

        return {
            "window_days": int(lookback_days),
            "cohort": int(tp + fp + fn + tn),
            "tp": int(tp),
            "fp": int(fp),
            "fn": int(fn),
            "tn": int(tn),
            "precision": round(precision * 100, 2),
            "recall": round(recall * 100, 2),
            "f1": round(f1 * 100, 2),
            "examples_fp": examples_fp,
            "examples_fn": examples_fn,
        }
    except Exception as e:
        from loguru import logger
        logger.exception("confusion-matrix failed")
        raise HTTPException(status_code=500, detail="Failed to compute confusion matrix. Check server logs.")

@router.get("/verify-chain/{manifest_id}")
def verify_chain(manifest_id: int, request: Request, session: Session = Depends(get_session)):
    """
    Full custody-chain audit with tamper localization.

    Recomputes every event hash from its persisted fields and the previous
    event's hash. Because hashes are chained, a mutation of ANY historical
    field breaks every subsequent link — this endpoint reports the exact
    first event where the chain diverges, so the tampering tier can be
    identified without trusting any single actor's copy.
    """
    m = session.get(ReturnManifest, manifest_id)
    if not m:
        raise HTTPException(status_code=404, detail="Manifest not found")

    events = session.exec(
        select(ReturnTrackingEvent)
        .where(ReturnTrackingEvent.manifest_id == manifest_id)
        .order_by(ReturnTrackingEvent.timestamp)
    ).all()

    links = []
    prev_hash = None
    first_break = None
    for e in events:
        expected = _event_hash(prev_hash, manifest_id, e.stage, e.status,
                               e.actor_type or "", e.actor_name or "",
                               e.timestamp, e.location, e.notes)
        link_ok = (expected == e.hash) and (e.prev_hash == prev_hash)
        if not link_ok and first_break is None:
            first_break = e.id
        links.append({
            "event_id": e.id,
            "stage": e.stage,
            "actor": e.actor_name,
            "timestamp": e.timestamp.isoformat(),
            "stored_hash": e.hash,
            "recomputed_hash": expected,
            "valid": link_ok,
        })
        prev_hash = e.hash  # continue on stored hash so we localize, not cascade

    manifest_hash_valid = True
    if m.crypto_hash:
        manifest_hash_valid = LedgerProvider(session).verify_manifest(m)

    chain_valid = first_break is None and manifest_hash_valid
    return {
        "manifest_id": manifest_id,
        "chain_valid": chain_valid,
        "manifest_hash_valid": manifest_hash_valid,
        "events_checked": len(links),
        "first_broken_event_id": first_break,
        "links": links,
    }

@router.get("/sla-status")
def sla_status(request: Request, session: Session = Depends(get_session)):
    """
    Per-shipment SLA monitor. A shipment whose current stage has exceeded
    its SLA window is BREACHED; past 50% of the window it is AT_RISK.
    Breaches are surfaced to the responsible tier and to company oversight.
    """
    shipments = list_shipments(request, session)
    now = datetime.utcnow()
    out = []
    for s in shipments:
        stage = s["current_stage"]
        if stage == "COMPLETED" or s["tamper_flag"]:
            continue
        sla_hours = _STAGE_SLA_HOURS.get(stage, 72)
        last_event = session.exec(
            select(ReturnTrackingEvent)
            .where(ReturnTrackingEvent.manifest_id == s["id"])
            .order_by(ReturnTrackingEvent.timestamp.desc())
        ).first()
        entered_at = last_event.timestamp if last_event else now
        hours_in_stage = (now - entered_at).total_seconds() / 3600.0
        if hours_in_stage >= sla_hours:
            state = "BREACHED"
        elif hours_in_stage >= 0.5 * sla_hours:
            state = "AT_RISK"
        else:
            state = "ON_TRACK"
        out.append({
            "id": s["id"],
            "batch_id": s["batch_id"],
            "medicine_name": s["medicine_name"],
            "current_stage": stage,
            "sla_hours": sla_hours,
            "hours_in_stage": round(hours_in_stage, 1),
            "hours_remaining": round(max(0.0, sla_hours - hours_in_stage), 1),
            "sla_state": state,
        })
    out.sort(key=lambda x: {"BREACHED": 0, "AT_RISK": 1, "ON_TRACK": 2}[x["sla_state"]])
    return {
        "total": len(out),
        "breached": sum(1 for x in out if x["sla_state"] == "BREACHED"),
        "at_risk": sum(1 for x in out if x["sla_state"] == "AT_RISK"),
        "shipments": out,
    }

@router.get("/risk-report")
def risk_report(request: Request, session: Session = Depends(get_session)):
    """
    Read-only DROP analysis: RRI, EWMA velocity and CVPC return plan for
    every at-risk batch, WITHOUT creating manifests or locking inventory.
    Includes the decision fingerprint so any tier can reproduce the run.
    """
    actor_type, actor_name = _actor(request)
    created_by = _norm_name(actor_name) if (actor_name and actor_type in ("pharmacy", "retail")) else None
    engine = DropEngine(session, created_by=created_by)
    recs = engine.analyze_inventory(create_manifests=False)
    return {
        "generated_at": datetime.utcnow().isoformat(),
        "at_risk_batches": len(recs),
        "decision_fingerprint": recs[0]["decision_fingerprint"] if recs else None,
        "recommendations": recs,
    }

@router.post("/initiate")
def initiate_return(payload: InitiateReturnRequest, request: Request, session: Session = Depends(get_session)):
    actor_type, actor_name = _actor(request)
    batch = session.exec(select(Batch).where(Batch.batch_id == str(payload.batch_id))).first()
    if not batch:
        raise HTTPException(status_code=404, detail="Batch not found")

    existing = session.exec(select(ReturnManifest).where(ReturnManifest.batch_id == batch.id)).first()
    if existing:
        raise HTTPException(status_code=409, detail="Return already exists for this batch")

    supplier_id = None
    pi = session.exec(select(PurchaseItem).where(PurchaseItem.batch_id == batch.id)).first()
    if pi:
        inv = session.get(PurchaseInvoice, pi.invoice_id)
        supplier_id = inv.supplier_id if inv else None

    manifest = ReturnManifest(
        batch_id=batch.id,
        supplier_id=supplier_id,
        created_by=actor_name or None,
        reason=str(payload.reason),
        predicted_return_date=date.today(),
        status="PENDING",
        tracking_status="CREATED",
    )
    session.add(manifest)
    session.commit()
    session.refresh(manifest)
    _append_event(session, manifest, "INITIATED", "CREATED", actor_type or "pharmacy", actor_name or "PHARMACY", notes="Initiated return")
    return {"id": manifest.id, "status": "initiated"}

def _consignment_dict(session: Session, c: Consignment, include_seal: bool = True) -> dict:
    members = _consignment_members(session, c.id)
    supplier = session.get(Supplier, c.supplier_id) if c.supplier_id else None
    items = []
    stages = []
    for m in members:
        batch = session.get(Batch, m.batch_id)
        med = session.get(Medicine, batch.medicine_id) if batch else None
        stage = _current_stage(session, m.id)
        stages.append(stage)
        items.append({
            "manifest_id": m.id,
            "batch_id": batch.batch_id if batch else str(m.batch_id),
            "medicine_name": med.name if med else "",
            "quantity": batch.quantity if batch else 0,
            "stage": stage,
            "tamper_flag": bool(m.tamper_flag),
        })
    # Carton stage = least-advanced member (they normally travel together)
    stage_idx = min((_STAGES.index(s) for s in stages if s in _STAGES), default=0)
    carton_stage = _STAGES[stage_idx] if stages else "INITIATED"
    d = {
        "id": c.id,
        "consignment_no": c.consignment_no,
        "status": c.status,
        "destination": supplier.name if supplier else "",
        "created_by": c.created_by or "",
        "parent_id": c.parent_id,
        "item_count": len(items),
        "current_stage": carton_stage,
        "progress": _progress(carton_stage),
        "tampered_items": sum(1 for i in items if i["tamper_flag"]),
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "items": items,
    }
    if include_seal:
        seal, root = _carton_seal(session, c)
        d["seal_code"] = seal
        d["qr_payload"] = f"POPT-CSG|{c.id}|{seal}"
        d["merkle_root"] = root[:16]
    return d

@router.get("/consignments")
def list_consignments(request: Request, session: Session = Depends(get_session)):
    """Cartons visible to the caller: dispatcher sees own, destination sees inbound."""
    actor_type, actor_name = _actor(request)
    consignments = session.exec(select(Consignment).order_by(Consignment.created_at.desc())).all()
    out = []
    for c in consignments:
        if actor_type in ("pharmacy", "retail") and actor_name:
            ak, ck = _key(actor_name), _key(c.created_by or "")
            if not (ck.startswith(ak) or ak.startswith(ck)):
                continue
        elif actor_type in ("wholesale", "supplier"):
            sup = _supplier_from_actor(request, session)
            if not sup or c.supplier_id != sup.id:
                continue
        # manufacturer/company see all
        out.append(_consignment_dict(session, c))
    return out

@router.get("/consignments/{consignment_id}")
def consignment_detail(consignment_id: int, request: Request, session: Session = Depends(get_session)):
    c = session.get(Consignment, consignment_id)
    if not c:
        raise HTTPException(status_code=404, detail="Consignment not found")
    return _consignment_dict(session, c)

class CartonAdvanceRequest(BaseModel):
    seal: str | None = None
    location: str | None = None

@router.post("/consignments/{consignment_id}/advance")
def advance_consignment(consignment_id: int, request: Request,
                        payload: CartonAdvanceRequest | None = None,
                        session: Session = Depends(get_session)):
    """
    ONE scan accepts the whole carton. The presented seal must match the seal
    derived from the Merkle root of ALL member manifests' chain hashes — so a
    single scan cryptographically covers every item inside. All non-tampered
    members advance one stage together; the new chain state yields the next
    hand-off's carton seal.
    """
    actor_type, actor_name = _actor(request)
    c = session.get(Consignment, consignment_id)
    if not c:
        raise HTTPException(status_code=404, detail="Consignment not found")
    members = [m for m in _consignment_members(session, c.id) if not m.tamper_flag]
    if not members:
        raise HTTPException(status_code=400, detail="No advanceable items in this consignment")

    # Carton stage = least-advanced member; permission checked at that stage
    stages = [(_STAGES.index(_current_stage(session, m.id)), m) for m in members]
    min_idx = min(i for i, _ in stages)
    carton_stage = _STAGES[min_idx]
    if carton_stage == "COMPLETED":
        return {"status": "completed"}
    if not _advance_allowed(actor_type, carton_stage):
        raise HTTPException(status_code=403, detail="Not allowed to advance at this stage")

    expected_seal, _root = _carton_seal(session, c)
    presented = ((payload.seal if payload else None) or "").strip().upper().replace(" ", "").replace("-", "")
    seal_ok = presented == expected_seal.replace("-", "")
    if not seal_ok and actor_type != "company":
        raise HTTPException(
            status_code=428,
            detail="Carton seal verification failed. Scan the label on the carton; "
                   "custody of the consignment cannot advance without it."
        )
    seal_note = "Carton seal verified" if seal_ok else "COMPANY OVERRIDE — carton seal not presented"

    nxt = _STAGES[min(min_idx + 1, len(_STAGES) - 1)]
    status = "IN_TRANSIT" if ("TRANSIT" in nxt or "PICKUP" in nxt) else "RECEIVED" if "RECEIVED" in nxt else "CREATED"
    for _, m in stages:
        if nxt == "COMPLETED":
            m.status = "CONFIRMED"
            m.tracking_status = "RECEIVED"
        else:
            m.tracking_status = status
        session.add(m)
        session.commit()
        _append_event(session, m, nxt, status, actor_type, actor_name,
                      location=(payload.location if payload else None),
                      notes=f"Carton {c.consignment_no} advanced · {seal_note}")

    c.status = "CLOSED" if nxt == "COMPLETED" else "IN_TRANSIT"
    if not c.dispatched_at:
        c.dispatched_at = datetime.utcnow()
    session.add(c)
    session.commit()

    next_seal, _ = _carton_seal(session, c)
    return {
        "consignment_id": c.id,
        "consignment_no": c.consignment_no,
        "items_advanced": len(members),
        "current_stage": nxt,
        "progress": _progress(nxt),
        "seal_verified": seal_ok,
        "next_seal_code": next_seal,
        "next_qr_payload": f"POPT-CSG|{c.id}|{next_seal}",
    }

class SplitRequest(BaseModel):
    manifest_ids: list[int]
    supplier_id: int | None = None   # new destination for the split-off items

@router.post("/consignments/{consignment_id}/split")
def split_consignment(consignment_id: int, payload: SplitRequest, request: Request,
                      session: Session = Depends(get_session)):
    """
    Verifiable split: the current custodian repacks a subset of items into a
    child carton (e.g. wholesaler forwards Sun Pharma items to one C&F and
    Cipla items to another). The child records parent lineage; both cartons'
    seals re-derive from their new member sets, so the composition change is
    cryptographically visible in every subsequent hand-off.
    """
    actor_type, actor_name = _actor(request)
    if actor_type not in ("wholesale", "supplier", "company"):
        raise HTTPException(status_code=403, detail="Only current custodian tiers can split a carton")
    c = session.get(Consignment, consignment_id)
    if not c:
        raise HTTPException(status_code=404, detail="Consignment not found")
    members = {m.id: m for m in _consignment_members(session, c.id)}
    moving = [members[i] for i in payload.manifest_ids if i in members]
    if not moving:
        raise HTTPException(status_code=400, detail="No matching items in this consignment")

    child = Consignment(
        consignment_no=_consignment_no(session),
        supplier_id=payload.supplier_id or c.supplier_id,
        created_by=_norm_name(actor_name) if actor_name else c.created_by,
        status="OPEN",
        parent_id=c.id,
    )
    session.add(child)
    session.commit()
    session.refresh(child)

    for m in moving:
        m.consignment_id = child.id
        if payload.supplier_id:
            m.supplier_id = payload.supplier_id
        session.add(m)
        session.commit()
        _append_event(session, m, _current_stage(session, m.id), "REPACKED",
                      actor_type, actor_name,
                      notes=f"Split from {c.consignment_no} into {child.consignment_no}")

    parent_seal, _ = _carton_seal(session, c)
    child_seal, _ = _carton_seal(session, child)
    return {
        "parent": {"id": c.id, "consignment_no": c.consignment_no,
                   "remaining_items": len(members) - len(moving), "seal_code": parent_seal},
        "child": {"id": child.id, "consignment_no": child.consignment_no,
                  "items": len(moving), "seal_code": child_seal},
    }

@router.get("/{shipment_id}")
def shipment_detail(shipment_id: int, request: Request, session: Session = Depends(get_session)):
    m = session.get(ReturnManifest, shipment_id)
    if not m:
        raise HTTPException(status_code=404, detail="Shipment not found")
    visible = {s["id"] for s in list_shipments(request, session)}
    if shipment_id not in visible and (_actor(request)[0] != "company"):
        raise HTTPException(status_code=403, detail="Not allowed")

    batch = session.get(Batch, m.batch_id)
    med = session.get(Medicine, batch.medicine_id) if batch else None
    supplier = session.get(Supplier, m.supplier_id) if m.supplier_id else None
    mfr_obj = session.get(Manufacturer, m.manufacturer_id) if m.manufacturer_id else None
    if not mfr_obj and med and med.manufacturer_id:
        mfr_obj = session.get(Manufacturer, med.manufacturer_id)
    stage = _current_stage(session, m.id)
    qty = batch.quantity if batch else 0
    cvpc = _cvpc_credit(session, batch)
    credit = cvpc["credit_note_amount"]
    events = session.exec(
        select(ReturnTrackingEvent)
        .where(ReturnTrackingEvent.manifest_id == m.id)
        .order_by(ReturnTrackingEvent.timestamp)
    ).all()
    return {
        "id": m.id,
        "batch_id": batch.batch_id if batch else str(m.batch_id),
        "medicine_name": med.name if med else "",
        "hsn_code": med.hsn_code if med else "",
        "quantity": qty,
        "reason": m.reason,
        "current_stage": stage,
        "stage_label": stage,
        "progress": _progress(stage),
        "tamper_flag": bool(m.tamper_flag),
        "initiated_at": m.created_at.isoformat() if m.created_at else None,
        "credit_note_amount": credit,
        "credit_fraction": cvpc["credit_fraction"],
        "wholesaler_name": supplier.name if supplier else "",
        "supplier_name": supplier.name if supplier else "",
        "manufacturer_name": mfr_obj.name if mfr_obj else "",
        "ledger_tx_id": m.ledger_tx_id,
        "crypto_hash": m.crypto_hash,
        "tracking_events": [
            {
                "id": e.id,
                "stage": e.stage,
                "stage_label": e.stage,
                "status": e.status,
                "timestamp": e.timestamp.isoformat(),
                "location": e.location,
                "notes": e.notes,
                "actor_type": e.actor_type,
                "actor_name": e.actor_name,
                "hash": e.hash,
                "prev_hash": e.prev_hash,
            }
            for e in events
        ],
    }

@router.get("/{shipment_id}/seal")
def get_seal(shipment_id: int, request: Request, session: Session = Depends(get_session)):
    """
    Issue the current tamper-evident seal for a shipment.

    Called by the DISPATCHING tier at hand-off: the returned code is printed
    as a QR label and affixed to the parcel. It is derived from the latest
    custody-chain hash, so it is unique per hand-off and cannot be predicted
    without the chain state.
    """
    actor_type, actor_name = _actor(request)
    m = session.get(ReturnManifest, shipment_id)
    if not m:
        raise HTTPException(status_code=404, detail="Shipment not found")
    visible = {s["id"] for s in list_shipments(request, session)}
    if shipment_id not in visible and actor_type != "company":
        raise HTTPException(status_code=403, detail="Not allowed")

    current = _current_stage(session, m.id)
    seal, chain_hash = _current_seal(session, m.id)
    return {
        "manifest_id": m.id,
        "current_stage": current,
        "seal_code": seal,
        "qr_payload": f"POPT|{m.id}|{seal}",
        "derived_from_chain_hash": (chain_hash or "GENESIS")[:16],
        "instructions": "Print this code on a tamper-evident label and affix to the parcel. "
                        "The receiving tier must scan/enter it to accept custody.",
    }

class AdvanceRequest(BaseModel):
    seal: str | None = None
    location: str | None = None

@router.post("/{shipment_id}/advance")
def advance_stage(shipment_id: int, request: Request,
                  payload: AdvanceRequest | None = None,
                  session: Session = Depends(get_session)):
    """
    Scan-to-advance: custody moves to the next stage only when the caller
    presents the physical seal code affixed by the previous tier. The seal
    is recomputed from the chain, never stored — a valid presentation
    simultaneously proves (a) possession of the physical parcel and
    (b) integrity of the digital record it was derived from.
    Company role may override (audited in the event notes).
    """
    actor_type, actor_name = _actor(request)
    m = session.get(ReturnManifest, shipment_id)
    if not m:
        raise HTTPException(status_code=404, detail="Shipment not found")
    current = _current_stage(session, m.id)
    if current == "COMPLETED":
        return {"status": "completed"}
    if not _advance_allowed(actor_type, current):
        raise HTTPException(status_code=403, detail="Not allowed to advance at this stage")

    # ── Seal verification (physical-digital custody binding) ──
    expected_seal, _ = _current_seal(session, m.id)
    presented = (payload.seal if payload else None) or ""
    presented = presented.strip().upper().replace(" ", "")
    normalized_expected = expected_seal.replace("-", "")
    seal_ok = presented.replace("-", "") == normalized_expected
    if not seal_ok and actor_type != "company":
        raise HTTPException(
            status_code=428,
            detail="Seal verification failed. Scan the tamper-evident label on the parcel; "
                   "custody cannot advance without a valid seal."
        )
    seal_note = "Seal verified" if seal_ok else "COMPANY OVERRIDE — seal not presented"

    idx = _STAGES.index(current) if current in _STAGES else 0
    nxt = _STAGES[min(idx + 1, len(_STAGES) - 1)]
    status = "IN_TRANSIT" if ("TRANSIT" in nxt or "PICKUP" in nxt) else "RECEIVED" if "RECEIVED" in nxt else "CREATED"
    if nxt == "COMPLETED":
        m.status = "CONFIRMED"
        m.tracking_status = "RECEIVED"
    else:
        m.tracking_status = status
    session.add(m)
    session.commit()
    _append_event(session, m, nxt, status, actor_type, actor_name,
                  location=(payload.location if payload else None),
                  notes=f"Advanced stage · {seal_note}")

    # New chain state → new seal for the NEXT hand-off
    next_seal, _ = _current_seal(session, m.id)
    return {
        "id": m.id,
        "current_stage": nxt,
        "progress": _progress(nxt),
        "seal_verified": seal_ok,
        "next_seal_code": next_seal,
        "next_qr_payload": f"POPT|{m.id}|{next_seal}",
    }
