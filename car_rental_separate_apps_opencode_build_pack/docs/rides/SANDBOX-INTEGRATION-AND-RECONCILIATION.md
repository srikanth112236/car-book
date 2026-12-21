# Local Rides Sandbox Integration and Payment Reconciliation (Phase 4.6)

Date: 21 Dec 2026
Status: **COMPLETE** for the offline sandbox integration suite and read-only payment reconciliation. The live staging E2E run with real Razorpay test credentials (all three payment modes) is **OPEN** and documented below as a manual runbook. External sign-offs (Razorpay Route eligibility/activation, CA/GST/TDS notes, escrow/refund policy, legal aggregator/permit rules, insurance/liability, DPDP) remain **OPEN**.

## Scope

Phase 4.6 closes the payment test/verification gap for local passenger rides:

- Real payment, intent, financial, ledger, provider adapter, UPI QR provider, webhook pipeline and reconciliation services wired together with injectable `fetch` mocks and in-memory Mongo-style models (`src/rides/integration/ride-payment-sandbox.spec.ts`).
- Razorpay test-mode order -> capture webhook -> ride paid/ledger posted; company UPI QR HTTP provider mock -> `qr_code.credited` webhook -> paid + chime; cash selection -> `cash-collected` after drop OTP -> dues recorded.
- Webhook invalid/forged/tampered/stale/missing signatures, production misconfiguration, duplicate delivery and out-of-order captures.
- Worker crash mid-processing: stale-lock reclaim and post-commit transient retry both settle exactly once (no double credit, no duplicate financial/chime/audit).
- Read-only reconciliation of provider payment facts vs locked ride charge vs immutable `ride_financials` snapshot vs append-only `mobility_ledger_entries`.
- Sensitive card/bank/PII redaction in stored webhook payloads.
- Zone payment-mode gating, cash flag-off safety and production fail-closed / dev-never-paid checks.

Scope remains local rides only (`BIKE`, `AUTO`, `CAB_MINI`, `CAB_PRIME`, `CAB_SUV`). No routes, DTOs, error codes or contract counts changed in Phase 4.6 (54 routes / 48 paths / 64 schemas / 32 `RIDE_ERROR_CODES`).

## Sandbox integration harness

File: `car-rental-backend/src/rides/integration/ride-payment-sandbox.spec.ts`.

Real services used:

- `RideFinancialService`, `MobilityLedgerService`
- `RidePaymentIntentService`, `RidesPaymentProviderService`, `RidesUpiQrProviderService`
- `RidePaymentService`, `RidePaymentWebhookService`, `RidePaymentReconciliationService`

Mocked boundaries (no network, no real credentials):

| Boundary | Mock contract |
|---|---|
| Razorpay Orders REST (`POST https://api.razorpay.com/v1/orders`) | Returns `{ id: 'order_rzp_test_*', amount: body.amount, currency: 'INR' }`; request body carries server-locked `amount` in paise plus `notes` (`companyId`, `rideId`, `mode`, internal `paymentId`, optional `intentId`). |
| UPI QR HTTP provider (`POST https://qr.provider.test/upi/qr`, bearer API key) | Returns bound payload `{ qrId, rideId, upiUri, qrPayload, amountPaise, currency, expiresAt }` with `am=<locked rupees>` and `tr=<rideId>`; `/expire` returns `{ expired: true }`. |
| Webhook delivery | Raw JSON body signed with `createHmac('sha256', secret)` over the exact bytes (`X-Razorpay-Signature` / Razorpay scheme) or `${timestamp}.${rawBody}` (`X-Rides-Signature` / internal scheme). |
| MongoDB models | `createInMemoryModel` with the real unique indexes: `ride_financials(rideId)`, `ride_daily_counters(riderId, istDayKey)`, `rides(rideId)`, `rider_compliance_states(companyId, riderId)`, `mobility_ledger_entries(entryId)` + `(riderId, referenceType, referenceId, type)`, `ride_payment_intents(intentId)` + `(companyId, rideId, mode)`, `ride_webhook_events(dedupeKey)`. |
| Audit | `AuditLogService` spy writing to an array for inspection. |

