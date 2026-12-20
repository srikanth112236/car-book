# Local Rides - Company Dynamic UPI QR, Regenerate/Expire, Polling Fallback & Voice Chime (Phase 4.2)

Date: 20 Dec 2026
Status: **Phase 4.2 complete** - per-ride company dynamic UPI QR via provider adapter (dev no-op / HTTPS HTTP provider / production fail-closed), TTL + rideId/amount-bound payload, idempotent replay, regenerate/expire, status polling fallback, and one rider voice-chime event emitted when a company QR payment is captured. External finance/CA/GST/Route/legal sign-offs remain **OPEN**; no live QR provider or real money is enabled by default.

## 1. Provider adapter (`ride-upi-qr.rules.ts` + `ride-upi-qr.provider.ts`)

- `RidesUpiQrProviderService` resolves an adapter from `RIDES_UPI_QR_PROVIDER`:
  - `dev` (alias `noop`; non-production only): deterministic `RidesDevUpiQrAdapter` (`dev-upi-qr`, `rqr_<16hex>`, dev disclosure, never marks paid); production `dev` fails closed with `503 RIDE_PAYMENT_PROVIDER_UNAVAILABLE` (`DEV_ADAPTER_DISABLED_IN_PRODUCTION`).
  - `http` (alias `provider`/`live`): `HTTPRidesUpiQrAdapter` using `RIDES_UPI_QR_BASE_URL`, `RIDES_UPI_QR_API_KEY`, `RIDES_UPI_QR_TIMEOUT_MS` (clamped 1s..60s, default 15s).
- Production without `RIDES_UPI_QR_PROVIDER` fails closed (`UPI_QR_PROVIDER_NOT_CONFIGURED`); unsupported values fail (`UNSUPPORTED_PROVIDER`); missing/placeholder API key fails (`MISSING_PROVIDER_CREDENTIALS`/`UPI_QR_PLACEHOLDER_CREDENTIALS`).
- HTTPS is required for real provider URLs in every environment (`http://` rejected with `UPI_QR_INSECURE_BASE_URL`) except non-production `http://localhost` / `127.0.0.1` local mocks; production never allows HTTP.
- Live adapter contract: `POST {base}/upi/qr` with `{ companyId, rideId, amountPaise, currency:'INR', reference:rideId, expiresInSec, expiresAt }`, `Authorization: Bearer <key>`, `X-Idempotency-Key` derived from company/ride/amount/expiry; response must contain `qrId`, `upiUri`, `qrPayload`, matching `amountPaise`/`currency`, and optional `rideId`/`expiresAt`. Provider expiry may shorten but never extend the server TTL. `POST {base}/upi/qr/{qrId}/expire` expires provider-side. HTTP/timeout/network/invalid-response errors map to `RIDE_PAYMENT_PROVIDER_UNAVAILABLE` with safe reason codes (`HTTP_<status>:<code>`, `UPI_QR_TIMEOUT`, `UPI_QR_NETWORK_ERROR`, `INVALID_QR_RESPONSE`) and no state change.
- Payload binding validation (`validateRideUpiQrPayloadBinding`): UPI URI must carry `am` equal to the locked paise amount and `tr`/`tn` bound to the ride id; a distinct `qrPayload` must include both ride id and amount. Unbound payloads fail closed (`QR_PAYLOAD_NOT_BOUND` / `INVALID_QR_RESPONSE`) before persistence.

## 2. Create / replay / regenerate / expire (`RidePaymentService.createPaymentQr`)

- `POST /api/v1/rider/rides/{id}/payment-qr` (rider bearer, `RIDES_ENABLED`, `Idempotency-Key`, `201`):
  - pending `company_qr` rides only (already paid -> `409 RIDE_PAYMENT_ALREADY_PAID`; wrong status -> `409 RIDE_INVALID_TRANSITION PAYMENT_NOT_PENDING`); ownership/tenant checks; client amount fields rejected (`400 RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED`).
  - charge is the existing `company_qr` payment-intent locked amount when present, else the server financial preview (`previewFinancialForRide`) — no client amount trust.
  - TTL resolved from `RIDE_PAYMENT_QR_TTL_SECONDS` / request `ttlSeconds` (60..3600s, default 900s); provider QR stored in `ride.payment.qr` including `qrId`, `provider`, `upiUri`, `qrPayload`, `amountPaise`, `expiresAt`, `status:'active'`, `createdAt`, `live`, `devMode`, `disclosure`.
  - replay within TTL returns the stored QR without calling the provider again or bumping ride version/audit; after expiry a create request automatically replaces the old QR (`qr_regenerated`) and keeps the expired QR in `payment.qrHistory` (last 5, `replacedByQrId`).
  - `regenerate:true` / `action:'regenerate'` (or `regeneratePaymentQr` helper) expires the active QR provider-side first, then creates a new QR; old QR goes to `qrHistory` with `status:'expired'` and `replacedByQrId`. If provider-side expiry succeeded but new create fails, local old-QR status is reflected as expired before surfacing the error.
  - `expire:true` / `action:'expire'` (or `expirePaymentQr` helper) calls provider `expireQr`, stores `status:'expired'` + `expiredAt`, audits `rides.payment.qr_expired`, and is idempotent when already expired (no extra provider call/audit). No stored QR -> `409 RIDE_INVALID_TRANSITION PAYMENT_QR_NOT_FOUND`.
  - provider failures leave ride/payment state untouched for new QR creation; audit actions `rides.payment.qr_created`, `rides.payment.qr_regenerated`, `rides.payment.qr_expired`.
