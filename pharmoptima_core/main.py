import os
import re
import sys
from contextlib import asynccontextmanager
from datetime import datetime, date, timedelta

from fastapi import FastAPI, Depends, UploadFile, File, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded
from loguru import logger
from pydantic import BaseModel
from sqlmodel import Session, select, or_
from sqlalchemy import text as sa_text

from models.schema import create_db_and_tables, Medicine, Batch, ReturnManifest, InventoryLock, SaleItem, Sale
from tax.gst_rates import get_gst_rate, get_gst_breakup
from hsn_lookup import map_hsn
from engine.drop import DropEngine
from engine.acoustic import VernacularAcousticEngine
from database import get_session
from middleware.logging_middleware import RequestLoggingMiddleware
from routers.billing import router as billing_router, process_native_sales_entry, NativeSaleRequest, process_native_purchase_entry, NativePurchaseRequest
from routers.returns import router as returns_router
from routers.adil import router as adil_router
from routers.federated import router as federated_router
from routers.suppliers import router as suppliers_router
from routers.manufacturers import router as manufacturers_router
from routers.admin import router as admin_router
from routers.auth import router as auth_router

# ── Logging ────────────────────────────────────────────────────────────────────
logger.remove()
logger.add(sys.stderr, format="<green>{time:HH:mm:ss}</green> | <level>{level}</level> | <cyan>{extra[request_id]}</cyan> {message}", level="INFO", colorize=True, catch=True)
logger.configure(extra={"request_id": "-", "actor": "-", "role": "-"})

# ── Rate limiter ───────────────────────────────────────────────────────────────
limiter = Limiter(key_func=get_remote_address, default_limits=["200/minute"])

# ── CORS origins ───────────────────────────────────────────────────────────────
_ALLOWED_ORIGINS = [o.strip() for o in os.getenv(
    "PHARMOPTIMA_CORS_ORIGINS",
    "http://localhost:5173,http://localhost:3000,http://127.0.0.1:5173"
).split(",") if o.strip()]

@asynccontextmanager
async def lifespan(app: FastAPI):
    create_db_and_tables()
    from platform_db import create_platform_tables
    create_platform_tables()
    logger.info("PharmOptima ERP started — database initialised")
    yield
    logger.info("PharmOptima ERP shutting down")

app = FastAPI(
    title="PharmOptima Core ERP",
    version="1.0.0",
    description="Enterprise Pharmacy ERP — Zero-Waste, AI-powered reverse logistics",
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

# ── Middleware (order matters: outer → inner) ──────────────────────────────────
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(RequestLoggingMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-ACTOR-NAME", "X-ACTOR-TYPE", "X-ADMIN-KEY", "X-Request-ID"],
)

# ── Global exception handlers ──────────────────────────────────────────────────
@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={"error": "Validation error", "detail": exc.errors(), "path": str(request.url.path)},
    )

@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": exc.detail, "status_code": exc.status_code, "path": str(request.url.path)},
    )

@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception(f"Unhandled error on {request.url.path}: {exc}")
    return JSONResponse(
        status_code=500,
        content={"error": "Internal server error", "path": str(request.url.path)},
    )

# ── Routers ────────────────────────────────────────────────────────────────────
app.include_router(billing_router, prefix="/api/billing")
app.include_router(returns_router, prefix="/api/returns")
app.include_router(adil_router, prefix="/api/adil")
app.include_router(federated_router, prefix="/api/fl")
app.include_router(suppliers_router, prefix="/api/suppliers")
app.include_router(manufacturers_router, prefix="/api/manufacturers")
app.include_router(admin_router, prefix="/api/admin")
app.include_router(auth_router, prefix="/api/auth")

# ── Health / Readiness ─────────────────────────────────────────────────────────
@app.get("/health", tags=["ops"])
def health_check():
    """Liveness probe — returns 200 if the process is alive."""
    return {"status": "ok", "service": "pharmoptima-core", "timestamp": datetime.utcnow().isoformat()}

@app.get("/readiness", tags=["ops"])
def readiness_check(session: Session = Depends(get_session)):
    """Readiness probe — also verifies DB connectivity."""
    try:
        session.exec(select(Medicine).limit(1)).first()
        return {"status": "ready", "db": "ok", "timestamp": datetime.utcnow().isoformat()}
    except Exception as exc:
        logger.error(f"Readiness check failed: {exc}")
        return JSONResponse(status_code=503, content={"status": "not_ready", "db": "error"})



