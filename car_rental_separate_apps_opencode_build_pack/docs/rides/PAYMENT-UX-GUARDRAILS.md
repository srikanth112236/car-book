# Local Rides - Payment UX Guardrails, Mode Availability, Refunds & Receipts (Phase 4.5)

Date: 20 Dec 2026
Status: **Phase 4.5 complete** - exact locked fare guardrails, no advance tips / post-booking fee prompts / mid-checkout price changes, payment mode availability derived only from persisted zone config + real provider/flag state, provider refund execution for paid cancellations (fail-closed, retryable failure snapshot), retry/change-mode failure guidance, deterministic customer ride receipt endpoint, and a pure WheelHouse Pass receipt builder. External finance/CA/GST/TDS, Razorpay Route, escrow/refund policy, legal aggregator/permit, insurance and DPDP sign-offs remain **OPEN**; cash/split settlement stay disabled without sign-off and dev adapters never claim a live payment or live refund.

## 1. Pure guardrails/availability/receipt rules (`src/rides/finance/ride-payment-ux.rules.ts`)

- **Guardrails view** (`buildRidePaymentGuardrails`): `tipPromptPolicy:'disabled'`, `advanceTipPrompts:false`, `postBookingFeePrompts:false`, `midCheckoutPriceChanges:false`, `fareLockedAtStart` / `fareLockedAtEnd` (true only when an exact locked fare is resolvable from the immutable fare snapshot/financial/amount due), `showExactLockedFare:true`, `personalQrWarning` (`RIDE_PERSONAL_QR_WARNING`), `policyCopy`.
- **Client tip/fee rejection** (`RIDE_CLIENT_TIP_OR_FEE_FIELDS`, `findClientTipOrFeeField`): `tip`, `tipPaise`, `tipAmountPaise`, `advanceTipPaise`, `convenienceFeePaise`, `handlingFeePaise`, `hiddenFeePaise`, `platformFeeOverridePaise` are appended to `CLIENT_AMOUNT_FIELDS` in `RidePaymentService` so client-supplied amounts/tips/fees fail with 400 `RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED` (`CLIENT_AMOUNT_NOT_TRUSTED`, `field`) without state change.
- **Zone-only mode availability** (`resolveZoneConfiguredPaymentModes`, `evaluateRidePaymentModeAvailability`, `resolveRidePaymentModeAvailability`):
  - Allowed modes come strictly from `dispatch.zoneSnapshot.paymentMethods` (or the ride's creation-time `allowedPaymentModes` snapshot); unlike `resolveAllowedRidePaymentModes` it never falls back to the single current `paymentMode`, and unknown/deduped entries resolve to `[]` (fail closed, never default-enable).
  - `online`: unavailable `SETTLEMENT_MODE_DISABLED` (prod settlement mode disabled), else `PROVIDER_NOT_CONFIGURED` when the real gateway provider selection fails closed.
  - `company_qr`: same settlement gate + `UPI_QR_PROVIDER_NOT_CONFIGURED` when the QR provider selection fails closed.
  - `cash`: `NOT_CONFIGURED_IN_ZONE` -> `CASH_MODE_DISABLED` (`RIDES_CASH_MODE_ENABLED` off) -> production cash gate (`CASH_MODE_GATE_BLOCKED` unless `route_split*` + split flag + `RIDES_ROUTE_ELIGIBILITY_REF`, or explicit `RIDES_CASH_PILOT_APPROVAL_REF`).
  - Output is always all three locked modes in order with `{ mode, available, reasonCode?, label }` so UIs can show disabled modes with an honest reason.
- **Failure guidance** (`buildRidePaymentFailureGuidance`): returns `undefined` until a persisted failure snapshot exists (`payment.lastFailure` and/or `payment.failedAttempts > 0`); suppressed once `paymentStatus` is `paid|refunded|partially_refunded`. Returns `retryAllowed` only for online/QR rides in `payment_pending`; `changeModeAllowed` only when the ride status permits payment selection and another mode is genuinely available from the same availability resolver; `recommendedActions` is the subset of `retry` / `change_mode`; includes `lastFailureReason`, `lastFailedAt`, `failedAttempts` and policy copy. Retrying/switching mode reuses the existing locked fare; no price changes.
- **Customer ride receipt** (`buildRideReceipt`, `deterministicRideReceiptId`): deterministic `rcpt_<20hex>` derived from company/ride/paymentStatus/amount; includes locked fare + full fare breakdown snapshot, amounts paid/due, payment reference/id/provider/live/devMode/disclosure, refund summary (`refundId`, `amountPaise`, `status`, `providerRefundStatus?`, `processedAt?`), `tipPaise:0`, `tipPrompted:false`, personal-QR warning and guardrails. Missing `companyId`/`rideId` -> 400.
- **Pass receipt** (`buildRidePassReceipt`): deterministic `prcpt_<20hex>` keyed by company/customer/plan/periodStart/amount; plan default `wheelhouse_pass_monthly`; status limited to `paid|pending|failed|refunded`; positive integer paise, valid periods, `tipPaise:0`, explicit `live`/`devMode`/disclosure. Pure builder only - it never marks a pass payment paid; the Phase 6.1 pass engine (`docs/rides/PASS-PRODUCT.md`) feeds verified payment facts on purchase/renewal/refund.

## 2. Service + DTO integration

- `RidePaymentStatusDto` additive fields (populated by `toRidePaymentStatusDto` on every payment status/select/QR/confirm response):
  - `guardrails: RidePaymentGuardrailsDto`;
  - `paymentModeAvailability: RidePaymentModeAvailabilityDto[]` from the persisted zone/ride snapshot + env;
  - `failureGuidance?: RidePaymentFailureGuidanceDto` only when a failure snapshot exists and the ride is not paid/refunded/partially_refunded.
- New controller route `GET /api/v1/portal/rides/{id}/receipt` (`RideCustomerController.getReceipt`, operation id `ridesCustomerReceipt`, `customerBearer`, no idempotency, inside `RIDES_ENABLED` surface) calls `RidePaymentService.getCustomerReceipt(customer, rideId, { now })`: tenant + customer ownership (403 other customer), 404 missing ride, returns `RideReceiptDto` built from the persisted ride (+ financial snapshot when available).
- New DTO classes registered in `RIDE_DTO_REGISTRY` / generated OpenAPI: `RidePaymentGuardrailsDto`, `RidePaymentModeAvailabilityDto`, `RidePaymentFailureGuidanceDto`, `RideReceiptRefundDto`, `RideReceiptDto`, `RidePassReceiptDto`; `RidePassStatusDto.latestReceipt?: RidePassReceiptDto` additive for Phase 6.1.
- Contract: **54 routes / 48 paths / 64 schemas** (was 53/47/58). No new `RIDE_ERROR_CODES` entries.

## 3. Refunds for cancelled-after-pay

- `RidesPaymentProviderService.createRefund` (`src/rides/finance/ride-payment-provider.service.ts`): validates server-side input (`companyId`, `rideId`, `refundId`, `paymentReference`, positive integer `amountPaise`, `INR`), reuses the shared `PaymentProvider` interface:
  - dev adapter returns deterministic `dev_rfnd_<16hex>` `processed` result with `RIDE_DEV_GATEWAY_REFUND_DISCLOSURE` (`live:false`, `devMode:true`; never claims live refund);
  - Razorpay calls `POST /payments/{paymentReference}/refund` with idempotency key and notes, maps `processed|pending|failed`, validates response id/amount/currency/status;
  - any provider failure/error/invalid response maps to 503 `RIDE_PAYMENT_PROVIDER_UNAVAILABLE` (`PROVIDER_ERROR` / `INVALID_REFUND_RESPONSE`); production missing/dev keys fail closed (`PAYMENT_PROVIDER_NOT_CONFIGURED` / `DEV_ADAPTER_DISABLED_IN_PRODUCTION`).
- `RideCancelService` injects optional `gateway?: RidesPaymentProviderService` (8th constructor arg, `@Optional()`): when a paid online/QR cancellation yields `refundDuePaise > 0` and `modified > 0`, it executes `gateway.createRefund` after the cancellation/refund snapshot is persisted and appends the provider result via `applyRideProviderRefundResult` to `ride.refund`, `ride.payment.providerRefund`, `ride.payment.refundStatus`, and `ride.cancellation.refund`. Provider failure is caught and recorded as a retryable `failed` snapshot (`RIDE_REFUND_PROVIDER_FAILED_DISCLOSURE`, `retryable:true`, `attempts`), never blocking or rolling back the cancellation; ledger reversal stays idempotent (no double reversal). Cash refunds stay `manual_refund_due`; no gateway call. Without an injected gateway the legacy pending/dev snapshot shape is preserved for earlier phases/tests.
- `ride-refund.rules.ts`: `RideRefundStatus` extended with `provider_refund_processed` / `provider_refund_failed`; `RideProviderRefundSnapshot` extended with `processed|failed`, `providerRefundId`, `processedAt`, `failedAt`, `reasonCode`, `retryable`, `attempts`; `applyRideProviderRefundResult` is pure/idempotent and never regresses a processed snapshot.

## 4. Tests (Phase 4.5)

- `src/rides/finance/ride-payment-ux.rules.spec.ts`: guardrails policy/locked fare flags, client tip/fee field detection, zone-only mode availability (no fallback/unknown/dedupe), provider + prod settlement fail-closed, cash flag/cash gate/pilot exception, retry/change-mode guidance variants, deterministic customer receipt + refund/provider facts, deterministic pass receipt + validation errors.
- `src/rides/finance/ride-payment-provider.refund.spec.ts`: dev deterministic refund, Razorpay test/live refund request + status mapping + response validation, prod fail-closed, HTTP/invalid response mapping to 503, server-side input validation.
- `src/rides/finance/ride-refund.rules.spec.ts`: `applyRideProviderRefundResult` processed/failed/retry/no-regression/manual no-op/validation.
- `src/rides/rides/ride-cancel-charges.service.spec.ts`: provider refund success after paid cancel with persisted snapshots and idempotent ledger reversal; retryable failure snapshot without blocking cancellation or double reversal; cash path keeps manual refund.
- `src/rides/finance/ride-payment.service.spec.ts`: status fields (guardrails, availability, failure guidance), retry/switch mode preserves locked fare, client `tipPaise` rejection with no state change, `getCustomerReceipt` deterministic/ownership/404.
- `src/rides/contracts/ride-dto-validation.spec.ts`: validation of all new guardrail/availability/guidance/receipt/pass-receipt DTOs and nested error paths.
- Contract/wiring tests updated for 54 routes / 48 paths / 64 schemas and customer `getReceipt`.

## 5. Verification (Phase 4.5)

- `npx jest --runInBand "src/rides"` -> **64 suites / 364 tests passed**.
- `npm run openapi:rides` -> `Wrote 54 rides contract routes (48 paths, 64 schemas)`.
- `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` -> rides code green (see final commit notes for any concurrent-workstream baseline noise).
- External gates (finance/CA/GST/TDS, Razorpay Route eligibility, escrow/refund policy, legal aggregator/permit, insurance, DPDP) remain **OPEN**; no live payment/refund is claimed by dev adapters.

## 6. Next (Phase 4.6)

Tests + sandbox integration: Razorpay test-mode order -> pay -> webhook -> ride paid; QR provider mock; webhook signature invalid/duplicate/forged; worker crash mid-processing -> retry exactly once; reconciling provider payment vs ledger.
