# Local Rides - Create Ride, Cancel v1, Wave Dispatch & Atomic Accept (Phase 2.3)

Date: 20 Dec 2026
Status: **Phase 2.3 complete** - customer create/cancel/read APIs, rider offers/decline/active/cancel APIs, wave-1 dispatch to eligible drivers, and atomic offer acceptance with three-layer locking + clean 409 responses.

## 1. Endpoints implemented (locked contract paths)

| Method | Path | Guard / auth | Notes |
|---|---|---|---|
| POST | `/api/v1/portal/rides` | customer bearer + `RIDES_ENABLED` | Idempotency-Key required; verifies + consumes quote token, revalidates zone/class/payment mode/pass flags, creates ride in `searching_driver`, audits `rides.ride.create`, starts wave dispatch. 201 RideDto. |
| GET | `/api/v1/portal/rides` | customer bearer | Paged own rides (`companyId, customerId`), RideDto[]. |
| GET | `/api/v1/portal/rides/:id` | customer bearer | Own ride detail; cross-customer 403 `RIDE_FORBIDDEN`, missing 404 `RIDE_NOT_FOUND`. |
| POST | `/api/v1/portal/rides/:id/cancel` | customer bearer | Idempotency-Key; cancellation rules v1 + transition + assignment/offer/availability release; returns `RideCancellationResultDto`. |
| GET | `/api/v1/rider/rides/offers` | rider bearer + `RIDES_ENABLED` | Active unexpired offers mapped to `RideOfferDto` (upfront card, net earnings, slab preview, approximate pickup distance). |
| POST | `/api/v1/rider/rides/offers/:id/accept` | rider bearer | Idempotency-Key; atomic accept; returns `RideAssignmentDto` with lease token + ride. |
| POST | `/api/v1/rider/rides/offers/:id/decline` | rider bearer | Idempotency-Key; reasonCode required; idempotent decline ack. |
| GET | `/api/v1/rider/rides/active` | rider bearer | Active ride for authenticated driver (404 when none). |
| POST | `/api/v1/rider/rides/:id/cancel` | rider bearer | Driver cancel released ride with reason + policy snapshot. |

Customer auth: `RideCustomerBearerGuard` (`src/rides/security/ride-customer-auth.ts`) accepts customer-namespace JWT (`kind/role/roles` customer or customerId portal token) and rejects rider tokens, staff tokens and tokens missing `customerId`/`companyId`. Rider controller reuses the shared delivery rider bearer guard alias (`RideRiderBearerGuard`). All mutation controllers use `RideIdempotencyInterceptor` (interceptor scope now reads `req.rideCustomer` company/customer ids).

## 2. Create-ride rules (`src/rides/rides/ride-create.rules.ts`, `ride-create.service.ts`)

1. `RideQuotesService.verifyQuoteToken` (HMAC signature, stored token hash, immutable snapshot, expiry, unused) and company ownership check.
2. `RideZonesService.resolveZoneForTrip` revalidates zone coverage; explicit failures `RIDE_ZONE_NOT_SERVICEABLE` (`PICKUP_OUTSIDE_ZONE`/etc., `ZONE_CHANGED`).
3. `resolveRideCreateContext`:
   - class must be in current zone `enabledVehicleClasses` -> `RIDE_VEHICLE_CLASS_NOT_ENABLED`;
   - payment mode precedence: request -> quote -> first allowed; must be in quote allow-list and zone payment methods -> `RIDE_PAYMENT_MODE_NOT_ALLOWED`;
   - `cash` requires `RIDES_CASH_MODE_ENABLED=true` (`CASH_MODE_DISABLED`);
   - quoted `passApplied` requires `RIDES_PASS_ENABLED=true` (`RIDE_PASS_NOT_ACTIVE`);
   - Phase 6.2: a pass-waived quote must be bound to and redeemed by the same customer (`403 RIDE_FORBIDDEN` `PASS_QUOTE_CUSTOMER_MISMATCH`), and `RideCreateService` atomically consumes `fee_waived_ride` (`referenceId=rideId`) before consuming the quote/persisting the ride. Stale pass expiry or exhausted 40-ride monthly quota fails closed `422 RIDE_PASS_NOT_ACTIVE` with `reasonCode PASS_LIMIT_REACHED|RIDE_PASS_NOT_ACTIVE`, `passId`, `istMonthKey` and no ride created.