class MedicineCreate(BaseModel):
    name: str
    brand: str
    category: str = "Tablet"
    schedule: str = "H"
    composition: str = ""
    hsn_code: str = ""

@app.post("/api/medicines")
def create_medicine(data: MedicineCreate, session: Session = Depends(get_session)):
    """Create a brand new medicine record (called from the Purchase Entry modal)."""
    normalized = "".join(ch.lower() if ch.isalnum() else " " for ch in data.name)
    normalized = " ".join(normalized.split())
    hsn_code = data.hsn_code or map_hsn(data.name)
    primary, secondary = VernacularAcousticEngine(session)._double_metaphone(data.name)
    med = Medicine(
        name=data.name,
        brand=data.brand,
        category=data.category,
        schedule=data.schedule,
        composition=data.composition or None,
        hsn_code=hsn_code or None,
        normalized_name=normalized,
        phonetic_primary=primary or None,
        phonetic_secondary=secondary or None,
    )
    session.add(med)
    session.commit()
    session.refresh(med)
    return {
        "id": med.id,
        "name": med.name,
        "brand": med.brand,
        "category": med.category,
        "composition": med.composition,
        "hsn_code": med.hsn_code,
    }

@app.patch("/api/medicines/{medicine_id}/hsn")
def update_medicine_hsn(medicine_id: int, hsn_code: str, session: Session = Depends(get_session)):
    med = session.exec(select(Medicine).where(Medicine.id == medicine_id)).first()
    if not med:
        raise HTTPException(status_code=404, detail="Medicine not found")
    med.hsn_code = hsn_code
    session.add(med)
    session.commit()
    return {"status": "updated", "medicine_id": med.id, "hsn_code": med.hsn_code}

@app.post("/api/medicines/hsn/backfill")
def backfill_hsn(session: Session = Depends(get_session)):
    meds = session.exec(select(Medicine)).all()
    updated = 0
    for med in meds:
        if not med.hsn_code:
            mapped = map_hsn(med.name) or map_hsn(med.composition or "")
            if mapped:
                med.hsn_code = mapped
                session.add(med)
                updated += 1
    session.commit()
    return {"updated": updated}

@app.get("/api/dashboard/status")

def get_dashboard_status():
    return {
        "xgboost_precision": 94.2,
        "federated_learning": "Ready",
        "sync_status": "Synchronised"
    }

@app.get("/api/alerts")
def get_drop_alerts(session: Session = Depends(get_session)):
    engine = DropEngine(session)
    # Get batches flagged for return (read-only; don't auto-create manifests on GET)
    flagged = engine.analyze_inventory(create_manifests=False)
    alerts = []
    for item in flagged:
        batch_id = item["batch_id"]
        reason = item["reason"]
        
        # fetch batch details
        batch = session.exec(select(Batch).where(Batch.batch_id == batch_id)).first()
        if batch and batch.medicine:
            alerts.append({
                "id": batch_id,
                "med": batch.medicine.name,
                "stock": batch.quantity,
                "eta": f"{item['predicted_sell_days']} days (Pred)",
                "window": f"{max(0, item['return_deadline_days'])} days",
                "urgency": "Critical" if "Expiry" in reason or item['return_deadline_days'] < 30 else "Warning"
            })
    return alerts

@app.get("/api/search")
def search_medicine(query: str, session: Session = Depends(get_session)):
    acoustic_engine = VernacularAcousticEngine(session)
    results = acoustic_engine.search_medicine(query)
    return results

