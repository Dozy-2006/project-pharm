"""
Control-plane database — PharmOptima's own records about its customers:
tenant registry (RegisteredCustomer, incl. license keys) and login audit.

Kept in a SEPARATE SQLite file (data/platform/platform.db) from the
operational DB so that:
  - a backup or copy of business data never carries every tenant's
    license key or contact details
  - a future in-store install ships only the operational DB — the
    customer registry stays on PharmOptima's server
  - access can be restricted at filesystem level to the data/platform folder

Only routers/auth.py (login validation + audit) and routers/admin.py
(customer registration) may open this database.
"""
import os
import sqlite3

from sqlmodel import SQLModel, Session, create_engine

from models.schema import RegisteredCustomer, LoginAuditLog

PLATFORM_DIR = os.getenv(
    "PHARMOPTIMA_PLATFORM_DIR",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "platform"),
)
os.makedirs(PLATFORM_DIR, exist_ok=True)
PLATFORM_DB_PATH = os.path.join(PLATFORM_DIR, "platform.db")

platform_engine = create_engine(
    f"sqlite:///{PLATFORM_DB_PATH}",
    echo=False,
    connect_args={"check_same_thread": False, "timeout": 30},
)

# The two control-plane tables (lowercase names as SQLModel generates them)
PLATFORM_TABLE_NAMES = {"registeredcustomer", "loginauditlog"}


def create_platform_tables():
    SQLModel.metadata.create_all(
        platform_engine,
        tables=[RegisteredCustomer.__table__, LoginAuditLog.__table__],
    )
    try:
        conn = sqlite3.connect(PLATFORM_DB_PATH)
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.commit()
        conn.close()
    except Exception:
        pass


def get_platform_session():
    with Session(platform_engine) as session:
        yield session
