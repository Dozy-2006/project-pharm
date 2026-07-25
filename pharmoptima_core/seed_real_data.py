"""
Seed realistic Tirunelveli/Kanyakumari-district supply-chain data.

- Renames old sample suppliers (TEST PHARMA etc.) to real distributors found
  in trade directories, preserving FK integrity with existing manifests.
- Creates Manufacturer rows for the top real brands present in the medicine DB
  and links medicine.manufacturer_id by brand match.
- Registers pharmacies (Eruvadi, Valliyur, Kalakkad, Nagercoil, Tirunelveli),
  wholesalers, and C&F suppliers as RegisteredCustomers with license keys.

Run:  venv/Scripts/python.exe seed_real_data.py
"""
import secrets
import sqlite3
from datetime import datetime

DB = "database.db"
NOW = datetime.utcnow().isoformat(sep=" ")

def key():
    return secrets.token_hex(8).upper()

# ── Manufacturers: real brands already present in the medicine table ────────────
MANUFACTURERS = [
    # (name in medicine.brand, short brand, city, state)
    ("Sun Pharmaceutical Industries Ltd", "Sun Pharma",   "Mumbai",     "Maharashtra"),
    ("Cipla Ltd",                          "Cipla",        "Mumbai",     "Maharashtra"),
    ("Intas Pharmaceuticals Ltd",          "Intas",        "Ahmedabad",  "Gujarat"),
    ("Torrent Pharmaceuticals Ltd",        "Torrent",      "Ahmedabad",  "Gujarat"),
    ("Alkem Laboratories Ltd",             "Alkem",        "Mumbai",     "Maharashtra"),
    ("Abbott",                             "Abbott India", "Mumbai",     "Maharashtra"),
    ("Zydus Cadila",                       "Zydus",        "Ahmedabad",  "Gujarat"),
    ("Lupin Ltd",                          "Lupin",        "Mumbai",     "Maharashtra"),
    ("Micro Labs Ltd",                     "Micro Labs",   "Bengaluru",  "Karnataka"),
    ("Mankind Pharma Ltd",                 "Mankind",      "New Delhi",  "Delhi"),
    ("Dr Reddy's Laboratories Ltd",        "Dr Reddy's",   "Hyderabad",  "Telangana"),
    ("Glaxo SmithKline Pharmaceuticals Ltd","GSK",         "Mumbai",     "Maharashtra"),
]

# ── Pharmacies (retail) — from Apollo/Justdial/Medindia directory listings ──────
PHARMACIES = [
    # (org, contact, city)
    ("SENTHIL MEDICAL STORES",       "Senthil Murugan S", "Eruvadi"),      # existing — kept
    ("APOLLO PHARMACY VALLIYUR",     "Store Manager",     "Valliyur"),
    ("APOLLO PHARMACY ERUVADI",      "Store Manager",     "Eruvadi"),
    ("APOLLO PHARMACY KALAKKAD",     "Store Manager",     "Kalakkad"),
    ("MSS ASAN AND SON",             "Proprietor",        "Nagercoil"),     # Balamore Road, Nagercoil Jn
    ("SRI BHARATHI MEDICALS",        "Proprietor",        "Tirunelveli"),   # Madurai Road
    ("SRI KRISHNA MEDICAL MART",     "Proprietor",        "Tirunelveli"),   # 80 Feet Rd, Anna Nagar
    ("VENKATESHWARA MEDICALS",       "Proprietor",        "Tirunelveli"),   # St Thomas Road
]

# ── Wholesalers / distributors — Nagercoil & Tirunelveli trade listings ─────────
WHOLESALERS = [
    ("SARAVANA PHARMACEUTICAL DISTRIBUTORS", "Nagercoil"),
    ("GSF PHARMACEUTICAL DISTRIBUTORS",      "Nagercoil"),      # 19 West Car Street
    ("ORION LIFE SCIENCE",                   "Nagercoil"),
    ("TIRUNELVELI MEDICAL AGENCIES",         "Tirunelveli"),    # Tirunelveli Junction
]

# ── C&F / super-stockists (representative, brand-linked) ────────────────────────
CF_AGENTS = [
    # (org, city, linked brand)
    ("SUN PHARMA SUPER STOCKIST MADURAI",  "Madurai",     "Sun Pharmaceutical Industries Ltd"),
    ("CIPLA CF AGENT TIRUNELVELI",         "Tirunelveli", "Cipla Ltd"),
    ("MICRO LABS STOCKIST NAGERCOIL",      "Nagercoil",   "Micro Labs Ltd"),
]

db = sqlite3.connect(DB)
db.execute("PRAGMA foreign_keys=OFF")
cur = db.cursor()

