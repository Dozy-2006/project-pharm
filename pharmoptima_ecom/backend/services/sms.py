"""
SMS delivery abstraction — one place to swap gateways.
MSG91 when MSG91_AUTH_KEY is configured; otherwise messages are logged only.

expose_dev_otp() controls whether OTPs are echoed back in API responses:
only when no real gateway is configured AND ECOM_EXPOSE_DEV_OTP=1. Production
with SMS keys never leaks OTPs regardless of the env flag.
"""
import os
from loguru import logger

from services.privacy import mask_phone


def is_configured() -> bool:
    return bool(os.getenv("MSG91_AUTH_KEY"))


def expose_dev_otp() -> bool:
    return not is_configured() and os.getenv("ECOM_EXPOSE_DEV_OTP", "0") == "1"


def send_sms(phone: str, message: str) -> bool:
    key = os.getenv("MSG91_AUTH_KEY", "")
    if not key:
        logger.info(f"[SMS mock] to {mask_phone(phone)}: {message}")
        return False
    import httpx
    try:
        httpx.get(
            "https://api.msg91.com/api/sendhttp.php",
            params={
                "authkey": key,
                "mobiles": phone,
                "message": message,
                "sender": os.getenv("MSG91_SENDER_ID", "PHARMO"),
                "route": "4", "country": "91",
            },
            timeout=5,
        )
        return True
    except Exception as e:
        logger.warning(f"SMS send failed for {mask_phone(phone)}: {e}")
        return False


def send_otp(phone: str, otp: str) -> bool:
    return send_sms(phone, f"Your PharmOptima OTP is {otp}. Valid for 5 minutes.")
