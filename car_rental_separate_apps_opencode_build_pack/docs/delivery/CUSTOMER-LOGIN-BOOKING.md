# Customer Login-to-Book (Four-gaps Phase 2)

Date: 21 Dec 2026
Status: **IMPLEMENTED locally** (backend + frontend + E2E + docs). Live verification email provider delivery remains external (non-production uses a dev outbox; production fails closed without a configured provider).

## 1. What changed

### Backend

- **Self-serve customer signup** (`src/auth/customer-auth.controller.ts`, `customer-auth.service.ts`):
  - `POST /api/v1/portal/auth/register` (public, 10/min) — validates full name (2-120), email, 10-digit Indian phone (optional `+91`), password (8-128, at least one letter + one digit), `termsAccepted: true`, optional `companySlug`; rejects duplicate email/phone or existing customer in the target tenant (`409 CUSTOMER_ALREADY_EXISTS`).
  - Creates a CRM `Customer` (`CU-` counter, `tags:['self_signup']`, linked `userId`) and a `CUSTOMER`-role `User` with `emailVerified: false`, hashed 32-byte verification token (24h TTL), `customerId` link and DPDP consent timestamp. Invalid input creates no rows.
  - Verification delivery: if an email provider is configured (`RESEND_API_KEY` / `SENDGRID_API_KEY` / `EMAIL_WEBHOOK_URL`), sends a strict verification email (24h link to `/verify-email?token=...&next=%2Fcustomer%2Flogin`). Any send failure compensates (deletes user + customer) and returns `503 EMAIL_DELIVERY_UNAVAILABLE`. In production with no provider, returns `503 EMAIL_PROVIDER_NOT_CONFIGURED` before creating anything. Outside production without a provider, writes a clearly dev-only row to Mongo `devemailoutbox`.
  - `POST /api/v1/portal/auth/resend-verification` (public, 5/min) — generic response, rotates token for an existing unverified active CUSTOMER only, same delivery/fail-closed rules.
  - `GET /api/v1/portal/auth/dev/verification?email=...` — dev/test-only outbox reader; always `404` in production.
  - `GET /api/v1/portal/auth/dev/verification` is non-production only; no verification token is returned by register/resend responses.
  - Workspace `/api/v1/auth/register` is unchanged (still tenant workspace signup); customer signup is a separate `/customer/register` flow.
- **Login gate** (`src/auth/auth.service.ts`): `CUSTOMER` accounts with `emailVerified: false` are refused at `POST /api/v1/auth/login` with `Email verification is required before signing in.` regardless of `AUTH_REQUIRE_EMAIL_VERIFICATION`; verification reuses `POST /api/v1/auth/verify-email` (works for customer tokens). Once verified, existing customer login (`role: 'CUSTOMER'`) issues the normal customer portal JWT + refresh cookie.
- **Authenticated delivery booking** (`src/delivery/booking/delivery-customer.controller.ts`, `delivery-customer.service.ts`, `customer-portal.guard.ts`):
  - `GET /api/v1/portal/marketplace/delivery/me` — signed-in customer profile for prefill (`customerId`, `name`, `email`, `phone`, `companyId`).
  - `POST /api/v1/portal/marketplace/delivery/book` — 201, `Idempotency-Key` required, customer bearer only. Calls `DeliveryBookingService.book` with `companyId`, `actorId = CRM customerId`, `actorUserId = authenticated user id`; jobs store both `customerId` and `customerUserId`. Quote company must match the customer's tenant (`QUOTE_COMPANY_MISMATCH` otherwise).
  - `GET /api/v1/portal/marketplace/delivery/bookings?page=&limit=` — own bookings only (`companyId` + `$or: [{customerUserId}, {customerId}]`), newest first, safe projections (pincode/locality/city, total, payment status, safe timeline; re-derives tracking URL from stored hash when still valid; no raw phone/contact/token hash/internal actor).
  - `GET /api/v1/portal/marketplace/delivery/bookings/:id` — own booking detail by jobId/jobNumber with safe timeline; another customer/tenant or unknown id returns `404 BOOKING_NOT_FOUND`.
  - `CustomerPortalGuard` (on a `@Public()` controller so the staff guard skips): verifies customer JWT, rejects missing/invalid tokens (`401`), rejects staff/rider tokens (`403`), re-checks portal session/revocation/tenant lifecycle via `PortalService.assertPortalSession` (write flag for mutations), links CRM customer via `PortalService.customerForUser`, sets `req.user` (so `DeliveryIdempotencyInterceptor` scopes keys by customer user + company) and `req.portalCustomer`.
  - **Guest booking route retired**: `POST /api/v1/public/marketplace/delivery/book` no longer exists (removed from controller and route manifest). Legacy guest lookup `POST /public/marketplace/delivery/bookings/lookup`, token-scoped tracking, and token-scoped cancel/proof/rate/dispute routes are unchanged for existing bookings; new bookings require customer login.
