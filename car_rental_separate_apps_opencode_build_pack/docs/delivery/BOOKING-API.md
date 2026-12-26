# Delivery Booking API + Payment Abstraction (Chunk 2.7)

Date: 19 Dec 2026 (Phase 2 update: 21 Dec 2026)
Status: **Track 2 / Chunk 2.7 complete — updated by Phase 2 login-to-book:** new delivery bookings now require an authenticated verified customer and use `POST /api/v1/portal/marketplace/delivery/book` (see `CUSTOMER-LOGIN-BOOKING.md`). The former guest `POST /public/marketplace/delivery/book` route is retired; the public lookup below remains for legacy guest bookings. All other booking/payment/tracking behaviour in this document still applies.

Sources of truth:
- Customer auth + portal booking (Phase 2): `src/auth/customer-auth.controller.ts`, `customer-auth.service.ts`, `src/delivery/booking/delivery-customer.controller.ts`, `delivery-customer.service.ts`, `customer-portal.guard.ts` (see `CUSTOMER-LOGIN-BOOKING.md`)
- Booking service: `car-rental-backend/src/delivery/booking/delivery-booking.service.ts`
- Legacy lookup controller: `car-rental-backend/src/delivery/booking/delivery-booking.controller.ts`
- Module: `car-rental-backend/src/delivery/booking/delivery-booking.module.ts`
- Payment abstraction: `car-rental-backend/src/delivery/payments/delivery-payment.service.ts`, `delivery-payment.module.ts`
- Payment schemas: `car-rental-backend/src/delivery/payments/schemas/delivery-payment-intent.schema.ts`, `delivery-ledger-entry.schema.ts`
- Tracking tokens: `car-rental-backend/src/delivery/tracking/delivery-tracking-token.service.ts`
- Transaction session support: `DeliveryQuoteService.consumeQuoteToken(..., { session })`, `DeliveryJobStateMachineService.createJob({ session })`, `DeliveryBookingLockService.runInTransaction`
- Tests: `car-rental-backend/src/delivery/booking/delivery-booking.spec.ts`

---

## 1. Endpoints

### `POST /api/v1/public/marketplace/delivery/book`
- Public (`@Public()`), throttled 20/min, HTTP **201**, `X-API-Version: 1` (contract header interceptor), **`Idempotency-Key` required** (`DeliveryIdempotencyInterceptor` — replay/409 semantics from Chunk 2.6).
- Request: `DeliveryBookRequestDto::{ quoteToken, contact{name, phone, email?}, termsAccepted (must be true), paymentMode ('prepaid' only, D7), notes? }`. Optional `companyId` query must match the quote's company or 400 `QUOTE_COMPANY_MISMATCH`.
- Response: `DeliveryBookingResponseDto` (`jobId`, `jobNumber`, `status`, `quoteId`, `total`, `paymentStatus`, `pickupOtpRequired`, `dropOtpRequired`, `trackingToken`, `trackingUrl`, `createdAt`) plus additive honest payment fields `paymentDisclosure` and `payment { intentId, provider, providerOrderId, amount, amountPaise, currency, mode, status, devMode, live, disclosure }`.
- Errors:
  - `400` validation (contact name 2-120 / phone 10-digit Indian mobile, termsAccepted, prepaid-only, quoteToken length, notes ≤120, bad/missing Idempotency-Key), tampered/wrong-secret quote token (`Invalid quote token`), expired quote (`Quote token expired`), company mismatch.
  - `409` quote already used (`Quote token has already been used`), duplicate job reference race, idempotency reuse/in-progress conflicts.
  - `503` `PROVIDER_NOT_CONFIGURED` when the payment provider is unavailable/production fail-closed (no job/quote consumption).
- OTP flags: both pickup and drop handover OTP required (`pickupOtpRequired: true`, `dropOtpRequired: true`).

