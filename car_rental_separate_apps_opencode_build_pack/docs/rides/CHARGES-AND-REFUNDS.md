# Local Rides - Cancellation, Pickup/Waiting Charges, Evidence & Refunds/Reversals (Phase 3.5)

Date: 20 Dec 2026
Status: **Phase 3.5 complete** - cancellation/pickup/waiting charge rules with persisted evidence snapshots, server-derived movement evidence (no fee when driver not moved 3+ min or moving away), idempotent refund/reversal ledger flow, ops cancel endpoint, and dispute-based post-completion refunds/reversals. External finance/CA/refund-policy/provider approvals remain **OPEN**; dev refund snapshots never claim a live gateway refund.

## 1. Cancellation/pickup/waiting charge rules (`src/rides/rides/ride-cancel.rules.ts`)

Pure `evaluateRideCancellation` (existing v1 contract preserved, additive fields):

- **Waivers:** driver cancel (`DRIVER_CANCEL`), no driver assigned (`NO_DRIVER_ASSIGNED`), within zone `freeWindowMinutes` of assignment (`FREE_WINDOW`, default 3 min), pre-arrival GPS evidence `movingAway=true` (`DRIVER_MOVING_AWAY`), or tracked/`movedTowardPickup=false` stationary for `freeIfDriverNotMovedMinutes` (default 3+ min, `DRIVER_NOT_MOVED`). Missing/stale/spoofed movement evidence never waives the fee.
- **Stage charges:**
  - pre-arrival beyond free-window/evidence waivers: `cancellationFeePaise = policy.customerFeePaise`;
  - `arrived_pickup` customer/ops cancellation: `pickupChargePaise = policy.noShowFeePaise > 0 ? noShowFeePaise : customerFeePaise`, plus verified waiting charge;
  - waiting charge from geofence-verified pickup arrival evidence (`ride.arrival.pickup.verified === true`) using rate-card grace/per-minute (`evaluateRideWaitingCharge`), zero without verified arrival evidence (`ARRIVAL_NOT_VERIFIED` reason in evidence, never fabricated);
  - pre-arrival movement waivers do not waive arrival/pickup charges after the driver reached pickup.
- **Cap/refund:** total fee capped at locked `totalChargePaise` (`capApplied`), `refundDuePaise = max(0, amountPaidPaise - feePaise)`, `driverCompensationPaise = policy.driverPenaltyPaise` when not waived.
- **Additive breakdown/evidence:**
  - `chargeBreakdown`: `{ cancellationFeePaise, pickupChargePaise, waitingChargePaise, payableBeforeCapPaise, capApplied, totalChargePaise, chargedPaise }`;
  - `pickupCharge`: `{ applied, feeType:'pickup_no_show'|'none', arrivalVerified, chargePaise }`;
  - `waiting`: full waiting charge evidence snapshot;
  - `evidence`: `{ capturedAt, cancelledBy, fromStatus, assignedAt, elapsedSinceAssignedMinutes, freeWindowMinutes, freeIfDriverNotMovedMinutes, driverMovement, pickupArrival, waiting, requestLocation? }` persisted in `ride.cancellation.evidence` and returned as `evidenceSnapshot`.
- `buildRideCancellationSnapshot` persists breakdown/pickup/waiting/evidence plus existing fee/refund/waiver/policy snapshot.

## 2. Movement evidence collection (`src/rides/rides/ride-charge-evidence.rules.ts` + accept baseline)

- At accept time `RideAcceptService` captures the driver's current server availability location (when real coordinates exist) into `assignment.startLocation` and computes straight-line `pickupDistanceM` / `pickupDistanceAt` (stored on both assignment doc + ride assignment snapshot; no fabricated location).
- At cancel time `buildRideDriverMovementEvidence`:
  - honors explicit caller evidence (`options.driverMovement`, source `explicit`) for tests/ops override;
  - otherwise compares baseline (assignment start location / pickup distance) with latest server `rideravailability` location: rejects stale (`stale=true` or older than `RIDE_MOVEMENT_EVIDENCE_MAX_AGE_SECONDS`, default 300s clamp 30-1800), mocked/spoofed, missing coordinates, or missing baseline as insufficient evidence;
  - computes baseline/current distance to pickup and `distanceDeltaM = baseline - current` with tolerance `RIDE_MOVEMENT_TOLERANCE_M` (default 25m, clamp 5-200): delta >= +tolerance => `movedTowardPickup`; delta <= -tolerance => `movingAway`; otherwise stationary with `stationaryMinutes = elapsedSinceAssignedMinutes`;
  - snapshot includes source, baseline/current snapshots, distances, delta, tolerance, elapsed minutes, sufficientEvidence/reason.
