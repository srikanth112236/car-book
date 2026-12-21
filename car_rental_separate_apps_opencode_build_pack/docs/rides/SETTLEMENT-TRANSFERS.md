# Local Rides - Settlement Transfers, Hold/Release, Webhooks & Reversal (Phase 5.3)

Date: 21 Dec 2026
Status: **COMPLETE (internal transfer execution + tests + docs).** Live money still requires the Phase 5 go/no-go gate and external sign-offs (Razorpay Route eligibility/activation, CA/GST/TDS notes, escrow/refund policy, legal aggregator/permit rules, insurance, DPDP). Production split transfers fail closed unless `RIDES_SETTLEMENT_MODE` is `route_split`/`route_split_instant`, `RIDES_SPLIT_SETTLEMENT_ENABLED=true`, `RIDES_ROUTE_ELIGIBILITY_REF` is present and the rider's linked account is live KYC-verified. Dev adapters never mark a transfer `paid` and never move money.

## Scope delivered

- Pure transfer rules/state machine in `car-rental-backend/src/rides/finance/ride-settlement-transfer.rules.ts` (no I/O): deterministic ids, split-instruction -> transfer plan, provider status normalization, release evidence, retry/status-check policy, reversal decision, admin exception derivation and reconciliation.
- New `settlement_transfers` Mongoose schema (`src/rides/finance/schemas/ride-settlement-transfer.schema.ts`): collection + 6 indexes match the existing manifest entry (manifest stays **17 collections / 74 indexes / 91 ops**; contract stays **57 routes / 50 paths / 66 schemas / 33 error codes**; no new global error code or DTO/OpenAPI change).
- Payout provider adapter extension (`ride-payout-provider.ts`): `createTransfer`, `queryTransferStatus`, `releaseTransfer`, `reverseTransfer`, `cancelTransfer`; HTTP adapter generalized for GET/POST with idempotency headers, timeouts and strict response validation; dev adapter deterministic non-live simulation (never `paid`).
- `RideSettlementTransferService`: capture -> transfer `on_hold` (or blocked/failed row with reason), release on verified drop OTP/completion, provider-status-checked retry, verified webhook reconciliation, cancellation/refund reversal, admin list/exceptions/reconcile, ops detail `settlement`. Phase 5.4 layers payout speed (`standard|same_day|instant`) and configured fees on top: provider transfer pays the net amount, paid fee-bearing transfers post an additional `payout_fee` ledger debit, full reversal reverses both entries, and admin reconciliation checks both (see `PAYOUT-MODES-AND-FEES.md`).
- Capture hooks in `RidePaymentService` (`completeWithPayment` online/QR completion and prepaid capture), drop OTP release hook in `RideTripService`, cancel reversal hook in `RideCancelService`, dispute refund reversal hook in `RideDisputeService`.
- Webhook pipeline extension: `POST /webhook/rides/settlement` (root-mounted, version-neutral, public, raw-body signature verification, `@HttpCode(200)` ack + durable `ride_webhook_events` queue/dedupe/DLQ/replay) and new event kinds `transfer_created|transfer_processing|transfer_processed|transfer_failed|transfer_reversed|transfer_cancelled` classified before payment substring matching.
- Admin controller `RideSettlementAdminController` (`GET /api/v1/admin/rides/settlements`, `GET /api/v1/admin/rides/settlements/exceptions`, `POST /api/v1/admin/rides/settlements/reconcile`): `rides.settlements.manage` + `RIDES_ENABLED`, tenant-scoped, reconcile requires `Idempotency-Key` and audits `rides.settlement.reconciled`.

## State machine

```
pending | on_hold ──release (verified)──> processing ──provider/webhook──> paid
        │                                     │
        ├─> failed <─provider error/timeout───┘
        │      │
        │      └─(retry: MUST query provider status first)─> processing/paid | cancelled
        ├─> cancelled (cancel before money moved)
        └─> paid ──reverse (full refund after transfer)──> reversed
```

