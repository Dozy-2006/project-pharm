# PharmOptima — Known Flaws & Improvement Plan

_Last updated: 2026-07-11._ Living document — severity-ordered. Each item has
**Flaw → Impact → Fix**.

---

## 🔴 CRITICAL — authentication is effectively open

### C1. ERP login never checks the license key
**Flaw.** `POST /api/auth/validate` ([pharmoptima_core/routers/auth.py](pharmoptima_core/routers/auth.py)) authenticates on `org_name` + `role_type` **only**. The `license_key` we generate on registration, store, and show in the admin panel is **never read at login**. Type a known store name, pick the role, you're in.

**It gets worse:**
- **Role `company` = instant god-mode.** Lines ~84-88 short-circuit: any request with `role_type: "company"` gets an ENTERPRISE all-access token with **no key, no check at all**. Since the tenant work (2026-07-11), that same token opens *every* pharmacy's e-com order queue.
- **Prefix-match fallback.** If no exact org match, it loops all orgs of that role and accepts any whose alnum key `startswith` the typed text (≥4 chars). "SRI" could match "SRI BHARATHI MEDICALS". Widens the guess surface.
- **Client-side bypass.** [pharmoptima_ui/src/App.jsx:150](pharmoptima_ui/src/App.jsx) — the Enter-key handler calls `onLogin(role, name)` **directly**, skipping `apiLogin()` entirely. Pressing Enter logs in with no backend call whatsoever.

**Impact.** Any person who knows (or guesses) a pharmacy's name can read/modify its billing, inventory, returns, and now its online orders. `company` needs not even a name. This is a full authentication bypass. The license-key system is decorative.

**Fix (Task #8, next session):**
1. Add `license_key` to the login request; require it for **every** role.
2. Verify `company` against `PHARMOPTIMA_COMPANY_KEY` env (already defined, unused) — never an unconditional grant.
3. Store keys **hashed** (SHA-256/bcrypt) in `platform.db`, compare with `hmac.compare_digest`; migrate the 20 existing keys.
4. Delete the prefix-match fallback — exact org match only.
5. Remove the direct `onLogin` on Enter in App.jsx; route through `apiLogin` + add a License Key field to the login form.
6. Rate-limit + lock after N failures (audit log already records attempts).
7. Consider per-user staff accounts later (today it's one shared key per org).

---

## 🟠 HIGH

### H1. Admin panel guarded only by a static header key
**Flaw.** `/api/admin/*` and the ecom pharmacy endpoints historically trusted `X-ADMIN-KEY: PHARMOPTIMA@SECRET2024` — a constant. The ecom side is now on staff JWT (fixed 2026-07-11), but **core `routers/admin.py` still uses the static `PHARMOPTIMA_ADMIN_KEY`**, and the admin portal opens via a client-side keystroke (Ctrl+Shift+Alt+P) with no server auth on the shortcut itself.
**Impact.** Whoever has the key (it's in `.env`, was referenced in frontend history) can create/deactivate tenants and regenerate license keys.
**Fix.** Move admin endpoints behind the `company`-role JWT (post-C1). Rotate the admin key. Make it an env secret with no default in production.

### H2. JWT secret was a shared default; rotation invalidates nothing gracefully
**Flaw.** Until 2026-07-11 both services shipped `pharmoptima-dev-secret-...`. Now a real random secret is set, but there's no key-rotation story (no `kid`, no overlap window).
**Impact.** A leaked secret fortes forging any token. Rotation logs everyone out abruptly.
**Fix.** Load secret from a secrets manager in prod; support two valid secrets during rotation; short token TTL + refresh tokens.

### H3. No transport security assumed
**Flaw.** All services are plain HTTP on localhost; OTPs, tokens, addresses travel unencrypted. Fine for dev, unstated for deploy.
**Impact.** On any real network, credentials are sniffable.
**Fix.** TLS everywhere (Caddy/Let's Encrypt) at deploy; HSTS; secure+httpOnly cookies if we move tokens off localStorage.

### H4. Tokens in `localStorage`
**Flaw.** Both patient and staff JWTs live in `localStorage` — readable by any XSS.
**Impact.** One injected script exfiltrates sessions.
**Fix.** httpOnly SameSite cookies, or at least a strict CSP + input sanitisation; short TTLs.

---

## 🟡 MEDIUM

### M1. Prescription requirement is unenforceable (fake data)
**Flaw.** `medicine.schedule` is `"H"` for all 254k rows; the storefront's Rx-required logic has nothing real to branch on.
**Impact.** Schedule-H / H1 drugs can be ordered without the gate actually meaning anything.
**Fix.** Populate real schedules from a drug-schedule dataset; drive `needs_prescription()` off it.

### M2. Dangling foreign keys to `batch_old`
**Flaw.** `saleitem`, `purchaseitem`, `returnmanifest`, `inventorylock`, `adherencerequest` still declare FKs to the dropped `batch_old` table.
**Impact.** No runtime break (SQLite doesn't enforce FKs by default) but a landmine for any future migration or a DB with `PRAGMA foreign_keys=ON`.
**Fix.** Rebuild those tables pointing at `batch`, or formally drop the FK declarations.

### M3. Dead payment/courier columns
**Flaw.** `ecom_order` carries `razorpay_*` and `shiprocket_*` from before the Cashfree + own-delivery switch.
**Impact.** Confusing schema, wasted space, mild info-leak of past design.
**Fix.** Migration to drop them.

### M4. No automated backups; single SQLite file
**Flaw.** `database.db` and now `platform.db` have no scheduled, encrypted backup.
**Impact.** Disk failure or ransomware = total loss, including tenant registry.
**Fix.** `sqlite3 .backup` cron to encrypted off-box storage; test restores.

### M5. SMS/payments are mock; no webhook signature in dev
**Flaw.** Without `MSG91_AUTH_KEY` OTPs are logged; without `CASHFREE_CLIENT_SECRET` the webhook skips HMAC.
**Impact.** Not production-safe as-is; easy to forget to flip.
**Fix.** Startup check that refuses to boot in "production" mode with mock creds; the `ECOM_EXPOSE_DEV_OTP` gate already exists (default 0).

### M6. 37k medicines missing phonetic/normalized search keys
**Flaw.** ~15% of the catalogue never got `normalized_name`/phonetic backfill.
**Impact.** Voice/phonetic search silently skips them.
**Fix.** One-time backfill over the whole table.

---

## 🟢 LOW / polish

- **L1.** SLA-monitor backend endpoint (`/sla-status`) has no UI panel in Reverse Logistics.
- **L2.** `patient` (core) and `adherencerequest`/`flupdate` tables are empty stubs — document or remove.
- **L3.** Storefront `npm run build` fails on Node 18 (Vite 7 needs Node 20+). Upgrade Node.
- **L4.** `brand` column actually holds the manufacturer company string (1mg dataset quirk) — rename or remap; could backfill `manufacturer_id` well beyond the current 8%.
- **L5.** No structured request tracing / centralised log aggregation for multi-service debugging.

---

## Suggested order of work
1. **C1** — the login/license fix. Nothing else matters if anyone can walk in.
2. **H1–H2** — admin behind JWT, secret handling.
3. **M4** — backups (cheap insurance, do before onboarding a real store).
4. **H3–H4** — land with the VPS deployment.
5. **M1** — real drug schedules (needed for legal Rx compliance).
6. Everything else opportunistically.