Fixture ride (CAB_MINI): `fareSubtotalPaise = 7100`, `platformFeeChargePaise = 300`, `totalChargePaise = 7400`, `commissionPaise = 1065` (15% of 7100 rounded half-up), `payment_pending`, all three modes allowed.

## Verification matrix

| Scenario | Assertions |
|---|---|
| Razorpay test-mode online order -> `payment.captured` webhook -> paid | Order is server-priced at 7400 paise with `live:false`, `devMode:false`, Razorpay test `keyId`; ride stays `payment_pending` until webhook; after signed webhook: ride `completed`/`paid`, `amountPaidPaise = 7400`, intent `paid` (`gatewayMode:'test'`, `providerPaymentId:'pay_rzp_1'`), immutable financial `7400`, ledger `ride_fare +7100` + `commission -1065` (net 6035); no state change before webhook. |
| Company QR HTTP provider -> `qr_code.credited` webhook -> paid + chime | QR created through HTTP mock with `am=74.00` and `tr=<rideId>`, stored active; no intent/financial before webhook; after signed `qr_code.credited`: ride `completed`/`company_qr`/`paid`, QR `paid`, chime event `ride.payment_paid` exactly once, ledger `ride_fare +7100` + `commission -1065`; chime payload carries `mode`, `qrId`, `amountPaise`, `paymentReference`, `chime:true`. |
| Cash collection after drop OTP | `selectPaymentMode(cash, confirmedCashReceived:false)` leaves pending; `confirmCashCollected` after verified drop OTP completes ride paid with ledger `ride_fare +7100`, `commission -1065`, `cash_collected -7400` (net -1365, dues 1365). |
| Signature invalid / forged / tampered / missing / stale / prod missing secret | Forged secret, tampered body, missing headers, stale timestamp => `400 RIDE_WEBHOOK_SIGNATURE_INVALID`; production missing `RAZORPAY_WEBHOOK_SECRET` => `503 RIDE_PROVIDER_NOT_CONFIGURED`; zero stored event rows, ride/intent/financial/ledger unchanged. |
| Duplicate / replay | Re-delivering the same `eventId` returns `duplicate:true`, no extra drain work, still 3 financials, 7 ledger entries, 1 paid intent per ride, 1 chime, 1 completion audit per ride. |
| Out-of-order capture | `payment.captured` for an `in_progress` ride defers (`PAYMENT_NOT_PENDING`, backoff); once ride reaches `payment_pending`, retry completes and credits exactly once; duplicate delivery after success is a no-op. |
| Amount mismatch | Webhook amount 7300 vs locked 7400 => permanent failure, event `dead` with `lastError` containing `AMOUNT_MISMATCH`, ride remains `payment_pending`/`pending` with 0 paid, intent pending, no financial/ledger; dead rows are not retried. |
| Worker crash mid-processing | (a) Fresh `processing` lock (<5s) is not stolen; stale lock (> `RIDE_WEBHOOK_LOCK_TIMEOUT_MS`) is reclaimed and processed once. (b) Confirm effect commits then throws => event `failed`, attempts 1, backoff scheduled; effect persisted exactly once; retry after backoff replays idempotently (`replayed:true`), ride version unchanged, still 1 financial, 2 ledger entries, 1 paid intent, 1 chime, 1 completion audit, counters `completedRides:1`. |
| Reconciliation drift | A settled ride whose paid amount (7300) differs from locked/financial total (7400) yields drift `-100`, reasons `PROVIDER_AMOUNT_VS_LOCKED_MISMATCH` + `PROVIDER_AMOUNT_VS_FINANCIAL_MISMATCH`, `matches:false`; report flags one drift ride and writes one `rides.payment.reconciliation_completed` audit; missing ride => `404 RIDE_NOT_FOUND`. |
| Zone gating + cash flag-off | Zone allowing only `online` rejects cash selection, QR creation and `company_qr` order with `422 RIDE_PAYMENT_MODE_NOT_ALLOWED`; `RIDES_CASH_MODE_ENABLED=false` rejects cash confirmation; rides stay `payment_pending` at same version, no provider calls, intents, financials or ledger entries. |
| Production fail-closed / dev never paid | Production missing Razorpay credentials, `dev` gateway/QR in production, and provider HTTP 502 all return `503 RIDE_PAYMENT_PROVIDER_UNAVAILABLE` (or `RIDE_SETTLEMENT_NOT_CONFIGURED`) with no ride/intent mutation. Non-prod dev adapters return `devMode:true`/`live:false` with non-live disclosure and leave rides pending — never mark paid. |
| Stored payload safety | `ride_webhook_events.payload` has card, bank, email, contact, VPA redacted to `[REDACTED]`; stored events contain `rawBodyHash` only, never signatures or provider secrets; audit entries contain no secrets or PII. |

