import os
import random
from typing import List, Optional
from datetime import date, datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select
from pydantic import BaseModel
from sqlalchemy import func

from database import get_session
from models.schema import Medicine, Batch, Sale, SaleItem, InventoryLock, Supplier, PurchaseInvoice, PurchaseItem
from tax.gst_rates import get_gst_rate, get_gst_breakup

router = APIRouter()

# ---- Request Models ----
class SaleItemInput(BaseModel):
    batch_id: str
    quantity: int

class SaleRequest(BaseModel):
    customer_name: str
    customer_phone: Optional[str] = None
    items: List[SaleItemInput]

class PurchaseItemInput(BaseModel):
    medicine_id: int
    batch_no: str
    quantity: int
    mrp: float
    p_rate: float
    gst_percentage: float
    expiry_date: date

class PurchaseRequest(BaseModel):
    vendor_name: str
    invoice_number: str
    items: List[PurchaseItemInput]

class NativeSaleItemInput(BaseModel):
    batch_id: str | int
    quantity: float
    rate: float
    discount: float = 0.0

class NativeSaleRequest(BaseModel):
    bill_no: str
    patient_name: str
    doctor_name: Optional[str] = None
    sale_date: Optional[str] = None
    items: List[NativeSaleItemInput]

class NativePurchaseItem(BaseModel):
    medicine_id: Optional[int] = 0
    medicine_name: Optional[str] = None
    batch_id: str
    expiry_date: date
    quantity: int
    free_qty: int = 0
    p_rate: float
    dis1_pct: float = 0.0
    dis2_pct: float = 0.0
    mrp: float
    gst_pct: float = 0.0
    pack: Optional[str] = None

class NativePurchaseRequest(BaseModel):
    supplier_name: str
    bill_no: str
    bill_date: Optional[str] = None
    invoice_type: Optional[str] = None
    cash_paid: float = 0.0
    items: List[NativePurchaseItem]

# ---- Helper Logic ----
def calculate_gst(hsn_code: str, amount: float, override_rate: float = None, is_interstate: bool = False):
    return get_gst_breakup(hsn_code, amount, is_interstate=is_interstate, override_rate=override_rate)

def _as_scalar(value) -> float:
    # SQLModel/SQLAlchemy can return scalars as raw values, 1-tuples, or Row objects.
    # Normalize to float to avoid "float(Row)" / "float((x,))" crashes.
    if value is None:
        return 0.0
    if isinstance(value, (list, tuple)):
        if not value:
            return 0.0
        return float(value[0] if value[0] is not None else 0.0)
    if hasattr(value, "_mapping"):  # SQLAlchemy Row
        try:
            first = next(iter(value._mapping.values()))
            return float(first if first is not None else 0.0)
        except Exception:
            return 0.0
    try:
        return float(value)
    except Exception:
        return 0.0

def _locked_qty_for_batch(session: Session, batch_db_id: int) -> float:
    stmt = (
        select(func.coalesce(func.sum(InventoryLock.locked_qty), 0.0))
        .where((InventoryLock.batch_id == batch_db_id) & (InventoryLock.status == "LOCKED"))
    )
    v = session.exec(stmt).one()
    return _as_scalar(v)

# ---- Endpoints ----