- Statuses: `pending`, `on_hold`, `processing`, `paid`, `failed`, `reversed`, `cancelled` (matches `RideSettlementTransferDto.status`).
- Transfer ids: `transferId = stf_<24hex>` (SHA-256 of `[ride_settlement_transfer_v1, transfer, companyId, rideId, riderId, paymentId, paymentMode]`); `idempotencyKey` reuses the Phase 5.2 split key `rsplit_<32hex>` so one row exists per ride payment/mode (unique `idempotencyKey` + unique `transferId`).
- Amounts come from `planRideSettlementTransfer` -> `buildRideSplitInstruction` (paid immutable financial snapshot + prior dues magnitude captured before completion ledger postings):
  - `duesOffset = min(priorDues, riderShare)`, `platformShare = commission + platformFeeCharge + duesOffset`, `riderTransfer = riderShare - duesOffset`, `remainingDues = priorDues - duesOffset`;
  - `platformShare + riderTransfer = grossCharge - tax - passThrough` is re-asserted fail-closed;
  - `cash` or `riderTransfer <= 0` (dues >= rider share) returns `not_required` (`NOT_GATEWAY_SPLIT` / `ZERO_RIDER_TRANSFER`) with no provider call or transfer row.

## Capture and release rules

- Online/`company_qr` completion (`completeWithPayment`): after the immutable financial snapshot and completion ledger postings exist, `settleCompletion` creates the held transfer and releases it immediately because completion is verified. Replays are idempotent.
- Prepaid capture before completion: `confirmOnlinePayment` creates a held transfer from the locked preview financial snapshot (`on_hold`, no release). Verified drop OTP (`RideTripService.verifyOtpAtStage('drop')`) or completion (`selectPaymentMode` prepaid completion) releases the existing transfer without a duplicate release.
- Release evidence is only `completion` (ride completed/completedAt) or `drop_otp` (`dropOtpVerifiedAt` / `arrival.drop.otpVerifiedAt`). Without evidence release is blocked (`RIDE_SETTLEMENT_TRANSFER_INVALID` / `RELEASE_EVIDENCE_REQUIRED`) and no provider call is made.
- Before release: production split gate + `assertPayoutReady` (live linked account, verified KYC, live provider) must pass; if a financial snapshot exists its mode/amounts must exactly match the locked transfer (`FINANCIAL_MISMATCH` blocks with an exception). Gate/readiness failures persist `releaseBlockedReason` on the row and surface in admin exceptions; explicit release fails closed with `503 RIDE_SETTLEMENT_NOT_CONFIGURED` / `503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE`.
- Provider call failures/timeouts are recorded (`status: 'failed'`, `failureReason`, `releaseAttempts`, `lastProviderError`) and never leave the transfer marked paid.

## Never retry blindly

- `evaluateRideTransferRetry` / `releaseTransfer`: after any failed or prior attempt (`releaseAttempts > 0`, `failed`, `lastProviderError`, `releaseRequestedAt`) the service calls `queryTransferStatus` **before** any retry:
  - provider `paid` -> reconcile to `paid` + post ledger (no second release call);
  - provider `processing` -> reconcile to `processing`;
  - provider `reversed`/`cancelled` -> reconcile terminal state;
  - provider `not_found` -> recreate with the same deterministic idempotency key, then release;
  - provider `failed`/`on_hold` -> release retry with a new attempt-scoped idempotency key (`<splitKey>:release:<n>`);
  - status query failure -> record error and stop (no blind release call).
- The HTTP adapter query uses `GET /transfers/{providerReference}` (or `GET /transfers/by-transfer-id/{transferId}`), maps 404 to `not_found`, and validates company/rider/amount/status.

## Ledger posting and reversal

- When a transfer becomes `paid` (verified webhook, release response, or status-query reconciliation), one append-only `settlement_payout` debit of the net provider payout (`netPayoutPaise = riderTransferPaise - payoutFeePaise`; equal to `riderTransferPaise` for standard/free transfers) is posted with `referenceType: 'settlement'`, `referenceId: transferId`, `rideId` (idempotent by the ledger unique key; stores `ledgerEntryId`). When `payoutFeePaise > 0` a separate `payout_fee` debit of the fee is also posted (`payoutFeeLedgerEntryId`). Completion ledger credits `riderShare` and automatically offsets prior dues, so net payout + fee clears payable/dues to zero for settled rides. If ledger posting fails the transfer is still recorded paid with `ledgerPostError` and the missing entry shows in admin exceptions.
- Full reversal (`reverseForRide` after paid full refund) calls provider `reverseTransfer` for the net provider amount, marks `reversed` and reverses the `settlement_payout` (and `payout_fee` when present) ledger entries once (`reversalLedgerEntryId`, `reversalPayoutFeeEntryId`). Provider reversal failure keeps `paid` and records `reversalError` for ops exceptions.
- Un-paid transfers (pending/on_hold/failed) are cancelled on ride cancellation/refund: provider `cancelTransfer` when a provider reference exists, otherwise local `cancelled` with no provider call. `processing` transfers are status-queried first (`paid` -> reverse, `cancelled/on_hold/failed` -> cancel, `processing` -> reverse/cancel per flow).
- Partial refunds after a paid transfer are **not guessed**: they persist `reversalError: 'PARTIAL_REFUND_AFTER_TRANSFER'` and surface as admin exceptions for manual adjustment.

