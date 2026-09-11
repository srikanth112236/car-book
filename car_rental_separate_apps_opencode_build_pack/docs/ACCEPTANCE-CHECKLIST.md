# Acceptance Checklist — Car Rental Platform (Phase 5 Harden)

Per-phase checks derived from the build plan (`01`–`23`). A phase is DONE only
when its gate checks pass **and** `tsc` passes for both apps.

Gate legend:

| Gate | Meaning | Blocks release? |
|------|---------|-----------------|
| P0a | Security blocker | YES |
| P0b | Data-integrity / correctness blocker | YES |
| P1 | Core functional flow | YES |
| P2 | Hardening / polish (Phase 5) | Fix-or-waive |

---

## Backend Phase 01 — Foundation

- [ ] P0b `tsc` passes (`car-rental-backend`).
- [ ] P1 `GET /api/v1/health` returns `{ success: true, status: 'ok' }` with no internals.
- [ ] P1 `GET /api/v1/health/ready` reports mongo/redis only (no versions, no secrets).
- [ ] P0a Swagger (`/api/docs`) is **disabled** when `NODE_ENV=production`.
- [ ] P2 `x-correlation-id` echoes back; invalid values (`[^A-Za-z0-9-]`, >64 chars) are replaced, never reflected.
- [ ] P2 Redis connection string is redacted in logs (no password leak).

## Backend Phase 02 — Auth / RBAC

- [ ] P0a Login with wrong password fails; 5 failures lock the account.
- [ ] P0a Cross-company access blocked; branch scoping enforced (`assertBranchAccess`).
- [ ] P0a `change-password` / `reset-password` / `force-change-password` reject passwords < 8 chars.
- [ ] P0a `force-change-password` clears any stored temp-password fields (`$unset`).
- [ ] P2 Temp passwords are returned **once** at creation, never logged, never persisted as plaintext (`initialTempPassword` removed).
- [ ] P2 Seed helpers (`seedUser`/`seedCustomer`) are seed-if-not-exists — existing hashes are never overwritten.

## Backend Phase 03 — CRM

- [ ] P1 Lead → assign → convert → customer flow works end-to-end.
- [ ] P0a `POST /public/leads` requires valid API key, is throttled, validates Indian 10-digit phone, rejects past travel dates and return ≤ travel.
- [ ] P0b `POST /public/leads` **ignores** client `estimatedValue` (server stores 0; pricing recomputed).
- [ ] P2 Lead/customer phone validated (`+91` + `[6-9]xxxxxxxxx`); passengers 1–30.

## Backend Phase 04 — Bookings

- [ ] P1 Quote → booking → transition → assign (vehicle+driver) works; conflicts detected, `force` audited.
- [ ] P0b Server recomputes pricing; client totals never trusted.
- [ ] P2 Public quote path throttled (controller `@Throttle` + service validation).

## Backend Phase 05 — Fleet / Drivers

- [ ] P1 Vehicle CRUD, driver CRUD, ride lifecycle (Accept → Complete) work.
- [ ] P2 Vehicle DTO: year 2000–2030, seats 1–60, `currentKm` ≥ 0.
- [ ] P2 Driver DTO: Aadhaar exactly 12 digits, IFSC `^[A-Z]{4}0[A-Z0-9]{6}$`.
- [ ] P2 Driver service: age ≥ 18, `licenseExpiry` in the future.
- [ ] P2 Driver temp password returned once, **not** stored on the driver document.
- [ ] P2 Vehicle search regex-escaped and capped at 100 chars.

## Backend Phase 06 — Finance

- [ ] P1 Payment → invoice → refund flow; refund requires `payments.refund`.
- [ ] P0b Reward balance cannot be manipulated via API.
- [ ] P2 Offer/plan amounts validated server-side (no negative totals).

## Backend Phase 07 — Rewards / Referrals

- [ ] P1 Earn/redeem/expire points; referral rewarded once (idempotent).
- [ ] P0b Double-spend / replay guarded by idempotency keys.

## Backend Phase 08 — Notifications / Reports

- [ ] P1 In-app notification delivered + realtime push; retry succeeds for failed items.
- [ ] P0a `POST /notifications/send` accepts only whitelisted event templates + channels; title ≤ 200, body ≤ 2000 chars.
- [ ] P2 `send` throttled (20/min route + 30/min per company+event bucket).
- [ ] P2 `POST /tasks/run/:name` rejects unknown tasks (400) and throttles to 1 run/60s per company+task.
- [ ] P0a Reports: search regex-escaped, capped at 100 chars; date window capped at 90 days; page limit capped at 100.
- [ ] P2 Reports CSV export: formula cells (`=,+,-,@,TAB`) prefixed with `'`, rows capped at 5000, object URL revoked.

