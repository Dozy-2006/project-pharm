"""
Scale up the medicine catalogue in place (SQLite is fine at this size — the
problem was missing data and full-table LIKE scans, not the engine).

1. Adds commercial columns to `medicine`: mrp, pack_size, is_discontinued, gst_pct
2. Enriches from A_Z_medicines_dataset_of_India.csv (same ids as the seed):
   catalogue MRP, pack size, discontinued flag
3. Enriches from hsncodemaster.csv (real Marg distributor export):
   per-item GST rate (SGST+CGST) and live distributor MRP where present,
   matched by cleaned name (exact match only — no fuzzy price guessing)
4. Builds an FTS5 full-text index over name + composition with sync triggers,
   so search is a real index lookup instead of a 254k-row LIKE scan

Idempotent — safe to re-run.
"""
import csv
import os
import re
import sqlite3
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(HERE, "database.db")
AZ_CSV = os.path.join(HERE, "A_Z_medicines_dataset_of_India.csv")
HSN_CSV = os.path.join(HERE, "hsncodemaster.csv")

def clean_name(s: str) -> str:
    """Same normalisation hsn_importer used, so matches stay consistent."""
    s = (s or "").upper().strip()
    s = re.sub(r"\s*\d+(\.\d+)?[A-Z]*\s*(TAB|CAP|SYP|OINT|INJ|DROPS).*", "", s)
    s = re.sub(r"[^A-Z0-9\s]", "", s)
    return re.sub(r"\s+", " ", s).strip()

def add_column_if_missing(cur, table, col, decl):
    cols = {r[1] for r in cur.execute(f"PRAGMA table_info('{table}')")}
    if col not in cols:
        cur.execute(f"ALTER TABLE {table} ADD COLUMN {col} {decl}")
        print(f"  + {table}.{col}")

def main():
    conn = sqlite3.connect(DB)
    cur = conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL")

    print("── 1. schema ──")
    add_column_if_missing(cur, "medicine", "mrp", "REAL")
    add_column_if_missing(cur, "medicine", "pack_size", "TEXT")
    add_column_if_missing(cur, "medicine", "is_discontinued", "INTEGER DEFAULT 0")
    add_column_if_missing(cur, "medicine", "gst_pct", "REAL")
    conn.commit()

    print("── 2. A-Z dataset: mrp / pack_size / is_discontinued ──")
    t0 = time.time()
    updates = []
    with open(AZ_CSV, encoding="utf-8", errors="replace") as f:
        reader = csv.reader(f)
        header = next(reader)
        # header has a mojibake price column ("price(â‚¹)") — locate by position
        idx = {re.sub(r"[^a-z_0-9]", "", h.lower()): i for i, h in enumerate(header)}
        i_id = idx["id"]
        i_price = next(i for k, i in idx.items() if k.startswith("price"))
        i_disc = idx["is_discontinued"]
        i_pack = idx["pack_size_label"]
        for row in reader:
            try:
                mid = int(row[i_id])
                price = float(row[i_price]) if row[i_price] else None
            except (ValueError, IndexError):
                continue
            pack = row[i_pack].strip() or None
            disc = 1 if row[i_disc].strip().upper() == "TRUE" else 0
            updates.append((price, pack, disc, mid))
    # id-joined update; the id column of the A-Z csv is what seeded medicine.id
    cur.executemany(
        "UPDATE medicine SET mrp=?, pack_size=?, is_discontinued=? WHERE id=?", updates)
    conn.commit()
    n = cur.execute("SELECT COUNT(*) FROM medicine WHERE mrp IS NOT NULL").fetchone()[0]
    print(f"  {len(updates)} csv rows → {n} medicines now have MRP  ({time.time()-t0:.1f}s)")

    print("── 3. HSN master: gst_pct + live distributor MRP (exact name match) ──")
    t0 = time.time()
    master = {}
    with open(HSN_CSV, encoding="utf-8", errors="replace") as f:
        for row in csv.DictReader(f):
            key = clean_name(row.get("Name", ""))
            if len(key) <= 3:
                continue
            try:
                gst = float(row.get("SGST") or 0) + float(row.get("CGST") or 0)
            except ValueError:
                gst = 0.0
            try:
                mrp = float(row.get("M.R.P.") or 0)
            except ValueError:
                mrp = 0.0
            if key not in master:                # first wins (file is A→Z by company)
                master[key] = (gst or None, mrp if mrp > 0 else None)
    gst_updates, mrp_updates = [], []
    for mid, name in cur.execute("SELECT id, name FROM medicine"):
        hit = master.get(clean_name(name))
        if not hit:
            continue
        gst, mrp = hit
        if gst:
            gst_updates.append((gst, mid))
        if mrp:
            mrp_updates.append((mrp, mid))
    cur.executemany("UPDATE medicine SET gst_pct=? WHERE id=?", gst_updates)
    cur.executemany("UPDATE medicine SET mrp=? WHERE id=?", mrp_updates)
    conn.commit()
    print(f"  gst_pct on {len(gst_updates)}, distributor MRP override on "
          f"{len(mrp_updates)} medicines  ({time.time()-t0:.1f}s)")

    print("── 4. FTS5 full-text search index ──")
    t0 = time.time()
    cur.execute("DROP TABLE IF EXISTS medicine_fts")
    cur.execute("""
        CREATE VIRTUAL TABLE medicine_fts USING fts5(
            name, composition,
            content='medicine', content_rowid='id',
            tokenize='unicode61 remove_diacritics 2'
        )""")
    cur.execute("INSERT INTO medicine_fts(rowid, name, composition) "
                "SELECT id, name, COALESCE(composition,'') FROM medicine")
    # keep the index in sync with future inserts/updates/deletes
    cur.executescript("""
        DROP TRIGGER IF EXISTS medicine_ai;
        DROP TRIGGER IF EXISTS medicine_ad;
        DROP TRIGGER IF EXISTS medicine_au;
        CREATE TRIGGER medicine_ai AFTER INSERT ON medicine BEGIN
            INSERT INTO medicine_fts(rowid, name, composition)
            VALUES (new.id, new.name, COALESCE(new.composition,''));
        END;
        CREATE TRIGGER medicine_ad AFTER DELETE ON medicine BEGIN
            INSERT INTO medicine_fts(medicine_fts, rowid, name, composition)
            VALUES ('delete', old.id, old.name, COALESCE(old.composition,''));
        END;
        CREATE TRIGGER medicine_au AFTER UPDATE ON medicine BEGIN
            INSERT INTO medicine_fts(medicine_fts, rowid, name, composition)
            VALUES ('delete', old.id, old.name, COALESCE(old.composition,''));
            INSERT INTO medicine_fts(rowid, name, composition)
            VALUES (new.id, new.name, COALESCE(new.composition,''));
        END;
    """)
    conn.commit()
    n = cur.execute("SELECT COUNT(*) FROM medicine_fts").fetchone()[0]
    print(f"  indexed {n} medicines  ({time.time()-t0:.1f}s)")

    cur.execute("ANALYZE")
    conn.commit()
    conn.close()
    print("done.")

if __name__ == "__main__":
    sys.exit(main())
