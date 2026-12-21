# Local Rides - Rider Finance Summary, Ledger Feed, Admin Adjustments & Reconciliation (Phase 3.6)

Date: 20 Dec 2026
Status: **Phase 3.6 complete** - rider app finance summary + ledger feed APIs, audited admin ledger adjustment endpoint, and ledger-sum vs materialized-balance reconciliation service + CLI job. External finance/CA/legal/Route approvals remain **OPEN**.

## 1. Rider APIs (`RideRiderController` + `RideFinanceSummaryService`)

Both require rider-namespace bearer + `RIDES_ENABLED`; read-only (`Idempotency-Key` not required).

| Method | Path | Response | Behaviour |
|---|---|---|---|
| GET | `/api/v1/rider/rides/finance/summary` | `RiderFinanceSummaryDto` | Balance/dues, today earnings/rides/commission, slab progress, online ratio/policy + caps/config |
| GET | `/api/v1/rider/rides/ledger?page=&limit=` | `RiderLedgerEntryDto[]` | Append-only ledger newest-first with signed running `balanceAfterPaise` (page clamped 1..200, default 50) |

### Finance summary fields

- `currency:'INR'`, `payablePaise`, `duesPaise` from `MobilityLedgerService.getBalance` (materialized on `rider_compliance_states`).
- `todayRideCount`, `todayEarningsPaise` (sum `riderFareNetPaise`), `todayCommissionPaise` (sum `commissionPaise`) from immutable `ride_financials` completed within the current IST calendar day (`istDayKey`, UTC+05:30); if today's counter has a count but no rows, count uses the `ride_daily_counters` `completedRides` field without fabricating earnings.
- Slab progress: next ride position = `todayRideCount + 1`; `slabNumber` (1/2/3), `rateBps` (1500/1200/1000, or compliance `slabOverrideRateBps` when locked), `nextSlabRidesRemaining` (rides left until next slab; 0 on final slab), plus `commissionSlabs` list with `current` marker.
- Online ratio/policy: `onlineSharePct`, `rollingWindowRides`, `paymentPolicy` (`standard` = FULL | `online_only` = ONLINE_ONLY effective), optional `paymentPolicyLabel` (`FULL|ONLINE_ONLY`). Uses stored compliance state when evaluated; otherwise derives from the newest `windowRides` immutable financials with the configured 40%/45% hysteresis rule (never fabricates above sample).
- `onlinePolicy`: `{ windowRides, minSampleRides, minOnlineSharePct, recoveryHysteresisPct, lockedDefaults, rollingWindowRides, onlineSharePct, enforced, policy, label }` from `resolveRideOnlinePolicyConfig(env)` (`RIDE_ONLINE_POLICY_*`).
- `duesCaps`: locked per-class caps (`BIKE/AUTO` 10,000/15,000 paise; cabs 25,000/35,000) plus optional `override` from compliance state.
- `instantPayout`: Phase 5.4 rider payout UX data (see `PAYOUT-MODES-AND-FEES.md`): locked defaults preserved (`freeInstantPayoutsPerDay`, `freeInstantMinAmountPaise`, `extraInstantFeePaise`, `minOnlineSharePctForFreeInstant`; defaults 1 free instant/day >= Rs 300, extra fee 500 paise, 40% online reference) plus resolved env config, `instantPayoutEnabled`/blockers, `settlementCycle`, `modes`/`standard`/`sameDay`/`instant` option objects (fee, estimated fee, availability, free eligibility/blockers), `freeInstantUsedToday`/`freeInstantRemainingToday` (IST-day count from `settlement_transfers`, cancelled/reversed excluded), `cleanDues`, `onlineSharePct`, `payablePaise`, `policy` and disclosure.

### Ledger feed

- `MobilityLedgerService.listEntriesWithRunningBalance(companyId, riderId, {page, limit})` loads rider entries chronologically, accumulates signed paise (`positive = credit/payable`, `negative = debit/dues`) into `balanceAfterPaise`, reverses to newest-first and pages.
- DTO mapping: `entryId`, `riderId`, `type`, `amountPaise`, `balanceAfterPaise`, optional `rideId`, `referenceType`, `referenceId`, `description` (<=300), `occurredAt` ISO.

## 2. Admin ledger adjustment endpoint

