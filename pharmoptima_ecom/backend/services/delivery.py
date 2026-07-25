"""
Shiprocket delivery integration.
Handles token auth, order creation and tracking.
Falls back to mock responses when credentials are not configured.
"""
import os
from datetime import datetime, timedelta
import httpx
from loguru import logger

_EMAIL    = os.getenv("SHIPROCKET_EMAIL", "")
_PASSWORD = os.getenv("SHIPROCKET_PASSWORD", "")
_BASE     = "https://apiv2.shiprocket.in/v1/external"

_token_cache: dict = {"token": None, "expires_at": None}


async def _get_token() -> str | None:
    if not _EMAIL or not _PASSWORD:
        return None
    now = datetime.utcnow()
    if _token_cache["token"] and _token_cache["expires_at"] > now:
        return _token_cache["token"]
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            res = await client.post(f"{_BASE}/auth/login",
                                    json={"email": _EMAIL, "password": _PASSWORD})
            data = res.json()
            _token_cache["token"] = data.get("token")
            _token_cache["expires_at"] = now + timedelta(days=9)
            return _token_cache["token"]
    except Exception as e:
        logger.error(f"Shiprocket auth failed: {e}")
        return None


async def create_shipment(order: dict) -> dict:
    """
    order = {order_no, patient_name, phone, address, city, pincode, items, total}
    Returns {shipment_id, tracking_url, estimated_delivery}
    """
    token = await _get_token()
    if not token:
        logger.warning("Shiprocket not configured — mock shipment")
        return {
            "shipment_id": f"MOCK-{order['order_no']}",
            "tracking_url": f"https://shiprocket.co/tracking/MOCK-{order['order_no']}",
            "estimated_delivery": (datetime.utcnow() + timedelta(days=2)).date().isoformat(),
            "mock": True,
        }
    payload = {
        "order_id": order["order_no"],
        "order_date": datetime.utcnow().strftime("%Y-%m-%d %H:%M"),
        "pickup_location": "Primary",
        "billing_customer_name": order["patient_name"],
        "billing_phone": order["phone"],
        "billing_address": order["address"],
        "billing_city": order["city"],
        "billing_pincode": order["pincode"],
        "billing_state": order.get("state", "Tamil Nadu"),
        "billing_country": "India",
        "shipping_is_billing": True,
        "order_items": [
            {
                "name": i["medicine_name"],
                "sku": str(i["medicine_id"]),
                "units": int(i["quantity"]),
                "selling_price": str(i["rate"]),
            }
            for i in order["items"]
        ],
        "payment_method": "Prepaid" if order.get("payment_status") == "PAID" else "COD",
        "sub_total": order["total"],
        "length": 15, "breadth": 10, "height": 10, "weight": 0.5,
    }
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            res = await client.post(
                f"{_BASE}/orders/create/adhoc",
                json=payload,
                headers={"Authorization": f"Bearer {token}"},
            )
            data = res.json()
            shipment_id = data.get("shipment_id", "")
            return {
                "shipment_id": str(shipment_id),
                "tracking_url": f"https://shiprocket.co/tracking/{shipment_id}",
                "estimated_delivery": (datetime.utcnow() + timedelta(days=2)).date().isoformat(),
            }
    except Exception as e:
        logger.error(f"Shiprocket create_shipment failed: {e}")
        raise


async def get_tracking(shipment_id: str) -> dict:
    token = await _get_token()
    if not token:
        return {"status": "In Transit", "location": "Chennai Hub", "mock": True}
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            res = await client.get(
                f"{_BASE}/courier/track/shipment/{shipment_id}",
                headers={"Authorization": f"Bearer {token}"},
            )
            return res.json()
    except Exception as e:
        logger.error(f"Shiprocket tracking failed: {e}")
        return {"error": str(e)}
