"""
E-Commerce schema — extends the shared PharmOptima DB.
Reads Medicine/Batch from core tables; adds online order tables.
"""
import os, sqlite3
from datetime import datetime, date
from typing import Optional, List
from sqlmodel import SQLModel, Field, Relationship, create_engine, Session, select

# ── Shared DB path (same file as pharmoptima_core) ─────────────────────────────
_DB_PATH = os.getenv(
    "PHARMOPTIMA_DB_PATH",
    os.path.join(os.path.dirname(__file__), "..", "..", "..",
                 "pharmoptima_core", "database.db")
)
_DB_PATH = os.path.abspath(_DB_PATH).replace("\\", "/")
sqlite_url = f"sqlite:///{_DB_PATH}"
engine = create_engine(sqlite_url, echo=False,
                       connect_args={"check_same_thread": False, "timeout": 30})


# ── Read-only mirrors of core tables (no table=True so SQLModel won't recreate) ─
class Medicine(SQLModel, table=False):
    id: Optional[int] = None
    name: str = ""
    brand: str = ""
    category: str = ""
    schedule: str = "H"
    composition: Optional[str] = None
    hsn_code: Optional[str] = None
    manufacturer_id: Optional[int] = None

class Batch(SQLModel, table=False):
    id: Optional[int] = None
    batch_id: str = ""
    medicine_id: int = 0
    expiry_date: date = date.today()
    quantity: int = 0
    mrp: Optional[float] = None
    p_rate: Optional[float] = None
    gst_percentage: Optional[float] = None


# ── E-Commerce tables ──────────────────────────────────────────────────────────

class Patient(SQLModel, table=True):
    """Online customer / patient account."""
    __tablename__ = "ecom_patient"
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    phone: str = Field(index=True, unique=True)
    email: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    pincode: Optional[str] = None
    date_of_birth: Optional[date] = None
    abha_id: Optional[str] = Field(default=None, index=True)   # Ayushman Bharat Health Account
    otp_hash: Optional[str] = None                              # hashed OTP for phone login
    otp_expires_at: Optional[datetime] = None
    is_active: bool = Field(default=True)
    created_at: datetime = Field(default_factory=datetime.utcnow)
    last_login_at: Optional[datetime] = None

    orders: List["OnlineOrder"] = Relationship(back_populates="patient")
    prescriptions: List["PrescriptionUpload"] = Relationship(back_populates="patient")


class PrescriptionUpload(SQLModel, table=True):
    __tablename__ = "ecom_prescription"
    id: Optional[int] = Field(default=None, primary_key=True)
    patient_id: int = Field(foreign_key="ecom_patient.id", index=True)
    file_path: str                                  # local path to uploaded image/pdf
    ocr_text: Optional[str] = None                 # extracted text
    doctor_name: Optional[str] = None
    hospital_name: Optional[str] = None
    valid_until: Optional[date] = None
    status: str = Field(default="PENDING")          # PENDING | VERIFIED | REJECTED
    verified_by: Optional[str] = None              # pharmacist who approved
    uploaded_at: datetime = Field(default_factory=datetime.utcnow)

    patient: Optional[Patient] = Relationship(back_populates="prescriptions")
    orders: List["OnlineOrder"] = Relationship(back_populates="prescription")


class OnlineOrder(SQLModel, table=True):
    __tablename__ = "ecom_order"
    id: Optional[int] = Field(default=None, primary_key=True)
    order_no: str = Field(index=True, unique=True)    # ORD-20240629-0001
    patient_id: int = Field(foreign_key="ecom_patient.id", index=True)
    prescription_id: Optional[int] = Field(default=None, foreign_key="ecom_prescription.id")
    pharmacy_org: Optional[str] = Field(default=None, index=True)   # tenant: fulfilling pharmacy

    # Delivery address snapshot
    delivery_name: str = ""
    delivery_phone: str = ""
    delivery_address: str = ""
    delivery_city: str = ""
    delivery_pincode: str = ""

    # Financials
    subtotal: float = Field(default=0.0)
    discount: float = Field(default=0.0)
    delivery_charge: float = Field(default=0.0)
    total: float = Field(default=0.0)

    # Status
    status: str = Field(default="PLACED", index=True)
    # PLACED → PRESCRIPTION_PENDING → VERIFIED → PACKED → DISPATCHED → DELIVERED | CANCELLED

    # Payment (Cashfree PG)
    payment_method: str = Field(default="COD")       # COD | ONLINE
    payment_status: str = Field(default="PENDING")   # PENDING | PAID | FAILED | REFUNDED
    razorpay_order_id: Optional[str] = Field(default=None, index=True)   # legacy column
    razorpay_payment_id: Optional[str] = None                            # legacy column
    cashfree_order_id: Optional[str] = Field(default=None, index=True)
    cashfree_payment_id: Optional[str] = None
    paid_at: Optional[datetime] = None

    # Delivery — pharmacy's own riders (Swiggy-style hyperlocal)
    shiprocket_order_id: Optional[str] = None        # legacy column
    shiprocket_shipment_id: Optional[str] = None     # legacy column
    tracking_url: Optional[str] = None
    delivery_agent_id: Optional[int] = Field(default=None, foreign_key="ecom_delivery_agent.id", index=True)
    delivery_otp: Optional[str] = None               # 4-digit code patient shows the rider
    agent_lat: Optional[float] = None                # last reported rider location
    agent_lng: Optional[float] = None
    agent_location_at: Optional[datetime] = None
    estimated_delivery: Optional[date] = None
    dispatched_at: Optional[datetime] = None
    delivered_at: Optional[datetime] = None

    # Metadata
    notes: Optional[str] = None
    cancelled_reason: Optional[str] = None
    placed_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)

    patient: Optional[Patient] = Relationship(back_populates="orders")
    prescription: Optional[PrescriptionUpload] = Relationship(back_populates="orders")
    items: List["OnlineOrderItem"] = Relationship(back_populates="order")
    tracking_events: List["DeliveryEvent"] = Relationship(back_populates="order")


