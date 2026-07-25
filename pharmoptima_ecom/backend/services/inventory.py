"""
Bridge to the core PharmOptima inventory DB.
Reads Medicine / Batch / InventoryLock via raw SQLite queries
so we don't depend on importing pharmoptima_core models.
"""
import sqlite3, os
from typing import List, Optional

_DB = os.getenv(
    "PHARMOPTIMA_DB_PATH",
    os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..",
                                 "pharmoptima_core", "database.db"))
)

def _conn():
    c = sqlite3.connect(_DB)
    c.row_factory = sqlite3.Row
    return c


def search_medicines(query: str, limit: int = 20) -> List[dict]:
    """Full-text search across name + composition. Returns in-stock items only."""
    q = f"%{query.strip()}%"
    with _conn() as db:
        rows = db.execute("""
            SELECT m.id, m.name, m.brand, m.category, m.schedule,
                   m.composition, m.hsn_code,
                   b.id AS batch_pk, b.batch_id, b.mrp, b.p_rate,
                   b.gst_percentage, b.expiry_date, b.quantity,
                   mfr.name AS manufacturer_name
            FROM   medicine m
            JOIN   batch b ON b.medicine_id = m.id AND b.quantity > 0
            LEFT JOIN manufacturer mfr ON mfr.id = m.manufacturer_id
            WHERE  (m.name LIKE ? OR m.composition LIKE ? OR m.normalized_name LIKE ?)
            ORDER  BY b.expiry_date ASC
            LIMIT  ?
        """, (q, q, q, limit)).fetchall()
    return [_med_dict(r) for r in rows]


def get_medicine(medicine_id: int) -> Optional[dict]:
    with _conn() as db:
        row = db.execute("""
            SELECT m.id, m.name, m.brand, m.category, m.schedule,
                   m.composition, m.hsn_code,
                   b.id AS batch_pk, b.batch_id, b.mrp, b.p_rate,
                   b.gst_percentage, b.expiry_date, b.quantity,
                   mfr.name AS manufacturer_name
            FROM   medicine m
            LEFT JOIN batch b ON b.medicine_id = m.id AND b.quantity > 0
            LEFT JOIN manufacturer mfr ON mfr.id = m.manufacturer_id
            WHERE  m.id = ?
            ORDER  BY b.expiry_date ASC
            LIMIT  1
        """, (medicine_id,)).fetchone()
    return _med_dict(row) if row else None


def get_categories() -> List[str]:
    with _conn() as db:
        rows = db.execute(
            "SELECT DISTINCT category FROM medicine ORDER BY category"
        ).fetchall()
    return [r["category"] for r in rows]


def list_by_category(category: str, limit: int = 50, offset: int = 0) -> List[dict]:
    with _conn() as db:
        rows = db.execute("""
            SELECT m.id, m.name, m.brand, m.category, m.schedule,
                   m.composition, m.hsn_code,
                   b.id AS batch_pk, b.batch_id, b.mrp, b.p_rate,
                   b.gst_percentage, b.expiry_date, b.quantity,
                   mfr.name AS manufacturer_name
            FROM   medicine m
            JOIN   batch b ON b.medicine_id = m.id AND b.quantity > 0
            LEFT JOIN manufacturer mfr ON mfr.id = m.manufacturer_id
            WHERE  m.category = ?
            ORDER  BY m.name ASC
            LIMIT  ? OFFSET ?
        """, (category, limit, offset)).fetchall()
    return [_med_dict(r) for r in rows]


def check_stock(medicine_id: int, qty_needed: float) -> dict:
    """Returns available qty accounting for inventory locks."""
    with _conn() as db:
        batch = db.execute("""
            SELECT b.id, b.batch_id, b.quantity, b.mrp, b.expiry_date
            FROM   batch b
            WHERE  b.medicine_id = ? AND b.quantity > 0
            ORDER  BY b.expiry_date ASC
            LIMIT  1
        """, (medicine_id,)).fetchone()
        if not batch:
            return {"available": False, "qty": 0, "batch_id": None}

        locked = db.execute("""
            SELECT COALESCE(SUM(locked_qty), 0) as lq
            FROM   inventorylock
            WHERE  batch_id = ? AND status = 'LOCKED'
        """, (batch["id"],)).fetchone()["lq"]

        available = max(0, batch["quantity"] - locked)
        return {
            "available": available >= qty_needed,
            "qty": available,
            "batch_pk": batch["id"],
            "batch_id": batch["batch_id"],
            "mrp": batch["mrp"],
            "expiry_date": batch["expiry_date"],
        }


def needs_prescription(medicine_id: int) -> bool:
    """Schedule H, H1, X medicines require a prescription."""
    with _conn() as db:
        row = db.execute(
            "SELECT schedule FROM medicine WHERE id = ?", (medicine_id,)
        ).fetchone()
    if not row:
        return False
    return row["schedule"] in ("H", "H1", "X", "G")


def _med_dict(row) -> dict:
    if not row:
        return {}
    d = dict(row)
    # Compute effective sell price (mrp for online orders; p_rate is cost)
    mrp = float(d.get("mrp") or 0)
    gst = float(d.get("gst_percentage") or 0)
    return {
        "id": d["id"],
        "name": d["name"],
        "brand": d.get("brand", ""),
        "category": d.get("category", ""),
        "schedule": d.get("schedule", ""),
        "composition": d.get("composition", ""),
        "hsn_code": d.get("hsn_code", ""),
        "manufacturer": d.get("manufacturer_name", ""),
        "batch_pk": d.get("batch_pk"),
        "batch_id": d.get("batch_id", ""),
        "mrp": mrp,
        "sell_price": mrp,   # pharmacies may discount; for now MRP = sell price
        "gst_pct": gst,
        "stock": d.get("quantity", 0),
        "expiry_date": str(d.get("expiry_date", "")),
        "requires_prescription": d.get("schedule", "") in ("H", "H1", "X", "G"),
        "image_url": None,   # can be extended later
    }