4. `consumeQuoteToken` atomically marks `usedAt` + `rideId` (single use); concurrent double-spend gets 409 `RIDE_QUOTE_ALREADY_USED`.
5. `buildRideCreateDocument` persists immutable quote fare/rate-card/zone/client snapshots, `amountDuePaise = fare.totalChargePaise`, payment pending, dispatch state (`startedAt`, wave 1, `searchExpiresAt`), zone snapshot (`permitFlags`, `enabledVehicleClasses`, `paymentMethods`, `cancellationPolicy`, `maxRoadKm`, `tier`), `timeline`, `ride.created` seq 1 event, versions.
6. Audit `rides.ride.create`; then `RideDispatchService.startDispatch` issues wave offers.

## 3. Cancellation rules v1 (`src/rides/rides/ride-cancel.rules.ts`, `ride-cancel.service.ts`)

Pure `evaluateRideCancellation` + `buildRideCancellationSnapshot`:

- Locked transition only (customer: `searching_driver|driver_assigned|en_route_pickup|arrived_pickup -> cancelled_by_customer`; driver: assigned/en-route/arrived -> `cancelled_by_driver`; illegal -> 409 `RIDE_INVALID_TRANSITION`).
- Customer fee waived when: no driver assigned, within zone `freeWindowMinutes` (default 3) of `assignedAt`, GPS evidence `movingAway=true`, or tracked/`movedTowardPickup=false` stationary for `freeIfDriverNotMovedMinutes` (default 3). Otherwise zone `customerFeePaise` capped at locked total charge; `refundDuePaise = max(0, amountPaidPaise - feePaise)`; `driverCompensationPaise = policy.driverPenaltyPaise`.
- Driver cancel: fee 0, full paid refund, no customer charge.
- Phase 6.2 pass waiver: customer cancellation with an otherwise fee-bearing policy result consumes one of 2 `free_cancellation` benefits per IST month (`referenceId=rideId`). Pure `applyRidePassFreeCancellation` zeroes customer fee/pickup/waiting charges, refunds the full paid amount, clears driver compensation, sets `waived:true`, `waiverReason:'PASS_FREE_CANCELLATION'` and records `cancellation.passWaiver` (`metric`, `applied`, `passId`, `istMonthKey`, `used`, `limit`, `appliedAt` or `reasonCode:'PASS_LIMIT_REACHED'` when exhausted). Cancellations already free under zone policy never consume quota; the 3rd fee-bearing cancellation is charged normally.
- Persists `cancellation` snapshot (`cancelledBy`, reasonCode/note, fee/refund/compensation, waived + waiver reason, normalized policy) and updates ride via optimistic version with `ride.state_changed` event + timeline; revokes active assignment lease (`isActive=false`, `endedAt`, `leaseRevokedAt`), cancels open offers, releases rider availability to `ONLINE` clearing `activeJobId`/`activeAssignmentId`; audit action `rides.ride.cancel`.

## 4. Wave dispatch (`src/rides/dispatch/ride-dispatch.rules.ts`, `ride-dispatch.service.ts`)