## Transfer webhooks

- `POST /webhook/rides/settlement` (`RideSettlementWebhookDto`, `RideWebhookAckDto`, success `200`, no Idempotency-Key) shares signature verification, raw-body hashing, dedupe by `scheme:eventId`, durable queue, backoff/defer/DLQ/replay and payload sanitization with the payment webhook pipeline.
- Classification (before payment substring rules):
  - `transfer_created`: `transfer.created`, `transfer.on_hold`, ...;
  - `transfer_processing`: `transfer.processing`, `transfer.initiated`, `transfer.in_transit`, `transfer.released`;
  - `transfer_processed`: `transfer.processed`, `transfer.settled`, `transfer.paid`, `transfer.completed`, `settlement.processed`, ...;
  - `transfer_failed`: `transfer.failed`, `transfer.rejected`, ...;
  - `transfer_reversed`: `transfer.reversed`, `transfer.reversal`, `settlement.reversed`, ...;
  - `transfer_cancelled`: `transfer.cancelled`, ... .
- Normalization reads Razorpay Route `payload.transfer.entity` (`id` -> providerReference, `amount`, `currency`, `status`, `notes.transferId/companyId/rideId/paymentId/mode`) and flat dev payloads; stores `transferId` + `providerReference` on `ride_webhook_events`.
- Processing resolves the transfer by provider reference, internal transfer id, or tenant+ride; unknown target defers (`TRANSFER_NOT_FOUND`); amount mismatch is a permanent `RIDE_SETTLEMENT_TRANSFER_INVALID` DLQ error; applied event ids are stored so duplicate deliveries are no-ops; stale failures cannot downgrade `paid`/`reversed`/`cancelled`; `transfer.processed` posts the ledger debit once; `transfer.reversed` marks reversed + reverses the ledger entry once; `transfer.cancelled` cannot cancel a paid transfer.

## Admin API

| Route | Permission | Notes |
|---|---|---|
| `GET /api/v1/admin/rides/settlements` | `rides.settlements.manage` + `RIDES_ENABLED` | Tenant-scoped list (filters `status`, `riderId`, `from`, `to`; page/limit); returns `RideSettlementTransferDto[]` (safe provider reference only, never raw account data). |
| `GET /api/v1/admin/rides/settlements/exceptions` | same | Derived queue: `TRANSFER_FAILED`, `TRANSFER_RELEASE_BLOCKED`, `TRANSFER_HELD_STALE` (default 24h), `TRANSFER_REVERSAL_FAILED`, `FINANCIAL_MISMATCH`, `LEDGER_SETTLEMENT_PAYOUT_MISSING`, `LEDGER_SETTLEMENT_PAYOUT_MISMATCH`, `LEDGER_UNEXPECTED_SETTLEMENT_PAYOUT`. |
| `POST /api/v1/admin/rides/settlements/reconcile` | same + `Idempotency-Key` | Period reconciliation (`periodFrom`, `periodTo`) returns matched/exception counts, commission/fee/dues-offset/rider-transfer totals and signed `ledgerDriftPaise` (posted `settlement_payout` minus expected paid transfer amount; 0 is green). Audits `rides.settlement.reconciled`. |

Ride detail (`GET /api/v1/admin/rides/:id`) now includes additive `settlement` when a transfer row exists.

## Error codes and disclosures