### `POST /api/v1/public/marketplace/delivery/bookings/lookup`
- Public, throttled 30/min, HTTP **200**, `X-API-Version: 1`, no idempotency key.
- Request: `DeliveryBookingLookupDto::{ reference (jobNumber or jobId, 4-40 chars), phone (10-digit) }`.
- Looks up by job reference + stored `customerContact.phone`; any mismatch returns the same **404** (no enumeration).
- Returns the same `DeliveryBookingResponseDto` (including the tracking link). If the stored tracking token is expired/revoked/mismatched, a fresh, later token is issued and its hash/expiry persisted on the job.

## 2. Booking flow (atomic, idempotent, fail-closed)

1. Validate request + Idempotency-Key format (shared delivery helper).
2. Read-only `verifyQuoteToken` (signature, hash-only record match, expiry, unused) outside the lock; company mismatch rejected.
3. Acquire deterministic booking lock keys (`DeliveryBookingLockService.withBookingLock`): `booking:quote:<companyId>:<quoteId>`, `booking:idem:<companyId>:<sha256(scope:idemKey)>`, `booking:customer:<companyId>:<hash(phone)>`.
4. Re-verify the quote under the lock; generate `jobId` (`job_<base36-time>_<hex>`) and `jobNumber` (`DEL-YYYYMMDD-<HEX6>`).
5. `DeliveryPaymentService.createBookingPaymentIntent` — deterministic `intentId = pi_<sha256(companyId:quoteId).slice(0,24)>`, idempotent per quote (stored intent reused, provider not called twice), provider order key `delivery-booking:<companyId>:<quoteId>`. Provider failure aborts before any job/quote write.
6. Issue job-scoped tracking token (`DeliveryTrackingTokenService.issue`) — store only `{ issuedAt, expiresAt, tokenHash, revokedAt: null }` on the job; raw token is returned to the caller and never stored or put in events/outbox.
7. Inside `runInTransaction` (Mongo session when replica set available):
   - `consumeQuoteToken(..., { bookingId: jobId, session })` — atomic one-use `usedAt`/`bookingId` update;
   - `createJob({ ..., session, status: 'booked', pickup/drop/stops with booking contact, parcel, pricingSnapshot, payment snapshot, customerContact, tracking })` — job + 2 stops + parcel + `job.created` event + outbox in the same session;
   - `createLedgerStub(paymentIntent, { session, now })` — append-only pending ledger stub.
8. Release locks in `finally`; return booking response.

Quote snapshot is the sole source of pricing/pickup/drop/parcel/vehicleClass: `pricingSnapshot` copies line items, subtotal/tax/total, rule snapshot, cancellation schedule, insurance disclosure (`active: false`, D8 open), payout preview, distance/ETA, pickupSlotAt. Client amounts are never accepted.

## 3. Payment abstraction (`DeliveryPaymentService`)

Uses the Chunk 0.3 `PaymentProvider` token (`DELIVERY_PAYMENT_PROVIDER` from `DeliveryProvidersModule`):
- **Dev/staging default (`dev-payment`, `devMode: true`, `live: false`)**: creates a deterministic dev order (`dev_order_<hash16>`) and an intent with `status: 'pending'`; disclosure is exactly:
  `Dev payment adapter (no-op): no real money was charged and no live payment gateway is connected.`
  Never marked `paid`.
- **Production fail-closed**: missing/invalid credentials, dev adapter selection, test keys in production or live providers not implemented yet throw `503 PROVIDER_NOT_CONFIGURED` (`MISSING_PROVIDER_CREDENTIALS` / `LIVE_ADAPTER_NOT_IMPLEMENTED` / `DEV_ADAPTER_DISABLED_IN_PRODUCTION` / Razorpay validation reasons) — booking fails closed with no job, no quote consumption, no ledger/intent.
- **Live provider (Chunk 8.1 `DELIVERY_PAYMENT_PROVIDER=razorpay`)**: `RazorpayPaymentProvider` creates a real/test order via REST (`live: true` only with `rzp_live_*`; non-prod test keys return `live: false`), disclosure `Live payment gateway order created; capture is only confirmed by a verified payment webhook.`; status remains `pending` until a verified webhook posts capture.
- `DeliveryPaymentService.settleBookingPaymentFromWebhook`: non-dev intents (live, or non-prod test-mode kept `live:false`) can become `paid` on verified capture (`pending|created -> paid`), ledger stub `stub_pending -> posted`, job payment snapshot and audit `delivery.payment.captured`; dev/no-op intents never become paid (`DEV_PAYMENT_NOT_CAPTURABLE`). Failure events mark failed without posting the ledger; replays are no-ops.
- `verifyWebhook` delegates to the provider (dev HMAC in Chunk 0.3; live Razorpay raw-body HMAC in Chunk 8.1). `refundBookingPayment` validates/delegates to the provider `createRefund` contract (no admin refund route wired yet).
- Amount: INR only, `amountPaise = round(amount * 100)`, must be ≥ 1 paise; invalid/negative/non-INR → 400.

