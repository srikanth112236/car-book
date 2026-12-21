# Local Rides Payment Webhooks (Phase 4.3)

Date: 20 Dec 2026
Status: **COMPLETE** (internal pipeline). External sign-offs (Razorpay Route eligibility, CA/GST/TDS notes, escrow/refund policy, aggregator/permit rules, insurance, DPDP) remain open.

## Endpoints

```
POST /webhook/rides/payment     (202 Accepted; payment captured/failed/refunded)
POST /webhook/rides/settlement  (200 OK; Phase 5.3 transfer/settlement/reversal events)
```

Both endpoints share the same raw-body HMAC verification, `ride_webhook_events` dedupe/queue/DLQ/replay and payload sanitization. Settlement events use the same normalized shape plus `transferId` / `providerReference` and event kinds `transfer_created`, `transfer_processing`, `transfer_processed`, `transfer_failed`, `transfer_reversed`, `transfer_cancelled` (classified before payment substring rules). Transfer processing reconciles the locked `settlement_transfers` row and ledger through `RideSettlementTransferService` (idempotent applied-event ids, stale-event downgrade protection, amount mismatch dead-lettered, `paid` posts `settlement_payout` once, `reversed` reverses ledger once). See `SETTLEMENT-TRANSFERS.md`.

### Payment endpoint

- Mounted at the root (outside `/api/v1`), version-neutral, `@Public()` — the provider signature is the authentication.
- Raw body bytes are preserved by the global JSON `verify` hook in `src/main.ts` for every `/webhook/*` path.
- Success response: **`202 Accepted`** (fast ack; processing is queued). Body is `RideWebhookAckDto`:
  `{ received: true, duplicate: boolean, eventId, eventKind, status, reason? }`.
- Idempotency-Key is not required (provider webhooks); dedupe is by provider event id.

## Signature verification (raw body HMAC)

The exact raw bytes are verified before JSON parsing (`src/rides/webhooks/ride-webhook.rules.ts`):

| Scheme | Header(s) | Signed string | Secret env |
|---|---|---|---|
| Razorpay | `X-Razorpay-Signature`, `X-Razorpay-Event-Id` | raw body | `RAZORPAY_WEBHOOK_SECRET` (fallback `RIDES_WEBHOOK_SECRET`) |
| Internal/dev HMAC | `X-Rides-Signature`, `X-Rides-Timestamp`, `X-Rides-Event-Id` | `${timestamp}.${rawBody}` | `RIDES_WEBHOOK_SECRET` (fallback `RAZORPAY_WEBHOOK_SECRET`) |

- Timing-safe comparison; timestamp must be within `RIDE_WEBHOOK_TOLERANCE_SEC` (default 300s, clamped 30–3600s).
- Non-production may fall back to `DELIVERY_DEV_WEBHOOK_SECRET` / `rides-dev-webhook-secret`.
- Production never accepts placeholder/empty secrets: missing config -> `503 RIDE_PROVIDER_NOT_CONFIGURED` (no row stored).
- Bad/missing signature or stale timestamp -> `400 RIDE_WEBHOOK_SIGNATURE_INVALID`; non-JSON/non-object body -> `400 RIDE_WEBHOOK_PAYLOAD_INVALID`.
- Signatures, secrets and raw card/bank data are never logged or persisted; only a SHA-256 `rawBodyHash` and a bounded safe payload (<= ~32 KB, otherwise a truncated summary) are stored. Phase 4.6 hardens this further: card/bank/account/IFSC/VPA/UPI/wallet/email/contact/phone/mobile/Aadhaar/PAN/token/RRN/auth-code/last4/cardholder keys are deep-redacted to `[REDACTED]` before storage (input payload is not mutated).

## Dedupe store + durable queue

Collection: `ride_webhook_events` (manifest-synced, 7 indexes).
- Unique `dedupeKey = scheme:eventId` (`ux_ride_webhook_events_dedupe_key`). A duplicate delivery returns `duplicate: true` with the stored status and never reprocesses.
- Missing provider event id falls back deterministically to `evt_<sha256(rawBodyHash|payload)[0..32]>`.
- Status lifecycle: `queued -> processing -> processed | ignored | deferred | failed | dead`.
- `attempts`/`maxAttempts` (`RIDE_WEBHOOK_MAX_ATTEMPTS`, default 5, clamp 1–10), `lockedAt` claim lease (`RIDE_WEBHOOK_LOCK_TIMEOUT_MS`, default 60s, clamp 5–600s). Stale `processing` rows whose `lockedAt` is older than the lock timeout are reclaimed after a worker crash (Phase 4.6).
- Transient errors retry with exponential backoff (`RIDE_WEBHOOK_RETRY_BASE_MS`, default 2000ms, clamp 100–60000ms, capped 5 min).
- Out-of-order errors defer on a short window (`RIDE_WEBHOOK_DEFER_MS`, default 2000ms, clamp 100–60000ms).

## Payload normalization