# RegisteredCustomer rows live in the control-plane DB (data/platform/platform.db)
from platform_db import PLATFORM_DB_PATH, create_platform_tables
create_platform_tables()
pdb = sqlite3.connect(PLATFORM_DB_PATH)
pcur = pdb.cursor()
report = {"manufacturers": 0, "medicines_linked": 0, "suppliers": 0, "customers": 0, "renamed": []}

# 1 ── Rename sample suppliers in place (keeps manifest / invoice FKs intact)
renames = {
    "KUMAR MEDICAL CENTRE": ("SARAVANA PHARMACEUTICAL DISTRIBUTORS", "wholesale", "Nagercoil"),
    "TEST PHARMA":          ("GSF PHARMACEUTICAL DISTRIBUTORS",      "wholesale", "Nagercoil"),
}
for old, (new, atype, city) in renames.items():
    n = cur.execute(
        "UPDATE supplier SET name=?, actor_type=?, city=?, state='Tamil Nadu' WHERE name=?",
        (new, atype, city, old)).rowcount
    if n:
        report["renamed"].append(f"{old} -> {new}")

# 2 ── Manufacturers + link medicines by brand
for full, brand, city, state in MANUFACTURERS:
    row = cur.execute("SELECT id FROM manufacturer WHERE name=?", (full.upper(),)).fetchone()
    if not row:
        cur.execute(
            "INSERT INTO manufacturer (name, brand_name, city, state, created_at) VALUES (?,?,?,?,?)",
            (full.upper(), brand, city, state, NOW))
        mid = cur.lastrowid
        report["manufacturers"] += 1
    else:
        mid = row[0]
    report["medicines_linked"] += cur.execute(
        "UPDATE medicine SET manufacturer_id=? WHERE brand=? AND (manufacturer_id IS NULL OR manufacturer_id != ?)",
        (mid, full, mid)).rowcount

def ensure_supplier(name, atype, city, manufacturer_id=None):
    row = cur.execute("SELECT id FROM supplier WHERE name=?", (name,)).fetchone()
    if row:
        cur.execute("UPDATE supplier SET actor_type=?, city=?, state='Tamil Nadu', manufacturer_id=? WHERE id=?",
                    (atype, city, manufacturer_id, row[0]))
        return row[0]
    cur.execute(
        "INSERT INTO supplier (name, actor_type, city, state, total_spend, manufacturer_id) VALUES (?,?,?,?,0,?)",
        (name, atype, city, "Tamil Nadu", manufacturer_id))
    report["suppliers"] += 1
    return cur.lastrowid

def ensure_customer(org, role, contact, city):
    row = pcur.execute("SELECT id, license_key FROM registeredcustomer WHERE org_name=?", (org,)).fetchone()
    if row:
        return row[1], False
    lk = key()
    pcur.execute(
        """INSERT INTO registeredcustomer
           (org_name, role_type, contact_name, city, state, license_key,
            subscription_plan, is_active, notes, registered_at, registered_by)
           VALUES (?,?,?,?,?,?,?,1,?,?,?)""",
        (org, role, contact, city, "Tamil Nadu", lk, "STANDARD",
         "Seeded from Tirunelveli/Nagercoil trade directory research", NOW, "PHARMOPTIMA_ADMIN"))
    report["customers"] += 1
    return lk, True

creds = []

# 3 ── Wholesalers
for name, city in WHOLESALERS:
    ensure_supplier(name, "wholesale", city)
    lk, new = ensure_customer(name, "wholesale", "Distribution Manager", city)
    creds.append(("wholesale", name, city, lk, new))

# 4 ── C&F agents linked to their manufacturer
mfr_ids = {r[1]: r[0] for r in cur.execute("SELECT id, name FROM manufacturer").fetchall()}
for name, city, brand_full in CF_AGENTS:
    ensure_supplier(name, "supplier", city, mfr_ids.get(brand_full.upper()))
    lk, new = ensure_customer(name, "supplier", "C&F Manager", city)
    creds.append(("supplier", name, city, lk, new))

# 5 ── Pharmacies
for org, contact, city in PHARMACIES:
    lk, new = ensure_customer(org, "pharmacy", contact, city)
    creds.append(("pharmacy", org, city, lk, new))

# 6 ── Manufacturer logins (top 4 by catalogue size)
for full, brand, city, state in MANUFACTURERS[:4]:
    lk, new = ensure_customer(full.upper(), "manufacturer", f"{brand} Returns Desk", city)
    creds.append(("manufacturer", full.upper(), city, lk, new))

db.commit()
pdb.commit()

print("=== SEED REPORT ===")
for k, v in report.items():
    print(f"{k}: {v}")
print("\n=== LOGIN CREDENTIALS (role | org | city | license key) ===")
for role, org, city, lk, new in creds:
    print(f"{'NEW ' if new else 'KEPT'} {role:12s} | {org:42s} | {city:12s} | {lk}")
db.close()
pdb.close()