- `resolveRideDispatchPolicy` delegates to shared `mobility/dispatch/wave-policy` with rides env keys: `RIDE_DISPATCH_WAVE1_END_SECONDS` (default 15), `RIDE_DISPATCH_WAVE2_END_SECONDS` (35), `RIDE_DISPATCH_WAVE3_END_SECONDS` (60), `RIDE_DISPATCH_MODE` (`sequential` default / `micro_batch`), `RIDE_DISPATCH_OFFER_TTL_SECONDS` (15; clamp 3-120), `RIDE_DISPATCH_MICRO_BATCH_SIZE` (2; clamp 2-3), `RIDE_DISPATCH_MAX_CANDIDATES` (100; clamp 1-500). Wave limits 2km/8min, 5km/20min, 10km/40min. Heartbeat env `RIDE_HEARTBEAT_MAX_AGE_SECONDS` (45; clamp 5-300).
- Candidate search: shared `buildH3CandidateFilter` on `rideravailability` H3 r9 buckets (status `ONLINE/IDLE`, `acceptingJobs=true`, fresh heartbeat), wave radius per wave; fails closed (no offers) when availability/profile data is missing. Phase 8.1 adds a Redis hot path ahead of the Mongo query: fresh H3 r9 bucket sets + GEO-backed presence snapshots plus cached static eligibility projections are read without per-candidate DB queries; missing projections hydrate once, and cold/empty/error Redis falls back to this Mongo H3 flow (`docs/rides/REDIS-PRESENCE-AND-ELIGIBILITY-CACHE.md`). Phase 8.2 schedules each created offer's expiry into a city:zone-partitioned Redis delayed sorted set/stream processed by workers (and rollback-safe existing tick remains the fallback), with DLQ/retry tooling documented in `docs/rides/QUEUE-STREAM-BACKBONE-AND-WORKERS.md`.
- Each candidate is evaluated by `evaluateRideRiderEligibility` (Phase 2.1 gate) with zone snapshot `permitFlags`/classes, docs from `riderdocuments`, delivery/rider subscription only when earnings model `plan`, compliance from `rider_compliance_states` (`ONLINE_ONLY` cash block + dues caps), no fabricated ETA. Pickup distance is straight-line Haversine, rounded to 0.01 km and labelled `pickupDistanceApproximate: true`.
- Deterministic scoring (`scoreRideCandidate`): weighted normalized 0-100 (proximity 45, rating 15, acceptance rate 10, priority 10, experience 10, idle 10) minus stale/cancellation/warning penalties; ties by riderId.
- Offer snapshot `buildRideOfferSnapshot`: area labels, road km, ride duration, payment mode, fare subtotal, fee, pickup compensation, commission preview via locked marginal slab (ride #1-10 15%, 11-15 12%, 16+ 10%), `netEarningsPaise = fareSubtotal - commission`, full slab list, `approximate` flag.
- `startDispatch`/`advanceDispatch`: expires lapsed offers (`status='expired'`), skips while active wave offer exists, excludes already-offered drivers, creates top `effectiveDispatchBatchSize(policy)` offers (1 sequential / 2-3 micro-batch) expiring at `now + offerTtlSeconds`, persists `ride.dispatch` (`wave`, `waveStartedAt`, `lastTickAt`, `offersIssued`) under optimistic version, audits `rides.offer.sent`. After wave 3 end with no active offer, transitions `searching_driver -> no_driver_found` with reason `DISPATCH_EXHAUSTED` (event + audit).
- `RiderComplianceState` schema added (`rider_compliance_states`, manifest-matching indexes).

## 5. Atomic offer accept (`src/rides/dispatch/ride-accept.service.ts`, `ride-lock.service.ts`)

Three layers:
1. **Distributed rider lock**: `RideRiderLockService` adapter over shared `AcceptLockService` (`lock:rider:{riderId}` shared with delivery), env `RIDE_ACCEPT_LOCK_TTL_MS` (5000; clamp 500-60000) / `RIDE_ACCEPT_LOCK_WAIT_MS` (1500; clamp 0-10000), Redis `SET ... PX ... NX` with in-process fallback + token-checked release. Lock busy -> 409 `RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE` (`ACCEPT_LOCK_BUSY`).
2. **Conditional DB updates**: insert active assignment (`status='driver_assigned'`, `isActive=true`), claim offer `findOneAndUpdate({ offerId, riderId, status:'sent', expiresAt: {$gt: now} })`, optional availability claim (`ONLINE|IDLE`, no active job, version match -> `BUSY` + `activeJobId=rideId` + `activeAssignmentId`), ride transition `searching_driver -> driver_assigned` guarded by `status` + optimistic `version` (using `planRideTransition` with assignment snapshot, timeline, `ride.state_changed` event seq). Standalone Mongo path uses compensating undo; replica sets use shared `withTransaction`.
3. **Unique partial indexes**: `ride_assignments` unique partial `rideId`/`riderId`/`vehicleId` where `{isActive: true}`; duplicate-key errors map to 409 `RIDE_OFFER_ALREADY_TAKEN` / `RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE` / `RIDE_VEHICLE_ALREADY_ASSIGNED`.

Other behavior:
- Assignment lease token via shared mobility lease (`lease_<48hex>`, `leaseIssuedAt`, `leaseExpiresAt`) with `RIDE_ASSIGNMENT_LEASE_TTL_SECONDS` default 3600 (clamp 60-86400). `assertAssignmentLease` validates active/token/revoked/expiry (409 `RIDE_INVALID_TRANSITION` + `reasonCode: ASSIGNMENT_LEASE_INVALID`).
- Accepted offer replay returns the existing assignment/lease with `replayed: true` (no mutation, no duplicate assignment).
- Expired/declined/cancelled offer -> 409 `RIDE_OFFER_EXPIRED` (marks lapsed `sent` offer expired); foreign rider -> 403 `RIDE_FORBIDDEN`; missing -> 404 `RIDE_NOT_FOUND`; offline/missing availability -> 422 `RIDE_RIDER_NOT_ELIGIBLE` (409 when busy).
- Sibling open offers for the ride are cancelled (`cancelReason: OFFER_ALREADY_TAKEN`); outbox `rides.assignment.accepted`; audits `rides.offer.accepted`, `rides.assignment.accepted`, `rides.ride.transition`. Rider/vehicle safe snapshot stored on assignment/ride (display name, vehicle class, registration, rating).

## 6. Tests (Phase 2.3 additions)

- `src/rides/rides/ride-cancel.rules.spec.ts` - policy normalization, waivers, fee/refund/compensation, capping, driver/ops outcomes, transition conflicts, snapshot.
- `src/rides/rides/ride-create.service.spec.ts` - quote verify/consume, zone/class/mode/pass/cash revalidation, persist snapshots/events/audit/dispatch, list/detail ownership, pure context/document helpers.
- `src/rides/dispatch/ride-dispatch.rules.spec.ts` - wave env policy, expiry helpers, heartbeat clamp, offer snapshot/slabs/net earnings, scoring/ranking/penalties.
- `src/rides/dispatch/ride-dispatch.service.spec.ts` - wave 1 offer, fail-closed permit/availability, active offer skip, expiry sweep + wave 2 no re-offer, micro-batch 2, ONLINE_ONLY cash exclusion, exhaustion `no_driver_found`.
- `src/rides/dispatch/ride-accept.service.spec.ts` - atomic accept full side effects, replay, expired/foreign/missing/terminal errors, rider/vehicle/availability double-booking blocks, concurrent same-ride race (12 offers -> exactly 1 active assignment), concurrent same-driver across rides serialization, lease validation/TTL.
- `src/rides/rides/ride-cancel.service.spec.ts` - customer/driver cancel persistence + assignment/offer/availability release, free window, searching cancel, ownership/errors.
- `src/rides/dispatch/ride-rider.service.spec.ts` - active offer listing, decline idempotency/errors/audit, active ride.
- `src/rides/security/ride-customer-auth.spec.ts`, `src/rides/rides/ride-controllers.wiring.spec.ts` - customer guard and controller/module wiring; index sync covers `rider_compliance_states`.

## 7. Verification (Phase 2.3)

- `npx jest --runInBand "src/rides"` -> **33 suites / 181 tests passed**.
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0; `npm run build` -> exit 0.

## 8. Next (Phase 2.4)

Offer expiry timers/tick, decline reasons, re-wave on decline/driver cancel, silent re-match if accepted driver stalls (configurable, keeps locked fare), ops manual reassign with lease revoke. Trip flow (geofence arrival, pickup/drop OTP, start/end, waiting timer, tracking events) is Phase 2.5.
