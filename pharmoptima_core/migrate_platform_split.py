"""
One-time migration: move the control-plane tables (registeredcustomer,
loginauditlog) out of the operational database.db into data/platform/platform.db.

After this runs, the operational DB no longer contains any tenant license
keys or login audit records. Idempotent — safe to re-run.
"""
import os
import sqlite3

HERE = os.path.dirname(os.path.abspath(__file__))
MAIN_DB = os.path.join(HERE, "database.db")

from platform_db import PLATFORM_DB_PATH, create_platform_tables  # noqa: E402

TABLES = ["registeredcustomer", "loginauditlog"]


def table_exists(cur, name):
    return cur.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)
    ).fetchone() is not None


def main():
    create_platform_tables()
    main_conn = sqlite3.connect(MAIN_DB)
    plat_conn = sqlite3.connect(PLATFORM_DB_PATH)
    mcur, pcur = main_conn.cursor(), plat_conn.cursor()

    for table in TABLES:
        if not table_exists(mcur, table):
            print(f"{table}: not in main DB (already migrated)")
            continue
        rows = mcur.execute(f"SELECT * FROM {table}").fetchall()
        cols = [d[1] for d in mcur.execute(f"PRAGMA table_info({table})").fetchall()]
        col_list = ", ".join(cols)
        placeholders = ", ".join("?" for _ in cols)
        moved = 0
        for row in rows:
            # skip rows already present (idempotency on partial runs)
            exists = pcur.execute(
                f"SELECT 1 FROM {table} WHERE id = ?", (row[0],)).fetchone()
            if exists:
                continue
            pcur.execute(
                f"INSERT INTO {table} ({col_list}) VALUES ({placeholders})", row)
            moved += 1
        plat_conn.commit()
        mcur.execute(f"DROP TABLE {table}")
        main_conn.commit()
        print(f"{table}: {moved} rows moved to platform.db, table dropped from main DB")

    main_conn.execute("VACUUM")     # ensure dropped data isn't recoverable from free pages
    main_conn.commit()
    main_conn.close()
    plat_conn.close()
    print(f"done. control-plane data now only in {PLATFORM_DB_PATH}")


if __name__ == "__main__":
    main()