- **Contracts/security**: route manifest auth type `customerBearer`, new tag `delivery-customer`; security matrix scope `customerOwn` + principal `customerA`; OpenAPI `customerBearer` scheme. Security inventory **130/130 manifest routes implemented (0 gaps)**; manifest data collections/indexes unchanged **39 collections / 114 indexes / 153 ops**.
- **Seed**: `scripts/seed-delivery-realtime-e2e.js` now seeds 5 verified CUSTOMER accounts (`e2e.customer1..5@example.test`, phones `9000000011..15`, password `E2eCustomer#2026`) for login-to-book E2E; the seed remains isolated to `_e2e_` scratch DBs and refuses production.

### Frontend

- **Customer signup** `CustomerRegisterPage` at `/customer/register` (`?company=&redirect=`): accessible fields, client validation, submit to `/portal/auth/register`, check-your-email success state with resend + sign-in link. `PortalLoginPage` "Register now" now points to `/customer/register` (not workspace `/register`), preserves `company` and `redirect`.
- **Login redirect**: `/customer/login?redirect=/delivery` returns the signed-in customer to `/delivery`; default remains `/customer`. Invalid/external redirects are ignored.
- **Email verification page**: `/verify-email?token=...&next=/customer/login` shows `verify-email-status[data-status=verified]` with a safe internal continue link (customer-aware label); StrictMode-safe single verification call.
- **Delivery booking desk** (`DeliveryBookingPage`): checks customer session on load (memory token -> `/portal/marketplace/delivery/me`; otherwise `/auth/refresh` with HttpOnly cookie -> profile). Shows `delivery-booking-auth-gate` with Sign in / Create customer account links and **never renders the booking form or calls serviceability/quote/book** while signed out. On 401 during booking it returns to the gate with a session-expired message. Signed-in state shows `delivery-booking-signed-in`, prefills contact fields from the customer profile, links `delivery-my-bookings-link` to `/customer/deliveries`, and `deliveryApi.book/listMyBookings/getMyBooking` use the customer bearer + credentials and one refresh retry on 401.
- **My delivery bookings**: new `/customer/deliveries` page (`PortalDeliveriesPage`) lists own bookings with status, route summary, total, payment status, and live tracking link when valid, plus empty/loading/error/expired-session states; linked from the delivery desk and `PortalBookingsPage` (`portal-bookings-deliveries-link`).

### Environment

- `CUSTOMER_SIGNUP_COMPANY_ID` or `CUSTOMER_SIGNUP_COMPANY_SLUG` selects the default signup workspace when no `company` slug is supplied. Production requires one of these (or an explicit `companySlug` from a workspace link); non-production falls back to `comp_demo_seed01` for local/E2E. Unknown/suspended tenant values are rejected.
- Verification email uses the existing `RESEND_API_KEY` / `SENDGRID_API_KEY` / `EMAIL_WEBHOOK_URL` configuration via `EmailCredentialsService` (`sendCustomerVerificationStrict`, `emailConfigured`). Dev outbox collection `devemailoutbox` is non-production only.

## 2. Tests and evidence (21 Dec 2026)