- Pickup arrival evidence summary sanitizes `ride.arrival.pickup` (verified, arrivedAt, distanceM/radiusM/maxAccuracyM, request coords/accuracy/capturedAt, serverDistanceM, otpVerifiedAt); waiting cancellation evidence uses verified arrival + rate-card grace/per-minute and at cancel time `endedAt = now`.

## 3. Cancellation service refund/reversal flow (`RideCancelService`)

- Customer/driver cancel unchanged ownership/reason/transition/release behavior (assignment lease revoke, open offers cancel, availability ONLINE) + new `cancelByOps` (`POST /admin/rides/:id/cancel`, `rides.ops.manage`, Idempotency-Key, audited ops actor).
- Service loads assignment baseline + current availability, builds movement evidence, evaluates charges, persists `cancellation` (with evidence/breakdown/refund) and `refund` snapshots on the ride, updates `paymentStatus` (`refunded` full / `partially_refunded` partial when paid) and `payment` refund fields.
- Existing ride ledger entries (if any) are reversed append-only via `RideRefundService.reverseRideLedgerEntries` (full mirror entries or deterministic pro-rata partial reversal entries; idempotent). Pre-completion cancellations normally have no ledger entries; no commission is posted.
- `ride.refund` snapshot (`buildRideRefundSnapshot`): `refundId` deterministic `rfd_<24hex>`, `kind:'cancellation'|'dispute'`, amount/fee/chargeBreakdown, payment mode/status before/after, `status` (`no_refund_due` | `provider_refund_pending` | `manual_refund_due`), `reversalEntryIds`, `partial`, processedAt, reason/actor; online/company_qr refunds carry explicit dev/pending provider snapshot (`provider:'rides-dev-gateway'`, `live:false`, `devMode:true`, disclosure; never claims a live refund). Cash/offline refunds record `manual_refund_due`.
- Result DTO adds optional `chargeBreakdown`, `evidenceSnapshot`, `refund`; audit `rides.ride.cancel` includes breakdown/evidence/refund summary.
- Ride schema adds `refund` object; ops ride detail financial includes `refund` and `dispute`.

## 4. Refund/reversal + dispute flow

### `RideRefundService` (`src/rides/finance/ride-refund.service.ts`, exported from `RideFinanceModule`)

- `reverseRideLedgerEntries({ companyId, rideId, riderId?, refundPaise?, totalChargePaise?, reason, actorId?, now?, session? })`: lists ride ledger entries, skips reversal entries, returns existing reversals idempotently; full refunds mirror each original via `MobilityLedgerService.reverseEntry` (`type:'reversal'`, opposite amount, `reversalOfEntryId`); partial refunds post deterministic pro-rata reversal entries (`allocateRefundReversalAmountPaise`, half-up integer paise) bound to each original with partial metadata. Original entries/financial rows are never edited.
- `postDisputeAdjustment`: idempotent signed `adjustment` ledger entry (`referenceType:'adjustment'`, `referenceId: disputeId`).

### `RideDisputeService` + `RideDispute` schema (`ride_disputes`, manifest-synced indexes)

