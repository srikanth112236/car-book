# Local Rides - Settlement Modes, Payout Speeds & Fees (Phase 5.4)

Date: 21 Dec 2026
Status: **COMPLETE (internal policy/rules/service/UX + tests + docs).** Live money still requires the Phase 5 go/no-go gate and external sign-offs (Razorpay Route eligibility/activation + provider instant/same-day enablement, CA/GST/TDS notes on payout fees, escrow/refund policy, legal aggregator/permit rules, insurance, DPDP). Accelerated payout speeds fail closed unless all production gates pass; the default gateway-cycle settlement remains free and available.

## Scope delivered

- Pure payout speed/fee policy rules in `car-rental-backend/src/rides/finance/ride-payout-policy.rules.ts` (no I/O):
  - `standard` = default gateway settlement cycle (T+1/T+2 per account terms), always free.
  - `same_day` = optional T+0 accelerated payout with configurable flat fee.
  - `instant` = optional instant payout with configurable flat fee and one-free-per-IST-day policy (default threshold Rs 300 net = 30000 paise, clean dues, >= 40% rolling online share — all configurable).
  - Clamped env config, availability/gate evaluation, per-transfer quote, rider payout UX data, IST-day bounds and provider net-amount helper.
- `settlement_transfers` schema additions (same collection + 6 indexes; manifest unchanged **17 collections / 74 indexes / 91 ops**): `payoutSpeed`, `payoutFeePaise`, `netPayoutPaise`, `freeInstantApplied`, `payoutPolicyApplied`, `payoutSpeedBlockedReason`, `payoutPolicySnapshot`, `payoutFeeLedgerEntryId`, `reversalPayoutFeeEntryId`.
- `RideSettlementTransferService`:
  - Evaluates the payout speed quote when the captured transfer is created; blocked accelerated requests persist an `on_hold` row with `releaseBlockedReason`/`payoutSpeedBlockedReason` and no provider call.
  - Sends the **net** provider amount (`riderTransfer - fee`) and payout speed flags to the payout provider create/release/query/reverse calls; the Phase 5.2 split/dues-offset amounts are unchanged (fees never enter `duesOffsetPaise` or `platformSharePaise`).
  - Re-evaluates a previously blocked payout-policy row at release time (e.g. after the instant flag/fee gate is enabled or a quota slot frees up), then follows the existing status-check-before-retry flow.
  - Posts two ledger entries when a fee-bearing transfer is paid: `settlement_payout` debit for the actual net transfer and `payout_fee` debit for the fee (`referenceType: 'settlement'`, `referenceId: transferId`, `rideId`). Full reversal reverses both entries once; free/standard transfers post only `settlement_payout`.
  - Admin transfer DTO/list now includes `payoutSpeed`, `payoutFeePaise`, `netPayoutPaise`, `freeInstantApplied`; reconciliation/exception checks verify net + fee + `payout_fee` ledger entries and `PAYOUT_AMOUNT_INCONSISTENT` / `LEDGER_PAYOUT_FEE_MISSING|MISMATCH|UNEXPECTED_PAYOUT_FEE`.
- Payout provider HTTP adapter: create/release request bodies carry `payoutSpeed`, `instant` and `sameDay` flags (with existing deterministic idempotency keys/timeouts/response validation). Dev adapter remains non-live and never reports `paid`.
- Rider selection: `RidePaymentModeSelectDto` accepts optional `payoutSpeed` (`standard|same_day|instant`) for `online`/`company_qr`; accelerated speeds are rejected fail-closed (`503 RIDE_SETTLEMENT_NOT_CONFIGURED` with blocker reason) before any payment state change. Selected speed is stored on `ride.payment.payoutSpeed`, echoed in `RidePaymentStatusDto.payoutSpeed`, and carried through capture/completion/prepaid hooks into settlement.
- Rider payout UX data: `GET /api/v1/rider/rides/finance/summary` → `instantPayout` now returns the runtime payout UX object (see below) with per-day free-instant usage computed from `settlement_transfers` (cancelled/reversed excluded, IST day window).
- DTO/OpenAPI additive fields updated (`RidePaymentModeSelectDto.payoutSpeed`, `RidePaymentStatusDto.payoutSpeed`, `RideSettlementTransferDto.payoutSpeed|payoutFeePaise|netPayoutPaise|freeInstantApplied`) and `docs/rides/openapi-rides.json` regenerated. Contract counts unchanged: **57 routes / 50 paths / 66 schemas / 33 global error codes**.

## Payout speed policy

| Speed | Default | Fee | Timing label |
|---|---|---|---|
| `standard` | Default for every online/QR payment | 0 (free) | `Gateway cycle (T+1/T+2 per account terms)` |
| `same_day` | Optional | Configurable flat fee (default 500 paise) | `Same-day payout (T+0)` |
| `instant` | Optional | Configurable flat fee (default 500 paise); waived when one-free-instant policy is met | `Instant payout` |

