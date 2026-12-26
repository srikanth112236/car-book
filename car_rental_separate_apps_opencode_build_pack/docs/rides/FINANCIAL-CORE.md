# Local Rides - Financial Core (Phase 3.1)

Date: 20 Dec 2026
Status: **Phase 3.1 complete** - immutable `ride_financials` record, locked commission slabs via atomic per-driver-per-IST-day counter, and atomic completion flow.

## 1. Schemas (manifest-synced)

### `RideFinancial` (`src/rides/finance/schemas/ride-financial.schema.ts`, collection `ride_financials`)
Unique `rideId`; indexes `(companyId, completedAt desc)`, `(companyId, riderId, completedAt desc)`, `(companyId, paymentMode, paymentStatus)`, `(riderId, istDayKey)` - exactly matching `rides-index-manifest.ts`. Immutable hooks reject updates/deletes and non-new `save()` (`ride_financials records are immutable; create reversing ledger entries instead`).

Fields (all money integer paise):
- Identity/completion: `rideId`, `companyId`, `customerId?`, `riderId`, `vehicleId?`, `zoneId?`, `vehicleClass?`, `currency:'INR'`, `completedAt`, `istDayKey` (`YYYY-MM-DD` IST UTC+05:30), `rateLocked:true`.
- Locked slab: `rideNumberToday` (1..N), `slabNumber` (1|2|3), `rateBps` (1500/1200/1000), `ratePercent`, `commissionSlab`.
- Driver fare + commission: `baseFarePaise`, `distanceFarePaise`, `timeFarePaise`, `nightFarePaise`, `waitingFarePaise`, `pickupCompensationPaise`, `extraStopFarePaise`, `fareSubtotalPaise`, `commissionBasePaise`, `commissionPaise`, `riderFareNetPaise = commissionBasePaise - commissionPaise`.
- Customer charge: `platformFeePaise`, `platformFeeChargePaise` (0 when waived), `taxPaise`, `passThroughPaise`, `totalChargePaise`, `passApplied`, `platformFeeWaived`.
- Payment snapshot: `paymentMode` (locked enum), `paymentStatus` (locked enum), `amountDuePaise`, `amountPaidPaise`, `paidAt?`, `paymentReference?`.
- Immutable source snapshots: `rateCardId/version/snapshot`, `fareSnapshot`, `appliedSnapshot`, `waitingSnapshot`.

### `RideDailyCounter` (`src/rides/finance/schemas/ride-daily-counter.schema.ts`, collection `ride_daily_counters`)
Unique `(riderId, istDayKey)`; index `(companyId, istDayKey)`. Fields: `riderId`, `companyId`, `istDayKey`, `completedRides` (slab position), `onlineRides`, `cashRides`, `lastRideId`, `lastCompletedAt`, `recentPaymentModes` (for Phase 3.4 rolling window), `version`.

## 2. Pure rules (`ride-financial.rules.ts`)

- `buildRideFinancialSnapshot({ ride, rideNumberToday, completedAt?, now?, ... })`:
  - Commission base from locked components: `baseFarePaise + distanceFarePaise + timeFarePaise + nightFarePaise + waitingFarePaise + pickupCompensationPaise + extraStopFarePaise` (`computeCommissionBasePaise`). Excludes platform fee, tax, pass-through. Validates `fareSnapshot.fareSubtotalPaise` matches the component sum (or supports fareSubtotal-only snapshots).
  - Customer charge via `computeCustomerChargePaise`: fare subtotal + platform fee (0 when waived) + tax + pass-through; validates `platformFeeChargePaise` and `totalChargePaise` against the locked snapshot, fails closed on mismatch (`RIDE_FINANCIAL_SNAPSHOT_INVALID`).
  - Commission slab via locked `computeRideCommission` / `commissionSlabForRideNumber`: ride 1-10 = 15% (1500 bps), 11-15 = 12% (1200 bps), 16+ = 10% (1000 bps); half-up integer paise `floor((base*rateBps+5000)/10000)`. Rate/position recorded and locked (`rateLocked:true`).
  - Timestamp resolution (`resolveRideFinancialCompletedAt`) + IST day key at UTC+05:30 (midnight rollover changes key).
  - Payment mode/status validation; online flag helper counts `online` and `company_qr` only (`isOnlineRidePaymentMode`).
