# Local Rides - Payment Provider, Per-Ride Payment Intent & Prepaid Mode (Phase 4.1)

Date: 20 Dec 2026
Status: **Phase 4.1 complete** - per-ride payment intent/order persisted in `ride_payment_intents`, provider orders routed through the shared `PaymentProvider` interface (`dev` non-prod / `razorpay` via `RIDES_GATEWAY_PROVIDER`), server-locked amounts from the ride financial/fare snapshot, end-of-ride and prepaid order creation, and idempotent prepaid capture. External finance/CA/GST/Route/legal sign-offs remain **OPEN**; production fails closed without valid provider configuration.

## 1. Provider abstraction (`ride-payment-provider.rules.ts` + `ride-payment-provider.service.ts`)

- Reuses the shared delivery `PaymentProvider` interface (`createOrder`, `createRefund`, `verifyWebhook`) and adapters:
  - `dev`: deterministic `RidesDevPaymentProvider` (`rides-dev-gateway`, `dev_order_<20hex>`), dev disclosure, never marks money paid; allowed outside production only.
  - `razorpay`: shared `RazorpayPaymentProvider` REST adapter using `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_API_BASE`, `RAZORPAY_TIMEOUT_MS`; test keys accepted only outside production; production requires `rzp_live_*` non-placeholder keys.
- Selection env: `RIDES_GATEWAY_PROVIDER=dev|razorpay`; default non-production `dev`; production unset/`dev`/invalid credentials/unsupported provider -> `503 RIDE_PAYMENT_PROVIDER_UNAVAILABLE` with `reasonCode` + `missingEnv` and no ride/payment/intent state change.
- `RidesPaymentProviderService.createOrder` validates server-only `amountPaise`/`INR`, sends deterministic idempotency key (`company|ride|mode|amount`) and safe notes (`companyId`, `rideId`, `mode`, `intentId`, `paymentId`), verifies the provider response amount/currency/order id, and maps provider HTTP/timeout/network/invalid-response failures to `RIDE_PAYMENT_PROVIDER_UNAVAILABLE` (no secrets or card/bank data stored/logged).
- Razorpay orders include an additive `checkout` block (`provider`, public `keyId`, `orderId`, `amountPaise`, `currency`) for client checkout initialization; no secret key is exposed.

## 2. Per-ride payment intent (`ride_payment_intents`)

Schema: `src/rides/finance/schemas/ride-payment-intent.schema.ts`; service: `src/rides/finance/ride-payment-intent.service.ts`.

- Fields: `intentId` (`rpi_<24hex>`), `paymentId` (`rpay_<16hex>`), `companyId`, `rideId`, `customerId?`, `riderId?`, `mode`, `phase` (`end_of_ride|prepaid`), `status` (`pending|paid|failed|cancelled|expired`), `amountPaise` + `lockedAmountPaise` (equal, immutable), `lockedAmountSource` (`ride_financial_preview|ride_fare_snapshot`), `lockedFareSnapshotHash?`, `currency`, `provider`, `providerOrderId`, `providerState` (`creating|created|failed`), `providerPaymentId?`, `paymentReference?`, `devMode`, `live`, `gatewayMode` (`dev|test|live`), `disclosure`, `checkout`, `idempotencyKeyHash`, `failureReason?`, `paidAt?`, `failedAt?`, `cancelledAt?`.
- Unique indexes: `intentId`; `(companyId, rideId, mode)` (one intent per ride + mode). Lookup/reconciliation indexes: `providerOrderId`, `(companyId, rideId)`, `(companyId, status)`. Manifest updated to **15 collections / 64 indexes / 79 ops**.
- Amount lock: amount always derived server-side, never from client input. Service rejects client amount fields (`amountPaise`, `lockedAmountPaise`, `amount`, `totalChargePaise`, `chargePaise`, `farePaise`, `pricePaise`) with 400 `RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED` (`CLIENT_AMOUNT_NOT_TRUSTED`); DTO whitelist validation also rejects extra fields. A later create attempt for the same `(ride, mode)` with a different amount fails `422 RIDE_PAYMENT_AMOUNT_MISMATCH` (`LOCKED_AMOUNT_CHANGED`). Replays return the existing intent/order unchanged (no repricing, no second provider call).
- Concurrency/failure: a lightweight placeholder row (`providerState:'creating'`) claims `(companyId, rideId, mode)`; concurrent callers wait for the winning provider order and reuse it (one provider call). Provider failure deletes the placeholder and leaves ride/payment untouched so retries can succeed. Schema update hooks reject changes to immutable identity/amount fields once created.

## 3. End-of-ride and prepaid flows (`RidePaymentService`)