## Webhook payload safety (Phase 4.6 hardening)

`sanitizeRideWebhookPayload` (`src/rides/webhooks/ride-webhook.rules.ts`):

- Payloads <= 32 KB with no sensitive keys are stored unchanged (bounded normalized facts).
- Any object containing keys matching card/bank/account/IFSC/VPA/UPI/wallet/email/contact/phone/mobile/Aadhaar/PAN/token/RRN/auth-code/last4/cardholder is deep-copied with matching fields replaced by `[REDACTED]`; the input object is not mutated.
- Oversized payloads (> 32 KB) keep only `{ truncated:true, rawBodyHash, event, id }`.
- Only the SHA-256 `rawBodyHash` of raw bytes is stored; signatures and webhook secrets are never persisted.

Normalization also keeps the internal merchant `paymentId` from `notes` separate from the Razorpay `providerPaymentId` (`payment.entity.id`, refund `payment_id`, or first QR payment), and reads QR amounts from `payment_amount` / `payments_amount_received` / `amount` plus `currency`/`status` on `qr_code.entity`.

## Worker crash and exactly-once processing

- `RidePaymentWebhookService.claimNext` claims `queued | failed | deferred | processing` rows whose `nextAttemptAt` is unset or `<= now` and whose `lockedAt` is unset or `<= now - lockTimeoutMs` (timeout clamp 5000..600000 ms). A crashed worker's stale `processing` lock is therefore reclaimed after the lease, while a fresh lock is respected.
- The event processor calls `RidePaymentService.confirmOnlinePayment`, which is idempotent; ride completion, immutable financial record, ledger postings and daily counter are guarded by unique indexes and optimistic transitions. A retry after a crash between "effect committed" and "event marked processed" replays safely: `replayed:true`, no second financial, ledger entry, chime or completion audit.
- Permanent validation errors (amount/order/currency/mode mismatch, payload invalid) dead-letter immediately; transient errors retry with exponential backoff up to `RIDE_WEBHOOK_MAX_ATTEMPTS`; out-of-order states defer on `RIDE_WEBHOOK_DEFER_MS`.

## Payment vs ledger reconciliation

### Pure rules

File: `src/rides/finance/ride-payment-reconciliation.rules.ts`.

`buildRidePaymentReconciliationRow` compares, per ride:

1. **Provider/settled amount** — `ride.payment.amountPaidPaise` (fallback `ride.amountPaidPaise` / `financial.amountPaidPaise`).
2. **Locked ride charge** — ride financial snapshot total / `fareSnapshot.totalChargePaise` / `payment.amountDuePaise` / `amountDuePaise`.
3. **Immutable financial snapshot** — `ride_financials` row (`paymentMode`, `paymentStatus`, `totalChargePaise`, `amountPaidPaise`, `paymentReference`).
4. **Ledger postings** — `mobility_ledger_entries` for the ride; expected completion postings are derived from the financial snapshot via `buildRideCompletionLedgerPostings`:
   - online / company QR: `ride_fare +fareSubtotal`, `commission -commission` (net = subtotal - commission).
   - cash: `ride_fare +fareSubtotal`, `commission -commission`, `cash_collected -totalCharge` (net = -(commission + fee + tax + pass-through) = dues).
   - `reversal` entries are excluded from completion ledger net and reported separately as `reversalEntryCount`.