### `deliverypaymentintents` collection
`intentId` (unique), `ledgerEntryId`, `companyId`, `quoteId`, `jobId`, `jobNumber`, `provider`, `providerOrderId`, `amountPaise`, `amount`, `currency`, `mode: 'prepaid'`, `status` enum (`pending|created|paid|failed|cancelled`, default/created `pending`), `devMode`, `live`, `disclosure`, `idempotencyKeyHash`, Chunk 8.1 settlement fields (`paymentReference`, `paymentEventId`, `paidAt`, `failedAt`, `failureReason`), timestamps.
Indexes (manifest parity tested): `ux_deliverypaymentintents_intent_id` unique `{intentId}`, `ux_deliverypaymentintents_company_quote` unique `{companyId, quoteId}`, `ix_deliverypaymentintents_job` `{jobId}`.

### `deliveryledgerentries` collection (append-only stub)
`entryId` (`dle_<sha256(jobId:booking_payment).slice(0,24)>`), `companyId`, `jobId`, `jobNumber`, `quoteId`, `intentId`, `type: 'booking_payment'`, `direction: 'debit'`, `amount`, `currency`, `status: 'stub_pending'` (never `posted` without verified webhook; Chunk 8.1 posts it on verified live capture), `provider`, `providerOrderId`, `devMode`, `live`, `disclosure`, `memo` (explicit “no funds captured” for dev / “awaiting verified payment webhook” for live), `occurredAt`, Chunk 8.1 fields (`postedAt`, `paymentReference`, `paymentEventId`), timestamps.
Indexes: `ux_deliveryledgerentries_entry_id` unique `{entryId}`, `ux_deliveryledgerentries_job_type` unique `{jobId, type}`, `ix_deliveryledgerentries_company_created` `{companyId, createdAt:-1}`.

## 4. Tracking tokens (`DeliveryTrackingTokenService`)

- HMAC-SHA256 signed token: `base64url(JSON payload).base64url(signature)`, payload `{ v:1, jobId, companyId, iat, exp }`.
- TTL: default **7 days** (`DELIVERY_TRACKING_TTL_SECONDS`, clamped 300 s–30 days).
- Secret: `DELIVERY_TRACKING_SECRET` → fallback `DELIVERY_QUOTE_SECRET` → `MARKETPLACE_QUOTE_SECRET` → `PUBLIC_BOOKING_SECRET`; **production fails closed (503)** when unset; dev fallback `dev-delivery-tracking-secret`.
- Storage: job `tracking = { issuedAt, expiresAt, tokenHash (sha256), revokedAt: null }` — raw token never stored.
- URL: `${DELIVERY_TRACKING_BASE_URL || WEB_URL || http://localhost:5174}/delivery/track/<token>` (trailing slashes trimmed).
- `verifyDeliveryTrackingToken(token, { now, env })`: timing-safe signature check, payload validation, expiry rejection (`Tracking token expired`), invalid/tampered/wrong-secret → 400 `Invalid tracking token`.
- Lookup re-derives the identical token from stored `issuedAt`/`expiresAt`; if expired, revoked, or hash mismatched it issues a fresh token (strictly later `iat` for revoked tokens) and updates the job's stored hash/expiry.

## 5. Job schema additions

