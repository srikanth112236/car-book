# Local Rides - Waiting Meter, Dead-Mile Pickup Compensation & Dispute Evidence Snapshots (Phase 6.4)

Date: 21 Dec 2026
Status: **Phase 6.4 complete** - geofence/GPS-verified waiting meter and dead-mile pickup compensation are folded into the ride fare snapshot as transparent line items; dispute open/resolve flows persist immutable, bounded, sanitized evidence snapshots. External device-attestation/GPS-quality and finance/legal sign-offs remain **OPEN**; no unverified location or distance evidence can create a charge.

Sources:
- `src/rides/pricing/ride-pickup-compensation.rules.ts` (+ spec)
- `src/rides/pricing/ride-trip-charges.rules.ts` (+ spec)
- `src/rides/trip/ride-trip.service.ts`
- `src/rides/dispatch/ride-accept.service.ts`
- `src/rides/disputes/ride-dispute.rules.ts` + `ride-dispute.service.ts` + `schemas/ride-dispute.schema.ts`

---

## 1. Waiting meter

- **Start:** `POST /api/v1/rider/rides/{id}/arrived-pickup` verifies geofence arrival (`<=100m`, GPS accuracy/freshness/spoof checks, optional server-verified availability cross-check) and starts the waiting snapshot on `ride.waiting`: `status:'running'`, `running:true`, `arrivalVerified:true`, `timerStartedAt`, `freeMinutes`, `perMinutePaise`, `graceEndsAt`, plus sanitized `evidence` (arrival coordinates/accuracy/capturedAt, distance/radius/maxAccuracy, server distance/timestamp) and `source:'geofence_verified_arrival'`.
- **Live view:** `RideDto` (customer detail/list, rider active, trip responses) now carries optional `waiting` (`RideWaitingMeterDto`). Running only while status is `arrived_pickup` with verified arrival evidence; otherwise returns the frozen stopped snapshot or an explicit `status:'unverified'` zero snapshot with `reason:'ARRIVAL_NOT_VERIFIED'` (never fabricates charges).
- **Stop + finalize:** `POST /api/v1/rider/rides/{id}/pickup-verify` stops the meter at server `now` (`status:'stopped'`, `endedAt`, `stoppedAt`, `billableMinutes`, `billablePaise`) and finalizes trip charges before transitioning to `in_progress`.
- **Math:** pure `evaluateRideWaitingCharge` (grace = `rateCardSnapshot.waitingFreeMinutes` default 5; commenced minutes after grace; per-minute `waitingPerMinPaise`; cap 1440 min). Waiting without verified geofence arrival always contributes 0.
- **Prepaid lock:** if the ride payment is already captured/prepaid-locked (`paymentStatus:'paid'`, `payment.prepaid:true`, `payment.phase/paymentStage:'prepaid'` or prepaid order phase), the locked fare snapshot is **not** modified. Waiting evidence is still stopped/recorded and `fareFinalization` records `{ applied:false, locked:true, reason:'PREPAID_FARE_LOCKED', waitingEvidence, pickupCompensationEvidence, lineItems }`. This preserves the no-mid-checkout-price-change guardrail and existing prepaid intent amount locks.

## 2. Dead-mile pickup compensation

- **Evidence capture at accept:** `RideAcceptService` receives optional `DeliveryDistanceService`; after the server-availability baseline is captured, `inspectRidePickupCompensationBaseline` validates pickup/baseline coordinates, freshness (`RIDE_PICKUP_EVIDENCE_MAX_AGE_SECONDS` default 300, clamp 30..3600), accuracy (`<=500m`), not stale and not `mockLocationFlagged`. If valid, the routing provider is called from the assignment baseline to pickup using `allowApproximate = ride.dispatch.zoneSnapshot.fallbackDistanceAllowed === true`. Evidence is persisted on both the assignment (`assignment.pickupCompensation`) and ride (`ride.pickupCompensation`).
- **Policy and fail-closed reasons:** `RIDE_PICKUP_COMPENSATION_MAX_KM` default 100 (clamp 1..500). Compensation is zero (with explicit `verified:false` and reason) for `PICKUP_COORDINATES_MISSING`, `BASELINE_LOCATION_MISSING`, `LOCATION_SPOOFED`, `LOCATION_STALE`, `LOCATION_CAPTURED_AT_MISSING`, `LOCATION_ACCURACY_TOO_LOW`, `PICKUP_ROUTING_PROVIDER_UNAVAILABLE`, `PICKUP_ROUTE_UNAVAILABLE`, `PICKUP_ROUTE_INVALID`, `PICKUP_ROUTE_APPROXIMATE_NOT_ALLOWED` (approximate result when zone fallback is false) or `PICKUP_DISTANCE_EXCEEDS_LIMIT`. A routing failure never blocks accepting; it only yields zero evidence.
- **Math:** `pickupChargeableKm = max(0, pickupRoadKm - rateCardSnapshot.freePickupKm)` (default free 2 km); `pickupCompensationPaise = round_half_up(pickupChargeableKm * pickupPerKmPaise)`; straight-line distance is stored for audit only, never billed.
- **Tamper resistance:** `resolveVerifiedRidePickupCompensation` re-derives payable compensation from persisted evidence + the locked rate-card snapshot at pickup verification. Stored `compensationPaise` values are ignored; missing/unverified/disallowed-approximate/invalid-baseline evidence yields zero.

## 3. Transparent fare line items & finalization

