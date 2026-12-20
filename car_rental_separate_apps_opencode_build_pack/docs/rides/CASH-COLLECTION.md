# Local Rides - Cash Collection Flow (Phase 4.4)

Date: 20 Dec 2026
Status: **Phase 4.4 complete** - driver cash confirmation after verified drop OTP, server-locked exact fare, immediate dues postings, idempotent replay, and customer fare display guidance warning against personal QR. External finance/CA/GST/TDS, Razorpay Route, escrow/refund policy, legal aggregator/permit, insurance and DPDP sign-offs remain **OPEN**; production cash remains fail-closed without settlement/eligibility refs.

## 1. Endpoint

`POST /api/v1/rider/rides/{id}/cash-collected`

- Auth: `riderBearer` (assigned rider only; ownership 403, missing 404).
- Feature gate: controller under `RIDES_ENABLED` guard (503 `RIDES_DISABLED` when off).
- Mutation guard: `Idempotency-Key` required (`RideIdempotencyInterceptor`, 24h TTL, same key + same body replays; different body -> 409).
- Body: `RideCashCollectionConfirmDto` - optional `note` (max 300 chars). Amount is always derived server-side; any client-supplied amount field is rejected 400 `RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED` (`reasonCode: CLIENT_AMOUNT_NOT_TRUSTED`).
- Response: `200` `RidePaymentStatusDto` with `mode: 'cash'`, `status: 'paid'`, `amountDuePaise`, `amountPaidPaise`, `lockedFarePaise`, `personalQrWarning`, `paidAt`.
- Route manifest: `ridesRiderConfirmCashCollected`; contract 53 routes / 47 paths / 58 schemas.

The existing `POST /api/v1/rider/rides/{id}/payment-mode` cash branch is hardened with the same drop OTP evidence check, so neither path can record cash without verified drop OTP.

## 2. Gate order and failure semantics

All rejections leave ride, financial, counter, ledger and audit state untouched.

1. Client-supplied amount fields rejected (400 `RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED`).
2. Tenant-scoped ride + assigned-rider ownership (403/404).
3. Completed ride:
   - completed with `mode: 'cash'` -> idempotent replay (`ensureFinancial` + `ensureCompletionLedger`, no extra mutation/audit);
   - completed with any other mode -> 409 `RIDE_PAYMENT_ALREADY_PAID`.
4. Status must be `payment_pending` (409 `RIDE_INVALID_TRANSITION` reason `PAYMENT_NOT_PENDING`); `paymentStatus: 'paid'` on a non-completed row -> 409 `RIDE_PAYMENT_ALREADY_PAID`.
5. Verified drop OTP evidence required: `ride.dropOtpVerifiedAt` or `arrival.drop.otpVerifiedAt` (409 `RIDE_INVALID_TRANSITION` reason `DROP_OTP_NOT_VERIFIED`).
6. Zone/ride mode allow-list must include `cash` (422 `RIDE_PAYMENT_MODE_NOT_ALLOWED`).
7. Cash feature flag `RIDES_CASH_MODE_ENABLED=true` (422 `RIDE_PAYMENT_MODE_NOT_ALLOWED` reason `CASH_MODE_DISABLED`).
8. Production settlement gate: `RIDES_SETTLEMENT_MODE` must be `route_split`/`route_split_instant` with `RIDES_SPLIT_SETTLEMENT_ENABLED=true` + `RIDES_ROUTE_ELIGIBILITY_REF`, or explicit signed `RIDES_CASH_PILOT_APPROVAL_REF`; else 503 `RIDE_SETTLEMENT_NOT_CONFIGURED` (fail-closed).
9. Rider compliance eligibility: `ONLINE_ONLY` policy/override -> 422 `RIDE_ONLINE_ONLY_POLICY`; projected dues above vehicle-class hard cap -> 422 `RIDE_CASH_DUES_CAP_EXCEEDED` (soft-cap warning reported by eligibility).
10. Locked fare preview from immutable fare snapshot (`previewFinancialForRide`); amount `T = totalChargePaise` (never client input, never re-priced from mutable fields).
11. Atomic completion via `completeWithPayment` -> `completeRideAndRecordFinancial` with the locked `payment_pending -> completed` transition, immutable `ride_financials` row, daily counter increment, ledger postings, assignment completion/release and availability free in one transaction/session when supported.
12. Audit: best-effort `rides.payment.cash_collected` (after/ledger details) alongside the existing `rides.payment.completed` / financial / transition audits (only on first non-replayed success).
13. Concurrent ride changes -> bounded retry loop, then 409 `RIDE_INVALID_TRANSITION` reason `RIDE_CHANGED`.

