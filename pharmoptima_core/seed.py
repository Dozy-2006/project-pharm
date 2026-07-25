import csv
import os
from sqlmodel import Session, create_engine, select, SQLModel
from models.schema import Medicine, Batch, MedicineAlias
from datetime import date, timedelta
import random
import jellyfish
import re

def seed_database():
    sqlite_file_name = "database.db"
    sqlite_url = f"sqlite:///{sqlite_file_name}"

    engine = create_engine(sqlite_url, echo=False)
    
    # Create tables if they don't exist
    SQLModel.metadata.create_all(engine)
    
    csv_path = "raw_medicines.csv"
    if not os.path.exists(csv_path):
        print(f"File {csv_path} not found.")
        return

    print("Seeding database with real products from CSV...")
    
    with Session(engine) as session:
        # Check if already seeded
        if session.exec(select(Medicine)).first():
            print("Database already contains medicines. Clearing database to re-seed all records...")
            # We will just drop and recreate
            SQLModel.metadata.drop_all(engine)
            SQLModel.metadata.create_all(engine)
            
        count = 0
        with open(csv_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                name = row["name"]
                normalized = re.sub(r"\s+", " ", re.sub(r"[^a-zA-Z0-9]+", " ", name)).strip().lower()
                try:
                    primary, secondary = jellyfish.double_metaphone(name)
                except Exception:
                    primary = jellyfish.metaphone(name)
                    secondary = ""
                med = Medicine(
                    name=name,
                    brand=row.get("manufacturer_name", "Unknown") if row.get("manufacturer_name") else "Unknown",
                    category=row.get("type", "allopathy") if row.get("type") else "allopathy",
                    composition=row.get("short_composition1", ""),
                    normalized_name=normalized,
                    phonetic_primary=primary or "",
                    phonetic_secondary=secondary or ""
                )
                session.add(med)
                count += 1
                
                # We also need to seed some batches for the DROP engine to find
                # Let's create a random batch for every 1000th medicine to not bloat inventory
                if count % 1000 == 0:
                    b = Batch(
                        batch_id=f"MARG-BATCH-{count}",
                        medicine_id=count,
                        quantity=random.randint(50, 500),
                        purchase_date=date.today() - timedelta(days=random.randint(10, 200)),
                        expiry_date=date.today() + timedelta(days=random.randint(30, 400))
                    )
                    session.add(b)

                if count % 10000 == 0:
                    session.commit()
                    print(f"Loaded {count} medicines...")
        
        session.commit()
        print(f"Successfully seeded {count} medicines and associated inventory batches into the database.")

if __name__ == "__main__":
    seed_database()