@app.get("/api/search/predict")
def predict_medicine(query: str, session: Session = Depends(get_session)):
    """Fast autocomplete predictive search parsing both Name and Salt Composition.
    Returns rich objects with id, composition, hsn_code, mrp, p_rate, cgst, sgst.
    """
    if len(query) < 2:
        return []

    q_norm = "".join(ch.lower() if ch.isalnum() else " " for ch in query)
    q_norm = " ".join(q_norm.split())

    # 1st pass: FTS5 prefix search over name + composition — index lookup,
    # not a 254k-row LIKE scan; ranked by bm25 relevance
    medicines = []
    fts_tokens = re.findall(r"[A-Za-z0-9]+", query)
    if fts_tokens:
        fts_q = " ".join(f'"{t}"*' for t in fts_tokens)
        try:
            rows = session.exec(sa_text(
                "SELECT rowid FROM medicine_fts WHERE medicine_fts MATCH :q "
                "ORDER BY rank LIMIT 15").bindparams(q=fts_q)).all()
            ids = [r[0] for r in rows]
            if ids:
                by_id = {m.id: m for m in session.exec(
                    select(Medicine).where(Medicine.id.in_(ids))).all()}
                medicines = [by_id[i] for i in ids if i in by_id]
        except Exception:
            medicines = []          # FTS table missing → fall through to LIKE

    if not medicines:
        statement = select(Medicine).where(
            or_(
                Medicine.normalized_name.like(f"%{q_norm}%"),
                Medicine.name.like(f"%{query}%"),
                Medicine.composition.like(f"%{query}%")
            )
        ).limit(15)
        medicines = session.exec(statement).all()

    # Phonetic/Acoustic fallback for mispronunciations (e.g. "Dollo" -> "Dolo", "Flunarin" -> "Flunarizine")
    if not medicines:
        acoustic_engine = VernacularAcousticEngine(session)
        acoustic_results = acoustic_engine.search_medicine(query)
        if acoustic_results:
            rich_results = []
            for ar in acoustic_results[:10]:
                med = session.get(Medicine, ar["id"])
                if not med:
                    continue
                batch = session.exec(
                    select(Batch)
                    .where(Batch.medicine_id == med.id)
                    .where(Batch.quantity > 0)
                    .order_by(Batch.expiry_date)
                ).first()
                if not batch:
                    batch = session.exec(
                        select(Batch).where(Batch.medicine_id == med.id).order_by(Batch.expiry_date)
                    ).first()
                gst = batch.gst_percentage if (batch and batch.gst_percentage) else get_gst_rate(med.hsn_code)
                gst_breakup = get_gst_breakup(med.hsn_code, 100.0, is_interstate=False, override_rate=gst)
                locked_qty = 0.0
                if batch:
                    locks = session.exec(
                        select(InventoryLock.locked_qty).where(
                            (InventoryLock.batch_id == batch.id) & (InventoryLock.status == "LOCKED")
                        )
                    ).all()
                    locked_qty = sum(float(q) for q in locks) if locks else 0.0
                rich_results.append({
                    "id": med.id, "name": med.name, "brand": med.brand,
                    "composition": med.composition or "", "hsn_code": med.hsn_code or "",
                    "mrp": batch.mrp if (batch and batch.mrp) else 0.0,
                    "p_rate": batch.p_rate if (batch and batch.p_rate) else 0.0,
                    "gst_percentage": gst,
                    "cgst": round(gst_breakup["cgst"], 2), "sgst": round(gst_breakup["sgst"], 2),
                    "igst": round(gst_breakup["igst"], 2), "is_exempt": gst_breakup["is_exempt"],
                    "stock": max(0, (batch.quantity if batch else 0) - locked_qty),
                    "batch_id": batch.batch_id if batch else "",
                    "expiry": str(batch.expiry_date) if batch else "",
                    "match_type": ar.get("match_type", "phonetic"),
                })
            return rich_results
        return []

    results = []
    for med in medicines:
        batch = session.exec(
            select(Batch)
            .where(Batch.medicine_id == med.id)
            .where(Batch.quantity > 0)
            .order_by(Batch.expiry_date)
        ).first()

        if not batch:
            batch = session.exec(
                select(Batch).where(Batch.medicine_id == med.id).order_by(Batch.expiry_date)
            ).first()

        gst = (batch.gst_percentage if (batch and batch.gst_percentage)
               else (med.gst_pct or get_gst_rate(med.hsn_code)))
        gst_breakup = get_gst_breakup(med.hsn_code, 100.0, is_interstate=False, override_rate=gst)
        cgst = round(gst_breakup["cgst"], 2)
        sgst = round(gst_breakup["sgst"], 2)
        igst = round(gst_breakup["igst"], 2)
        is_exempt = gst_breakup["is_exempt"]

        locked_qty = 0.0
        if batch:
            locks = session.exec(
                select(InventoryLock.locked_qty).where(
                    (InventoryLock.batch_id == batch.id) & (InventoryLock.status == "LOCKED")
                )
            ).all()
            locked_qty = sum(float(q) for q in locks) if locks else 0.0

        results.append({
            "id": med.id,
            "name": med.name,
            "brand": med.brand,
            "composition": med.composition or "",
            "hsn_code": med.hsn_code or "",
            "pack_size": med.pack_size or "",
            "mrp": batch.mrp if (batch and batch.mrp) else (med.mrp or 0.0),
            "p_rate": batch.p_rate if (batch and batch.p_rate) else 0.0,
            "gst_percentage": gst,
            "cgst": cgst,
            "sgst": sgst,
            "igst": igst,
            "is_exempt": is_exempt,
            "stock": max(0, (batch.quantity if batch else 0) - locked_qty),
            "batch_id": batch.batch_id if batch else "",
            "expiry": str(batch.expiry_date) if batch else "",
        })
    
    return results