@router.post("/sales/entry")
def process_sales_entry(request: SaleRequest, session: Session = Depends(get_session)):
    """
    Intelligent Sales Entry:
    Deducts stock from Batches, calculates exact CGST/SGST based on HSN mapped fields.
    """
    bill_lines = []
    total_amount = 0.0
    total_tax = 0.0
    
    try:
        sale = Sale(
            bill_no=f"POS-{date.today().strftime('%Y%m%d')}-{random.randint(1000, 9999)}",
            patient_name=request.customer_name,
            doctor_name=None,
            sale_date=datetime.utcnow()
        )
        session.add(sale)
        session.flush()

        for item in request.items:
            batch_ref = str(item.batch_id)
            if batch_ref.isdigit():
                batch = session.get(Batch, int(batch_ref))
            else:
                batch = session.exec(select(Batch).where(Batch.batch_id == batch_ref)).first()
            if not batch:
                raise HTTPException(status_code=404, detail=f"Batch {item.batch_id} not found")
            locked_qty = _locked_qty_for_batch(session, batch.id)
            available_qty = batch.quantity - locked_qty
            if available_qty < item.quantity:
                raise HTTPException(status_code=400, detail=f"Insufficient available stock for {batch.medicine.name} ({batch.batch_id})")
                
            # Deduct stock
            batch.quantity -= item.quantity

            sale_item = SaleItem(
                sale_id=sale.id,
                batch_id=batch.id,
                quantity=float(item.quantity),
                rate=float(batch.mrp if batch.mrp else 0),
                discount=0.0
            )
            session.add(sale_item)
            
            # Calculate pricing
            mrp = batch.mrp if batch.mrp else 0
            line_total = mrp * item.quantity
            
            # Calculate GST
            hsn = batch.medicine.hsn_code if batch.medicine else ""
            gst_rate = batch.gst_percentage if (batch and batch.gst_percentage) else get_gst_rate(hsn)
            gst_details = calculate_gst(hsn, line_total, gst_rate)
            
            bill_lines.append({
                "medicine_name": batch.medicine.name,
                "batch_id": batch.batch_id,
                "hsn_code": hsn,
                "quantity": item.quantity,
                "mrp": mrp,
                "line_total": line_total,
                "gst_percent": gst_details["rate"],
                "cgst": gst_details["cgst"],
                "sgst": gst_details["sgst"],
                "igst": gst_details.get("igst", 0.0)
            })
            
            total_amount += line_total
            total_tax += gst_details["total_tax"]
            
        session.commit()
    except HTTPException:
        session.rollback()
        raise
    except Exception as e:
        session.rollback()
        raise HTTPException(status_code=500, detail=f"Sales entry failed: {e}")
    
    return {
        "status": "success",
        "customer": request.customer_name,
        "date": date.today().isoformat(),
        "lines": bill_lines,
        "subtotal": total_amount - total_tax, # Approximating it was inclusive
        "total_tax": total_tax,
        "grand_total": total_amount
    }

@router.post("/sales/create")
def process_native_sales_entry(request: NativeSaleRequest, session: Session = Depends(get_session)):
    bill_lines = []
    total_amount = 0.0
    total_tax = 0.0

    try:
        sale = Sale(
            bill_no=request.bill_no,
            patient_name=request.patient_name,
            doctor_name=request.doctor_name,
            sale_date=datetime.utcnow()
        )
        session.add(sale)
        session.flush()

        for item in request.items:
            batch_ref = str(item.batch_id)
            if batch_ref.isdigit():
                batch = session.get(Batch, int(batch_ref))
            else:
                batch = session.exec(select(Batch).where(Batch.batch_id == batch_ref)).first()
            if not batch:
                raise HTTPException(status_code=404, detail=f"Batch {item.batch_id} not found")
            locked_qty = _locked_qty_for_batch(session, batch.id)
            available_qty = batch.quantity - locked_qty
            if available_qty < item.quantity:
                raise HTTPException(status_code=400, detail=f"Insufficient available stock for {batch.medicine.name} ({batch.batch_id})")

            batch.quantity -= item.quantity

            line_total = float(item.rate) * float(item.quantity) * (1 - float(item.discount) / 100)
            hsn = batch.medicine.hsn_code if batch.medicine else ""
            gst_rate = batch.gst_percentage if (batch and batch.gst_percentage) else get_gst_rate(hsn)
            gst_details = calculate_gst(hsn, line_total, gst_rate)

            bill_lines.append({
                "medicine_name": batch.medicine.name,
                "batch_id": batch.batch_id,
                "hsn_code": hsn,
                "quantity": item.quantity,
                "mrp": item.rate,
                "line_total": line_total,
                "gst_percent": gst_details["rate"],
                "cgst": gst_details["cgst"],
                "sgst": gst_details["sgst"],
                "igst": gst_details.get("igst", 0.0)
            })

            total_amount += line_total
            total_tax += gst_details["total_tax"]

            sale_item = SaleItem(
                sale_id=sale.id,
                batch_id=batch.id,
                quantity=float(item.quantity),
                rate=float(item.rate),
                discount=float(item.discount)
            )
            session.add(sale_item)

        session.commit()
    except HTTPException:
        session.rollback()
        raise
    except Exception as e:
        session.rollback()
        raise HTTPException(status_code=500, detail=f"Sales bill save failed: {e}")

    return {
        "status": "success",
        "message": f"Bill {request.bill_no} saved successfully",
        "total": total_amount
    }

