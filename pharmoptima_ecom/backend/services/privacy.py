"""
Privacy helpers (DPDP Act hygiene).
"""


def mask_phone(phone: str) -> str:
    """98765 43210 → 98xxxxx210 — safe for logs."""
    p = (phone or "").strip()
    if len(p) < 6:
        return "xxx"
    return f"{p[:2]}{'x' * (len(p) - 5)}{p[-3:]}"
