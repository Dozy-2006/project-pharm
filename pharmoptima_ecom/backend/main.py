"""
PharmOptima E-Commerce Backend
Runs on port 8001 alongside the core ERP (port 8000).
Shares the same SQLite database.
"""
import os, sys
from contextlib import asynccontextmanager
from datetime import datetime

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded
from loguru import logger
from dotenv import load_dotenv

load_dotenv()

from models.schema import create_ecom_tables
from routers.catalog import router as catalog_router
from routers.auth import router as auth_router
from routers.orders import router as orders_router
from routers.prescriptions import router as prescriptions_router
from routers.delivery import router as delivery_router

# ── Logging ────────────────────────────────────────────────────────────────────
logger.remove()
logger.add(sys.stderr,
           format="<green>{time:HH:mm:ss}</green> | <level>{level}</level> | <cyan>ECOM</cyan> {message}",
           level="INFO", colorize=True)

# ── Rate limiter ───────────────────────────────────────────────────────────────
limiter = Limiter(key_func=get_remote_address, default_limits=["300/minute"])

_CORS_ORIGINS = [o.strip() for o in os.getenv(
    "ECOM_CORS_ORIGINS",
    "http://localhost:5174,http://localhost:3001,http://localhost:5173"
).split(",") if o.strip()]


@asynccontextmanager
async def lifespan(app: FastAPI):
    create_ecom_tables()
    logger.info("PharmOptima E-Commerce started — tables ready")
    yield
    logger.info("PharmOptima E-Commerce shutting down")

app = FastAPI(
    title="PharmOptima E-Commerce API",
    version="1.0.0",
    description="Patient-facing storefront API — medicines, orders, prescriptions, delivery",
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

# ── Global error handlers ──────────────────────────────────────────────────────
@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"error": "Validation error", "detail": exc.errors()})

@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    logger.exception(f"Unhandled error: {exc}")
    return JSONResponse(status_code=500, content={"error": "Internal server error"})

# ── Routers (must come before any app.mount calls) ────────────────────────────
app.include_router(catalog_router,       prefix="/api/catalog",        tags=["Catalog"])
app.include_router(auth_router,          prefix="/api/auth",           tags=["Auth"])
app.include_router(orders_router,        prefix="/api/orders",         tags=["Orders"])
app.include_router(prescriptions_router, prefix="/api/prescriptions",  tags=["Prescriptions"])
app.include_router(delivery_router,      prefix="/api/delivery",       tags=["Delivery"])

# NOTE: uploads are deliberately NOT static-mounted — prescription images are
# health data and are served only via the authenticated
# GET /api/prescriptions/{id}/file endpoint (owner or pharmacy staff).

@app.get("/health", tags=["ops"])
def health():
    return {"status": "ok", "service": "pharmoptima-ecom", "timestamp": datetime.utcnow().isoformat()}

@app.get("/readiness", tags=["ops"])
def readiness():
    try:
        from models.schema import engine
        from sqlmodel import Session, text
        with Session(engine) as s:
            s.exec(text("SELECT 1"))
        return {"status": "ready", "db": "ok"}
    except Exception as e:
        return JSONResponse(status_code=503, content={"status": "not_ready", "db": str(e)})