@router.post("/purchase/entry")
def process_purchase_entry(request: PurchaseRequest, session: Session = Depends(get_session)):
    """
    Comprehensive Purchase Entry:
    Logs inbound vendor inventory into the Batch tables.
    """
    new_batches = []
    try:
        for item in request.items:
            medicine = session.exec(select(Medicine).where(Medicine.id == item.medicine_id)).first()
            if not medicine:
                raise HTTPException(status_code=404, detail=f"Medicine ID {item.medicine_id} not found")
                
            gst_rate = item.gst_percentage if item.gst_percentage else get_gst_rate(medicine.hsn_code)
            existing = session.exec(
                select(Batch)
                .where(Batch.batch_id == item.batch_no)
                .where(Batch.medicine_id == item.medicine_id)
            ).first()
            if existing:
                if existing.medicine_id != item.medicine_id:
                    raise HTTPException(
                        status_code=409,
                        detail=f"Batch {item.batch_no} already exists for a different medicine (ID {existing.medicine_id})."
                    )
                existing.quantity += item.quantity
                existing.expiry_date = item.expiry_date or existing.expiry_date
                existing.mrp = item.mrp or existing.mrp
                existing.p_rate = item.p_rate or existing.p_rate
                existing.gst_percentage = gst_rate or existing.gst_percentage
                existing.purchase_date = date.today()
                session.add(existing)
            else:
                b = Batch(
                    batch_id=item.batch_no,
                    medicine_id=item.medicine_id,
                    quantity=item.quantity,
                    expiry_date=item.expiry_date,
                    purchase_date=date.today(),
                    mrp=item.mrp,
                    p_rate=item.p_rate,
                    gst_percentage=gst_rate,
                    vendor_return_days=90,
                    return_deadline_date=item.expiry_date - timedelta(days=90)
                )
                session.add(b)
                new_batches.append(b)
        session.commit()
    except HTTPException:
        session.rollback()
        raise
    except Exception as e:
        session.rollback()
        raise HTTPException(status_code=500, detail=f"Purchase entry failed: {e}")
    
    return {
        "status": "success",
        "message": f"Successfully ingested {len(new_batches)} batches from invoice {request.invoice_number}"
    }

