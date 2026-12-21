# Local Rides - Split Instruction Builder & Dues Auto-Offset (Phase 5.2)

Date: 21 Dec 2026
Status: **COMPLETE (pure rules + tests + docs).** No gateway capture, transfer, hold, release, instant payout or manual payout is executed in this phase. External Razorpay Route/finance/legal sign-offs, real provider staging E2E and the Phase 5 go/no-go gate remain OPEN; cash/split settlement flags stay off until those are recorded.

## Scope delivered

- Pure `buildRideSplitInstruction` in `car-rental-backend/src/rides/finance/ride-split.rules.ts` (no I/O, no persistence, no provider call).
- Input: immutable ride financial snapshot + prior outstanding rider dues magnitude + payment mode (and optional verified payment/collection reference).
- Locked split/offset formulas for `online` and `company_qr`, plus cash/dues behaviour for `cash`.
- Deterministic instruction id and idempotency key per ride/payment/mode.
- Fail-closed validation of identities, currency, mode, captured payment state, snapshot reconciliation, dues and safe-integer overflow.
- Tests in `ride-split.rules.spec.ts`: golden 21-ride (15 online / 6 cash) and 30-ride (12 online / 18 cash) checks from `PAYMENTS-AND-ROUTE-COMPLIANCE.md`, boundary cases, invalid inputs and seeded randomized invariants.
- No route, schema, DTO, OpenAPI, manifest or global `RIDE_ERROR_CODES` changes. `RIDE_SPLIT_INSTRUCTION_INVALID` is a local pure-rule validation code (same pattern as `RIDE_FINANCIAL_SNAPSHOT_INVALID` / `RIDE_LEDGER_INVALID_ENTRY`), not a new public route error code.

## Locked formulas

From the ride financial snapshot (all values non-negative integer paise):

```
F = fareSubtotalPaise = commissionBasePaise   // fare subtotal / commission base
C = commissionPaise                            // locked slab commission
E = riderFareNetPaise = F - C                  // rider share / entitlement
P = platformFeeChargePaise                     // charged fee (0 when Pass waives it)
X = taxPaise
R = passThroughPaise
T = totalChargePaise = F + P + X + R           // locked customer charge
D = duesPaise                                  // prior outstanding dues magnitude
```

### `online` / `company_qr` (`instructionKind: "gateway_split"`)

```
duesOffsetPaise     = min(D, E)
platformSharePaise  = C + P + duesOffsetPaise
riderTransferPaise  = E - duesOffsetPaise
remainingDuesPaise  = D - duesOffsetPaise      // 0 when E >= D, else D - E
duesAddedPaise      = 0
transferRequired    = riderTransferPaise > 0
```

- When `D >= E`, rider transfer is `0`, `platformSharePaise = C + P + E = F + P`, and remaining dues `D - E` carry forward as a negative ledger balance.
- With zero tax/pass-through (`X = R = 0`), `platformSharePaise + riderTransferPaise = T` (the full captured customer charge). In general the locked formula split legs sum to `F + P = T - X - R`; `X` and `R` remain separate CA/pass-through components exposed on the instruction for downstream accounting and are not folded into the platform fee/share formula.

### `cash` (`instructionKind: "cash_dues"`)

Cash / rider personal QR is off-platform: there is no gateway capture and no transfer instruction.

```
duesOffsetPaise     = 0
platformSharePaise  = 0
riderTransferPaise  = 0
duesAddedPaise      = C + P + X + R = T - E    // rider collected T in cash
remainingDuesPaise  = D + duesAddedPaise
transferRequired    = false
```

Cash completion dues match the ADR-0005 ledger posting (`ride_fare +F`, `commission -C`, `cash_collected -T` -> balance `-(C + P + X + R)`).

## Input contract (`BuildRideSplitInstructionInput`)