5. **Payment intents** — matching `(companyId, rideId, mode)` intent (fallback any ride intent) for `providerOrderId`/`providerPaymentId` and status consistency.

Drift reasons reported in `mismatchReasons`:

- `PAYMENT_PAID_WITHOUT_FINANCIAL`
- `FINANCIAL_INVALID`
- `MODE_MISMATCH`
- `PROVIDER_AMOUNT_MISSING`
- `PROVIDER_AMOUNT_VS_LOCKED_MISMATCH`
- `PROVIDER_AMOUNT_VS_FINANCIAL_MISMATCH`
- `MISSING_PROVIDER_REFERENCE`
- `MISSING_LEDGER_ENTRIES`
- `DUPLICATE_LEDGER_ENTRIES`
- `LEDGER_NET_MISMATCH`
- `LEDGER_WITHOUT_FINANCIAL`
- `INTENT_STATUS_MISMATCH`

Report totals include `checkedRides`, `matchedCount`, `driftCount`, `totalDriftProviderVsLockedPaise`, `totalDriftProviderVsFinancialPaise`, `totalDriftLedgerVsExpectedPaise`, `matches`, and `driftRides` (plus optional full `rides` rows when `includeMatched:true`).

### Service

File: `src/rides/finance/ride-payment-reconciliation.service.ts` — read-only, registered/exported by `RideFinanceModule` (no HTTP route added).

- `reconcileRide(companyId, rideId)` — reconciles one ride; throws `404 RIDE_NOT_FOUND` if missing.
- `reconcileAll({ companyId?, includeMatched?, now? })` / `runReconciliation(...)` — tenant-scoped scan; pending rides with no financial, no payment mode, no ledger entries and pending status are skipped as untouched. Writes one audit entry `rides.payment.reconciliation_completed` (`actorId:'payment_reconciliation_job'`, `entity:'rides.payment'`) with the summary counts.
- Never mutates ride payment state, financials, ledger entries or intents. Drift is reported for ops/finance follow-up; resolution stays with the existing refund/dispute/manual adjustment flows.

Existing rider-level balance reconciliation (`RideLedgerReconciliationService`, `scripts/rides-reconcile-ledger.js`, `docs/rides/FINANCE-SUMMARY-AND-RECONCILIATION.md`) remains separate and complementary.

## Manual staging E2E runbook (OPEN)

Requires staging environment, a Razorpay **test-mode** account with Route test configuration, an HTTPS webhook tunnel, and a test UPI QR provider mock or sandbox endpoint. Never commit real keys/test credentials.

Environment (example names only; inject via secret manager):

```text
NODE_ENV=staging
RIDES_ENABLED=true
RIDES_SETTLEMENT_MODE=route_split
RIDES_GATEWAY_PROVIDER=razorpay
RAZORPAY_KEY_ID=rzp_test_***
RAZORPAY_KEY_SECRET=***
RAZORPAY_WEBHOOK_SECRET=***
RIDES_WEBHOOK_SECRET=***
RIDES_UPI_QR_PROVIDER=http
RIDES_UPI_QR_BASE_URL=https://<qr-sandbox>
RIDES_UPI_QR_API_KEY=***
RIDES_CASH_MODE_ENABLED=true          # only if staged cash gating sign-off recorded
RIDES_ROUTE_ELIGIBILITY_REF=<approval ref>
RIDES_CASH_PILOT_APPROVAL_REF=<approval ref or leave empty to test gate blocked>
```

Steps/evidence to capture:

