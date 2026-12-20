# Local Rides - Append-Only Mobility Ledger (Phase 3.2)

Date: 20 Dec 2026
Status: **Phase 3.2 complete** - append-only `mobility_ledger_entries` service with signed integer paise entries, unique idempotency, materialized payable/dues balances on `rider_compliance_states`, auto-offset, reversal-only corrections, completion postings and reconciliation.

## 1. Schema (`src/rides/finance/schemas/mobility-ledger-entry.schema.ts`)

Collection `mobility_ledger_entries`; indexes match `rides-index-manifest.ts`:
- unique `entryId` (`ux_mobility_ledger_entries_entry_id`)
- unique idempotency `(riderId, referenceType, referenceId, type)` (`ux_mobility_ledger_entries_idempotency`)
- `(companyId, riderId, occurredAt desc)`
- `(companyId, rideId)`
- `(companyId, type, occurredAt desc)`

Append-only hooks reject save-on-existing, update/findOneAndUpdate/replace/delete operations (`mobility_ledger_entries is append-only; create a reversal entry instead`).

Fields: `entryId` (deterministic `mle_<24hex>` from company/rider/referenceType/referenceId/type unless supplied), `companyId`, `riderId`, `type`, signed integer `amountPaise` (positive = credit/payable, negative = debit/dues), `referenceType`, `referenceId`, `rideId?`, `description?`, `occurredAt`, `createdBy?`, `reversalOfEntryId?`, `metadata`, `createdAt`.

Entry types: locked `RIDE_LEDGER_ENTRY_TYPES` (`ride_fare`, `commission`, `cash_collected`, `settlement_payout`, `payout`, `payout_fee`, `incentive`, `penalty`, `reversal`, `adjustment`) plus roadmap aliases/memo types `platform_fee`, `cash_dues`, `settlement`, `pass_fee_waiver` (zero amount allowed only for memo `pass_fee_waiver` and zero-amount reversal of a memo). Locked domain enum unchanged.

Materialized balances live on `rider_compliance_states` (`payablePaise`, `duesPaise`, `signedBalancePaise`; schema field added). Invariant: entries sum = signed balance = payable - dues; payable/dues are never both positive.

## 2. Pure rules (`mobility-ledger.rules.ts`)

- Input normalization + validation (`normalizeMobilityLedgerEntryInput`): required ids/reference, type membership, signed integer paise, non-zero rule, reversal requires `reversalOfEntryId`, description max 500, valid `occurredAt`, metadata object.
- `applyLedgerDeltaToBalances(current, amountPaise)`: automatic offset - credits clear dues first then add payable; debits consume payable then add dues; returns `{payablePaise, duesPaise, signedBalancePaise}`.
- `summarizeLedgerEntries(entries)`: credits, debits, net signed, payable/dues for reconciliation.
- `buildRideCompletionLedgerPostings(financial)`: locked ADR-0005 completion postings from the immutable financial snapshot:
  - `online` / `company_qr`: credit `ride_fare` +F (`commissionBasePaise`) and debit `commission` -C -> payable F-C (rider net);
  - `cash`: above plus debit `cash_collected` -T (`totalChargePaise`) -> signed balance -(C + platform fee + tax + pass-through) = dues;
  - zero-amount lines omitted; unsupported payment mode throws.
- Sign/type helpers: `validateMobilityLedgerAmountPaise`, `ledgerDirectionForAmount`, `computeMobilityLedgerEntryId`, `validateLedgerBalanceSnapshot`.

## 3. Service (`MobilityLedgerService`, `RideFinanceModule`)

- `postEntry(input)`:
  - idempotent existing check by `(companyId, riderId, referenceType, referenceId, type)` returns `{ entry, replayed:true, balance }` without balance change/audit;
  - initializes `rider_compliance_states` row via upsert (`$setOnInsert` defaults/version 0);
  - applies signed delta with optimistic `version` retry loop (30 attempts) and auto-offset buckets; then inserts entry (unique `entryId` + idempotency). Concurrent duplicate same key/unrelated insert error rolls back balance delta (standalone) or aborts transaction (session); returning winning record on duplicate; audit `rides.ledger.entry_posted` once (entryId, type, amount, references, resulting balances).
- `postRideCompletionEntries(financial, {actorId?, occurredAt?, now?, session?})`: posts completion postings idempotently; returns entries/results/balance/replayed.
- `reverseEntry({ companyId, entryId, riderId?, reason?, actorId?, occurredAt?, now? })`: locks original in company scope, ownership check (403), existing reversal for original returns replay; posts opposite amount `type:'reversal'`, `referenceType:'reversal'`, `referenceId:original.entryId`, `reversalOfEntryId`, metadata original type/reference/amount/reason; zero memo reversal stays 0. No edits/deletes.
- Reads/tools: `getBalance(companyId, riderId)` (zeros if no activity), `findEntryByReference`, `listEntries(companyId, riderId, {page?,limit?,type?})` newest first, `listRideEntries(companyId, rideId)`, `reconcileRiderBalance(companyId, riderId)` (sum entries vs materialized balances + drift).
- `RideFinanceModule` now registers `MobilityLedgerEntry` + `RiderComplianceState` and exports `MobilityLedgerService`.

## 4. Tests (Phase 3.2)

- `src/rides/finance/mobility-ledger.rules.spec.ts` (5 tests): type set/aliases, amount/sign validation, normalization + deterministic entry IDs + reversal requirement, auto-offset delta math, invalid balance rejection, summary totals, online/company_qr/cash completion postings, zero-line omission, invalid inputs.
- `src/rides/finance/mobility-ledger.service.spec.ts` (7 tests): credit/debit posting + materialized balances + audit + replay idempotency; cash dues + credit/debit offset + state version + reconciliation + drift detection; alias/memo types + invalid entry rejections; online/cash completion postings idempotent + listing; reversal-only correction + double-reversal idempotency + memo reversal + ownership/not-found; 20 concurrent postings exact balance/reconciliation + 10 concurrent duplicate entries one record/one balance delta; input validation/tenant/rider isolation.
- Schema index sync spec covers `mobility_ledger_entries`.

## 5. Verification (P3.2)

- `npx jest --runInBand "src/rides/finance" "src/rides/zones/rides-schema-index-sync.spec.ts"` -> **5 suites / 33 tests passed**
- Full `npx jest --runInBand "src/rides"` -> **45 suites / 243 tests passed**
- `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` -> all green.

## 6. Next (Phase 3.3)

End-ride payment mode selection API (online / company QR / cash), wire completion + ledger postings idempotently across webhook ordering, cash dues + online/QR pending states.
