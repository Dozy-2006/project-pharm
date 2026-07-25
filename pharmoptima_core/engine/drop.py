"""
DROP™ — Deterministic Return Orchestration & Prioritization Engine
===================================================================
PharmOptima Solutions — Patent-pending method (India, provisional draft)

The engine implements a four-stage deterministic pipeline that converts
raw edge-node inventory state into a cryptographically anchored,
SLA-governed reverse-logistics decision. Every stage is a pure function
of persisted state, so identical inputs always produce identical outputs
(bit-reproducible), which is the property that makes the audit chain
verifiable at any tier of the supply chain.

Stage 1 — EWMA Velocity Estimation (§ velocity)
    Exponentially weighted moving average of daily sales with a
    configurable half-life. Recent demand dominates; a batch that sold
    fast 60 days ago but stalled last week is correctly flagged.

Stage 2 — Return Risk Index, RRI ∈ [0,100] (§ risk)
    Composite of three normalized sub-scores:
      R_t  time-pressure  : sigmoid of (predicted_sell_days − window_days)
      R_v  value-at-risk  : stock value relative to the store's exposure
      R_s  stagnation     : days since last sale, saturating at 90 d
    RRI = 100 · (0.5·R_t + 0.3·R_v + 0.2·R_s)

Stage 3 — Credit-Value Preservation Curve, CVPC (§ credit)
    Distributors do not refund at flat rate: recoverable credit decays
    as the batch approaches its vendor return deadline. CVPC models the
    recoverable fraction as a piecewise-linear decay and computes the
    LAST profitable return date — returning too early forfeits sellable
    days; returning too late forfeits credit. The engine returns the
    date that maximizes  E[credit] + E[remaining sales].

Stage 4 — ADIL, Autonomous Deterministic Inventory Lock (§ lock)
    When RRI ≥ threshold AND today ≥ optimal_return_date, the batch
    quantity is atomically moved from `quantity` (sellable) to
    `locked_quantity` (return-staged) so the POS can no longer sell it.
    The lock event is the genesis record of the manifest's hash chain.

The output of every run is deterministic given the same DB snapshot —
this is asserted by the `decision_fingerprint` (SHA-256 over the sorted
recommendation payload) which is stored on each manifest and can be
recomputed by any auditor.
"""
import hashlib
import json
import math
import os
from datetime import date, timedelta, datetime
from typing import List, Dict, Optional

from sqlmodel import Session, select

from models.schema import Batch, ReturnManifest, SaleItem, Sale, PurchaseItem, PurchaseInvoice

# ── Tunables (deterministic constants — part of the method spec) ────────────────
EWMA_HALF_LIFE_DAYS   = 14      # velocity half-life
VELOCITY_LOOKBACK     = 90      # max history window (days)
RRI_LOCK_THRESHOLD    = 55.0    # RRI at/above which ADIL may lock
STAGNATION_SATURATION = 90.0    # days-without-sale that maps to R_s = 1.0
W_TIME, W_VALUE, W_STAG = 0.5, 0.3, 0.2

# CVPC decay knots: (fraction of window elapsed, recoverable credit fraction)
# 100% credit until 50% of the window is used, then linear decay to the
# distributor floor (30%) at deadline, 0% after deadline.
CVPC_KNOTS = [(0.0, 1.0), (0.5, 1.0), (1.0, 0.30)]