## 3. Dues recorded immediately

Ledger postings (append-only, idempotent per `(riderId, referenceType, referenceId, type)`):

| Entry | Sign | Amount |
|---|---|---:|
| `ride_fare` | credit | `F` (fare subtotal) |
| `commission` | debit | `C` (slab commission) |
| `cash_collected` | debit | `T` (full cash collected) |

Result: `payablePaise = 0`, `duesPaise = C + P_charge + X + R` (zero tax/toll = commission + platform fee), `signedBalancePaise = -duesPaise`. Materialized balance is updated atomically; `reconcileRiderBalance` remains exact.

## 4. Customer fare display + personal QR warning

- `RidePaymentStatusDto` (customer `GET /api/v1/portal/rides/{id}/payment`, rider payment status, cash confirmation response) and `RideDto` (customer/rider ride views) now include additive optional fields:
  - `lockedFarePaise`: exact server-locked fare, resolved as `fareSnapshot.totalChargePaise` -> financial `totalChargePaise` -> `amountDuePaise` (first valid non-negative safe integer).
  - `personalQrWarning`: `RIDE_PERSONAL_QR_WARNING` - pay only the exact locked fare shown in the app; never scan or pay a driver's personal QR/UPI.
- `toRidePaymentStatusDto(ride, financial, { now, env })` populates both; `toRideDto` populates `lockedFarePaise` (from `fareSnapshot` / payment snapshot) and `personalQrWarning`.
- Both fields are optional additive DTO fields with class-validator decorators (`@IsInt`/`@Min(0)` and `@MaxLength(500)`) so whitelist validation rejects malformed values; existing DTO payloads remain valid.

## 5. Why personal QR is not company payment

- Cash mode records the full locked fare as collected by the driver; dues (commission + platform fee + tax + pass-through) are posted at confirmation regardless of whether the customer handed cash or scanned a driver's personal QR.
- The company dynamic QR flow (`company_qr`, Phase 4.2) is the only QR that pays the platform/provider-attested amount; the warning is returned on customer-facing ride/payment status so the app can display it at drop.
- No client callback or screenshot can mark cash paid; only the explicit rider confirmation endpoint (drop OTP already verified) changes payment state.

## 6. Tests

- `ride-payment.rules.spec.ts`: drop OTP evidence resolution/assertion, locked fare display resolution, personal QR warning constant.
- `ride-payment.service.spec.ts`: pending cash selection then confirmation with exact locked amount, immediate dues/ledger/day-counter/assignment/availability/audit checks, customer payment status fields, idempotent replay, arrival-only drop OTP evidence, missing drop OTP rejection (both endpoints), non-`payment_pending`, conflicting completed online payment, flag off, ONLINE_ONLY, hard cap, zone mode restriction, production settlement gate fail-closed + route_split refs allowed, client amount rejection, ownership/tenant boundaries.
- DTO validation: `RideCashCollectionConfirmDto` (note bounds, amount fields rejected) and `RidePaymentStatusDto` `lockedFarePaise`/`personalQrWarning`.
- Contract/wiring: route manifest count 53, required/idempotent lists, controller `confirmCashCollected` `@HttpCode(200)`, generated OpenAPI 53 routes / 47 paths / 58 schemas.
- Full rides verification: **62 suites / 348 tests passed**; `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` green.

## 7. Open external gates

Nothing in this phase changes the external sign-off status: Razorpay Route eligibility/activation, CA/GST/TDS commission/refund notes, escrow/refund policy, state aggregator/permit rules, insurance/liability and DPDP remain **OPEN**. Production cash collection stays behind the settlement/eligibility gates and `RIDES_CASH_MODE_ENABLED` (default off).
