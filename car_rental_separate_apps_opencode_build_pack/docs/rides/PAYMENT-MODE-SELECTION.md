# Local Rides - End-Ride Payment Mode Selection (Phase 3.3)

Date: 20 Dec 2026
Status: **Phase 3.3 complete** - end-ride payment mode selection API (`online` / `company_qr` / `cash`), cash completion with dues recorded through the append-only ledger, online/QR pending states with server-side amounts, and idempotent completion regardless of webhook ordering. External finance/CA/Route/legal sign-offs remain **OPEN**; production payment routes fail closed.

## 1. Pure rules (`src/rides/finance/ride-payment.rules.ts`)

- `normalizeRidePaymentMode`, `assertOnlineRidePaymentMode` (orders/confirmations only allow `online` / `company_qr`).
- `resolveAllowedRidePaymentModes(ride)` from zone snapshot (`dispatch.zoneSnapshot.paymentMethods`) -> ride `allowedPaymentModes` -> current `paymentMode`; `assertRidePaymentModeAllowed` raises 422 `RIDE_PAYMENT_MODE_NOT_ALLOWED`.
- `assertRideCashModeEnabled(env)` requires `RIDES_CASH_MODE_ENABLED=true` (422 `RIDE_PAYMENT_MODE_NOT_ALLOWED` reason `CASH_MODE_DISABLED`).
- `resolveRideSettlementMode(env)` + `assertRidePaymentSettlementGate(mode, env)`:
  - production with `RIDES_SETTLEMENT_MODE=disabled`/invalid -> 503 `RIDE_SETTLEMENT_NOT_CONFIGURED` (no state change);
  - production cash requires `route_split`/`route_split_instant` + `RIDES_SPLIT_SETTLEMENT_ENABLED=true` + `RIDES_ROUTE_ELIGIBILITY_REF`, or explicit `RIDES_CASH_PILOT_APPROVAL_REF`; otherwise 503 reason `CASH_MODE_GATE_BLOCKED`;
  - non-production dev adapters are explicitly labelled dev/no-live.
- `assertOnlinePaymentProviderAvailable` / `assertUpiQrProviderAvailable` fail closed in production (503 `RIDE_PAYMENT_PROVIDER_UNAVAILABLE`); outside production they return labelled dev pending order / dev UPI QR shapes (`RIDE_DEV_GATEWAY_DISCLOSURE`, `RIDE_DEV_UPI_QR_DISCLOSURE`) that never mark a payment paid.
- `buildDevRidePaymentOrder`: deterministic `rpay_<16hex>` / `dev_order_<20hex>` pending order, positive integer paise only, server-supplied amount.
- `buildDevRideUpiQr`: deterministic `rqr_<16hex>` QR bound to `rideId` + locked amount + TTL (default 900s, clamp 60..3600s via `RIDE_PAYMENT_QR_TTL_SECONDS` / request override), UPI URI payload `am`/`tr=rideId`, expiresAt, dev/live labels.
- `evaluateRideCashPaymentEligibility`: blocks `paymentPolicy=online_only` or `onlineOnlyOverride=true` (422 `RIDE_ONLINE_ONLY_POLICY`) and projected dues above vehicle-class hard cap (422 `RIDE_CASH_DUES_CAP_EXCEEDED`), warns at/above soft cap. Projected dues = current dues + commission + platform fee charge + tax + pass-through (zero-tax/toll case = commission + platform fee).
- Phase 4.4 add-ons: `RIDE_PERSONAL_QR_WARNING` (customer warning against paying a driver personal QR; pay only the exact locked app amount), `resolveRideDropOtpVerifiedAt` / `assertRideDropOtpVerified` (drop OTP evidence from `dropOtpVerifiedAt` or `arrival.drop.otpVerifiedAt`; else 409 `RIDE_INVALID_TRANSITION` reason `DROP_OTP_NOT_VERIFIED`), and `resolveRideLockedFareDisplayPaise` (exact locked customer fare: immutable `fareSnapshot.totalChargePaise` -> financial `totalChargePaise` -> `amountDuePaise`).

## 2. Service (`src/rides/finance/ride-payment.service.ts`, `RideFinanceModule`)

### `selectPaymentMode(rider, rideId, { mode, confirmedCashReceived? })` (`POST /api/v1/rider/rides/{id}/payment-mode`)