- Local transfer error `RIDE_SETTLEMENT_TRANSFER_INVALID` (`400`/`409`/`422` depending on context; not added to global `RIDE_ERROR_CODES`) and `RIDE_SETTLEMENT_TRANSFER_NOT_FOUND` (`404`); webhook permanent classification includes `RIDE_SETTLEMENT_TRANSFER_INVALID`.
- Existing global codes reused: `RIDE_SETTLEMENT_NOT_CONFIGURED` (503), `RIDE_PAYOUT_PROVIDER_UNAVAILABLE` (503), `RIDE_SPLIT_INSTRUCTION_INVALID` (400).
- Dev transfer disclosure: no live money moved; dev adapter returns `on_hold` on create, `processing` on release/query and never `paid`; the provider service rejects any non-live result that claims `paid` (`NON_LIVE_PROVIDER_CANNOT_REPORT_PAID`). HTTP live transfer disclosure states final status requires provider response/webhook confirmation.
- New audit actions: `rides.settlement.transfer_created`, `.transfer_blocked`, `.transfer_failed`, `.transfer_released`, `.transfer_release_requested`, `.transfer_release_failed`, `.status_query_failed`, `.transfer_terminal_reconciled`, `.transfer_paid`, `.transfer_reversed`, `.transfer_cancelled`, `.reversal_failed`, `.reversal_exception`, `.webhook_applied`, `.release_blocked`, `.reconciled`.

## Hooks wiring

- `RideFinanceModule` registers `RideSettlementTransfer` model, `RideSettlementTransferService` (exported), `RideSettlementAdminController`; `RidePaymentService`, `RideTripService`, `RideCancelService`, `RideDisputeService`, `RideOpsService` and `RidePaymentWebhookService` take the settlement service as an appended `@Optional()` dependency so existing constructors/tests stay compatible.
- Settlement failures never block payment completion, drop OTP verification, cancellation or dispute resolution; they persist row state/exception reasons and audits.

## Tests

- `ride-settlement-transfer.rules.spec.ts`: deterministic drafts/offset/cash/zero-transfer, provider status normalization, release evidence, retry policy (status check required, paid reconcile, not_found recreate), reversal decisions, production gate fail-closed, exception derivation + reconciliation drift.
- `ride-settlement-transfer.service.spec.ts`: capture/idempotent replay/release paid + ledger once, dues partial offset + dues > rider share skip, readiness/gate fail-closed blocked rows + exceptions, provider create/release failure and no-blind-retry status-query flows, idempotent webhooks/amount mismatch/stale failure/reversal, failed-webhook retry, refund reversal/partial exception/cancel, admin tenant isolation/list/exceptions/reconcile, financial mismatch block.
- `ride-payout-provider.transfers.spec.ts`: HTTP create hold/idempotency header/amount/status/reference validation, GET status + 404 not_found, release/reverse/cancel, mismatch/timeout/network/missing config fail-closed, dev adapter never paid + defensive guard.
- `ride-settlement-webhook.spec.ts`: transfer event classification/normalization + settlement endpoint queue/dedupe/defer/ignore/replay/DLQ/replay.
- `ride-settlement.spec.ts` (sandbox integration): live linked account -> online capture -> hold -> immediate completion release -> `paid` + `settlement_payout` ledger + admin reconcile zero drift -> duplicate transfer webhook idempotent -> full refund reversal; prepaid capture held until completion then released once; release timeout -> failed -> retry queries provider status first then releases with attempt key 2.
- Updated schema-index sync + controller wiring specs.

## Remaining open items

- Real Razorpay Route test-mode/staging E2E with live credentials, webhook deliveries and actual Route activation remains OPEN.
- Payout fee/instant payout policy landed in Phase 5.4 (`PAYOUT-MODES-AND-FEES.md`); daily provider settlement report vs ride financials/ledger/bank credits variance report, exception queue, CSV export and admin ops page landed in Phase 5.5 (`DAILY-SETTLEMENT-RECONCILIATION.md`). Compliance-gated per-zone launch mode + approved manual batch payout path landed in Phase 5.6 (`COMPLIANCE-GATED-LAUNCH-MODE.md`); split transfer capture/release now also requires zone `launchConfig` split feature + Route/PA + finance refs (production missing config fails closed). External sign-off on payout fee policy/GST and provider instant enablement remains OPEN; accelerated speeds stay off by default.
- External finance/legal/Razorpay sign-offs listed in `PAYMENTS-AND-ROUTE-COMPLIANCE.md` section 6/8 remain OPEN; cash/split settlement flags stay off until recorded.