### End-of-ride order
- `POST /api/v1/portal/rides/{id}/payment/order` (`{ mode?: online|company_qr, prepaid?: false }`) requires `payment_pending`; rider `POST /rider/rides/{id}/payment-mode` (`online|company_qr`) uses the same order/intent builder.
- Amount comes from `RideFinancialService.previewFinancialForRide` (the ride financial snapshot computed from the immutable fare snapshot) and is stored on the ride payment snapshot + intent. Repeat calls return the stored order/intent; switching modes creates/reuses the intent for that mode.
- Order DTO additive fields: `intentId?`, `paymentStage?: end_of_ride|prepaid`; `RidePaymentStatusDto` also exposes `paymentStage?` and `intentId?`.

### Prepaid mode
- `prepaid: true` on the payment-order endpoint (or `createPrepaidPaymentOrder(...)` helper) allows order creation while the ride is `searching_driver|driver_assigned|en_route_pickup|arrived_pickup|in_progress|arrived_drop|payment_pending`.
- If a rider is already assigned, amount comes from the financial preview; before assignment (`searching_driver`) it is locked directly from the immutable `ride.fareSnapshot.totalChargePaise` (`lockedAmountSource:'ride_fare_snapshot'`) with breakdown validation (mismatch/tamper -> 400 `RIDE_FINANCIAL_SNAPSHOT_INVALID`).
- Prepaid order stores pending payment fields on the ride without changing the ride status (`phase:'prepaid'`, `prepaid:true`).
- `confirmOnlinePayment` (webhook hook) for a prepaid active/searching ride validates mode/order/currency/amount against the locked intent and records capture atomically (`paymentStatus:'paid'`, `amountPaidPaise`, `paidAt`, `paymentReference`, `prepaid:true`) **without** completing the ride or touching financial/ledger/counter; audit `rides.payment.prepaid_confirmed` once. Duplicate confirmations replay without mutation.
- After drop OTP moves the ride to `payment_pending`, rider mode selection with the same online mode completes the ride once using the already captured prepaid funds (no second order/charge): completion timestamp is drop/completion time (`completedAt`) while `paidAt` remains capture time; immutable financial row, slab counter, and append-only ledger postings are created exactly once. Mode mismatch is rejected (`RIDE_PAYMENT_ALREADY_PAID`).
- Webhook-first confirmations (before order creation) still complete/replay safely and mirror a paid intent via `recordPaidIntent` (`late_<hash>` provider order ref) when no intent exists.

### Confirmation validation
- `confirmOnlinePayment` cross-checks amount, `INR` currency, provider order id (stored order and intent) and payment id against the locked charge/intent; mismatches return `422 RIDE_PAYMENT_AMOUNT_MISMATCH` (`AMOUNT_MISMATCH|CURRENCY_MISMATCH|ORDER_MISMATCH|LOCKED_AMOUNT_MISMATCH`) without marking paid or changing state.
- On success the matching intent is marked `paid` (`providerPaymentId`, `paymentReference`, `paidAt`) idempotently (no-op on replay).

## 4. Tests (Phase 4.1)

- `src/rides/finance/ride-payment-intent.service.spec.ts` (7 tests): provider selection/fail-closed matrix (dev, razorpay test/live, prod missing/dev/test-key/unsupported); deterministic end-of-ride intent + locked amount + client-amount rejection + locked mismatch; 10 concurrent orders -> one intent/provider call; provider failure leaves state clean then retry succeeds; prepaid intent from assigned rider + capture/replay + completion once after drop + mismatch rejection; prepaid before driver assignment from immutable fare snapshot + tamper fail-closed; Razorpay mocked-fetch order creation (auth header, idempotency header, body notes, checkout), response-amount mismatch/HTTP failure mapping, production live route_split order.
- `src/rides/finance/ride-payment.service.spec.ts`: existing P3.3 suite now runs with the real in-memory payment-intent model enabled.
- `src/rides/contracts/ride-dto-validation.spec.ts`: payment-order DTO accepts `prepaid` and rejects client `amountPaise`/`totalChargePaise`; schema sync spec adds `ride_payment_intents`; migration manifest spec expects 15 collections.

## 5. Verification (Phase 4.1)

- `npx jest --runInBand "src/rides"` -> **58 suites / 316 tests passed**.
- `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` -> green.
- `node scripts/rides-migrations.js plan` -> 15 collections, 64 indexes, 79 ops; `rollback-check` OK.
- External gates (finance/CA/GST/TDS, Razorpay Route eligibility, escrow/refund policy, legal aggregator/permit, insurance, DPDP) remain OPEN. Live Razorpay calls were mocked in unit tests; no live money/provider is enabled and dev adapters disclose no real payment was collected.

## 6. Next (Phase 4.2)

Company dynamic QR: per-ride UPI QR provider adapter (dev no-op / prod fail-closed, HTTPS required), TTL, payload bound to ride id + amount, rider paid chime event, regenerate/expire, status polling fallback.