@app.get("/api/medicines/{medicine_id}/batches")
def get_medicine_batches(medicine_id: int, session: Session = Depends(get_session)):
    """Returns all batches for a medicine sorted by expiry date (FEFO — First Expiry, First Out)."""
    batches = session.exec(
        select(Batch).where(Batch.medicine_id == medicine_id)
    ).all()
    
    # Sort: in-stock batches first, then by expiry date ascending (FEFO)
    def sort_key(b):
        return (0 if b.quantity > 0 else 1, b.expiry_date)
    
    batches_sorted = sorted(batches, key=sort_key)
    
    return [
        {
            "id": b.id,
            "batch_id": b.batch_id,
            "expiry_date": str(b.expiry_date),
            "quantity": max(
                0,
                b.quantity - sum(
                    float(q) for q in session.exec(
                        select(InventoryLock.locked_qty).where(
                            (InventoryLock.batch_id == b.id) & (InventoryLock.status == "LOCKED")
                        )
                    ).all()
                )
            ),
            "mrp": float(b.mrp) if b.mrp else 0.0,
            "p_rate": float(b.p_rate) if b.p_rate else 0.0,
            "gst_percentage": float(b.gst_percentage) if b.gst_percentage else get_gst_rate(b.medicine.hsn_code if b.medicine else ""),
        }
        for b in batches_sorted
    ]

@app.get("/api/ledger")

def get_ledger(session: Session = Depends(get_session)):
    manifests = session.exec(select(ReturnManifest).where(ReturnManifest.crypto_hash != None)).all()
    blocks = []
    for m in manifests:
        blocks.append({
            "hash": m.crypto_hash[:16] + "..." + m.crypto_hash[-4:],
            "batch": m.batch_id,
            "time": "Recent",
            "status": "Immutable"
        })
    return blocks

@app.get("/api/inventory/velocity")
def get_inventory_velocity(session: Session = Depends(get_session)):
    from datetime import date, datetime, timedelta
    from engine.drop import DropEngine

    engine = DropEngine(session)
    batches = session.exec(select(Batch).where(Batch.quantity > 0)).all()

    # Sales velocity by batch in last 30 days
    cutoff = datetime.utcnow() - timedelta(days=30)
    sales = session.exec(select(SaleItem.batch_id, SaleItem.quantity).join(Sale).where(Sale.sale_date >= cutoff)).all()
    sold_by_batch = {}
    for batch_id, qty in sales:
        sold_by_batch[batch_id] = sold_by_batch.get(batch_id, 0) + float(qty)

    inventory = []
    for batch in batches:
        days_since_purchase = (date.today() - batch.purchase_date).days
        sold_30 = sold_by_batch.get(batch.id, 0.0)
        avg_daily = sold_30 / 30.0 if sold_30 > 0 else 0.0
        pred_days = int(batch.quantity / avg_daily) if avg_daily > 0 else engine.predict_time_to_sell(days_since_purchase, batch.quantity)

        if pred_days < 30:
            category = "Fast Moving"
        elif pred_days < 90:
            category = "Normal"
        else:
            category = "Slow Moving"

        if batch.medicine:
            inventory.append({
                "id": batch.batch_id,
                "medicine_id": batch.medicine_id,
                "name": batch.medicine.name,
                "stock": batch.quantity,
                "mrp": batch.mrp,
                "pur_rate": batch.p_rate,
                "expiry": batch.expiry_date.strftime("%m/%Y"),
                "velocity": category,
                "hsn_code": batch.medicine.hsn_code,
                "gst": batch.gst_percentage if batch.gst_percentage else get_gst_rate(batch.medicine.hsn_code if batch.medicine else ""),
                "avg_daily_sales": round(avg_daily, 3),
                "pred_sell_days": pred_days
            })

    return inventory

