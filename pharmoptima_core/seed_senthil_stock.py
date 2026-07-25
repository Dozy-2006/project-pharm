"""
Seed realistic shop stock for SENTHIL MEDICAL STORES (Eruvadi).

Creates fresh in-stock batches for ~60 fast-moving Indian pharmacy staples
(exact-name matches from the medicine catalogue), with realistic MRP,
purchase rates (~72% of MRP), quantities and 1-3 year expiries.
These batches are what the e-commerce storefront lists — it only shows
medicines that have a batch with quantity > 0.

Run:  venv/Scripts/python.exe seed_senthil_stock.py
"""
import random
import sqlite3
from datetime import date, timedelta

random.seed(42)  # deterministic seeding
DB = "database.db"
TODAY = date.today()

# Fast movers in a Tamil Nadu retail pharmacy — searched by prefix in catalogue
WANTED = [
    "Dolo 650", "Calpol 650", "Crocin Advance", "Paracip 500",
    "Azithral 500", "Azee 500", "Augmentin 625", "Moxikind-CV 625",
    "Amoxycillin", "Cifran 500", "Norflox 400", "Metrogyl 400",
    "Cetriz", "Cetirizine", "Allegra 120", "Montek LC", "Levocet",
    "Pan 40", "Pantop 40", "Omez 20", "Rantac 150", "Gelusil",
    "Metformin", "Glycomet 500", "Glimestar", "Januvia",
    "Amlodipine", "Amlong 5", "Telma 40", "Atorva 10", "Ecosprin 75",
    "Thyronorm 50", "Eltroxin",
    "Shelcal 500", "Zincovit", "Becosules", "Neurobion Forte", "Evion 400",
    "Ondem 4", "Domstal 10", "Cyclopam", "Meftal Spas", "Drotin",
    "Ibugesic Plus", "Combiflam", "Zerodol SP", "Hifenac P",
    "Betadine", "Soframycin", "Candid Cream", "Volini Gel", "Moov",
    "Otrivin", "Ambrodil", "Ascoril LS", "Benadryl", "Grilinctus",
    "ORS", "Electral", "Digene", "Eno",
    "Ciplox Eye", "Refresh Tears",
]

db = sqlite3.connect(DB)
cur = db.cursor()

created, already, missing = 0, 0, []
for term in WANTED:
    med = cur.execute(
        "SELECT id, name FROM medicine WHERE name LIKE ? ORDER BY LENGTH(name) LIMIT 1",
        (term + "%",)).fetchone()
    if not med:
        med = cur.execute(
            "SELECT id, name FROM medicine WHERE name LIKE ? ORDER BY LENGTH(name) LIMIT 1",
            ("%" + term + "%",)).fetchone()
    if not med:
        missing.append(term)
        continue
    mid, mname = med

    # Skip if already stocked
    if cur.execute("SELECT 1 FROM batch WHERE medicine_id=? AND quantity>0", (mid,)).fetchone():
        already += 1
        continue

    mrp = round(random.uniform(18, 320), 2)
    p_rate = round(mrp * 0.72, 2)
    qty = random.choice([40, 60, 80, 100, 120, 150, 200])
    expiry = TODAY + timedelta(days=random.randint(365, 1050))
    purchase = TODAY - timedelta(days=random.randint(5, 60))
    batch_no = f"SEN-{mid}-{purchase.strftime('%y%m')}"

    cur.execute("""
        INSERT INTO batch (batch_id, medicine_id, expiry_date, quantity,
                           purchase_date, mrp, p_rate, gst_percentage,
                           vendor_return_days)
        VALUES (?,?,?,?,?,?,?,?,90)
    """, (batch_no, mid, expiry.isoformat(), qty, purchase.isoformat(),
          mrp, p_rate, random.choice([5.0, 12.0])))
    created += 1
    print(f"  + {mname:45s} qty={qty:4d}  MRP ₹{mrp:7.2f}  exp {expiry}")

db.commit()
total = cur.execute("SELECT COUNT(*) FROM batch WHERE quantity>0").fetchone()[0]
print(f"\ncreated {created} batches, {already} already stocked, missing: {missing}")
print(f"total in-stock batches now: {total}")
db.close()