@router.post("/purchase/invoice")
def process_native_purchase_entry(request: NativePurchaseRequest, session: Session = Depends(get_session)):
    try:
        normalized_supplier = " ".join((request.supplier_name or "").upper().split())
        supplier = session.exec(select(Supplier).where(Supplier.name == normalized_supplier)).first()
        if not supplier:
            supplier = Supplier(name=normalized_supplier)
            session.add(supplier)
            session.commit()
            session.refresh(supplier)

        invoice = PurchaseInvoice(
            supplier_id=supplier.id,
            bill_no=request.bill_no,
            bill_date=None,
            total_amount=0.0
        )
        session.add(invoice)
        session.flush()

        new_batches = []
        invoice_total = 0.0
        for item in request.items:
            # Resolve medicine: use ID if valid, else look up/create by name
            medicine = None
            if item.medicine_id and item.medicine_id > 0:
                medicine = session.exec(select(Medicine).where(Medicine.id == item.medicine_id)).first()
            
            if not medicine:
                if not item.medicine_name:
                    raise HTTPException(status_code=400, detail="Medicine ID or Name required for all items")
                # Look up by name first
                medicine = session.exec(select(Medicine).where(Medicine.name == item.medicine_name)).first()
                if not medicine:
                    # Auto-create new medicine
                    medicine = Medicine(
                        name=item.medicine_name,
                        brand="Generic/OCR",
                        category="Pharma",
                        schedule="H",
                    )
                    session.add(medicine)
                    session.commit()
                    session.refresh(medicine)
            
            resolved_medicine_id = medicine.id

            total_qty = int(item.quantity) + int(item.free_qty)
            line_total = float(item.p_rate) * float(total_qty)
            invoice_total += line_total
            gst_rate = item.gst_pct if item.gst_pct else get_gst_rate(medicine.hsn_code if medicine.hsn_code else "")
            existing = session.exec(
                select(Batch)
                .where(Batch.batch_id == item.batch_id)
                .where(Batch.medicine_id == resolved_medicine_id)
            ).first()
            if existing:
                existing.quantity += total_qty
                existing.expiry_date = item.expiry_date or existing.expiry_date
                existing.mrp = item.mrp or existing.mrp
                existing.p_rate = item.p_rate or existing.p_rate
                existing.gst_percentage = gst_rate or existing.gst_percentage
                existing.purchase_date = date.today()
                session.add(existing)
                session.flush()
                purchase_item = PurchaseItem(
                    invoice_id=invoice.id,
                    batch_id=existing.id,
                    quantity=total_qty,
                    p_rate=float(item.p_rate),
                    mrp=float(item.mrp)
                )
                session.add(purchase_item)
            else:
                b = Batch(
                    batch_id=item.batch_id,
                    medicine_id=resolved_medicine_id,
                    quantity=total_qty,
                    expiry_date=item.expiry_date,
                    purchase_date=date.today(),
                    mrp=item.mrp,
                    p_rate=item.p_rate,
                    gst_percentage=gst_rate,
                    vendor_return_days=90,
                    return_deadline_date=item.expiry_date - timedelta(days=90)
                )
                session.add(b)
                new_batches.append(b)

                session.flush()
                purchase_item = PurchaseItem(
                    invoice_id=invoice.id,
                    batch_id=b.id,
                    quantity=total_qty,
                    p_rate=float(item.p_rate),
                    mrp=float(item.mrp)
                )
                session.add(purchase_item)

        invoice.total_amount = invoice_total
        supplier.total_spend = (supplier.total_spend or 0.0) + invoice_total
        supplier.last_purchase_at = datetime.utcnow()
        session.add(invoice)
        session.add(supplier)
        session.commit()
    except HTTPException:
        session.rollback()
        raise
    except Exception as e:
        session.rollback()
        raise HTTPException(status_code=500, detail=f"Purchase invoice save failed: {e}")
    return {
        "status": "success",
        "message": f"Invoice {request.bill_no} ingested with {len(new_batches)} batches",
        "supplier_id": supplier.id,
        "invoice_total": invoice_total
    }

@router.get("/search/substitutes")
def find_salt_substitutes(medicine_id: Optional[int] = None, composition: Optional[str] = None, session: Session = Depends(get_session)):
    """
    Intelligent Salt Substitution:
    Finds alternative medicines with the EXACT same chemical composition that are currently IN STOCK.
    """
    target = None
    if medicine_id:
        target = session.exec(select(Medicine).where(Medicine.id == medicine_id)).first()
    elif composition:
        target = session.exec(select(Medicine).where(Medicine.composition == composition)).first()
    if not target or not target.composition:
        return []
        
    # Find other medicines with same composition
    subs = session.exec(select(Medicine).where(Medicine.composition == target.composition).where(Medicine.id != medicine_id)).all()
    
    available_subs = []
    for sub in subs:
        # Check if any batch has stock
        batches = session.exec(select(Batch).where(Batch.medicine_id == sub.id).where(Batch.quantity > 0)).all()
        if batches:
            total_stock = sum(b.quantity for b in batches)
            available_subs.append({
                "id": sub.id,
                "name": sub.name,
                "brand": sub.brand,
                "composition": sub.composition,
                "total_stock": total_stock,
                "mrp": batches[0].mrp if batches else 0
            })
            
    # Sort by stock descending 
    available_subs.sort(key=lambda x: x["total_stock"], reverse=True)
    return available_subs