`POST /api/v1/admin/rides/riders/:riderId/ledger-adjustments` (`RideLedgerAdminController`, `rides.compliance.manage` + `RIDES_ENABLED` + `Idempotency-Key`, 201) with `RiderLedgerAdjustmentDto` (`type: incentive|penalty|adjustment`, signed non-zero `amountPaise`, `reason` 5..500, optional `referenceId` <=120) -> `RiderLedgerEntryDto`.

- `RideFinanceSummaryService.adjustRiderLedger` validates tenant/rider existence (`404 RIDER_NOT_FOUND`), type, non-zero safe integer amount, reason/reference bounds; appends via `MobilityLedgerService.postEntry` with `referenceType:'adjustment'`, idempotency key `(riderId,'adjustment',referenceId,type)` (provided `referenceId` or deterministic/per-call `adj_...`), description=reason.
- No edits/deletes; balance updates/materialized state and ledger reconciliation invariants apply.
- Response includes running `balanceAfterPaise` from the post-entry signed balance; replay for same `(referenceId,type)` returns the existing entry without duplicate balance movement.
- Emits audit action `rides.ledger.admin_adjustment` (entity `rides.mobilityLedger`, actor admin, riderId, type, amountPaise, referenceType/referenceId, reason, resulting payable/dues/signed balances) in addition to ledger `rides.ledger.entry_posted`.

## 3. Reconciliation job (ledger sum vs materialized balances)

### Service (`RideLedgerReconciliationService`, exported from `RideFinanceModule`)

- `reconcileRider(companyId, riderId)` -> single row comparing materialized `payablePaise`/`duesPaise`/`signedBalancePaise` vs ledger `entryCount`, `totalCreditsPaise`, `totalDebitsPaise`, `netSignedPaise`, derived payable/dues; returns `driftPayablePaise`, `driftDuesPaise`, `driftSignedBalancePaise`, `matches`.
- `reconcileAll({ companyId?, now?, includeMatched? })` / `runReconciliation(...)` -> scans `rider_compliance_states` + `mobility_ledger_entries` (union of riders), computes per-rider sums and drift; returns `{ generatedAt, companyId?, checkedRiders, matchedCount, driftCount, totalDriftPayablePaise, totalDriftDuesPaise, totalDriftSignedBalancePaise, matches, driftRiders, riders? }`; sorts drift riders first then company/rider. Read-only: never mutates materialized balances or ledger.
- Writes audit `rides.ledger.reconciliation_completed` (best-effort) with counts/totals.

### CLI job (`scripts/rides-reconcile-ledger.js`)

```bash
node scripts/rides-reconcile-ledger.js
node scripts/rides-reconcile-ledger.js --company=comp_demo
node scripts/rides-reconcile-ledger.js --company=comp_demo --json
```

Connects via `MONGODB_URI` (fallback `.env` then local default), aggregates `mobility_ledger_entries` by `(companyId, riderId)` vs `rider_compliance_states`, prints summary (or JSON), and exits **0 when drift=0**, **1 when drift is detected** (safe for cron/CI). No write/repair path.

## 4. Tests (Phase 3.6)

- `src/rides/finance/ride-finance-summary.service.spec.ts` (6 tests):
  - zero defaults/new rider identity + caps/instant payout/slabs/online policy defaults;
  - today IST aggregation (ignores yesterday, sums net/commission/count, materialized balance), slab boundaries 2/10/20/21+, compliance slab override 1500 + ONLINE_ONLY, env online policy overrides;
  - online ratio/policy derived from recent financials when no evaluated state exists;
  - ledger feed newest-first running `balanceAfterPaise` + pagination/identity;
  - admin incentive/penalty/signed adjustment append + idempotent reference replay + audit payload + validation/404/403;
  - reconciliation single/all/scoped/tenant + drift tamper detection totals + audit.
- `src/rides/rides/ride-controllers.wiring.spec.ts`: rider `financeSummary`/`ledger` methods + admin ledger adjustment controller path/permission/flag method.

## 5. Verification (Phase 3.6)

- `npx jest --runInBand "src/rides"` -> **57 suites / 308 tests passed**.
- `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` -> green.
- External finance/CA/GST/Route/legal/insurance/DPDP sign-offs remain OPEN; reconciliation CLI not run against a seeded live Mongo dataset locally (unit/in-memory report covered; live migration/reconcile pending environment).

## 6. Next (Phase 4.1)

Payment order/intent per ride at end (or prepaid mode) reusing provider interface; amount locked from ride financial snapshot; no client-supplied amount trust.