@app.get("/api/reorder/suggestions")
def get_reorder_suggestions(session: Session = Depends(get_session), lead_time_days: int = 14, safety_days: int = 7):
    from datetime import datetime, timedelta

    cutoff = datetime.utcnow() - timedelta(days=30)
    sales = session.exec(select(SaleItem.batch_id, SaleItem.quantity).join(Sale).where(Sale.sale_date >= cutoff)).all()
    sold_by_batch = {}
    for batch_id, qty in sales:
        sold_by_batch[batch_id] = sold_by_batch.get(batch_id, 0) + float(qty)

    batches = session.exec(select(Batch).where(Batch.quantity > 0)).all()
    suggestions = []
    for batch in batches:
        sold_30 = sold_by_batch.get(batch.id, 0.0)
        avg_daily = sold_30 / 30.0 if sold_30 > 0 else 0.0
        if avg_daily <= 0:
            continue
        target_stock = avg_daily * (lead_time_days + safety_days)
        if batch.quantity < target_stock:
            suggestions.append({
                "batch_id": batch.batch_id,
                "medicine": batch.medicine.name if batch.medicine else "",
                "current_stock": batch.quantity,
                "avg_daily_sales": round(avg_daily, 3),
                "suggested_reorder_qty": max(0, int(round(target_stock - batch.quantity)))
            })

    return suggestions

from ocr.ingest import extract_text, parse_invoice_text, enrich_with_catalog
import httpx
from dotenv import load_dotenv
import json

load_dotenv()
class OCRResponse(BaseModel):
    batch_no: str
    expiry: str
    quantity: int
    free_qty: int = 0          # scheme quantity ("10+2" → qty 10, free 2)
    medicine_name: str
    confidence: float
    mrp: float = 0.0
    # Catalogue enrichment (None when no confident match)
    medicine_id: int | None = None
    matched_name: str | None = None
    composition: str | None = None
    hsn_code: str | None = None
    match_score: float = 0.0

@app.post("/api/ocr/ingest", response_model=list[OCRResponse])
async def ingest_wholesale_bill(file: UploadFile = File(...)):
    contents = await file.read()
    text = extract_text(contents, file.filename or "")
    parsed = parse_invoice_text(text)
    if not parsed:
        return []
    enriched = enrich_with_catalog(parsed)
    return [OCRResponse(**item) for item in enriched]

@app.post("/api/voice/transcribe")
async def transcribe_voice(file: UploadFile = File(...), language_code: str = "unknown", model: str = "saarika:v2.5"):
    import os
    api_key = os.getenv("SARVAM_API_KEY")
    if not api_key:
        raise HTTPException(status_code=400, detail="SARVAM_API_KEY not configured")

    url = "https://api.sarvam.ai/speech-to-text"
    headers = {"api-subscription-key": api_key}
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            files = {"file": (file.filename or "audio.wav", await file.read(), file.content_type or "audio/wav")}
            data = {"language_code": language_code, "model": model}
            resp = await client.post(url, headers=headers, files=files, data=data)
            if resp.status_code != 200:
                raise HTTPException(status_code=resp.status_code, detail=resp.text)
            payload = resp.json()
            return {"transcript": payload.get("transcript", ""), "language_code": payload.get("language_code")}
    except httpx.ConnectError as e:
        # Network/DNS failure — Sarvam API is unreachable
        raise HTTPException(
            status_code=503,
            detail=f"Sarvam API unreachable (network error). Please check internet connection. Error: {str(e)[:100]}"
        )
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="Sarvam API timed out. Please try again.")

class VoiceInterpretRequest(BaseModel):
    transcript: str

class VoiceLineItem(BaseModel):
    name: str
    qty: float = 1
    unit: str = "strips"  # strips|tabs
    mrp: float | None = None
    discount: float | None = None