- Customer `POST /portal/rides/:id/dispute` (`RideDisputeRequestDto`: reasonCode, description, evidenceRefs deduped <=10): completed ride only, ownership/tenant checked; locked `completed -> disputed` transition with timeline/event + dispute snapshot; creates `RideDispute` (`open`, evidence refs, rider snapshot); audit `rides.dispute.opened`; replay returns existing open dispute.
- Admin `GET /admin/rides/disputes` (page/limit/status/rideId/riderId filters) + `PATCH /admin/rides/disputes/:id` (`rides.disputes.manage` + `RIDES_ENABLED` + Idempotency-Key), `RideDisputeResolveDto` actions mapping locked transitions:
  - `reject`: `disputed -> completed`, dispute `rejected`, no money movement;
  - `close`: `disputed -> closed`, dispute `resolved`;
  - `adjust`: signed non-zero `adjustmentPaise` -> append `adjustment` ledger entry, `disputed -> completed`;
  - `refund`: `refundPaise` default full locked `totalChargePaise` (1..total); full/partial reversal entries via `RideRefundService`; `disputed -> refunded`, payment status `refunded`/`partially_refunded`, refund snapshot (dev provider pending disclosure for online/QR); audit `rides.dispute.resolved` + transition audit.
  - Resolved disputes are immutable (`409 RIDE_INVALID_TRANSITION` reason `DISPUTE_ALREADY_RESOLVED`); invalid amounts/actions -> 400/422 `RIDE_REFUND_NOT_ALLOWED`.
- Wiring: `RideDisputesModule` registers `ride_disputes`/ride schemas, admin controller; imported in `app.module.ts` before lifecycle routes (`/admin/rides/disputes` resolves before `/admin/rides/:id`). Customer controller injects dispute service for `POST /:id/dispute`; index-sync spec covers `ride_disputes`.

## 5. Tests (Phase 3.5)

- `src/rides/rides/ride-cancel.rules.spec.ts` (8 tests incl. new): pickup/no-show + verified waiting breakdown, cap at total charge, movement waivers ignored after arrival, unverified arrival zero waiting, fallback to customer fee.
- `src/rides/rides/ride-charge-evidence.rules.spec.ts` (4 tests): env policy clamps, explicit evidence, derived stationary/moving-away/moved-toward, stale/mock/no-baseline/missing-location insufficient evidence, pickup-arrival + waiting evidence snapshots.
- `src/rides/rides/ride-cancel-charges.service.spec.ts` (5 tests): server-derived stationary 3+ min + moving-away waivers, moved-toward charged, stale/missing evidence charged, pickup+waiting arrived cancel, ledger reversal idempotency on paid cancel, ops cancel ownership/audit.
- `src/rides/dispatch/ride-accept.service.spec.ts`: accept baseline location + pickup distance captured on assignment/ride snapshot.
- `src/rides/finance/ride-refund.rules.spec.ts` (2 tests) + `ride-refund.service.spec.ts` (3 tests): refund snapshot deterministic/provider/payment status/partial allocation; full/partial ledger reversals idempotent + reconciliation, adjustment entry idempotency.
- `src/rides/disputes/ride-dispute.rules.spec.ts` (2 tests) + `ride-dispute.service.spec.ts` (5 tests): evidence refs/action validation; open dispute persisted/ride disputed/idempotent replay/list; full refund reverses ledger marks refunded/idempotency; partial refund pro-rata; adjust/reject/close; ownership/state/amount/tenant validation.
- `ride-controllers.wiring.spec.ts`: admin ops cancel method, customer openDispute method, disputes admin controller permission/path/flag + module wiring.
- `rides-schema-index-sync.spec.ts`: `ride_disputes` manifest parity.

## 6. Verification (Phase 3.5)

- `npx jest --runInBand "src/rides"` -> **56 suites / 301 tests passed**.
- `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` -> green.
- External finance/GST/refund-policy/provider/Razorpay Route/legal/insurance/DPDP approvals remain OPEN; no live refund/transfer claimed by dev snapshots.

## 7. Next (Phase 3.6)

Ledger summary APIs for rider app (balance, dues, today earnings, slab progress, online ratio) + admin adjustment endpoint with audit; reconciliation job comparing ledger sum vs materialized balances.

## 8. Phase 4.5 addendum (provider refund execution)

