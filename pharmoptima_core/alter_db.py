import sqlite3

conn = sqlite3.connect("database.db")
cursor = conn.cursor()

try:
    cursor.execute("ALTER TABLE batch ADD COLUMN mrp FLOAT;")
except Exception as e:
    print(e)
try:
    cursor.execute("ALTER TABLE batch ADD COLUMN p_rate FLOAT;")
except Exception as e:
    print(e)
try:
    cursor.execute("ALTER TABLE batch ADD COLUMN gst_percentage FLOAT;")
except Exception as e:
    print(e)

# Backfill some random data for existing batches
cursor.execute("UPDATE batch SET mrp = quantity * 2.5, p_rate = quantity * 1.8, gst_percentage = 12.0 WHERE mrp IS NULL;")
conn.commit()
conn.close()
print("Database schema migration complete.")
