"""
Cashfree Payments (PG v4) service.
- create_order()      → creates a Cashfree order, returns payment_session_id
                        for the cashfree-js checkout on the storefront
- get_order_status()  → server-side source of truth after checkout returns
- verify_webhook()    → HMAC-SHA256 validation of Cashfree webhook payload

Dev mode: if CASHFREE_CLIENT_ID is unset, mock objects are returned so the
full order flow works without credentials.
"""
import os, hmac, hashlib, base64
from loguru import logger

_CLIENT_ID     = os.getenv("CASHFREE_CLIENT_ID", "")
_CLIENT_SECRET = os.getenv("CASHFREE_CLIENT_SECRET", "")
_ENV           = os.getenv("CASHFREE_ENV", "sandbox").lower()   # sandbox | production
_API_VERSION   = "2023-08-01"

_BASE = "https://api.cashfree.com/pg" if _ENV == "production" else "https://sandbox.cashfree.com/pg"


def _headers() -> dict:
    return {
        "x-client-id": _CLIENT_ID,
        "x-client-secret": _CLIENT_SECRET,
        "x-api-version": _API_VERSION,
        "Content-Type": "application/json",
    }


def is_configured() -> bool:
    return bool(_CLIENT_ID and _CLIENT_SECRET)


def create_order(amount_rupees: float, order_no: str,
                 customer_id: str, customer_phone: str,
                 customer_name: str = "", notes: dict | None = None) -> dict:
    """
    Creates a Cashfree PG order.
    Returns {"cf_order_id", "payment_session_id", "mock"?}.
    The storefront passes payment_session_id to cashfree.checkout().
    """
    if not is_configured():
        logger.warning("Cashfree not configured — returning mock order")
        return {
            "cf_order_id": f"mock_cf_{order_no}",
            "payment_session_id": f"mock_session_{order_no}",
            "mock": True,
        }
    import httpx
    payload = {
        "order_id": order_no,
        "order_amount": round(float(amount_rupees), 2),
        "order_currency": "INR",
        "customer_details": {
            "customer_id": str(customer_id),
            "customer_phone": customer_phone,
            "customer_name": customer_name or "Customer",
        },
        "order_note": (notes or {}).get("note", "PharmOptima medicine order"),
    }
    resp = httpx.post(f"{_BASE}/orders", json=payload, headers=_headers(), timeout=15)
    if resp.status_code not in (200, 201):
        logger.error(f"Cashfree create order failed [{resp.status_code}]: {resp.text[:300]}")
        raise RuntimeError(f"Cashfree order creation failed ({resp.status_code})")
    data = resp.json()
    logger.info(f"Cashfree order created: {data.get('cf_order_id')} for {order_no}")
    return {
        "cf_order_id": str(data.get("cf_order_id", "")),
        "payment_session_id": data.get("payment_session_id", ""),
    }


def get_order_status(order_no: str) -> dict:
    """
    Server-side payment verification: GET /pg/orders/{order_id}.
    Returns {"paid": bool, "status": str, "cf_payment_id": str|None}.
    Mock mode reports paid=True so the dev flow completes.
    """
    if not is_configured():
        return {"paid": True, "status": "PAID", "cf_payment_id": f"mock_pay_{order_no}", "mock": True}
    import httpx
    resp = httpx.get(f"{_BASE}/orders/{order_no}", headers=_headers(), timeout=15)
    if resp.status_code != 200:
        logger.error(f"Cashfree order status failed [{resp.status_code}]: {resp.text[:300]}")
        return {"paid": False, "status": "UNKNOWN", "cf_payment_id": None}
    data = resp.json()
    status = data.get("order_status", "UNKNOWN")       # ACTIVE | PAID | EXPIRED | TERMINATED
    return {"paid": status == "PAID", "status": status, "cf_payment_id": None}


def verify_webhook(body: bytes, signature: str, timestamp: str) -> bool:
    """Cashfree webhook: signature = base64(HMAC-SHA256(timestamp + body, secret))."""
    if not _CLIENT_SECRET:
        logger.warning("Cashfree secret not set — skipping webhook HMAC (dev mode)")
        return True
    signed = (timestamp or "") + body.decode("utf-8")
    expected = base64.b64encode(
        hmac.new(_CLIENT_SECRET.encode(), signed.encode(), hashlib.sha256).digest()
    ).decode()
    return hmac.compare_digest(expected, signature or "")