## Backend Phase 09 — Settings / Features

- [ ] P1 Company settings upsert; branch CRUD respects SaaS location limits.
- [ ] P0a `currency` restricted to `INR`/`USD`; `taxRate` 0–28.
- [ ] P0a `logoUrl` / `integrations.googleReviewUrl` must be `http(s)` URLs.
- [ ] P0a Feature flags require `features.manage` (never granted to normal admins).

## Backend Phase 10 — AI API

- [ ] P1 Dispatcher suggestions return without leaking other tenants' data.
- [ ] P2 AI endpoints throttled; prompts capped in length.

## Uploads (cross-phase)

- [ ] P0a Extension allowlist (`pdf/jpg/jpeg/png/webp`) enforced in service **and** storage provider.
- [ ] P0a Magic-byte check on first bytes (PDF `%PDF`, JPEG `FFD8FF`, PNG signature, `RIFF…WEBP`); mismatch → 400.
- [ ] P1 Frontend `FileUpload` **and** `SimpleFileUpload` both enforce 10 MB + MIME allowlist.

## Frontend Phase 01–02 — Foundation / Auth / RBAC

- [ ] P0b `tsc` passes (`car-rental-frontend`).
- [ ] P1 Login/logout/refresh; permission-gated routes render `AccessDenied` without data fetch.
- [ ] P2 Nav split into role chunks (`superadmin`/`partner`/`support`/`driver`) via `React.lazy`; Suspense fallback renders.

## Frontend Phase 03 — CRM

- [ ] P1 Lead + customer forms submit; validation errors surface inline.
- [ ] P2 Lead pax 1–30; phone validated as Indian mobile.

## Frontend Phase 04 — Bookings

- [ ] P1 Booking create/detail/contract-handover flows work against live API (no fake data).
- [ ] P2 Handover photo compression failures resolve `''` and are skipped (never persist multi-MB raw data URLs).

## Frontend Phase 05 — Fleet / Drivers

- [ ] P2 Vehicle form: year 2000–2030, seats 1–60, km ≥ 0.
- [ ] P2 Driver form: Aadhaar 12-digit, IFSC regex, age ≥ 18, expiry > today — all with inline errors.
- [ ] P2 Driver/staff credential modals: copy button, auto-clear after 60s, never re-rendered from storage.

## Frontend Phase 06 — Finance / Marketing

- [ ] P1 Invoice prints with company header; logo renders only for `https:`/`blob:`/`data:image/` URLs.
- [ ] P2 No hardcoded `AMIT10` anywhere — promo codes render only from API (`usePartnerPromoCode`), neutral `—` fallback.

## Frontend Phase 07 — Customer Portal

- [ ] P1 Quote request submits and shows reference number.
- [ ] P0a Phone strictly Indian 10-digit; travel date ≥ today; return > travel.
- [ ] P0b Client `estimatedValue` is **not sent** (server recomputes).
- [ ] P2 Submit throttled (15s client guard + `sending` disable).

## Frontend Phase 08 — Dashboard / Reports / Settings

- [ ] P1 Reports render rows + summary; filters (dates/status/search) apply.
- [ ] P2 CSV export neutralizes formulas, caps 5000 rows, revokes object URL.
- [ ] P2 Company settings: URL validation, currency `INR`/`USD`, tax 0–28, inline error block.

## Frontend Phase 09 — UI/UX

- [ ] P1 Image preview modal blocks unsafe sources; download filename sanitized.
- [ ] P2 MediaRecorder: duration ≤ 120s, video ≤ 25 MB, mic-consent text shown.
- [ ] P2 Staff/subscription credential modals auto-clear (60s).

## Integration & QA (doc 21)

- [ ] P0a Cross-company, branch, and permission-bypass probes blocked.
- [ ] P0a Public APIs cannot read private/staff data.
- [ ] P0b Full journey passes: website lead → assignment → customer → quote → booking → payment → vehicle → driver → ride → invoice → reward → referral → portal.
- [ ] P1 Backend tests + lint + typecheck + production build pass; same for frontend.
- [ ] P1 HTTPS, backups, logs, health checks, rollback instructions documented in `22-DEPLOYMENT.md`.

---

*Generated during Phase 5 harden. Keep this file updated — never claim a phase complete while its gate checks fail.*
