import csv
import os
from datetime import datetime
from sqlmodel import Session, create_engine, select
from models.schema import Medicine, Batch

def parse_expiry(expiry_str: str):
    """Parses Marg 'MM/YYYY' expiry format into a date object representing the last day of the month or 1st day."""
    try:
        # Assuming format MM/YYYY, default to 1st of the month
        dt = datetime.strptime(expiry_str.strip(), "%m/%Y")
        return dt.date()
    except ValueError:
        return None

def sync_marg_inventory(csv_file: str):
    sqlite_file_name = "database.db"
    sqlite_url = f"sqlite:///{sqlite_file_name}"
    engine = create_engine(sqlite_url, echo=False)
    
    if not os.path.exists(csv_file):
        print(f"Marg export file {csv_file} not found.")
        return

    print(f"Syncing inventory from Marg Export: {csv_file}")
    
    with Session(engine) as session:
        with open(csv_file, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            updated_count = 0
            new_count = 0
            
            for row in reader:
                description = row["Description"].strip()
                batch_no = row["Batch"].strip()
                stock = int(row["Stock"])
                mrp = float(row["M.R.P."])
                pur_rate = float(row["PurRate"])
                expiry = parse_expiry(row["Expiry"])
                
                # 1. Find or Create Medicine
                # A robust integration would use the Vernacular Acoustic Engine here for fuzzy matching, 
                # but for direct Marg sync we try exact match first
                statement = select(Medicine).where(Medicine.name == description)
                medicine = session.exec(statement).first()
                
                if not medicine:
                    print(f"Adding new medicine from Marg: {description}")
                    medicine = Medicine(name=description, brand="Unknown", category="allopathy")
                    session.add(medicine)
                    session.commit()
                    session.refresh(medicine)
                
                # 2. Find or Create Batch
                batch_stmt = select(Batch).where(Batch.batch_id == batch_no).where(Batch.medicine_id == medicine.id)
                batch = session.exec(batch_stmt).first()
                
                if batch:
                    # Update stock and prices
                    batch.quantity = stock
                    batch.mrp = mrp
                    batch.p_rate = pur_rate
                    # Expiry updates if valid
                    if expiry:
                        batch.expiry_date = expiry
                    updated_count += 1
                else:
                    # Create new batch
                    if not expiry:
                        print(f"Skipping Batch {batch_no} due to invalid expiry: {row['Expiry']}")
                        continue
                        
                    batch = Batch(
                        batch_id=batch_no,
                        medicine_id=medicine.id,
                        quantity=stock,
                        expiry_date=expiry,
                        purchase_date=datetime.now().date(), # Assuming imported today
                        mrp=mrp,
                        p_rate=pur_rate
                    )
                    session.add(batch)
                    new_count += 1
            
            session.commit()
            print(f"Marg Sync Complete: {new_count} new batches created, {updated_count} batches updated.")

if __name__ == "__main__":
    sync_marg_inventory("marg_export.csv")
