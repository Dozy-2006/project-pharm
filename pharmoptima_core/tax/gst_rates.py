import os
from typing import Optional, List, Dict

# Minimal HSN prefix mapping for pharma based on CBIC GST rate schedule
# Source: CBIC GST Goods & Services Rates (Schedule II - 12%) lines for Chapter 30
# https://cbic-gst.gov.in/gst-goods-services-rates.html
GST_RATE_PREFIXES: List[Dict[str, str]] = [
    {"prefix": "3002", "rate": "12", "source": "CBIC GST rates (Chapter 30)"},
    {"prefix": "3003", "rate": "12", "source": "CBIC GST rates (Chapter 30)"},
    {"prefix": "3004", "rate": "12", "source": "CBIC GST rates (Chapter 30)"},
    {"prefix": "3005", "rate": "12", "source": "CBIC GST rates (Chapter 30)"},
    {"prefix": "3006", "rate": "12", "source": "CBIC GST rates (Chapter 30)"},
]

def _load_exempt_prefixes() -> List[str]:
    raw = os.getenv("GST_EXEMPT_PREFIXES", "")
    prefixes = [p.strip() for p in raw.split(",") if p.strip()]
    return prefixes

def get_gst_rate(hsn_code: Optional[str]) -> float:
    if not hsn_code:
        return 0.0
    code = "".join(ch for ch in str(hsn_code) if ch.isdigit())
    if not code:
        return 0.0
    for prefix in _load_exempt_prefixes():
        if code.startswith(prefix):
            return 0.0

    best_rate = 0.0
    best_len = 0
    for entry in GST_RATE_PREFIXES:
        prefix = entry["prefix"]
        if code.startswith(prefix) and len(prefix) > best_len:
            best_len = len(prefix)
            best_rate = float(entry["rate"])

    return best_rate

def get_gst_breakup(hsn_code: Optional[str], amount: float, is_interstate: bool = False, override_rate: Optional[float] = None):
    rate = override_rate if override_rate is not None else get_gst_rate(hsn_code)
    if not rate or amount <= 0:
        return {"rate": 0.0, "total_tax": 0.0, "cgst": 0.0, "sgst": 0.0, "igst": 0.0, "is_exempt": True}
    tax_amount = amount * (rate / 100)
    if is_interstate:
        return {"rate": rate, "total_tax": tax_amount, "cgst": 0.0, "sgst": 0.0, "igst": tax_amount, "is_exempt": False}
    half = tax_amount / 2
    return {"rate": rate, "total_tax": tax_amount, "cgst": half, "sgst": half, "igst": 0.0, "is_exempt": False}