- Planned/verified waiting charges are represented in the ride snapshot at completion time; the financial record snapshots the locked fare components it is given (does not mutate them).

## 3. Service (`ride-financial.service.ts`, `RideFinanceModule`)

- `recordRideCompletion({ ride, completedAt?, ... })`:
  1. Idempotent fast path: existing financial by `rideId` returns `{ financial, replayed:true }` without touching the counter (tenant mismatch -> conflict).
  2. Atomically increments `ride_daily_counters` `(riderId, istDayKey)` using `findOneAndUpdate` upsert `$inc` (`completedRides` + `onlineRides` or `cashRides`, opposite field via `$setOnInsert:0`) with retry on concurrent first-insert duplicate keys; returned `completedRides` is the slab position.
  3. Builds snapshot with that `rideNumberToday` and inserts the immutable row (`unique rideId`). Concurrent duplicate completion of the same ride rolls back the counter increment (standalone) or aborts the transaction (replica set), then returns the winning record with `replayed:true`.
  4. Transaction wrapper `runRideTransaction` (replica set) or standalone compensating rollback keeps counter + record consistent. Audit `rides.financial.created` written once.
- `completeRideAndRecordFinancial({ companyId, rideId, actor?, now? })`:
  - Loads ride tenant-scoped; if already `completed` returns existing financial (`replayed:true`) or backfills the missing financial record.
  - Requires `payment_pending` -> locked `planRideTransition` to `completed` (optimistic version conditional update, timeline + `ride.state_changed` event), marks active `ride_assignments` `completed`/`isActive:false`/`endedAt`, releases rider availability to `ONLINE` clearing active job/assignment, records financial in the same transaction/session, audits `rides.ride.transition`, `rides.ride.complete` and `rides.financial.created`.
  - Replay returns existing financial/ride without extra counter increment; illegal statuses 409 `RIDE_INVALID_TRANSITION`; missing ride 404 `RIDE_NOT_FOUND`.
- Reads: `getFinancialByRideId(companyId, rideId)` (tenant-scoped, 404 `RIDE_FINANCIAL_NOT_FOUND`), `getDailyCounter(riderId, istDayKey)`.
- `RideFinanceModule` registered in `app.module.ts`; exports service + Mongoose models.

## 4. Tests (Phase 3.1)

- `src/rides/finance/ride-financial.rules.spec.ts` (5 tests): snapshot fields/formulas (base 7100 -> 1065 commission/6035 net), slab boundaries 10/11/20/21, IST midnight rollover, waived fee/tax/pass-through, mismatch/negative/float/identity/payment validation failures, fareSubtotal-only snapshots, payment mode helpers.
- `src/rides/finance/ride-financial.service.spec.ts` (6 tests): immutable record + counter creation/idempotent replay/audit/reads; 25 sequential rides with 15%/12%/10% marginal slabs per driver/day + independent driver/day counters; 15 concurrent completions (unique positions 1..15); 10 concurrent duplicate completions of one ride (one record/counter=1); atomic `payment_pending -> completed` with assignment release/availability free/audits + idempotent replay; existing-financial completion + illegal status/not found.
- Schema index sync spec covers `ride_financials` and `ride_daily_counters` against the manifest.

## 5. Verification (P3.1)

- `npx jest --runInBand "src/rides"` -> **43 suites / 231 tests passed**.
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/finance/**/*.ts" --quiet` -> exit 0; `npm run build` -> exit 0.

## 6. Next (Phase 3.2)

Append-only `mobility_ledger_entries` service (`ride_fare`, `commission`, `cash_collected`, settlement/payout/incentive/penalty/reversal/adjustment), idempotency unique `(riderId, referenceType, referenceId, type)`, materialized payable/dues balances and reversal-only corrections.