- `financial` (required): immutable ride financial snapshot (or equivalent object). Required identities `companyId`, `rideId`, `riderId`; `currency` must be `INR`; `paymentStatus` must be `paid` (only captured online/QR payment or confirmed cash collection can generate an instruction). `commissionBasePaise` defaults to `fareSubtotalPaise` when omitted, and must equal it when present.
- `duesPaise` (optional, default `0`): outstanding rider dues magnitude (positive paise) before this instruction. Must be a non-negative safe integer number, not a string/float/negative.
- `paymentMode` (optional if present on the financial snapshot): `online | company_qr | cash`; must match `financial.paymentMode` when both are supplied.
- `paymentId` (optional): verified payment/collection reference. Defaults to `financial.paymentReference`; `online`/`company_qr` fail closed (`PAYMENT_REFERENCE_REQUIRED`) when neither is present; cash falls back to the deterministic `cash_<rideId>` reference when no payment reference is supplied.

### Fail-closed validation (`400 RIDE_SPLIT_INSTRUCTION_INVALID`)

Structured reason codes: `INVALID_INPUT`, `MISSING_IDENTITY`, `INVALID_REFERENCE`, `REFERENCE_TOO_LONG`, `UNSUPPORTED_CURRENCY`, `INVALID_PAYMENT_MODE`, `PAYMENT_MODE_MISMATCH`, `PAYMENT_NOT_CAPTURED`, `PAYMENT_REFERENCE_REQUIRED`, `INVALID_AMOUNT`, `INVALID_DUES`, `COMMISSION_BASE_MISMATCH`, `COMMISSION_EXCEEDS_BASE`, `RIDER_SHARE_MISMATCH`, `PLATFORM_FEE_MISMATCH`, `TOTAL_CHARGE_MISMATCH`, `CASH_DUES_MISMATCH`, `AMOUNT_OVERFLOW`.

Snapshot checks include `commissionBasePaise === fareSubtotalPaise`, `commissionPaise <= commissionBasePaise`, `riderFareNetPaise === F - C`, fee charge `<= platformFeePaise` and `0` when `platformFeeWaived`, and `totalChargePaise === F + P + X + R`. Every intermediate result is checked to stay within the JavaScript safe integer paise range.

## Output contract (`RideSplitInstruction`)

`instructionId` (`rsp_<24hex>`), `idempotencyKey` (`rsplit_<32hex>`), `companyId`, `rideId`, `riderId`, `paymentId`, `paymentMode`, `currency: "INR"`, `instructionKind` (`gateway_split | cash_dues`), `transferRequired`, `fareSubtotalPaise` (F), `commissionPaise` (C), `platformFeeChargePaise` (P), `taxPaise` (X), `passThroughPaise` (R), `grossChargePaise` (T), `riderSharePaise` (E), `priorDuesPaise` (D), `duesOffsetPaise`, `platformSharePaise`, `riderTransferPaise`, `duesAddedPaise`, `remainingDuesPaise`, `status: "instruction_only"`, `executed: false`, non-live `disclosure`.

Field mapping for the existing admin DTO (not wired in this phase): `grossChargePaise` -> `RideSettlementTransferDto.grossChargePaise`, `platformFeeChargePaise` -> `platformFeePaise`, `riderTransferPaise` / `platformSharePaise` / `duesOffsetPaise` / `commissionPaise` unchanged; the builder's `idempotencyKey` fits `settlement_transfers`'s unique `idempotencyKey` index (`rides-index-manifest.ts`).

## Idempotency key per ride/payment

```
basis = JSON.stringify([
  "ride_split_v1",
  "idempotency" | "instruction",
  companyId,
  rideId,
  riderId ?? "",
  paymentId,
  paymentMode,
])

idempotencyKey  = "rsplit_" + sha256(basis, "idempotency").slice(0, 32)
instructionId   = "rsp_"    + sha256(basis, "instruction").slice(0, 24)
```

