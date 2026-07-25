from sqlmodel import SQLModel, Field, Relationship
from sqlalchemy import UniqueConstraint
from typing import Optional, List
from datetime import datetime, date
import os
import sqlite3

class LoginAuditLog(SQLModel, table=True):
    """Immutable record of every login attempt — used for brute-force detection and compliance."""
    id: Optional[int] = Field(default=None, primary_key=True)
    org_name: str = Field(index=True)
    role_type: str
    success: bool = Field(index=True)
    ip_address: Optional[str] = None
    detail: Optional[str] = None
    attempted_at: datetime = Field(default_factory=datetime.utcnow, index=True)

class RegisteredCustomer(SQLModel, table=True):
    """PharmOptima-registered customer org. Only registered orgs can login."""
    id: Optional[int] = Field(default=None, primary_key=True)
    org_name: str = Field(index=True, unique=True)      # normalised UPPER
    role_type: str = Field(index=True)                  # pharmacy|wholesale|supplier|manufacturer
    contact_name: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_email: Optional[str] = None
    gstin: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    license_key: str = Field(index=True, unique=True)   # UUID, shown in admin panel
    subscription_plan: str = Field(default="STARTER")  # STARTER|PRO|ENTERPRISE
    is_active: bool = Field(default=True)
    notes: Optional[str] = None
    registered_at: datetime = Field(default_factory=datetime.utcnow)
    registered_by: Optional[str] = Field(default="PHARMOPTIMA_ADMIN")
    last_login_at: Optional[datetime] = None

class Manufacturer(SQLModel, table=True):
    """Drug Manufacturer / Company HQ — owns the brand, receives returns at end of chain."""
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True, unique=True)
    brand_name: Optional[str] = None          # marketing brand (e.g. "Cipla", "Sun Pharma")
    drug_license_no: Optional[str] = None
    gstin: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    contact_person: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)

    medicines: List["Medicine"] = Relationship(back_populates="manufacturer")