- Rider-namespace ownership check (active assignment or ride assignment snapshot -> 403 otherwise), tenant-scoped ride lookup (404), requires `payment_pending` (409 `RIDE_INVALID_TRANSITION` reason `PAYMENT_NOT_PENDING`), validates zone/ride mode allow-list.
- `online` / `company_qr`:
  - enforces settlement gate + dev provider availability before any state change;
  - previews the locked financial snapshot (`previewFinancialForRide`, no counter/row mutation) for amount T;
  - stores pending state on the ride (`paymentMode`, `paymentStatus:'pending'`, `amountDuePaise`, `amountPaidPaise:0`, `payment.order` deterministic dev order, disclosure/live/devMode) with optimistic version update;
  - service-level idempotent replay for the same pending mode/order; switching between online/company_qr creates the new pending order and clears stale QR;
  - returns `RidePaymentStatusDto` (`status:'pending'`).
- `cash`:
  - requires verified drop OTP evidence (409 `RIDE_INVALID_TRANSITION` reason `DROP_OTP_NOT_VERIFIED` when missing); flag + settlement gate + cash eligibility evaluated against materialized ledger dues + compliance policy/override;
  - `confirmedCashReceived:false` stores a pending cash state (no dues yet); omitted/true records cash collection;
  - allowed confirmed cash completes the ride atomically: locked `payment_pending -> completed` transition + immutable `ride_financials` row (+ slot counter) + append-only ledger completion postings (`ride_fare` +F, `commission` -C, `cash_collected` -T) inside one transaction/session when available. Rider dues = `C + P_charge + X + R` (zero tax/toll: `commission + platform fee`), payable = 0; assignment released and availability freed by `completeRideAndRecordFinancial`; returns `status:'paid'`, `amountPaidPaise = T`, `paidAt`.
  - replay after completion returns the existing paid state without double financial/counter/ledger/audit changes.

### `confirmCashCollected(rider, rideId, dto?, options?)` (`POST /api/v1/rider/rides/{id}/cash-collected`, Phase 4.4)

- Dedicated explicit driver action confirming cash received after drop OTP; see `docs/rides/CASH-COLLECTION.md` for full gate ordering, replay/idempotency, immediate dues ledger postings, audit `rides.payment.cash_collected` and customer display fields (`lockedFarePaise` + `personalQrWarning`).

### `createPaymentQr(rider, rideId, { ttlSeconds? })` (`POST /api/v1/rider/rides/{id}/payment-qr`)

- Pending `company_qr` rides only (409 `RIDE_PAYMENT_ALREADY_PAID` when paid/completed; 409 `RIDE_INVALID_TRANSITION` otherwise); mode allow-list + settlement gate + dev QR provider fail-closed guard.
- Creates/refreshes company dynamic UPI QR bound to `rideId` + locked `totalChargePaise` + TTL; stores `payment.mode='company_qr'`, pending state, `payment.qr`; returns `RideDynamicQrDto`.

### `createPaymentOrder(customer, rideId, { mode? })` (`POST /api/v1/portal/rides/{id}/payment/order`)

- Customer ownership (403/404), pending-only (409 already paid / transition), `mode` defaults `online` and must be `online|company_qr` (cash rejected 422).
- Amount always derived server-side from the locked ride snapshot (no client amount field); mode allow-list + settlement gate + provider availability before state change; stores pending order on the ride; idempotent order replay; returns `RidePaymentOrderDto`.

### `getCustomerPaymentStatus(customer, rideId)` (`GET /api/v1/portal/rides/{id}/payment`)

- Customer-scoped `RidePaymentStatusDto`: rideId, mode, status (`pending|paid|failed|refunded|partially_refunded`), amountDuePaise, amountPaidPaise, `lockedFarePaise` (exact server-locked customer fare), `personalQrWarning` (Phase 4.4: pay only the exact locked fare in the app, never a driver personal QR), paymentReference, qr (when stored), paidAt. Phase 4.5 additive fields: `guardrails` (no advance tips / post-booking fee prompts / mid-checkout price changes; locked fare at start/end), `paymentModeAvailability` (zone snapshot + real provider/flag state only, disabled modes carry a reason) and `failureGuidance` (retry/change mode) when a verified failure snapshot exists.
- Phase 4.5 customer receipt: `GET /api/v1/portal/rides/{id}/receipt` -> `RideReceiptDto` (deterministic `rcpt_*`, locked fare/fare breakdown, payment/refund/provider disclosure facts, no tips). See `docs/rides/PAYMENT-UX-GUARDRAILS.md`.

