# Forma

Sales-assisted multi-tenant gym platform. Platform operators onboard a gym, the owner sets a password from the invite link, and billing is confirmed from a manual bank transfer.

## Applications

- `Frontend` — one Vercel SPA, split by hostname in production:
  - **`www.forma-official.com`** (apex → www) — public marketing, plans, signup
  - **`app.forma-official.com`** — gym staff login, tenant dashboards, `/platform` console
- `Backend` — Express API. Bind `0.0.0.0` and use `PORT`.
  - **Production:** Railway (`api.forma-official.com`)
  - **Testing:** Render (`render.yaml` / default `*.onrender.com` — no custom domain)

Domain, DNS, CORS, and cutover details: [docs/DOMAIN_NETWORKING.md](docs/DOMAIN_NETWORKING.md).

## Local setup

1. Copy `Backend/.env.example` to `Backend/.env` and set `MONGO_URI`, `JWT_SECRET`, `PLATFORM_JWT_SECRET`, and `TENANT_SECRET_KEY`.
2. Copy `Frontend/.env.example` to `Frontend/.env` and set `BACKEND_ORIGIN` (for example `http://localhost:5000`). Vite injects this at build time.
3. Install and start the API from `Backend`:

```bash
npm install
npm run dev
```

4. Install and start the frontend from `Frontend`:

```bash
npm install
npm run dev
```

5. Bootstrap an empty database from `Backend`, in this order:

```bash
npm run seed:tenant-types
npm run seed:superadmin
```

Optional: `npm run migrate:tenant-types` maps existing tenants from legacy plans to Gym/Academy types and archives Basic/Gold/Platinum. Legacy plan seeding (`npm run seed:plans`) is only needed when preserving old tier documents (`--include-legacy`).

`seed:superadmin` creates the local platform operator defined in `Backend/src/scripts/seedSuperAdminUser.js`. Change that password before any shared environment. Sign in at `/platform/login`.

## Onboarding a gym

1. In the platform console, create a tenant. The response includes a 72-hour invite URL, and the same link is emailed when Brevo is configured.
2. The owner opens `/auth/setup-password`, chooses a password, then signs in at `/login`. Owners land on `/owner/dashboard`.
3. If the invite is lost, the owner can request a new link from `/auth/forgot-password`. The API always returns the same message, whether or not the email exists.

Leave `BREVO_API_KEY` unset in local development. Invites and password resets are skipped and the console still shows the copyable invite link. Production sends invites and invoices from `MAIL_FROM` (`noreply@forma-official.com`) and password resets from `MAIL_FROM_SECURITY` (`security@forma-official.com`). Authenticate `forma-official.com` in Brevo before those addresses will deliver.

## Billing

Manual bank transfer is the live payment method. Set `PAYMENT_BANK_NAME`, `PAYMENT_ACCOUNT_NAME`, `PAYMENT_IBAN`, and `PAYMENT_SWIFT`. Production checkout fails closed when the bank name, account name, or IBAN is empty. Confirming a payment issues an invoice and emails it to the gym owner when Brevo is set.

## File storage

Persisted uploads go to Cloudflare R2 bucket `forma` on the account signed in as `forma.gms1@gmail.com`.

Set `R2_ACCOUNT_ID=f7cd61e729b00936ed5f88b6833f5aa8` and `R2_BUCKET_NAME=forma`. The S3 endpoint is `https://f7cd61e729b00936ed5f88b6833f5aa8.r2.cloudflarestorage.com`. Create an R2 API token scoped to bucket `forma` with Object Read and Write, then set `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. The server exits on startup if any of those four values is missing. Leave `R2_PUBLIC_URL` empty.

Objects are stored as `{tenantId}/{filename}`. Profile photos, national IDs, invitation ID scans, and tenant logos are written only to that bucket. The API still authorizes `GET /uploads/:filename` and streams the object. Logos redirect to `R2_PUBLIC_URL` only when that variable is a public bucket domain. Member imports accept **CSV only** (parsed in memory; not stored in R2).

On Railway (production) and Render (testing), set `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` in each service dashboard. Do not commit the key pair. Leave `R2_PUBLIC_URL` unset. Use separate secrets per environment.

## Shared inbox

Staff of one gym share one WhatsApp inbox (`/inbox`, plan feature `inbox`). The linked number is managed per gym at `/account/channels`.

- **WhatsApp:** inbound messages arrive on the same Baileys session a staff member already linked at `/account/whatsapp`. Nothing extra to configure. Replies go out from that linked number. Only live (`notify`) messages are stored, so history sync and the gym's own sends are not duplicated.

Backend env var (also in `Backend/.env.example`): `WHATSAPP_REPLY_GAP_MS`.

Commercial catalog: Gym and Academy tenant types (`npm run seed:tenant-types`) carry 3/6/12-month prices and feature sets. The feature registry still syncs on API boot for entitlements; adjust types in **Tenant Types** in the platform console.

## Production

- **Checklist:** env vars, scheduled jobs, deploy order, smoke test and rollback are in [docs/PRODUCTION_CHECKLIST.md](docs/PRODUCTION_CHECKLIST.md). Railway reads [Backend/railway.json](Backend/railway.json).
- **Domain:** `forma-official.com` — see [docs/DOMAIN_NETWORKING.md](docs/DOMAIN_NETWORKING.md).
- **Frontend (Vercel):** build from `vercel.json`. Set `BACKEND_ORIGIN=https://api.forma-official.com` (include `https://`) before building. Attach `app`, `www`, and optional `platform` / apex. Vercel skips a production build when the commit does not change `Frontend/`, `vercel.json`, or the root `package.json`.
- **API (Railway):** custom domain `api.forma-official.com`. Set `FRONTEND_ORIGIN` with `https://app.forma-official.com` listed first (then `www` / `platform`) so invite and reset links hit the gym app. Set `BASE_DOMAIN=forma-official.com`, production `PAYMENT_*`, and production secrets. Do not commit secrets. Health check path is `/health`.
- **Testing API (Render):** keep the default `*.onrender.com` URL from `render.yaml`. Do not attach `forma-official.com`. Point local/preview `BACKEND_ORIGIN` at Render only for test work. Render is not a production deploy target.

GitHub Actions does not deploy. [`.github/workflows/ci.yml`](.github/workflows/ci.yml) is the release gate: on pull requests and on pushes to `main` it lints and builds the frontend with `BACKEND_ORIGIN=https://api.forma-official.com`, and runs the backend test suites. Vercel and Railway keep their Git auto-deploys. After the workflow is on `main`:

- **GitHub:** require the `Frontend` and `Backend` checks before merging to `main`.
- **Vercel:** in Settings → Build and Deployment → Deployment Checks, require those GitHub checks. Leave production domain auto-assignment on.
- **Railway:** enable Wait for CI on the API service so a failed check does not replace `api.forma-official.com`. Optionally set watch paths to `Backend/**` so frontend-only commits do not redeploy the API.

## Tests

From `Backend`:

```bash
npm test
npm run test:isolation
npm run test:security
```

Security / pentest process: [docs/SECURITY_PENTEST_CHECKLIST.md](docs/SECURITY_PENTEST_CHECKLIST.md).

Release gate: CI (`.github/workflows/ci.yml`) must be green; before production, Phase 1–2 checklist items (isolation, privilege escalation, XSS) must have no open Fail, and High+ Phase 3 findings must be fixed or accepted. Seed pentest accounts on a **test** DB only:

```bash
npm run seed:superadmin
npm run seed:showcase
SECURITY_PENTEST_SEED=1 npm run seed:security-pentest
```