class Medicine(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    brand: str
    category: str
    schedule: str = Field(default="H")
    composition: Optional[str] = None
    hsn_code: Optional[str] = None
    mrp: Optional[float] = None                 # catalogue MRP (A-Z dataset / HSN master)
    pack_size: Optional[str] = None             # "strip of 10 tablets"
    is_discontinued: bool = Field(default=False)
    gst_pct: Optional[float] = None             # per-item GST from distributor HSN master
    normalized_name: Optional[str] = Field(default=None, index=True)
    phonetic_primary: Optional[str] = Field(default=None, index=True)
    phonetic_secondary: Optional[str] = Field(default=None, index=True)
    alt_names: Optional[str] = None
    manufacturer_id: Optional[int] = Field(default=None, foreign_key="manufacturer.id", index=True)

    manufacturer: Optional[Manufacturer] = Relationship(back_populates="medicines")
    batches: List["Batch"] = Relationship(back_populates="medicine")
    aliases: List["MedicineAlias"] = Relationship(back_populates="medicine")

class Batch(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("batch_id", "medicine_id", name="uix_batch_batchid_medicine"),)
    id: Optional[int] = Field(default=None, primary_key=True)
    batch_id: str
    medicine_id: int = Field(foreign_key="medicine.id")
    expiry_date: date
    quantity: int
    purchase_date: date
    mrp: Optional[float] = None
    p_rate: Optional[float] = None
    gst_percentage: Optional[float] = None
    vendor_return_days: Optional[int] = Field(default=90)
    return_deadline_date: Optional[date] = None

    medicine: Optional[Medicine] = Relationship(back_populates="batches")

class MedicineAlias(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    medicine_id: int = Field(foreign_key="medicine.id", index=True)
    alias: str = Field(index=True)
    alias_phonetic: Optional[str] = Field(default=None, index=True)

    medicine: Optional[Medicine] = Relationship(back_populates="aliases")

class Supplier(SQLModel, table=True):
    """C&F Agent / Regional Distributor — sits between manufacturer and wholesaler."""
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True, unique=True)
    actor_type: str = Field(default="supplier")  # "supplier" | "wholesaler"
    gstin: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    manufacturer_id: Optional[int] = Field(default=None, foreign_key="manufacturer.id", index=True)
    total_spend: float = Field(default=0.0)
    last_purchase_at: Optional[datetime] = None

class Sale(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    bill_no: str = Field(index=True)
    patient_name: Optional[str] = None
    doctor_name: Optional[str] = None
    sale_date: datetime = Field(default_factory=datetime.utcnow, index=True)

    items: List["SaleItem"] = Relationship(back_populates="sale")

class SaleItem(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    sale_id: int = Field(foreign_key="sale.id", index=True)
    batch_id: int = Field(foreign_key="batch.id", index=True)
    quantity: float
    rate: float
    discount: float = 0.0

    sale: Optional[Sale] = Relationship(back_populates="items")

class Consignment(SQLModel, table=True):
    """
    One physical carton handed to one destination tier. Groups many
    ReturnManifests so a single tamper-evident seal (derived from the
    Merkle root of the members' custody-chain hashes) covers the parcel.
    Splits create child consignments linked via parent_id, preserving lineage.
    """
    id: Optional[int] = Field(default=None, primary_key=True)
    consignment_no: str = Field(index=True)                    # e.g. CSG-20260705-0001
    supplier_id: Optional[int] = Field(default=None, foreign_key="supplier.id", index=True)
    created_by: Optional[str] = Field(default=None, index=True)  # dispatching org
    status: str = Field(default="OPEN")                        # OPEN, IN_TRANSIT, DELIVERED, CLOSED
    parent_id: Optional[int] = Field(default=None, foreign_key="consignment.id")
    created_at: datetime = Field(default_factory=datetime.utcnow)
    dispatched_at: Optional[datetime] = None

class ReturnManifest(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    batch_id: int = Field(foreign_key="batch.id")
    supplier_id: Optional[int] = Field(default=None, foreign_key="supplier.id", index=True)
    manufacturer_id: Optional[int] = Field(default=None, foreign_key="manufacturer.id", index=True)
    consignment_id: Optional[int] = Field(default=None, foreign_key="consignment.id", index=True)
    created_by: Optional[str] = Field(default=None, index=True)
    reason: str
    predicted_return_date: date
    status: str = Field(default="PENDING")         # PENDING, APPROVED, SENT, CONFIRMED, REJECTED
    tracking_status: Optional[str] = Field(default="CREATED")
    crypto_hash: Optional[str] = None
    ledger_tx_id: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)
    approved_at: Optional[datetime] = None
    sent_at: Optional[datetime] = None
    confirmed_at: Optional[datetime] = None
    tamper_flag: bool = Field(default=False)

class Patient(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    phone: str = Field(index=True)

class AdherenceRequest(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    patient_id: int = Field(foreign_key="patient.id", index=True)
    medicine_id: int = Field(foreign_key="medicine.id", index=True)
    batch_id: Optional[int] = Field(default=None, foreign_key="batch.id")
    status: str = Field(default="SENT")  # SENT, YES, NO, EXPIRED
    request_time: datetime = Field(default_factory=datetime.utcnow)
    response_time: Optional[datetime] = None
    response_text: Optional[str] = None

class InventoryLock(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    batch_id: int = Field(foreign_key="batch.id", index=True)
    locked_qty: float
    reason: Optional[str] = None
    status: str = Field(default="LOCKED")  # LOCKED, RELEASED
    created_at: datetime = Field(default_factory=datetime.utcnow)
    released_at: Optional[datetime] = None

class LedgerEntry(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    manifest_id: int = Field(foreign_key="returnmanifest.id", index=True)
    provider: str = Field(default="sqlite_mock")
    tx_id: str
    hash: str
    created_at: datetime = Field(default_factory=datetime.utcnow)

class ReturnTrackingEvent(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    manifest_id: int = Field(foreign_key="returnmanifest.id", index=True)
    stage: str = Field(index=True)
    # Stages: INITIATED → WHOLESALER_PICKUP → WHOLESALER_RECEIVED →
    #         SUPPLIER_TRANSIT → SUPPLIER_RECEIVED →
    #         MANUFACTURER_TRANSIT → MANUFACTURER_RECEIVED → COMPLETED
    status: str = Field(default="CREATED", index=True)
    actor_type: Optional[str] = Field(default=None, index=True)  # pharmacy|wholesale|supplier|manufacturer
    actor_name: Optional[str] = Field(default=None, index=True)
    location: Optional[str] = None
    notes: Optional[str] = None
    timestamp: datetime = Field(default_factory=datetime.utcnow, index=True)
    prev_hash: Optional[str] = None
    hash: Optional[str] = Field(default=None, index=True)

class FLUpdate(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    node_id: str
    payload: str
    received_at: datetime = Field(default_factory=datetime.utcnow)

class PurchaseInvoice(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    supplier_id: int = Field(foreign_key="supplier.id", index=True)
    bill_no: str = Field(index=True)
    bill_date: Optional[date] = None
    total_amount: float = Field(default=0.0)
    created_at: datetime = Field(default_factory=datetime.utcnow)

class PurchaseItem(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    invoice_id: int = Field(foreign_key="purchaseinvoice.id", index=True)
    batch_id: int = Field(foreign_key="batch.id", index=True)
    quantity: int
    p_rate: float
    mrp: float


# ── DB connection ──────────────────────────────────────────────────────────────
from sqlmodel import create_engine, Session

_CORE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), os.pardir))
sqlite_file_name = os.getenv("PHARMOPTIMA_DB_PATH") or os.path.join(_CORE_DIR, "database.db")
_sqlite_path = os.path.abspath(sqlite_file_name).replace("\\", "/")
sqlite_url = f"sqlite:///{_sqlite_path}"

engine = create_engine(sqlite_url, echo=False, connect_args={"check_same_thread": False, "timeout": 30})

def _table_exists(cur, table: str) -> bool:
    cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name=?;", (table,))
    return cur.fetchone() is not None

def _add_column_if_missing(cur, table: str, column: str, col_type: str):
    if not _table_exists(cur, table):
        return
    cur.execute(f"PRAGMA table_info({table});")
    cols = {row[1] for row in cur.fetchall()}
    if column not in cols:
        cur.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}")

def migrate_sqlite():
    conn = sqlite3.connect(sqlite_file_name)
    cur = conn.cursor()

    # Medicine columns
    _add_column_if_missing(cur, "medicine", "normalized_name", "TEXT")
    _add_column_if_missing(cur, "medicine", "phonetic_primary", "TEXT")
    _add_column_if_missing(cur, "medicine", "phonetic_secondary", "TEXT")
    _add_column_if_missing(cur, "medicine", "alt_names", "TEXT")
    _add_column_if_missing(cur, "medicine", "manufacturer_id", "INTEGER")

    # Batch columns
    _add_column_if_missing(cur, "batch", "vendor_return_days", "INTEGER")
    _add_column_if_missing(cur, "batch", "return_deadline_date", "DATE")

    # Supplier columns
    _add_column_if_missing(cur, "supplier", "actor_type", "TEXT DEFAULT 'supplier'")
    _add_column_if_missing(cur, "supplier", "city", "TEXT")
    _add_column_if_missing(cur, "supplier", "state", "TEXT")
    _add_column_if_missing(cur, "supplier", "manufacturer_id", "INTEGER")

    # ReturnManifest columns
    _add_column_if_missing(cur, "returnmanifest", "ledger_tx_id", "TEXT")
    _add_column_if_missing(cur, "returnmanifest", "created_at", "TEXT")
    _add_column_if_missing(cur, "returnmanifest", "approved_at", "TEXT")
    _add_column_if_missing(cur, "returnmanifest", "sent_at", "TEXT")
    _add_column_if_missing(cur, "returnmanifest", "confirmed_at", "TEXT")
    _add_column_if_missing(cur, "returnmanifest", "tracking_status", "TEXT")
    _add_column_if_missing(cur, "returnmanifest", "tamper_flag", "INTEGER")
    _add_column_if_missing(cur, "returnmanifest", "supplier_id", "INTEGER")
    _add_column_if_missing(cur, "returnmanifest", "manufacturer_id", "INTEGER")
    _add_column_if_missing(cur, "returnmanifest", "created_by", "TEXT")
    _add_column_if_missing(cur, "returnmanifest", "consignment_id", "INTEGER")

    # Consignment table (grouped physical cartons)
    if not _table_exists(cur, "consignment"):
        cur.execute("""
            CREATE TABLE IF NOT EXISTS consignment (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                consignment_no TEXT NOT NULL,
                supplier_id INTEGER,
                created_by TEXT,
                status TEXT DEFAULT 'OPEN',
                parent_id INTEGER,
                created_at TEXT,
                dispatched_at TEXT
            )
        """)
        cur.execute("CREATE INDEX IF NOT EXISTS ix_consignment_no ON consignment(consignment_no);")
        cur.execute("CREATE INDEX IF NOT EXISTS ix_consignment_supplier ON consignment(supplier_id);")

    # ADIL columns
    _add_column_if_missing(cur, "adherencerequest", "batch_id", "INTEGER")

    # NOTE: loginauditlog + registeredcustomer are control-plane tables and
    # live in data/platform/platform.db (see platform_db.py), NOT here.

    conn.commit()

    # Rebuild batch table if needed (single unique → composite unique)
    try:
        cur.execute("PRAGMA index_list(batch);")
        indexes = cur.fetchall()
        needs_rebuild = False
        for idx in indexes:
            if len(idx) >= 3 and idx[2]:
                idx_name = idx[1]
                cur.execute(f"PRAGMA index_info({idx_name});")
                cols = [row[2] for row in cur.fetchall()]
                if cols == ["batch_id"]:
                    needs_rebuild = True
                    break
        if needs_rebuild:
            cur.execute("PRAGMA foreign_keys=OFF;")
            cur.execute("BEGIN;")
            cur.execute("ALTER TABLE batch RENAME TO batch_old;")
            cur.execute("""
                CREATE TABLE batch (
                    id INTEGER PRIMARY KEY,
                    batch_id TEXT,
                    medicine_id INTEGER,
                    expiry_date DATE,
                    quantity INTEGER,
                    purchase_date DATE,
                    mrp REAL,
                    p_rate REAL,
                    gst_percentage REAL,
                    vendor_return_days INTEGER,
                    return_deadline_date DATE,
                    UNIQUE(batch_id, medicine_id)
                );
            """)
            cur.execute("""
                INSERT INTO batch (id, batch_id, medicine_id, expiry_date, quantity, purchase_date,
                    mrp, p_rate, gst_percentage, vendor_return_days, return_deadline_date)
                SELECT id, batch_id, medicine_id, expiry_date, quantity, purchase_date,
                    mrp, p_rate, gst_percentage, vendor_return_days, return_deadline_date
                FROM batch_old;
            """)
            cur.execute("DROP TABLE batch_old;")
            cur.execute("COMMIT;")
            cur.execute("PRAGMA foreign_keys=ON;")
            conn.commit()
    except Exception:
        conn.rollback()
    finally:
        conn.close()

def create_db_and_tables():
    # Control-plane tables (registeredcustomer, loginauditlog) belong to the
    # separate platform.db — exclude them from the operational database.
    _platform = {"registeredcustomer", "loginauditlog"}
    SQLModel.metadata.create_all(
        engine,
        tables=[t for t in SQLModel.metadata.sorted_tables if t.name not in _platform],
    )
    try:
        conn = sqlite3.connect(sqlite_file_name)
        cur = conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL;")
        cur.execute("PRAGMA synchronous=NORMAL;")
        conn.commit()
        conn.close()
    except Exception:
        pass
    migrate_sqlite()

def get_session():
    with Session(engine) as session:
        yield session