Supports Razorpay nested entities (`payload.payment.entity`, `payload.order.entity`, `payload.refund.entity`, `payload.qr_code.entity`) and flat dev/test payloads (`companyId`, `rideId`, `orderId`, `paymentId`, `refundId`, `amountPaise`, ...).
- `captured`: `payment.captured|paid|success`, `order.paid`, `qr_code.credited|paid`, ...
- `failed`: `payment.failed|failure`, `order.payment_failed`, `qr_code.failed`, ...
- `refunded`: `refund.created|processed|settled`, `payment.refunded|refund`, `chargeback.created|accepted`.
- Anything else is stored as `eventKind: 'ignored'` and acknowledged.

## Idempotent processor

- **captured** -> `RidePaymentService.confirmOnlinePayment` (Phase 3.3/4.1):
  amount (integer paise), currency (`INR`), provider order, ride, and intent are validated against the server-locked ride charge; rides complete once; ledger entries post exactly once; prepaid captures mark paid without completing until drop OTP; replays/duplicates are safe and do not double-credit.
  - Amount/order/currency mismatch (`RIDE_PAYMENT_AMOUNT_MISMATCH`) is a **permanent** failure -> dead-letter, no payment state change.
  - Ride not found / `PAYMENT_NOT_PENDING` (capture before the ride reaches the state) are **deferred** (out-of-order safe).
- **failed** -> `RidePaymentService.recordPaymentFailure`: appends `ride.payment.lastFailure` + `failedAttempts`, marks the matching intent failed, never changes `paymentStatus` and never downgrades a captured payment (a late failure after capture is `ignored` with `PAYMENT_ALREADY_PAID`). Cash rides ignore online failure events.
- **refunded** -> `RidePaymentService.recordPaymentRefund`: only reconciles provider refund state (`ride.payment.refund`, `refundedPaise`, `refundStatus`, intent `refundId/refundedPaise/refundStatus/refundedAt`). Refunds arriving before capture are **deferred** (`PAYMENT_NOT_CAPTURED`). Ledger reversals remain owned by the Phase 3.5 refund flow, so a webhook replay can never double-post a reversal; the same `refundId` replay is a no-op.

Only a verified webhook (or an explicit cash collection with drop OTP in P4.4) can change payment state; client callbacks are never trusted.

## DLQ and replay

- Permanent failures or exhausted `maxAttempts` set `status: 'dead'`, `deadLetteredAt`, and a bounded `lastError`.
- Service: `RidePaymentWebhookService.replay({ dedupeKey | eventId, actorId })` resets the row to `queued` (`attempts: 0`, locks/errors cleared, `replayCount+1`) and audits `rides.webhook.replayed`.
- CLI: `node scripts/rides-replay-webhooks.js`
  - inspect: `[--company=comp_id] [--status=dead,failed,deferred] [--json]`
  - replay: `--event=evt_... --replay`, `--dedupeKey=razorpay:evt_... --replay`, `--all-dead --replay --limit=100` (a target selector is required as a safety guard).
  - Exit code `1` when `--replay` matches nothing or on connection errors.

## Environment

| Env | Default | Notes |
|---|---|---|
| `RAZORPAY_WEBHOOK_SECRET` | – | Razorpay raw-body HMAC secret (required in prod for real webhooks) |
| `RIDES_WEBHOOK_SECRET` | – | Internal/dev timestamped HMAC secret (required in prod) |
| `DELIVERY_DEV_WEBHOOK_SECRET` | – | Non-prod dev fallback only |
| `RIDE_WEBHOOK_TOLERANCE_SEC` | 300 | Timestamp tolerance clamp 30–3600 |
| `RIDE_WEBHOOK_MAX_ATTEMPTS` | 5 | Clamp 1–10 |
| `RIDE_WEBHOOK_RETRY_BASE_MS` | 2000 | Clamp 100–60000 |
| `RIDE_WEBHOOK_DEFER_MS` | 2000 | Clamp 100–60000 |
| `RIDE_WEBHOOK_LOCK_TIMEOUT_MS` | 60000 | Clamp 5000–600000 |

## Files

- `src/rides/webhooks/ride-webhook.rules.ts` — signature verification, normalization, event classification, retry policy, processor-error classification, payload bounding.
- `src/rides/webhooks/schemas/ride-webhook-event.schema.ts` — `ride_webhook_events`.
- `src/rides/webhooks/ride-payment-webhook.service.ts` — ingest, durable queue drain, DLQ, replay.
- `src/rides/webhooks/ride-webhook.controller.ts` — `POST /webhook/rides/payment` (202).
- `src/rides/webhooks/ride-webhooks.module.ts` — module wiring.
- `src/rides/finance/ride-payment.service.ts` — `recordPaymentFailure`, `recordPaymentRefund`.
- `src/rides/finance/ride-payment-intent.service.ts` — `markIntentFailed`, `markIntentRefunded`.
- `scripts/rides-replay-webhooks.js` — DLQ inspect/replay CLI.
- Specs: `ride-webhook.rules.spec.ts`, `ride-payment-webhook.service.spec.ts`, `ride-payment-webhook-state.spec.ts`.

## Next

Phase 4.4 cash collection flow: driver confirms cash received with drop OTP already verified, exact locked fare display, personal-QR warning, immediate durable dues recording. (Completed.)

Phase 4.6 sandbox integration, worker crash recovery, webhook PII redaction and read-only payment-vs-ledger reconciliation: see `docs/rides/SANDBOX-INTEGRATION-AND-RECONCILIATION.md`.