- Pure `finalizeRideTripCharges` runs at pickup OTP verification and is persisted atomically with the `arrived_pickup -> in_progress` transition (`fareSnapshot`, `appliedSnapshot`, `commissionBasePaise`, `amountDuePaise`, pending `payment.amountDuePaise`, `fareFinalization`). Settings are idempotent: a second call with `fareFinalization.applied:true` returns `TRIP_CHARGES_ALREADY_FINALIZED` and no patch.
- It replaces waiting + pickup compensation in the snapshot (never double-charges), keeps pre-trip base/distance/time/night/extra-stop lines, and recomputes:
  - `fareSubtotalPaise = preTripSubtotal + waitingFarePaise + pickupCompensationPaise` (commission base; driver payout includes both lines, per ADR-0003);
  - `taxPaise = round_half_up(fareSubtotalPaise * taxPct / 100)` (unchanged subtotal preserves the locked old tax; tax excludes platform fee and pass-through);
  - `platformFeeChargePaise` preserved (pass waiver remains honoured);
  - `totalChargePaise = fareSubtotalPaise + platformFeeChargePaise + taxPaise + passThroughPaise`.
- `fareSnapshot.lineItems` / `RideDto.lineItems` expose `base_fare`, `distance_fare`, `time_fare`, `night_fare`, `waiting_charge`, `pickup_compensation`, `extra_stop_fare`, `platform_fee`, `tax`, `tolls_parking` with integer `amountPaise`, optional quantity/unit, `verified`, `basis` (`geofence_verified_arrival` / `routed_pickup_distance` / `routed_approximate_pickup_distance` / `not_verified`) and reason codes. `RideDto.pickupCompensation` returns the sanitized evidence; `RideDto.fareFinalization` returns a compact applied/locked summary.
- Unverified evidence still finalizes with zero added charge and explicit `verified:false` line items/reasons. Malformed fare snapshots fail closed (`applied:false`, `FARE_SNAPSHOT_INVALID`) without blocking pickup verification.
- `RideFareBreakdownDto` shape is unchanged; line items are additive on `RideDto` and inside the fare snapshot/receipt breakdown. Upfront quote remains an estimate that excludes conditional waiting/dead-mile charges.
- Audit: successful finalization appends `rides.ride.trip_charges_finalized` (waiting/pickup amounts, previous/new total, verification flags).

## 4. Dispute evidence snapshots

- On `POST /api/v1/portal/rides/{id}/dispute`, pure `buildRideDisputeEvidenceSnapshot` builds a bounded (`<=64,000` chars), sanitized snapshot from persisted ride evidence and stores it on `ride_disputes.evidenceSnapshot` + `ride.dispute.evidenceSnapshot` together with SHA-256 `evidenceSnapshotHash` (canonical key-sorted JSON).
- Snapshot sections: `dispute` (id/reason/description/evidence refs), `ride` (ids/status/class/distance/timestamps), `route` (sanitized pickup/drop), `fare` (all component paise + `lineItems`), `fareFinalization` summary, `rateCard` (relevant rate fields), `arrival` (pickup/drop verified geofence evidence incl. request coords/accuracy/capturedAt/OTP-verified timestamps), `waiting`, `pickupCompensation`, `trip`, `assignment` (ids/status/pickup distance/timestamps), `payment` summary, optional `refund`/`cancellation` summaries and `redactions`.
- Explicit exclusions/redaction: OTP hashes, assignment lease tokens, device ids/fingerprints, rider contact details/name, raw provider payloads/secrets and arbitrary provider objects. Strings are length-bounded, arrays bounded (<=30/80 keys) and unsupported values dropped.
- `ride_disputes` schema adds unindexed `evidenceSnapshot`, `evidenceSnapshotHash`, `resolutionSnapshot`; no collection/index changes. `RideDisputeDto` (admin list/resolve responses) returns these fields.
- On resolution (`reject|refund|adjust|close`), `buildRideDisputeResolutionSnapshot` stores an immutable `resolutionSnapshot` (action, statuses before/after, refund/adjustment paise, deduped reversal entry ids, adjustment entry id, resolution note, locked total, linked `evidenceSnapshotHash`, capturedAt) on the dispute and `ride.dispute`. The original evidence snapshot is never mutated; audit `rides.dispute.resolved` carries the evidence hash and resolution snapshot timestamp.

## 5. Contract / manifest / tests

- **No new routes:** contract remains **70 routes / 62 paths**; DTO schemas grow from 86 to **89** (`RideWaitingMeterDto`, `RidePickupCompensationDto`, `RideFareLineItemDto`) with additive `RideDto` fields (`lineItems`, `waiting`, `pickupCompensation`, `fareFinalization`) and `RideDisputeDto` fields (`evidenceSnapshot`, `evidenceSnapshotHash`, `resolutionSnapshot`). Global error codes stay **33**; evidence failures use local reasons/data, existing codes only.
- Manifest stays **22 collections / 94 indexes / 116 migration ops** (new `rides.pickupCompensation`, `rides.fareFinalization`, `rides.fareSnapshot.lineItems` and `ride_disputes.evidenceSnapshot/evidenceSnapshotHash/resolutionSnapshot` are unindexed additive object fields). `docs/rides/openapi-rides.json` regenerated.
- Tests: new `ride-pickup-compensation.rules.spec.ts` (5) and `ride-trip-charges.rules.spec.ts` (5); extended accept service (verified route/approx policy/stale zero), trip service (verified waiting+pickup line items, tampered evidence zero, prepaid lock), dispute rules (bounded/sanitized/deterministic snapshot/hash/resolution) and service (persisted open snapshot + resolution snapshot, secret exclusion); DTO validation/OpenAPI schema checks. Backend rides **93 suites / 550 tests** + `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` green.
- **OPEN:** real GPS/device attestation quality remains provider-dependent; prepaid fares remain locked and are not repriced at pickup (by design); waiting/pickup compensation rate/policy approvals remain part of zone rate-card configuration and external finance/CA/legal sign-offs.
