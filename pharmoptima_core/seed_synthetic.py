from datetime import date, timedelta, datetime, time
import random

from sqlmodel import Session, select, delete

from models.schema import create_db_and_tables, engine, Medicine, Batch, Sale, SaleItem, Supplier, PurchaseInvoice, PurchaseItem, ReturnManifest
from tax.gst_rates import get_gst_rate


def _rand_expiry(months_ahead_min=6, months_ahead_max=24):
    months = random.randint(months_ahead_min, months_ahead_max)
    return date.today() + timedelta(days=30 * months)


def reset_inventory(session: Session):
    # Delete in FK-safe order
    session.exec(delete(SaleItem))
    session.exec(delete(Sale))
    session.exec(delete(PurchaseItem))
    session.exec(delete(PurchaseInvoice))
    session.exec(delete(ReturnManifest))
    session.exec(delete(Batch))
    session.exec(delete(Supplier))
    session.commit()


def _ensure_supplier(session: Session, name: str) -> Supplier:
    normalized = " ".join((name or "").upper().split())
    supplier = session.exec(select(Supplier).where(Supplier.name == normalized)).first()
    if not supplier:
        supplier = Supplier(name=normalized)
        session.add(supplier)
        session.commit()
        session.refresh(supplier)
    return supplier


def seed_confusion_matrix_dataset(
    session: Session,
    *,
    tp: int = 162,
    fp: int = 10,
    fn: int = 8,
    tn: int = 40,
    lookback_days: int = 180,
):
    """
    Seeds a controlled dataset that produces a non-trivial confusion matrix for
    /api/returns/confusion-matrix.

    Precision ~= TP / (TP+FP). Defaults: 162/(162+10)=94.19% ~ 94.2%.

    Predicted positive: ReturnManifest exists for batch
    Actual positive: remaining_at_deadline > 0
    """
    # Ensure a supplier and some medicines exist
    supplier = _ensure_supplier(session, "KUMAR MEDICAL CENTRE")

    meds = session.exec(select(Medicine)).all()
    if not meds:
        common = [
            ("Paracetamol 650mg Tablet", "Micro Labs", "Tablet", "H", "Paracetamol 650mg"),
            ("Pantoprazole 40mg Tablet", "Sun Pharma", "Tablet", "H", "Pantoprazole 40mg"),
            ("Cetirizine 10mg Tablet", "Cipla", "Tablet", "H", "Cetirizine 10mg"),
            ("Amlodipine 5mg Tablet", "Cipla", "Tablet", "H", "Amlodipine 5mg"),
            ("Telmisartan 40mg Tablet", "Mankind", "Tablet", "H", "Telmisartan 40mg"),
            ("Metformin 500mg Tablet", "USV", "Tablet", "H", "Metformin 500mg"),
        ]
        for name, brand, category, schedule, composition in common:
            session.add(
                Medicine(
                    name=name,
                    brand=brand,
                    category=category,
                    schedule=schedule,
                    composition=composition,
                    hsn_code="3004",
                    normalized_name=" ".join("".join(ch.lower() if ch.isalnum() else " " for ch in name).split()),
                )
            )
        session.commit()
        meds = session.exec(select(Medicine)).all()

    today = date.today()
    start = today - timedelta(days=max(1, int(lookback_days)))

    def mk_deadline(i: int) -> date:
        # Distribute deadlines within lookback window (all <= today)
        offset = 1 + (i % max(2, (lookback_days - 1)))
        d = today - timedelta(days=offset)
        if d < start:
            d = start
        return d

    def create_case(i: int, *, predicted: bool, actual_positive: bool):
        med = random.choice(meds)
        initial_qty = random.randint(20, 80)
        # If actual negative, sell all by deadline; else leave some remaining at deadline.
        remaining = random.randint(1, max(1, initial_qty // 3)) if actual_positive else 0
        sold_by_deadline = initial_qty - remaining

        deadline = mk_deadline(i)
        purchase_date = deadline - timedelta(days=random.randint(30, 120))
        expiry = deadline + timedelta(days=random.randint(120, 360))

        mrp = random.choice([18.0, 24.0, 35.5, 52.0, 68.0, 110.0])
        prate = round(mrp * random.uniform(0.6, 0.85), 2)
        gst = get_gst_rate(med.hsn_code)

        # Create invoice + batch + purchase item (so received_qty is known)
        invoice = PurchaseInvoice(
            supplier_id=supplier.id,
            bill_no=f"CMX-{today.strftime('%Y%m%d')}-{i}",
            bill_date=purchase_date,
            total_amount=0.0,
        )
        session.add(invoice)
        session.flush()

        batch = Batch(
            batch_id=f"CMX-{med.id:03d}-{i:04d}",
            medicine_id=med.id,
            expiry_date=expiry,
            quantity=max(0, initial_qty - sold_by_deadline),  # remaining after deadline sales
            purchase_date=purchase_date,
            mrp=mrp,
            p_rate=prate,
            gst_percentage=gst,
            vendor_return_days=90,
            return_deadline_date=deadline,
        )
        session.add(batch)
        session.flush()

        session.add(
            PurchaseItem(
                invoice_id=invoice.id,
                batch_id=batch.id,
                quantity=initial_qty,
                p_rate=prate,
                mrp=mrp,
            )
        )
        invoice.total_amount = prate * initial_qty
        session.add(invoice)
        session.commit()

        # Create sales before deadline
        if sold_by_deadline > 0:
            sale_dt = datetime.combine(deadline, time(12, 0)) - timedelta(days=random.randint(0, 10))
            sale = Sale(
                bill_no=f"CMX-SI{i:05d}",
                patient_name="WALK-IN",
                doctor_name="SELF",
                sale_date=sale_dt,
            )
            session.add(sale)
            session.flush()
            session.add(
                SaleItem(
                    sale_id=sale.id,
                    batch_id=batch.id,
                    quantity=float(sold_by_deadline),
                    rate=float(mrp),
                    discount=float(random.choice([0, 2, 5])),
                )
            )
            session.commit()

        # Predicted positives get a manifest (DROP flagged)
        if predicted:
            manifest = ReturnManifest(
                batch_id=batch.id,
                supplier_id=supplier.id,
                created_by="SENTHIL MEDICAL STORES",
                reason="SYNTHETIC_VALIDATION",
                predicted_return_date=deadline,
                status="PENDING",
                tracking_status="CREATED",
            )
            session.add(manifest)
            session.commit()

    total = tp + fp + fn + tn
    for i in range(tp):
        create_case(i, predicted=True, actual_positive=True)
    for i in range(fp):
        create_case(tp + i, predicted=True, actual_positive=False)
    for i in range(fn):
        create_case(tp + fp + i, predicted=False, actual_positive=True)
    for i in range(tn):
        create_case(tp + fp + fn + i, predicted=False, actual_positive=False)

    return {"total": total, "tp": tp, "fp": fp, "fn": fn, "tn": tn}


def seed_synthetic(rows: int = 15, invoices: int = 3, sales: int = 5, reset: bool = False):
    create_db_and_tables()
    random.seed(42)

    with Session(engine) as session:
        if reset:
            reset_inventory(session)
        # Medicines
        meds = session.exec(select(Medicine)).all()
        if not meds:
            # Common high-volume medicines in India (synthetic demo)
            common = [
                ("Paracetamol 650mg Tablet", "Micro Labs", "Tablet", "H", "Paracetamol 650mg"),
                ("Pantoprazole 40mg Tablet", "Sun Pharma", "Tablet", "H", "Pantoprazole 40mg"),
                ("Cetirizine 10mg Tablet", "Cipla", "Tablet", "H", "Cetirizine 10mg"),
                ("Amlodipine 5mg Tablet", "Cipla", "Tablet", "H", "Amlodipine 5mg"),
                ("Telmisartan 40mg Tablet", "Mankind", "Tablet", "H", "Telmisartan 40mg"),
                ("Atorvastatin 10mg Tablet", "Zydus", "Tablet", "H", "Atorvastatin 10mg"),
                ("Metformin 500mg Tablet", "USV", "Tablet", "H", "Metformin 500mg"),
                ("Azithromycin 500mg Tablet", "Cipla", "Tablet", "H", "Azithromycin 500mg"),
                ("Amoxicillin 500mg Capsule", "Alkem", "Capsule", "H", "Amoxicillin 500mg"),
                ("Dextromethorphan Cough Syrup 100ml", "Abbott", "Syrup", "H", "Dextromethorphan 10mg/5ml"),
                ("ORS Sachet 21g", "Cipla", "Powder", "OTC", "Oral Rehydration Salts"),
                ("Vitamin C 500mg Tablet", "Himalaya", "Tablet", "OTC", "Ascorbic Acid 500mg"),
            ]
            for name, brand, category, schedule, composition in common:
                med = Medicine(
                    name=name,
                    brand=brand,
                    category=category,
                    schedule=schedule,
                    composition=composition,
                    hsn_code="3004",
                    normalized_name=" ".join("".join(ch.lower() if ch.isalnum() else " " for ch in name).split()),
                )
                session.add(med)
            session.commit()
            meds = session.exec(select(Medicine)).all()

        # Define "fast movers" for more realistic velocity + reorder suggestions
        fast_keys = {
            "PARACETAMOL",
            "PANTOPRAZOLE",
            "CETIRIZINE",
            "AMLODIPINE",
            "TELMISARTAN",
            "METFORMIN",
            "ORS",
        }
        def is_fast(m: Medicine) -> bool:
            n = (m.name or "").upper()
            return any(k in n for k in fast_keys)

        # Supplier
        supplier = session.exec(select(Supplier).where(Supplier.name == "KUMAR MEDICAL CENTRE")).first()
        if not supplier:
            supplier = Supplier(name="KUMAR MEDICAL CENTRE")
            session.add(supplier)
            session.commit()
            session.refresh(supplier)

        # Purchases + Batches
        for inv_idx in range(invoices):
            invoice = PurchaseInvoice(
                supplier_id=supplier.id,
                bill_no=f"INV-{date.today().strftime('%Y%m%d')}-{inv_idx+1}",
                bill_date=date.today() - timedelta(days=inv_idx * 3),
                total_amount=0.0,
            )
            session.add(invoice)
            session.flush()

            total = 0.0
            for _ in range(rows):
                # Bias purchase mixes toward fast movers (more realistic)
                med = random.choice([m for m in meds if is_fast(m)] + meds)
                # Ensure unique batch_id per medicine by checking DB
                tries = 0
                batch_id = None
                while tries < 5:
                    candidate = f"{med.id:03d}-{inv_idx+1}-{random.randint(100,999)}"
                    exists = session.exec(
                        select(Batch)
                        .where(Batch.batch_id == candidate)
                        .where(Batch.medicine_id == med.id)
                    ).first()
                    if not exists:
                        batch_id = candidate
                        break
                    tries += 1
                if not batch_id:
                    batch_id = f"{med.id:03d}-{inv_idx+1}-{random.randint(1000,9999)}"
                qty = random.randint(20, 120) if is_fast(med) else random.randint(5, 60)
                mrp = random.choice([18.0, 24.0, 35.5, 52.0, 68.0, 110.0, 150.0, 220.0])
                prate = round(mrp * random.uniform(0.6, 0.85), 2)
                gst = get_gst_rate(med.hsn_code)
                # Some near-expiry stock to trigger return analysis
                exp = _rand_expiry(2, 10) if (not is_fast(med) and random.random() < 0.2) else _rand_expiry()
                batch = Batch(
                    batch_id=batch_id,
                    medicine_id=med.id,
                    expiry_date=exp,
                    quantity=qty,
                    purchase_date=date.today(),
                    mrp=mrp,
                    p_rate=prate,
                    gst_percentage=gst,
                    vendor_return_days=90,
                    return_deadline_date=date.today() + timedelta(days=90),
                )
                session.add(batch)
                session.flush()

                session.add(
                    PurchaseItem(
                        invoice_id=invoice.id,
                        batch_id=batch.id,
                        quantity=qty,
                        p_rate=prate,
                        mrp=mrp,
                    )
                )
                total += prate * qty

            invoice.total_amount = total
            supplier.total_spend = (supplier.total_spend or 0.0) + total
            supplier.last_purchase_at = date.today()
            session.add(invoice)
            session.add(supplier)
            session.commit()

        # Sales from existing batches (ensure reorder signals)
        batches = session.exec(select(Batch).where(Batch.quantity > 0)).all()
        # Target fast movers: sell down most stock to create reorder needs
        fast_batches = []
        for b in batches:
            med = session.get(Medicine, b.medicine_id)
            if med and is_fast(med):
                fast_batches.append(b)
        hot_batches = fast_batches[: min(12, len(fast_batches))] or batches[: min(5, len(batches))]
        for hb in hot_batches:
            if hb.quantity <= 2:
                continue
            qty = max(1, hb.quantity - random.randint(1, 5))
            sale = Sale(
                bill_no=f"SI{random.randint(1000,9999)}",
                patient_name="WALK-IN",
                doctor_name="SELF",
            )
            session.add(sale)
            session.flush()
            hb.quantity -= qty
            session.add(
                SaleItem(
                    sale_id=sale.id,
                    batch_id=hb.id,
                    quantity=float(qty),
                    rate=float(hb.mrp or 0.0),
                    discount=float(random.choice([0, 2, 5])),
                )
            )
            session.commit()

        # Additional random sales across catalogue
        for s in range(sales):
            sale = Sale(
                bill_no=f"SI{random.randint(1000,9999)}",
                patient_name="WALK-IN",
                doctor_name="SELF",
            )
            session.add(sale)
            session.flush()
            for _ in range(random.randint(2, 5)):
                # Bias sales toward fast movers
                batch = random.choice(hot_batches + batches)
                if batch.quantity <= 0:
                    continue
                qty = min(batch.quantity, random.randint(1, 3))
                batch.quantity -= qty
                session.add(
                    SaleItem(
                        sale_id=sale.id,
                        batch_id=batch.id,
                        quantity=float(qty),
                        rate=float(batch.mrp or 0.0),
                        discount=float(random.choice([0, 2, 5, 7.5])),
                    )
                )
            session.commit()


if __name__ == "__main__":
    import sys
    reset_flag = "--reset" in sys.argv
    cm_flag = "--cmatrix" in sys.argv
    if cm_flag:
        create_db_and_tables()
        with Session(engine) as session:
            if reset_flag:
                reset_inventory(session)
            random.seed(42)
            seed_confusion_matrix_dataset(session)
    else:
        seed_synthetic(reset=reset_flag)