| Gate | Result |
|---|---|
| Backend delivery + auth Jest (`npx jest src/delivery src/auth --runInBand`) | **PASS — 70 suites / 664 tests** (includes new `auth/customer-auth.spec.ts` 6 tests and `delivery/booking/delivery-customer.spec.ts` 6 tests) |
| Full backend Jest (`npx jest --runInBand`) | 293/297 suites, 1978/1983 tests passed; 4 failed suites are concurrent-rides finance tests (`rides/finance/ride-payment*.spec.ts`, `rides/integration/ride-payment-sandbox.spec.ts`) — unrelated to Phase 2, not modified |
| Frontend Vitest | **PASS — 57 files / 266 tests** |
| Frontend `npx tsc --noEmit` | **exit 0** |
| Backend `npm run build` | **exit 0** |
| OpenAPI check (`npm run openapi:delivery:check`) | **PASS — 130 routes / 114 paths / 158 schemas**, lint 91 required routes OK |
| Static gate (`node scripts/quality-gate.mjs static --no-report`) | **PASS — 3/3 gates, 12/12 checks**; backend ESLint 0 errors / 11,767 warnings; frontend 0 errors / 2,552 warnings |
| Build gate (`node scripts/quality-gate.mjs build --no-report`) | 3/4 gates passed; backend build, frontend typecheck, Vite build PASS; **bundle budget over: 6882 kB / 6800 kB** (baseline 6845; pre-existing baseline red, not fixed here) |
| Duo two-browser lifecycle (`npm run test:e2e:duo`) | **PASS — 1 test, 55 steps, 29.0 s** (also 30.9 s run); full customer signup → unverified login 401 + guest book 401 → dev-outbox verification → customer login redirect → booking → My delivery bookings → tracking → delivery → rating/dispute/incentive/cancel/offline |
| Realtime browser E2E (`playwright.realtime.config.ts`) | **PASS — 19/19 (4.7 m)** on freshly seeded scratch DB/current backend/helper customer auth |
| Delivery Playwright (`e2e/ui-delivery`) | **23 passed / 3 failed (6.6 m)** — same 3 baseline failures recorded in `FOUR-GAPS-PHASE-0.md` (multi-context live-ops skeleton, rider PWA offline shell, tracking stepper initial status); no new failures. Targeted `ui-delivery-booking.spec.ts` **8/8 + new auth-gate test** passed in full suite; `ui-delivery-multi-context.spec.ts` + `ui-delivery-tracking-fallback.spec.ts` **5/5** standalone; `ui-delivery-rider-app.spec.ts` **4/4** standalone. |

Evidence logs (temp): `phase2-duo-fast3.log`, `phase2-realtime2.log`, `phase2-delivery.log`, `phase2-backend-jest.log`, `phase2-jest-new4.log`, `phase2-vitest.log`, `phase2-openapi-final.log`, `phase2-static-gate.log`, `phase2-build-gate.log`, `phase2-backend-full-jest.log`, `phase2-ui-booking3.log`, `phase2-ui-multi-fallback.log`.

## 3. Honest limits / external blockers

- **No live email delivery was performed or claimed.** Local/E2E verification uses the non-production dev outbox endpoint. Production requires a configured email provider (Resend/SendGrid/webhook) and explicit `CUSTOMER_SIGNUP_COMPANY_ID`/`CUSTOMER_SIGNUP_COMPANY_SLUG`; otherwise registration fails closed with 503.
- **Legacy guest bookings** remain readable via reference+phone lookup and tokenized tracking links, but there is no account-claim flow linking old guest jobs to a new customer account (not in scope).
- **Baseline reds unchanged**: frontend bundle budget (now 6882/6800 kB after Phase 2 UI additions + concurrent rides changes) and the 3 delivery Playwright failures tracked in `FOUR-GAPS-PHASE-0.md`; not hidden or worked around by raising budgets.
- **Concurrent rides work**: 4 rides finance Jest suites fail on the current shared tree; not touched by Phase 2.
- Headed 10s/25s duo watch tour was not re-run in Phase 2 (fast duo 55 steps verified; earlier 10s headed evidence predates Phase 2).
- No commits or pushes were made by us; shared repo changes remain uncommitted.
- Phase 5 closeout (21 Dec 2026): integrated four-gaps E2E, final regression and docs closeout completed — see `docs/delivery/FOUR-GAPS-CLOSEOUT.md`.