`deliveryjobs` schema gained additive fields (no new indexes needed):
- `customerContact: { name, phone, email? }` — guest booking contact snapshot used for phone-verified lookup.
- `tracking: { issuedAt, expiresAt, tokenHash, revokedAt }` — hash-only tracking metadata.

`DeliveryJobStateMachineService.createJob` now also accepts optional `session` (join caller transaction) and snapshots `customerContact`/`tracking`; `findByIdentity(reference, phone)` and `updateTracking(jobId, companyId, tracking)` added. `DeliveryQuoteService.consumeQuoteToken` accepts optional `session` and passes it to the atomic `updateOne`.

## 6. Manifest / env / wiring

- Manifest extension: **30 collections / 77 indexes / 107 ops** (`delivery-migrations.js plan` / `rollback-check` green).
- `.env.example`: `DELIVERY_TRACKING_TTL_SECONDS=604800`, `DELIVERY_TRACKING_SECRET=dev-delivery-tracking-secret`, `DELIVERY_TRACKING_BASE_URL=` (payment uses existing `DELIVERY_PAYMENT_PROVIDER` selector; dev default outside production, fail-closed in production).
- Modules: `DeliveryPaymentModule` (imports `DeliveryProvidersModule`), `DeliveryBookingModule` (imports quote/jobs/lock/payment/idempotency modules; controllers `DeliveryBookingController`; providers booking + tracking services), both registered via `AppModule` (booking) / booking imports (payment).

## 7. Verification

| Check | Result |
|---|---|
| `jest delivery-booking` (includes lock spec) | 25 passed (booking spec 13 + lock spec 12) |
| `jest delivery` | **13 suites / 157 tests passed** |
| `npm run build` | exit 0 |
| `delivery-migrations.js plan` / `rollback-check` | 30 collections, 77 indexes, 107 ops; rollback OK for all 107 |
| `npm run openapi:delivery:check` | 84 routes / 72 paths / 104 schemas; contract lint OK; frontend types regenerated |
| `quality-gate.mjs static` | 3/3 gates green |

Coverage highlights in `delivery-booking.spec.ts`:
- tracking token issue/verify/tamper/expiry/wrong-secret/TTL+secret+URL env/fail-closed + hash-only re-derivation;
- payment dev intent idempotency, paise conversion, explicit no-charge disclosure, never `paid`, ledger stub session binding/duplicate immutability, invalid amounts, unavailable provider 503, live-provider pending disclosure + webhook delegation;
- booking happy path: real quote creation → consume → job/stops/parcel/event/outbox → payment intent → ledger stub → tracking token/hash-only job → lock release → response fields; quote reuse 409;
- request validation errors (terms, COD/prepaid, contact, notes, token/idempotency key, company mismatch) leave quote/jobs untouched;
- tampered/wrong-secret/expired/pre-used quote tokens rejected with zero side effects;
- unavailable payment provider during booking: 503, quote remains unused, no job/stops/parcel/events/intents/ledger/outbox, lock released;
- guest lookup by jobNumber & jobId, wrong phone/reference 404, validation 400, expired/revoked tracking token rotation with hash-only persistence;
- duplicate `POST /book` through `DeliveryIdempotencyInterceptor` replays the same 201 response with one job/payment/ledger;
- controller route metadata (`book` POST 201 + contract/idempotency interceptors, `bookings/lookup` POST 200 + contract interceptor) + manifest parity; payment/ledger schema index parity + job fields.

## 8. Follow-ups

- Track 4 consumes `verifyDeliveryTrackingToken` for `GET /api/v1/public/marketplace/delivery/track/:token` (not implemented here).
- Chunk 8.1 landed the live Razorpay adapter + verified webhook capture (`pending`/`stub_pending` -> `paid`/`posted` with company/order/amount/currency guards and dev no-op never paid) and refund adapter contract; external keys/sandbox evidence/sign-off remain blocked (see `docs/delivery/PAYMENTS-ESCROW-PAYOUTS-COD.md`).
- Chunk 2.8 edge-case policy engine builds on `DeliveryJobStateMachineService.transitionJob`.