@app.post("/api/voice/interpret", response_model=list[VoiceLineItem])
async def interpret_voice(req: VoiceInterpretRequest):
    """
    Uses local Ollama (llama3.1:8b) to convert the STT transcript into structured bill line items.
    This endpoint does not touch the DB; UI will resolve medicines via search and insert rows.
    """
    transcript = (req.transcript or "").strip()
    if len(transcript) < 2:
        return []

    base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
    model = os.getenv("OLLAMA_MODEL", "llama3.1:8b")

    system = (
        "You are a pharmacy POS assistant for India. "
        "Extract bill line items from a transcript. "
        "Return ONLY valid JSON (no markdown)."
    )
    user = (
        "Transcript:\n"
        f"{transcript}\n\n"
        "Output JSON array. Each item schema:\n"
        "{"
        "\"name\": string medicine name query, "
        "\"qty\": number, "
        "\"unit\": \"strips\"|\"tabs\", "
        "\"mrp\": number|null, "
        "\"discount\": number|null (DISCOUNT PERCENT, e.g. 5 means 5%)"
        "}\n"
        "Rules:\n"
        "- If unit is missing, use strips.\n"
        "- If qty is missing, use 1.\n"
        "- Medicine name should exclude qty/mrp/discount words.\n"
        "- Support multiple medicines in one transcript.\n"
        "- Always return an array even for one item.\n"
    )

    def _word_to_num(s: str) -> float | None:
        if not s:
            return None
        m = {
            "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
            "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
            "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
            "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
        }
        s = s.strip().lower()
        if s in m:
            return float(m[s])
        return None

    try:
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(
                f"{base_url}/api/chat",
                json={
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system},
                        {"role": "user", "content": user},
                    ],
                    "stream": False,
                    "format": "json",
                },
            )
        if resp.status_code != 200:
            raise HTTPException(status_code=502, detail=f"Ollama error: {resp.text}")
        payload = resp.json()
        content = (
            payload.get("message", {}).get("content")
            or payload.get("response")
            or ""
        )
        # Some Ollama versions wrap JSON in text; try best-effort extraction.
        content = content.strip()
        if not content:
            return []
        try:
            data = json.loads(content)
        except Exception:
            start = content.find("[")
            end = content.rfind("]")
            if start >= 0 and end > start:
                data = json.loads(content[start : end + 1])
            else:
                return []

        if not isinstance(data, list):
            if isinstance(data, dict):
                data = [data]
            else:
                return []
        items: list[VoiceLineItem] = []
        import re
        disc_pct = None
        mdp = re.search(r"discount[^0-9]*([0-9]+(\.[0-9]+)?)\s*%", transcript.lower())
        if mdp:
            try:
                disc_pct = float(mdp.group(1))
            except Exception:
                disc_pct = None

        for raw in data:
            if not isinstance(raw, dict):
                continue
            name = str(raw.get("name", "") or raw.get("medicine", "") or raw.get("medicine_name", "")).strip()
            if not name:
                continue
            unit = str(raw.get("unit", "")).lower().strip()
            qty_raw = raw.get("qty", 1)
            qty = 1.0
            if isinstance(qty_raw, (int, float)):
                qty = float(qty_raw)
            elif isinstance(qty_raw, str):
                txt = qty_raw.strip()
                # e.g. "Five Strips", "5 strips", "2 tabs"
                import re
                md = re.search(r"(\d+(\.\d+)?)", txt)
                if md:
                    qty = float(md.group(1))
                else:
                    # try first word number
                    first = txt.split()[0] if txt.split() else ""
                    wn = _word_to_num(first)
                    if wn is not None:
                        qty = wn
                if not unit:
                    ltxt = txt.lower()
                    if "tab" in ltxt:
                        unit = "tabs"
                    elif "strip" in ltxt or "stri" in ltxt:
                        unit = "strips"

            if unit not in ("strips", "tabs"):
                # Infer from transcript if missing/invalid
                ltr = transcript.lower()
                unit = "tabs" if "tab" in ltr else "strips"
            mrp = raw.get("mrp", None)
            disc = raw.get("discount", None)
            try:
                mrp_val = float(mrp) if mrp is not None and mrp != "" else None
            except Exception:
                mrp_val = None
            try:
                disc_val = float(disc) if disc is not None and disc != "" else None
            except Exception:
                disc_val = None
            # If transcript explicitly mentions a percent discount, prefer it.
            if disc_pct is not None and disc_pct > 0:
                disc_val = disc_pct
            if qty <= 0:
                qty = 1
            items.append(VoiceLineItem(name=name, qty=qty, unit=unit, mrp=mrp_val, discount=disc_val))
        return items[:10]
    except httpx.RequestError:
        raise HTTPException(status_code=400, detail="Ollama not reachable. Start Ollama and pull the model.")
@app.post("/api/sales/create")
def create_sale_bridge(payload: NativeSaleRequest, session: Session = Depends(get_session)):
    return process_native_sales_entry(payload, session)

@app.post("/api/purchase/invoice")
def create_purchase_bridge(payload: NativePurchaseRequest, session: Session = Depends(get_session)):
    return process_native_purchase_entry(payload, session)