### `confirmOnlinePayment(input)` (webhook hook for Phase 4.3)

- Validates amount exactly against the locked charge (422 `RIDE_PAYMENT_AMOUNT_MISMATCH` reason `AMOUNT_MISMATCH`), currency INR (`CURRENCY_MISMATCH`), and stored provider order/payment id (`ORDER_MISMATCH`); mismatch leaves the ride pending with no paid state/ledger change.
- Completes the ride with the payment patch (`paymentMode`, `paymentStatus:'paid'`, `amountPaidPaise=T`, `paidAt`, `paymentReference`, payment snapshot), records immutable financial once and posts ledger completion entries once inside a transaction/session, audit `rides.payment.completed`.
- **Ordering independent:** if confirmation arrives before mode selection/order creation, it completes with the mode from input/current snapshot and a later `selectPaymentMode` replays the paid state; duplicate/out-of-order retries return `replayed:true` with no extra financial/counter/ledger/balance/audit mutation; concurrent confirmations produce one completion and exact ledger invariant.

### Completion integration

- `RideFinancialService.completeRideAndRecordFinancial` accepts an optional non-state-machine `patch` persisted atomically with the locked completion transition (payment mode/status, payment snapshot, amount due/paid, paidAt) via `buildRideTransitionSet`; `findFinancialByRideId` added for non-throwing lookups/previews.
- Repositories/read helpers: `RideRiderController` wires `POST :id/payment-mode` (200) + `POST :id/payment-qr` (201); `RideCustomerController` wires `POST :id/payment/order` (201) + `GET :id/payment` (200). All mutations use `RideIdempotencyInterceptor`; controllers stay under `RIDES_ENABLED` guard. `RideLifecycleModule` imports `RideFinanceModule`.
- Audit actions: `rides.payment.mode_selected`, `rides.payment.qr_created`, `rides.payment.order_created`, `rides.payment.completed` (plus existing financial/ride transition/ledger audits).

## 3. Tests (Phase 3.3)

- `src/rides/finance/ride-payment.rules.spec.ts` (5 tests): mode normalization/online-only orders, zone/ride allowed modes, TTL clamps, deterministic dev order/QR shapes + prod fail-closed, cash flag/policy/caps/soft warning validation, production settlement gates (disabled/missing refs/pilot ref).
- `src/rides/finance/ride-payment.service.spec.ts` (9 tests): online/company_qr pending states + service replay + stored pending order + company QR + customer order/status; cash completion dues = commission + platform fee and tax/pass-through variant + assignment/availability release + counters/ledger reconcile + idempotent replay; pending cash confirmation; cash blocks (flag off, ONLINE_ONLY policy/override, hard cap); online confirmation once + duplicate replay + paid replay/same-mode + different-mode conflict + 10 concurrent confirmations exact; webhook-before-selection ordering + QR confirmation flow; amount/currency/order mismatch rejections leaving state pending; production fail-closed for online/order/QR + cash settlement gate + production allowed route-split cash; ownership/tenant/status/validation boundaries.
- `ride-controllers.wiring.spec.ts` updated for new rider/customer payment methods.

## 4. Verification (Phase 3.3)

- `npx jest --runInBand "src/rides"` -> **47 suites / 257 tests passed**.
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0; `npm run build` -> exit 0.
- External gates (finance/CA/GST/TDS, Razorpay Route eligibility, escrow/refund policy, legal aggregator/permit, insurance, DPDP) remain OPEN and no live payment/provider is enabled; dev adapters disclose that no real payment is collected.

## 5. Next (Phase 3.4)

Rider compliance state: rolling online ratio window + hysteresis, `FULL`/`ONLINE_ONLY` policy integration at offer/accept, slab/abuse overrides, soft/hard negative caps and cooldown.

## 6. Phase 4.5 addendum (payment UX guardrails)

- `RidePaymentStatusDto` now always carries `guardrails` + `paymentModeAvailability` and optional `failureGuidance`; see `docs/rides/PAYMENT-UX-GUARDRAILS.md` for the pure rules, zone-only availability semantics (no fallback/default-enable) and retry/change-mode guidance.
- Client tips/fees are rejected exactly like client amounts (`RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED`, reason `CLIENT_AMOUNT_NOT_TRUSTED`, `field`), with no state change.
- Customer receipt: `GET /api/v1/portal/rides/{id}/receipt` (`RideReceiptDto`), deterministic and tip-free.