Rules:
- Fees are charged only to the rider who selects `same_day`/`instant`; standard is always free. Fees are layered **after** the split/dues-offset instruction: `duesOffset = min(priorDues, riderShare)`, `riderTransfer = riderShare - duesOffset`, `payoutFee = quote.feePaise`, `netPayout = riderTransfer - payoutFee`. `platformShare`/`duesOffset` never include the fee.
- A fee that is `>= riderTransfer` (would make net payout non-positive) blocks the accelerated quote with `PAYOUT_FEE_EXCEEDS_TRANSFER` (unless the free instant tier applies and fee is 0). Zero transfer blocks with `ZERO_TRANSFER`.
- Free instant eligibility (configurable): `riderTransfer >= freeInstantMinAmountPaise` (default 30000 paise = Rs 300), clean dues (`remainingDuesPaise === 0` / current rider dues clean; default required), rolling online share (0-100%, counting `online` and `company_qr`) `>= minOnlineSharePctForFreeInstant` (default 40), and `freeInstantUsedToday < freeInstantPayoutsPerDay` (default 1). When not free-eligible the instant payout is still available with the configured fee if the fee fits; free-ineligibility reasons are returned (`FREE_INSTANT_DAILY_LIMIT_REACHED`, `BELOW_FREE_INSTANT_MIN_AMOUNT`, `OUTSTANDING_DUES`, `ONLINE_SHARE_BELOW_MINIMUM`).
- Free quota consumption: a row with `payoutSpeed:'instant'`, `freeInstantApplied:true` for the rider in the current IST day counts toward the daily quota unless its status is `cancelled` or `reversed`. Failed transfers keep their slot (their retry stays free).

## Configuration (env, clamped; defaults preserved)

| Env | Default | Bounds / notes |
|---|---|---|
| `RIDE_PAYOUT_SAME_DAY_FEE_PAISE` | 500 | 0..10000 |
| `RIDE_PAYOUT_INSTANT_FEE_PAISE` | 500 | 0..10000 |
| `RIDE_PAYOUT_FREE_INSTANT_PER_DAY` | 1 | 0..20 |
| `RIDE_PAYOUT_FREE_INSTANT_MIN_AMOUNT_PAISE` | 30000 | 0..10,000,000 |
| `RIDE_PAYOUT_FREE_INSTANT_MIN_ONLINE_SHARE_PCT` | 40 | 0..100 |
| `RIDE_PAYOUT_FREE_INSTANT_REQUIRE_CLEAN_DUES` | true | true/false; false removes the dues blocker for the free tier |
| `RIDES_INSTANT_PAYOUT_ENABLED` | false | master flag for accelerated speeds |
| `RIDES_SETTLEMENT_MODE` | `disabled` | production accelerated speeds require `route_split_instant` |
| `RIDES_SPLIT_SETTLEMENT_ENABLED` + `RIDES_ROUTE_ELIGIBILITY_REF` + `RIDES_FINANCE_SIGNOFF_REF` | empty | all required in production for accelerated speeds; otherwise fail closed to standard only |

Availability blockers: `INSTANT_PAYOUT_FLAG_DISABLED`, `INSTANT_SETTLEMENT_MODE_REQUIRED`, `SPLIT_SETTLEMENT_FLAG_DISABLED`, `ROUTE_ELIGIBILITY_REF_REQUIRED`, `FINANCE_SIGNOFF_REF_REQUIRED`. Non-production requires the instant flag and must not explicitly select `route_split`/`prepaid_direct`; production requires every gate above. `assertRidePayoutSpeedAvailable` throws `503 RIDE_SETTLEMENT_NOT_CONFIGURED` with the first blocker.

## Rider payout UX data (`instantPayout` on finance summary)

Legacy keys are preserved (`freeInstantPayoutsPerDay`, `freeInstantMinAmountPaise`, `extraInstantFeePaise`, `minOnlineSharePctForFreeInstant`) and now reflect resolved config; additive fields:

- `currency`, `defaultSpeed: 'standard'`, `instantPayoutEnabled`, `instantPayoutBlockers[]`
- `settlementCycle: { standard, same_day, instant }` labels
- `modes[]`, `standard`, `sameDay`, `instant` option objects with `speed`, `label`, `feePaise`, `estimatedFeePaise`, `available`, `free`, `blockers[]`, `cycleLabel`, `feeReasonCode`, `feeExceedsPayable`; instant adds `freeEligible`, `freeInstantBlockers[]`, `freeInstantUsedToday`, `freeInstantRemainingToday`, `thresholdPaise`, `minOnlineSharePct`, `requireCleanDues`, `freeInstantPayoutsPerDay`
- `freeInstantUsedToday`, `freeInstantRemainingToday`, `cleanDues`, `onlineSharePct`, `payablePaise`, `policy` (resolved config), `disclosure`

