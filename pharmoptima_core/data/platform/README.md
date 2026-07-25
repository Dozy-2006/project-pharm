# Platform (control-plane) data — CONFIDENTIAL

`platform.db` holds PharmOptima's **customer registry and security records**:

- `registeredcustomer` — every tenant org, contact details, GSTIN, and their
  **license key** (equivalent to a password for ERP login)
- `loginauditlog` — every login attempt with IP address

## Rules

- This folder must exist **only on PharmOptima's own server** — never inside a
  customer's in-store install, never in a shared backup of business data.
- Only `routers/auth.py` and `routers/admin.py` open this database
  (via `platform_db.get_platform_session`).
- Back up separately and encrypted.
- Never commit `platform.db` to git (covered by `*.db` in .gitignore).

Override the location with the `PHARMOPTIMA_PLATFORM_DIR` env var
(e.g. an encrypted volume in production).