class OnlineOrderItem(SQLModel, table=True):
    __tablename__ = "ecom_order_item"
    id: Optional[int] = Field(default=None, primary_key=True)
    order_id: int = Field(foreign_key="ecom_order.id", index=True)
    medicine_id: int = Field(index=True)            # FK to core medicine table (raw int, no FK constraint across schemas)
    batch_id: Optional[int] = None                  # resolved at packing time
    medicine_name: str = ""
    batch_no: str = ""
    quantity: float = 1.0
    unit: str = "strips"                            # strips | tablets | bottles
    mrp: float = 0.0
    rate: float = 0.0                               # selling price
    discount_pct: float = 0.0
    gst_pct: float = 0.0
    subtotal: float = 0.0
    requires_prescription: bool = False

    order: Optional[OnlineOrder] = Relationship(back_populates="items")


class DeliveryAgent(SQLModel, table=True):
    """Pharmacy's own delivery rider (hyperlocal, Swiggy-style)."""
    __tablename__ = "ecom_delivery_agent"
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    phone: str = Field(index=True, unique=True)
    vehicle: str = Field(default="Bike")             # Bike | Scooter | Cycle
    pharmacy_org: Optional[str] = Field(default=None, index=True)   # tenant: employing pharmacy
    is_active: bool = Field(default=True)
    is_available: bool = Field(default=True)         # False while out on a delivery
    deliveries_done: int = Field(default=0)
    otp_hash: Optional[str] = None                   # login OTP (hashed), like ecom_patient
    otp_expires_at: Optional[datetime] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


class DeliveryEvent(SQLModel, table=True):
    __tablename__ = "ecom_delivery_event"
    id: Optional[int] = Field(default=None, primary_key=True)
    order_id: int = Field(foreign_key="ecom_order.id", index=True)
    status: str                                     # mirrors OnlineOrder.status transitions
    description: str = ""
    location: Optional[str] = None
    timestamp: datetime = Field(default_factory=datetime.utcnow)

    order: Optional[OnlineOrder] = Relationship(back_populates="tracking_events")


class CartSession(SQLModel, table=True):
    """Server-side cart for anonymous users (keyed by session token)."""
    __tablename__ = "ecom_cart"
    id: Optional[int] = Field(default=None, primary_key=True)
    session_token: str = Field(index=True, unique=True)
    patient_id: Optional[int] = None
    items_json: str = Field(default="[]")           # JSON array of cart items
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)
    expires_at: Optional[datetime] = None


# ── DB helpers ─────────────────────────────────────────────────────────────────

def _add_column_if_missing(cur, table: str, column: str, col_type: str):
    cols = [r[1] for r in cur.execute(f"PRAGMA table_info({table})").fetchall()]
    if column not in cols:
        cur.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}")

def create_ecom_tables():
    SQLModel.metadata.create_all(engine)
    conn = sqlite3.connect(_DB_PATH)
    cur = conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL;")
    cur.execute("PRAGMA synchronous=NORMAL;")
    # Migrations for pre-existing ecom_order tables
    for col, typ in [
        ("cashfree_order_id", "TEXT"), ("cashfree_payment_id", "TEXT"),
        ("delivery_agent_id", "INTEGER"), ("delivery_otp", "TEXT"),
        ("agent_lat", "REAL"), ("agent_lng", "REAL"), ("agent_location_at", "TEXT"),
        ("pharmacy_org", "TEXT"),
    ]:
        _add_column_if_missing(cur, "ecom_order", col, typ)
    for col, typ in [
        ("pharmacy_org", "TEXT"), ("otp_hash", "TEXT"), ("otp_expires_at", "TEXT"),
    ]:
        _add_column_if_missing(cur, "ecom_delivery_agent", col, typ)
    # Backfill tenant on pre-tenancy rows so they stay visible to the default pharmacy
    default_org = os.getenv("DEFAULT_PHARMACY_ORG", "SENTHIL MEDICAL STORES")
    cur.execute("UPDATE ecom_order SET pharmacy_org = ? WHERE pharmacy_org IS NULL", (default_org,))
    cur.execute("UPDATE ecom_delivery_agent SET pharmacy_org = ? WHERE pharmacy_org IS NULL", (default_org,))
    conn.commit()
    conn.close()

def get_session():
    with Session(engine) as session:
        yield session
