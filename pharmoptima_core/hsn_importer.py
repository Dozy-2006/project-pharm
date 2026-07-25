import csv
import re
import sqlite3

def clean_name(name_str):
    if not isinstance(name_str, str):
        return ""
    name = name_str.upper().strip()
    name = re.sub(r'\s*\d+(\.\d+)?[A-Z]*\s*(TAB|CAP|SYP|OINT|INJ|DROPS).*', '', name)
    name = re.sub(r'[^A-Z0-9\s]', '', name)
    return name.strip()

def import_hsn_codes():
    print("Loading HSN Master into memory...")
    hsn_map = {}
    with open("hsncodemaster.csv", "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            raw_name = row.get("Name", "")
            hsn = row.get("HSNCode", "").strip()
            if raw_name and hsn:
                base_name = clean_name(raw_name)
                if len(base_name) > 3:
                    hsn_map[base_name] = hsn

    print(f"Loaded {len(hsn_map)} unique fuzzy mapping keys from HSN master.")
    
    # Use raw sqlite3 for massive speedup over SQLModel for 300,000 rows
    conn = sqlite3.connect("database.db")
    cursor = conn.cursor()
    
    print("Fetching all Edge DB medicines...")
    cursor.execute("SELECT id, name FROM medicine")
    medicines = cursor.fetchall()
    
    updates = []
    match_count = 0
    print("Calculating fuzzy matches in memory...")
    
    for med_id, med_name in medicines:
        base = clean_name(med_name)
        matched_hsn = None
        
        # 1. Exact Match on cleaned noun
        if base in hsn_map:
            matched_hsn = hsn_map[base]
        else:
            # 2. Fast O(N) sliding window prefix match against the Hash Map
            # Instead of iterating 18,000 HSN keys (O(N*M)), we iterate the string length (O(N*K))
            med_name_upper = str(med_name).upper()
            words = med_name_upper.split()
            if words:
                # Most HSN mappings are the first word or first two words (e.g. 'PARACETAMOL', 'AMOXICILLIN CLAVULANATE')
                w1 = words[0]
                w12 = " ".join(words[:2]) if len(words) > 1 else ""
                
                if w12 and w12 in hsn_map:
                    matched_hsn = hsn_map[w12]
                elif w1 in hsn_map:
                    matched_hsn = hsn_map[w1]
                else:
                    # Fallback single word slice loop for partial names (up to length 15)
                    for i in range(min(15, len(w1)), 3, -1):
                        prefix = w1[:i]
                        if prefix in hsn_map:
                            matched_hsn = hsn_map[prefix]
                            break
                            
        if matched_hsn:
            updates.append((matched_hsn, med_id))
            match_count += 1
            
    print(f"Found {match_count} HSN overlaps. Committing bulk update to database...")
    cursor.executemany("UPDATE medicine SET hsn_code = ? WHERE id = ?", updates)
    conn.commit()
    conn.close()
    print("HSN Mapping Complete.")

if __name__ == "__main__":
    import_hsn_codes()
