# PharmOptima

A full-stack pharmacy management platform built for independent pharmacies in Tamil Nadu. Combines a B2B ERP (billing, inventory, returns) with a D2C e-commerce storefront, hyperlocal delivery management, and a patented intelligent drug returns engine.

---

## Architecture

| Service | Port | Stack | Purpose |
|---|---|---|---|
| **Core ERP API** | 8000 | FastAPI · SQLite WAL | Billing, inventory, HSN/GST, returns, DROP engine |
| **E-com API** | 8001 | FastAPI · SQLModel | Orders, patients, Cashfree PG, hyperlocal delivery |
| **ERP UI** | 5173 | React · Vite · Tailwind | Pharmacy staff portal — sales, stock, online orders |
| **Storefront** | 5174 | React · Vite · Tailwind | Customer-facing medicine shop |

All four services share a single SQLite database (`database.db`) via WAL mode.

---

## Getting Started

### Prerequisites
- Python 3.11+ with `venv`
- Node.js 18+

### Core ERP API (port 8000)
```bash
cd pharmoptima_core
./venv/Scripts/python.exe -m uvicorn main:app --port 8000 --reload
```

### E-commerce API (port 8001)
```bash
cd pharmoptima_ecom/backend
./venv/Scripts/python.exe -m uvicorn main:app --port 8001 --reload
```

### ERP UI (port 5173)
```bash
cd pharmoptima_ui
npm install
npm run dev
```

### Storefront (port 5174)
```bash
cd pharmoptima_ecom/storefront
npm install
npm run dev
```

---

## Features

### Core ERP
- **Billing & Sales** — GST-compliant POS with HSN code lookup (250k+ medicines)
- **Inventory** — Batch-level stock management, expiry tracking, FIFO valuation
- **Marg Import** — Direct CSV import from Marg ERP (`marg_importer.py`)
- **OCR Ingest** — Fuzzy-match purchase invoices against catalogue (O↔0 repair)
- **Returns & Seals** — Per-manifest chain-hash seals; Consignment cartons with Merkle-root seals; scan-to-advance

### DROP Engine *(patented)*
- EWMA velocity → Return-Risk Index (RRI; lock threshold ≥ 55)
- CVPC credit-decay + optimal-return-date sweep
- ADIL (Adaptive Dynamic Inventory Lock) — prevents restocking of high-risk batches

### E-commerce Storefront
- OTP-based patient login (no password)
- Medicine search across 254k SKUs (shows only in-stock items)
- Cart → Checkout → **Cashfree PG v4** (server-side payment verification)
- Prescription upload support
- Order history with real-time tracking

### Hyperlocal Delivery (Swiggy-style)
- Pharmacy manages its own rider fleet (no third-party courier)
- **Rider phone page** (`/rider`) — mobile-optimised browser page; no app needed
- Live GPS sharing via `navigator.geolocation.watchPosition()`
- **OTP-verified handover** — 4-digit OTP, server-enforced; wrong OTP → rejected
- COD auto-marked PAID on OTP completion
- Patient live-tracking card refreshes every 15 seconds

---

## Key Files

```
pharmoptima_core/
  main.py                    — FastAPI app, routers
  engine/drop.py             — DROP returns engine
  routers/returns.py         — Seal/consignment endpoints
  ocr/ingest.py              — OCR invoice ingest
  seed_real_data.py          — 18 real pharmacies/distributors seed
  seed_senthil_stock.py      — Senthil Medical Stores stock seed

pharmoptima_ecom/
  backend/
    routers/orders.py        — Place order, Cashfree confirm, dispatch
    routers/delivery.py      — Rider management, GPS, OTP handover
    services/payment.py      — Cashfree PG v4 integration
    models/schema.py         — OnlineOrder, DeliveryAgent, Patient tables
  storefront/src/
    CheckoutPage.jsx         — Cashfree SDK checkout
    OrdersPage.jsx           — Orders list + live delivery tracking
    RiderPage.jsx            — Rider phone page (/rider)

pharmoptima_ui/src/
  OnlineOrders.jsx           — ERP online orders tab (dispatch, rider assign)
```

---

## Environment Variables

### pharmoptima_ecom/backend/.env
```env
PHARMOPTIMA_ADMIN_KEY=PHARMOPTIMA@SECRET2024
ECOM_CORS_ORIGINS=http://localhost:5173,http://localhost:5174
CASHFREE_CLIENT_ID=           # leave blank for mock/dev mode
CASHFREE_CLIENT_SECRET=
CASHFREE_ENV=sandbox
```

### pharmoptima_core/.env
```env
PHARMOPTIMA_ADMIN_KEY=PHARMOPTIMA@SECRET2024
```

---

## Data

- **254,000 medicines** — sourced from Kaggle 1mg dataset (`raw_medicines.csv`)
- **18 seeded businesses** — real Tirunelveli / Nagercoil / Eruvadi / Valliyur / Kalakkad pharmacies, distributors, and manufacturers
- **Senthil Medical Stores** (Eruvadi) — primary test pharmacy; 51 SEN-* batches with real MRPs

Seed scripts:
```bash
cd pharmoptima_core
./venv/Scripts/python.exe seed_real_data.py
./venv/Scripts/python.exe seed_senthil_stock.py
```

---

## IP / Patent

`DROP_Patent_Specification.md` — Provisional patent specification for the **Dynamic Returns Optimisation Protocol (DROP)** engine. Filed under Indian Patent Office guidelines (§3(k) / Ferid Allani patentability basis for software-implemented technical effects).

---

## Tech Stack

- **Backend** — Python 3.11, FastAPI, SQLModel, SQLite WAL, Loguru
- **Frontend** — React 18, Vite, Tailwind CSS, Lucide icons
- **Payments** — Cashfree PG v4 (server-side `payment_session_id` flow)
- **Delivery** — Pharmacy-owned fleet; browser GPS; OTP handover

---

## License

Proprietary — © 2026 PharmOptima Solutions. All rights reserved.
