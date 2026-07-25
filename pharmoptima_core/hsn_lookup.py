import csv
import os
import re
from functools import lru_cache

def _clean_name(name_str: str) -> str:
    if not isinstance(name_str, str):
        return ""
    name = name_str.upper().strip()
    name = re.sub(r"\s*\d+(\.\d+)?[A-Z]*\s*(TAB|CAP|SYP|OINT|INJ|DROPS).*", "", name)
    name = re.sub(r"[^A-Z0-9\s]", "", name)
    return name.strip()

@lru_cache(maxsize=1)
def _load_hsn_map():
    path = os.path.join(os.path.dirname(__file__), "hsncodemaster.csv")
    if not os.path.exists(path):
        return {}
    hsn_map = {}
    with open(path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            raw_name = row.get("Name", "") or row.get("name", "")
            raw_salt = row.get("Salt", "") or row.get("salt", "")
            hsn = (row.get("HSNCode", "") or row.get("hsn", "")).strip()
            if raw_name and hsn:
                base = _clean_name(raw_name)
                if len(base) > 3:
                    hsn_map[base] = hsn
            if raw_salt and hsn:
                salt = _clean_name(raw_salt)
                if len(salt) > 3 and salt not in hsn_map:
                    hsn_map[salt] = hsn
    return hsn_map

def map_hsn(medicine_name: str) -> str:
    hsn_map = _load_hsn_map()
    if not hsn_map:
        return ""
    base = _clean_name(medicine_name)
    if base in hsn_map:
        return hsn_map[base]
    words = base.split()
    if words:
        w1 = words[0]
        w12 = " ".join(words[:2]) if len(words) > 1 else ""
        if w12 and w12 in hsn_map:
            return hsn_map[w12]
        if w1 in hsn_map:
            return hsn_map[w1]
        for i in range(min(15, len(w1)), 3, -1):
            prefix = w1[:i]
            if prefix in hsn_map:
                return hsn_map[prefix]
    # Partial contains match (limited)
    if base:
        for key, hsn in hsn_map.items():
            if key in base or base in key:
                return hsn
    return ""