1. **Razorpay test-mode online:** create ride (CAB_MINI fixture or seed), `POST /api/v1/portal/rides/{id}/payment/order` with `Idempotency-Key`; confirm order amount equals locked ride charge in paise; pay using Razorpay test checkout; let Razorpay deliver `payment.captured` to `POST /webhook/rides/payment` (or replay signed via dashboard/tunnel). Verify ride `completed`/`online`/`paid`, financial total/paid equal locked total, ledger `ride_fare` + `commission` net matches expected, receipt reflects exact paise, reconciliation job reports match.
2. **Company QR:** `POST /api/v1/rider/rides/{id}/payment-qr` (or `/portal` order with `mode:'company_qr'`); verify QR `am`/`tr` binding and expiry; simulate provider credited callback signed with `RAZORPAY_WEBHOOK_SECRET`; verify ride paid QR `paid`, single chime event, ledger net, reconciliation match. Test expiry/regenerate.
3. **Cash:** verify zone allow-list and `RIDES_CASH_MODE_ENABLED`/settlement gates; attempt with unverified drop OTP -> 409 `DROP_OTP_NOT_VERIFIED`; verify drop OTP; `POST /api/v1/rider/rides/{id}/cash-collected` with `Idempotency-Key`; verify paid, dues equal `commission + fee + tax + pass-through`, `cash_collected` ledger entry, reconciliation match.
4. **Webhook safety:** send forged/invalid signature -> 400; tampered body -> 400; duplicate same event id -> `duplicate:true` and no double credit; out-of-order capture before `payment_pending` -> deferred then processed once; amount-mismatch event -> dead-lettered, ride not paid, ops exception visible; verify stored event payload contains `[REDACTED]` and no card/bank/email/contact/VPA/secrets.
5. **Crash/retry:** in staging kill worker while a captured event is `processing` (or simulate with a stale lock); confirm reclaim after lock timeout and exactly one paid settlement; re-run reconciliation.
6. **Fail-closed/flag-off:** unset Razorpay secrets in staging/prod-like config -> 503 clear error, no state change; set `RIDES_ENABLED=false` -> 503 `RIDES_DISABLED`, no payment mutations; verify dev adapter in non-prod never marks paid.
7. Record environment version, commit hash, event ids, ride ids, amounts in paise and reconciliation report in the release evidence (not in the repository).

## Exit gate mapping

| Exit gate item | Status |
|---|---|
| E2E staging all three modes, amounts match to paise | Offline sandbox integration **PASS** (`ride-payment-sandbox.spec.ts`); real staging run **OPEN** (manual runbook above, needs credentials/environment). |
| Duplicate/replayed/out-of-order webhooks zero double credits | **PASS** (existing webhook specs + sandbox scenario). |
| Invalid signature rejected 400 | **PASS** (forged/tampered/missing/stale -> `400 RIDE_WEBHOOK_SIGNATURE_INVALID`, no row/state). |
| Amount mismatch flags exception, does not mark paid | **PASS** (dead-letter `AMOUNT_MISMATCH`, ride pending, no financial/ledger). |
| Provider unavailable in prod -> clear error, no state change | **PASS** (missing config / dev in prod / HTTP outage -> 503, no mutation). |
| Dev adapter never marks paid | **PASS** (labelled dev order/QR stays pending). |
| No sensitive card/bank data logged; secrets not in repo; PII masked | **PASS** for rides code/tests (stored payloads redacted, `rawBodyHash` only; test-only dummy secrets; audit scanned). |
| Payment mode gating by zone verified; flag-off safe | **PASS** (zone allow-list and cash flag-off rejected with no state change). |
| Worker crash mid-processing -> retry exactly once | **PASS** (stale lock reclaim + post-commit transient retry idempotent). |
| Reconciling provider payment vs ledger | **PASS** (rules/service/scenarios; read-only report + audit). |

## Commands

From `car_rental_separate_apps_opencode_build_pack/car-rental-backend`:

```bash
npx jest --runInBand "src/rides"
npx tsc --noEmit
npx eslint "src/rides/**/*.ts" --quiet
npm run build
```

## External sign-offs still OPEN

- Razorpay Route eligibility/activation and linked-account onboarding.
- CA/GST/TDS treatment for commission, platform fee, refunds and notes.
- Escrow/refund policy and cash-handling/legal aggregator/permit rules.
- Insurance/liability and DPDP consent/retention review.
- Do not enable cash mode or split settlement in production until Phase 5 gate + finance/legal sign-off is recorded.