- Same ride/payment/mode replays to the exact same key and instruction id, even if caller-supplied dues changed (the key identifies the settlement unit, not the amount; Phase 5.3 storage must compare the instruction payload on replay and reject conflicting amounts).
- Different payment id, ride, company/tenant, rider or payment mode produces a different key.
- Keys are bounded (39 / 28 chars), URL/header-safe and contain no raw payment/PII data.
- Helper exports: `buildRideSplitIdempotencyKey(...)` and `deterministicRideSplitInstructionId(...)`.

## Golden checks reproduced by tests

- **21 rides @ Rs 100 (15 online / 6 cash, rides 1-15 online, 16-21 cash):**
  - Cash rides commission 7000 + fees 1800 -> dues `8800` (Rs 88).
  - Online commission 21000 + fees 4500; prior dues offset `8800`; platform share `21000 + 4500 + 8800 = 34300` (Rs 343); rider transfer `129000 - 8800 = 120200` (Rs 1,202).
  - Online customer payments `154500` = `34300 + 120200`; cash collected `61800`; rider total `120200 + 61800 = 182000` (Rs 1,820); remaining dues `0`; platform revenue `28000 + 6300 = 34300`.
- **30 rides @ Rs 75 (12 online / 18 cash, rides 1-12 online, 13-30 cash):**
  - Cash rides commission 14700 + fees 5400 -> dues `20100`.
  - Online commission 13050 + fees 3600; offset `20100`; platform share `36750` (Rs 367.50); rider transfer `76950 - 20100 = 56850` (Rs 568.50).
  - Online pool `93600` = `36750 + 56850`; cash in pocket `140400`; rider total `197250` (Rs 1,972.50); remaining dues `0`.

Both goldens model period settlement where cash dues accrue before the online split batch (as documented in `PAYMENTS-AND-ROUTE-COMPLIANCE.md` section 2); per-instruction ordering in live execution follows actual settlement timing in Phase 5.3+.

## Property tests

`ride-split.rules.spec.ts` runs 250 seeded randomized financial scenarios across all three modes and 50 randomized multi-instruction online sequences asserting:

- `F`, `C`, `P`, `X`, `R`, `T`, `E` reconciliation and non-negative safe-integer results;
- gateway split: offset `min(D,E)`, `platformShare = C + P + offset`, `riderTransfer = E - offset`, `platformShare + riderTransfer = F + P = T - X - R`, `remainingDues = D - offset`, bounded transfer;
- cash: zero offset/platform share/transfer, `duesAdded = C + P + X + R = T - E`, `remainingDues = D + duesAdded`;
- sequence invariant: total offset `= min(initialDues, sum(E))`, remaining dues `= max(0, initialDues - sum(E))`, aggregate platform share `= sum(C + P) + totalOffset`, aggregate transfer `= sum(E) - totalOffset`.

## Non-live scope and next integration (P5.3+)

- This phase only computes instructions. It never calls Razorpay/payout providers, never posts ledger entries, never changes ride payment state and never moves money.
- `RideLinkedAccountService.assertPayoutReady` remains the Phase 5.1 fail-closed gate that Phase 5.3 must call before transferring to a rider.
- `RIDE_SETTLEMENT_NOT_CONFIGURED` / `RIDES_SPLIT_SETTLEMENT_ENABLED` gates and cash-mode production gates remain enforced by existing payment rules; no feature flag or settlement mode was enabled.
- Phase 5.3 (landed) persists the instruction against `settlement_transfers` using the same `idempotencyKey`, creates the provider transfer `on_hold`, releases it after verified drop OTP/completion (or immediately where completion is already verified), posts `settlement_payout` once when paid, reverses on full refund and processes transfer webhooks idempotently. See `SETTLEMENT-TRANSFERS.md`. External Route/finance/legal sign-offs and the Phase 5 go/no-go gate remain OPEN; production split transfers fail closed until recorded.

## Verification

From `car-rental-backend`: `npx jest --runInBand "src/rides"` (rides suites/tests green), `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build`.