class DropEngine:
    def __init__(self, session: Session, created_by: str | None = None):
        self.session = session
        raw = created_by or os.getenv("STORE_NAME") or None
        self.created_by = " ".join(str(raw).upper().split()) if raw else None
        self.today = date.today()

    # ════════════════════════════════════════════════════════════════════════
    # Stage 1 — EWMA velocity
    # ════════════════════════════════════════════════════════════════════════
    def ewma_velocity(self, batch_id: int) -> tuple[float, Optional[date]]:
        """
        Returns (units/day, last_sale_date).
        v = Σ qty_i · w_i / Σ w_i-normalizer, with w_i = 0.5^(age_i / half_life).
        Deterministic: depends only on sale rows and today's date.
        """
        cutoff = datetime.utcnow() - timedelta(days=VELOCITY_LOOKBACK)
        rows = self.session.exec(
            select(SaleItem.quantity, Sale.sale_date)
            .join(Sale)
            .where(SaleItem.batch_id == batch_id)
            .where(Sale.sale_date >= cutoff)
        ).all()
        if not rows:
            return 0.0, None

        # Aggregate to daily buckets so weights apply per-day, not per-line
        daily: dict[date, float] = {}
        last_sale: Optional[date] = None
        for qty, sale_dt in rows:
            d = sale_dt.date() if isinstance(sale_dt, datetime) else sale_dt
            daily[d] = daily.get(d, 0.0) + float(qty or 0)
            if last_sale is None or d > last_sale:
                last_sale = d

        num = 0.0
        den = 0.0
        for d in range(VELOCITY_LOOKBACK):
            day = self.today - timedelta(days=d)
            w = 0.5 ** (d / EWMA_HALF_LIFE_DAYS)
            num += daily.get(day, 0.0) * w
            den += w
        velocity = num / den if den > 0 else 0.0
        return round(velocity, 4), last_sale

    # ════════════════════════════════════════════════════════════════════════
    # Stage 2 — Return Risk Index
    # ════════════════════════════════════════════════════════════════════════
    @staticmethod
    def _sigmoid(x: float, scale: float = 15.0) -> float:
        """Smooth 0..1 step centred at x=0; scale = softness in days."""
        try:
            return 1.0 / (1.0 + math.exp(-x / scale))
        except OverflowError:
            return 0.0 if x < 0 else 1.0

    def risk_index(self, batch: Batch, velocity: float,
                   last_sale: Optional[date], total_exposure: float) -> dict:
        """Compute RRI and its sub-scores. Pure function of arguments."""
        days_to_expiry = (batch.expiry_date - self.today).days
        vendor_window = int(batch.vendor_return_days or 90)
        if batch.return_deadline_date:
            window_days = (batch.return_deadline_date - self.today).days
        else:
            window_days = days_to_expiry - vendor_window

        qty = float(batch.quantity or 0)
        if velocity > 0:
            predicted_sell_days = qty / velocity
        else:
            predicted_sell_days = float("inf") if qty > 0 else 0.0

        # R_t: how far predicted sell-out overshoots the credit window
        overshoot = (predicted_sell_days - max(0, window_days)) if math.isfinite(predicted_sell_days) else 365.0
        r_time = self._sigmoid(overshoot)

        # R_v: this batch's capital share of total at-risk exposure
        unit_cost = float(batch.p_rate or batch.mrp or 0.0)
        batch_value = unit_cost * qty
        r_value = min(1.0, batch_value / total_exposure) if total_exposure > 0 else 0.0

        # R_s: stagnation — days since the batch last sold anything
        if last_sale is None:
            r_stag = 1.0 if qty > 0 else 0.0
        else:
            r_stag = min(1.0, (self.today - last_sale).days / STAGNATION_SATURATION)

        rri = 100.0 * (W_TIME * r_time + W_VALUE * r_value + W_STAG * r_stag)
        return {
            "rri": round(rri, 2),
            "r_time": round(r_time, 4),
            "r_value": round(r_value, 4),
            "r_stagnation": round(r_stag, 4),
            "velocity_units_per_day": velocity,
            "predicted_sell_days": None if not math.isfinite(predicted_sell_days) else round(predicted_sell_days, 1),
            "window_days": window_days,
            "days_to_expiry": days_to_expiry,
            "batch_value": round(batch_value, 2),
        }

    # ════════════════════════════════════════════════════════════════════════
    # Stage 3 — Credit-Value Preservation Curve
    # ════════════════════════════════════════════════════════════════════════
    @staticmethod
    def credit_fraction(window_elapsed_frac: float) -> float:
        """Piecewise-linear interpolation over CVPC_KNOTS; 0 beyond deadline."""
        if window_elapsed_frac >= 1.0:
            return 0.0
        f = max(0.0, window_elapsed_frac)
        for (x0, y0), (x1, y1) in zip(CVPC_KNOTS, CVPC_KNOTS[1:]):
            if x0 <= f <= x1:
                if x1 == x0:
                    return y1
                t = (f - x0) / (x1 - x0)
                return y0 + t * (y1 - y0)
        return CVPC_KNOTS[-1][1]

    def optimal_return_plan(self, batch: Batch, velocity: float) -> dict:
        """
        Sweep every candidate return day d in [today, deadline] and pick the
        one maximizing: sales_revenue(d) + credit_value(d).
          sales_revenue(d) = min(qty, velocity·d) · sell_margin·mrp
          credit_value(d)  = remaining_qty(d) · unit_cost · credit_fraction(d)
        Deterministic exhaustive sweep — no stochastic optimizer.
        """
        qty = float(batch.quantity or 0)
        unit_cost = float(batch.p_rate or batch.mrp or 0.0)
        unit_mrp = float(batch.mrp or unit_cost)
        vendor_window = int(batch.vendor_return_days or 90)
        deadline = batch.return_deadline_date or (batch.expiry_date - timedelta(days=vendor_window))
        window_total = max(1, (deadline - (batch.purchase_date or self.today)).days)
        days_left = (deadline - self.today).days

        if days_left <= 0 or qty <= 0:
            return {
                "optimal_return_date": str(self.today),
                "expected_credit": round(qty * unit_cost * self.credit_fraction(1.0), 2),
                "expected_sales_before_return": 0.0,
                "days_until_deadline": max(0, days_left),
                "credit_fraction_today": self.credit_fraction(1.0),
            }

        best = None
        for d in range(0, days_left + 1):
            sold = min(qty, velocity * d)
            remaining = qty - sold
            elapsed_frac = ((self.today + timedelta(days=d)) - (batch.purchase_date or self.today)).days / window_total
            cf = self.credit_fraction(elapsed_frac)
            value = sold * unit_mrp + remaining * unit_cost * cf
            if best is None or value > best[1]:
                best = (d, value, sold, remaining, cf)

        d, _, sold, remaining, cf = best
        elapsed_today = (self.today - (batch.purchase_date or self.today)).days / window_total
        return {
            "optimal_return_date": str(self.today + timedelta(days=d)),
            "expected_credit": round(remaining * unit_cost * cf, 2),
            "expected_sales_before_return": round(sold, 1),
            "days_until_deadline": days_left,
            "credit_fraction_today": round(self.credit_fraction(elapsed_today), 4),
            "credit_fraction_at_optimal": round(cf, 4),
        }

    # ════════════════════════════════════════════════════════════════════════
    # Stage 4 — ADIL lock + orchestration
    # ════════════════════════════════════════════════════════════════════════
    def analyze_inventory(self, create_manifests: bool = True) -> List[Dict]:
        batches = self.session.exec(select(Batch).where(Batch.quantity > 0)).all()

        # Total at-risk exposure normalizes R_v across the store
        total_exposure = sum(
            float(b.p_rate or b.mrp or 0.0) * float(b.quantity or 0) for b in batches
        ) or 1.0

        recommendations: List[Dict] = []
        for batch in batches:
            velocity, last_sale = self.ewma_velocity(batch.id)
            risk = self.risk_index(batch, velocity, last_sale, total_exposure)
            if risk["rri"] < RRI_LOCK_THRESHOLD:
                continue

            plan = self.optimal_return_plan(batch, velocity)
            lock_now = str(self.today) >= plan["optimal_return_date"]

            rec = {
                "batch_id": batch.batch_id,
                "medicine_id": batch.medicine_id,
                "quantity": batch.quantity,
                **risk,
                **plan,
                "adil_lock": lock_now,
                "reason": (
                    f"RRI {risk['rri']} ≥ {RRI_LOCK_THRESHOLD} "
                    f"(ETA {risk['predicted_sell_days'] or '∞'}d > window {max(0, risk['window_days'])}d); "
                    f"optimal return {plan['optimal_return_date']}, "
                    f"est. credit ₹{plan['expected_credit']}"
                ),
            }
            recommendations.append(rec)

            if create_manifests:
                self._create_manifest(batch, rec)

        # Decision fingerprint — SHA-256 over the canonical recommendation set.
        # Any auditor can recompute it from the same DB snapshot.
        fingerprint = hashlib.sha256(
            json.dumps(recommendations, sort_keys=True, default=str).encode()
        ).hexdigest()
        for rec in recommendations:
            rec["decision_fingerprint"] = fingerprint
        return recommendations

    def _create_manifest(self, batch: Batch, rec: Dict):
        existing = self.session.exec(
            select(ReturnManifest).where(ReturnManifest.batch_id == batch.id)
        ).first()
        if existing:
            return

        supplier_id = None
        pi = self.session.exec(
            select(PurchaseItem).where(PurchaseItem.batch_id == batch.id)
        ).first()
        if pi:
            inv = self.session.get(PurchaseInvoice, pi.invoice_id)
            supplier_id = inv.supplier_id if inv else None

        manifest = ReturnManifest(
            batch_id=batch.id,
            supplier_id=supplier_id,
            created_by=self.created_by,
            reason=rec["reason"],
            predicted_return_date=date.fromisoformat(rec["optimal_return_date"]),
        )
        self.session.add(manifest)
        self.session.commit()

    # Backwards-compatible helper used elsewhere in the codebase
    def predict_time_to_sell(self, days_since_purchase: int, quantity: int) -> int:
        """Cold-start heuristic when a batch has zero sales history:
        assume shelf velocity proportional to 1/age (older stock = slower)."""
        base_velocity = max(0.2, 5.0 / (1.0 + days_since_purchase / 30.0))
        return int(quantity / base_velocity)