- Additive DTO fields: `RidePaymentQrRequestDto` adds `regenerate?`, `expire?`, `action?: 'create'|'regenerate'|'expire'`; `RideDynamicQrDto` adds `status?`, `createdAt?`, `expiredAt?`, `paidAt?`.

## 3. Status polling fallback & rider voice chime

- Paid QR snapshot: confirmation updates `ride.payment.qr.status='paid'` + `paidAt`; `RidePaymentStatusDto` exposes `qr` (status active/expired/paid), `qrStatus`, and `pollIntervalMs` / `pollAfterMs` (`RIDE_PAYMENT_POLL_MS`, clamped 500..10000ms, default 2000ms). Expired active QRs are reported as `expired` based on server time. Polling methods: `getCustomerPaymentStatus` (`GET /api/v1/portal/rides/{id}/payment`), `getPaymentStatus(companyId, rideId, {now?,env?})`, and rider-namespace `getRiderPaymentStatus(rider, rideId, {now?,env?})` (adds `chimePending`). Active ride responses (`RideDto`) also include additive `paymentStage?`, `qrStatus?`, and `qr?` for polling fallback.
- Voice chime event: when a `company_qr` payment is captured (`confirmOnlinePayment`), the ride `events` stream gets at most one monotonic event `type:'ride.payment_paid'` (`RIDE_PAYMENT_CHIME_EVENT_TYPE`) with `data` including `mode:'company_qr'`, `qrId`, `amountPaise`, `paymentReference`, `paidAt`, `paymentStatus:'paid'`, `chime:true`, `voiceChime:true`, `chimeType:'payment_received'`, `sound:'payment_chime'`, `event:'rider.payment_chime'`, `deviceEvent:'voice_chime'`. The event append uses optimistic ride-version updates so duplicate/concurrent confirmations never emit duplicate chime events; `eventSequence` stays monotonic and replay does not duplicate financial/ledger/counter/audit rows.

## 4. Tests (Phase 4.2)

- `src/rides/finance/ride-payment-qr.service.spec.ts` (7 tests): provider selection/HTTPS/prod fail-closed/timeout/poll config/payload-binding validators + deterministic dev adapter; HTTPS HTTP provider create/expire contract with mocked fetch, expiry cap, response mismatch/unbound payload/HTTP error/timeout fail-closed; create + replay + TTL + locked-intent amount + auto-regeneration after expiry; regenerate/expire provider calls, history, audits, idempotent expire, no-QR/client-amount rejection; provider failure leaves ride untouched then live provider QR creation; polling fallback (active/expired/paid, pollIntervalMs, chimePending); paid QR chime event idempotency + 10 concurrent QR confirmations -> one chime event and one ledger/financial/counter set.
- `src/rides/contracts/ride-dto-validation.spec.ts`: QR request/response/status additive fields validation.

## 5. Verification (Phase 4.2)

- `npx jest --runInBand "src/rides"` -> **59 suites / 323 tests passed**.
- `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` -> green.
- No manifest/index change required in Phase 4.2 (QR state lives on the existing ride payment snapshot; 15 collections / 64 indexes / 79 ops unchanged).
- External gates (finance/CA/GST/TDS, Razorpay Route eligibility, escrow/refund policy, legal aggregator/permit, insurance, DPDP) remain OPEN. Live HTTP QR calls were mocked with fetch injection; generic provider contract must still be validated against the chosen live provider in staging before enabling production keys.

## 6. Next (Phase 4.3)

Webhook pipeline: raw body signature verification (HMAC), event dedupe store, fast 202 ack + queue, idempotent processor for payment captured/failed/refunded, amount/order/ride validation, out-of-order safety, ledger + ride payment state update, DLQ and replay tool.