UI uses this data (never client-computed amounts) to show the default free gateway cycle and optional same-day/instant fees/eligibility; transfer amounts stay server-derived.

## Ledger invariants

- Standard/free instant: completion ledger (+E) + `settlement_payout` (-riderTransfer) = 0; no `payout_fee`.
- Fee-bearing instant/same-day: completion ledger (+E) + `settlement_payout` (-netPayout) + `payout_fee` (-fee) = 0 where `netPayout + fee = riderTransfer`.
- Full refund/reversal after paid: provider transfer reversal recovers `netPayout`; ledger reverses both provider-out entries once (`reversalLedgerEntryId`, `reversalPayoutFeeEntryId`); the existing refund flow reverses fare/commission/cash entries. Partial refunds after transfer remain explicit admin exceptions (`PARTIAL_REFUND_AFTER_TRANSFER`) rather than guessed fee/transfer adjustments.
- Settlement reconciliation totals/drift include both `settlement_payout` and `payout_fee` entries; matched paid rows require net + fee to equal the rider transfer and the fee entry to match `payoutFeePaise`.

## Errors

- Local `400 RIDE_PAYOUT_POLICY_INVALID` (`INVALID_PAYOUT_SPEED`, `INVALID_AMOUNT`, `INVALID_ONLINE_SHARE`, `INVALID_FREE_INSTANT_USAGE`, `PAYOUT_SPEED_NOT_APPLICABLE_FOR_CASH`, or a non-availability blocker when re-evaluating at release).
- `503 RIDE_SETTLEMENT_NOT_CONFIGURED` with the availability blocker reason for accelerated speed selection/release when gates are off.
- Existing `RIDE_SETTLEMENT_TRANSFER_INVALID` webhook/transfer amount errors now validate against the **net provider payout** (`netPayoutPaise`) for fee-bearing transfers.
- New audit metadata: `payoutSpeed`, `payoutFeePaise`, `netPayoutPaise`, `freeInstantApplied`, `payoutFeeLedgerEntryId`, `reversalPayoutFeeEntryId` on transfer created/paid/reversed events.

## Tests

- `ride-payout-policy.rules.spec.ts` (5 tests): defaults + env clamping/parsing, availability/gates (non-prod and full production checklist), standard/same-day/instant quotes (free tier threshold/dues/online share/quota, configurable policy, fee-exceeds-transfer, production blockers), rider UX data (default/off, enabled, quota used, blockers, configured fees/threshold, fee-exceeds-payable), IST bounds + consumption statuses.
- Extended `ride-settlement-transfer.service.spec.ts` (11 tests): one free instant/day then second same-day instant charged 500 with net provider amount 33500 and separate `settlement_payout`/`payout_fee` ledger entries, webhook amount uses net, admin DTO fields, reconciliation zero drift, full reversal of both entries once; same-day fee + blocked policy row re-evaluated on release after enabling (query first -> create net -> release -> paid + fee entry).
- Extended `ride-payout-provider.transfers.spec.ts`: `payoutSpeed`/`instant`/`sameDay` flags in create/release request bodies.
- Extended `ride-finance-summary.service.spec.ts`: rider payout UX data with today IST quota usage (cancelled/yesterday excluded), enabled/blocked states, configured fees/free limit.
- Extended `ride-settlement.spec.ts` sandbox integration: accelerated speed rejected 503 when flag off with zero payment state change; enabled `selectPaymentMode` with `payoutSpeed:'instant'` echoes speed, completes payment, creates instant transfer with Rs 5 fee (net 5535 from 6035), posts both ledger entries, admin DTO/reconcile green, full refund reverses both entries.
- Regenerated `docs/rides/openapi-rides.json`; DTO/contract/wiring/schema-index tests remain green.

## Remaining open items

- Real Razorpay Route test-mode staging E2E with provider instant/same-day enablement and credentials remains OPEN.
- Phase 5.5 daily provider settlement report/CSV reconciliation + admin ops page landed (`DAILY-SETTLEMENT-RECONCILIATION.md`); real provider/bank statement ingestion automation remains OPEN. Phase 5.6 compliance-gated rollout/manual payout path landed (`COMPLIANCE-GATED-LAUNCH-MODE.md`); accelerated payout speeds also require per-zone `launchConfig` `route_split_instant` + instant/split features + Route/PA + finance refs.
- External finance/legal sign-off on payout fee pass-through (flat vs percentage cap), free-instant policy and GST treatment remains OPEN; accelerated speeds stay disabled by default until recorded.