- `RidesPaymentProviderService.createRefund` executes a real (or explicitly non-live dev) provider refund for paid online/QR cancellations: validates `companyId`/`rideId`/`refundId`/`paymentReference`/positive integer paise/`INR`, uses the shared provider interface (Razorpay `POST /payments/{paymentReference}/refund` with idempotency key + notes; dev deterministic `dev_rfnd_*` `processed` with non-live disclosure), validates the response id/amount/currency/status, and maps failures to 503 `RIDE_PAYMENT_PROVIDER_UNAVAILABLE` (production fail-closed).
- `RideCancelService` (optional 8th `gateway` constructor arg) runs the provider refund only after a paid cancellation is recorded, then persists `provider_refund_processed` or a retryable `provider_refund_failed` snapshot on the ride/payment/cancellation refund. Provider failure never blocks or rolls back the cancellation, cash refunds remain `manual_refund_due`, and ledger reversals stay idempotent (no double reversal). Without an injected gateway the legacy pending/dev snapshot is preserved.
- `RideRefundStatus` adds `provider_refund_processed` / `provider_refund_failed`; `applyRideProviderRefundResult` is pure and never regresses a processed snapshot. Full details/tests: `docs/rides/PAYMENT-UX-GUARDRAILS.md`.

## 9. Phase 6.3 addendum (policy engine, fee matrix & driver penalties/appeals)

Zone `cancellationPolicy` v2 adds wrong-way heading/bearing evidence (`DRIVER_WRONG_WAY`), `customerFeeMatrix` by stage + vehicle class (resolved with `appliedCustomerFee` in result/evidence), and `driverPenaltyPolicy`. Driver post-accept cancellations and ops-confirmed `driver_no_show` cancellations create idempotent `ride_penalties` rows with append-only `penalty` ledger debits + compliance cooldown; riders appeal (`applied -> appealed`) within the zone appeal window and admins `uphold|waive` (`waive` posts append-only ledger reversal + releases penalty cooldown). Ops `driver_no_show` cancel forces driver outcome/full customer refund with `DRIVER_NO_SHOW` waiver. Routes: `GET /rider/rides/penalties`, `POST /rider/rides/penalties/{id}/appeal`, `GET /admin/rides/penalties`, `POST /admin/rides/penalties/{id}/resolve` (contract 70/62/86; manifest 22 collections / 94 indexes / 116 ops). Full details: `docs/rides/CANCELLATION-POLICY-AND-PENALTIES.md`.

## 10. Phase 6.4 addendum (waiting meter, dead-mile pickup compensation & dispute evidence snapshots)

- **Waiting meter:** geofence-verified arrival starts the persisted running meter with sanitized GPS/geofence evidence; `RideDto.waiting` exposes the live/stopped/unverified meter (`running|stopped|unverified`, zero on unverified). Pickup OTP stops the meter and atomically finalizes verified waiting + dead-mile pickup compensation into `ride.fareSnapshot` as explicit `lineItems`, recomputing subtotal, commission base, tax, platform-fee charge and total (`ride.fareFinalization` summary). Prepaid-locked fares are never repriced (`PREPAID_FARE_LOCKED`); repeated finalization is idempotent (`TRIP_CHARGES_ALREADY_FINALIZED`); malformed snapshots fail closed (`FARE_SNAPSHOT_INVALID`).
- **Dead-mile pickup compensation:** accept-time routing baseline->pickup from fresh, non-mocked server availability location, with zone `fallbackDistanceAllowed` controlling approximate results; only km beyond rate-card `freePickupKm` at `pickupPerKmPaise` is payable. Missing/stale/spoofed/invalid/unavailable/approximate-disallowed/excessive evidence yields zero with explicit reasons; stored compensation is re-derived from persisted evidence + locked rate card (tamper ignored).
- **Dispute evidence snapshots:** opening a dispute persists a bounded (`<=64,000` chars), sanitized, canonical SHA-256-hashed `evidenceSnapshot` (fare/line items, arrival/waiting/pickup evidence, rate card, payment summary; excludes OTP hashes, lease tokens, device ids, rider contact/name, raw provider payloads) on the dispute and ride snapshot. Resolution stores an immutable `resolutionSnapshot` and never mutates the original snapshot.
- Contract remains 70 routes / 62 paths; DTO schemas 89 (`RideWaitingMeterDto`, `RidePickupCompensationDto`, `RideFareLineItemDto` + additive fields); 33 global error codes; manifest unchanged 22 collections / 94 indexes / 116 ops (unindexed object fields). Full details: `docs/rides/WAITING-METER-AND-PICKUP-COMPENSATION.md`.

