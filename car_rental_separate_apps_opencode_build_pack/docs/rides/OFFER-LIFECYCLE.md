# Local Rides - Offer Lifecycle, Re-wave, Silent Re-match & Manual Reassign (Phase 2.4)

Date: 20 Dec 2026
Status: **Phase 2.4 complete** - configurable lifecycle policy, expiry/decline re-wave hooks, driver-cancel re-match, silent re-match for stalled accepted drivers (locked fare preserved), and audited ops manual reassign with lease revocation.

## 1. Lifecycle policy (`src/rides/dispatch/ride-lifecycle.rules.ts`)

| Env var | Default | Clamp | Meaning |
|---|---|---|---|
| `RIDE_STALL_REMATCH_ENABLED` | `true` | bool | Master switch for silent re-match of stalled pre-pickup drivers |
| `RIDE_STALL_REMATCH_SECONDS` | `180` | 30-3600 | Assignment age before a driver can be considered stalled |
| `RIDE_STALL_LOCATION_FRESH_SECONDS` | `45` | 5-300 | GPS evidence freshness window (`lastLocationAt`/`lastHeartbeatAt`) |
| `RIDE_MAX_SILENT_REMATCHES` | `2` | 0-10 | Attempt cap per ride (`ride.dispatch.silentRematchCount`) |
| `RIDE_REMATCH_ON_DRIVER_CANCEL` | `true` | bool | Reopen search + re-wave after driver cancel |
| `RIDE_REWAVE_ON_DECLINE` | `true` | bool | Advance dispatch after an offer decline |
| `RIDE_REWAVE_ON_EXPIRY` | `true` | bool | Re-wave rides whose offers expired |
| `RIDE_LIFECYCLE_TICK_INTERVAL_MS` | `5000` | 1000-60000 | In-process ticker interval |
| `RIDE_LIFECYCLE_TICKER_ENABLED` | `true` | bool | Starts/stops the Nest lifecycle ticker |

Pure `evaluateRideDriverStall` rules:
- only `driver_assigned` / `en_route_pickup` rides eligible (`arrived_pickup` is not silently rematched);
- requires `assignedAt` older than `thresholdSeconds` and `silentRematchCount < maxRematches`;
- stalled when GPS is missing/stale (`stale=true`, missing capturedAt, or capturedAt older than fresh window) OR fresh location is not marked `movingTowardPickup`;
- moving fresh driver -> `DRIVER_MOVING` (not stalled).

## 2. Offer lifecycle (`RideDispatchService`)

- **Expiry timer**: `expireDueOffers({ now, env, companyId?, rideId?, triggerRewave? })` finds `ride_offers` with `status:'sent'` and `expiresAt <= now`, marks them `expired` (`expiredAt`, version+1), audits `rides.offer.expired`, and re-waves affected searching rides (`advanceDispatch`) when `RIDE_REWAVE_ON_EXPIRY` is enabled.
- **Ticker**: `RideDispatchService.tick({ now?, env?, companyId?, limit? })` runs expiry + re-wave, advances every `searching_driver` ride (`advanceDispatch`: wave progression / exhaustion to `no_driver_found`), then scans stalled pre-pickup rides and runs silent re-match. `RideLifecycleTickerService` invokes it on the configured interval (`unref` timer, no external job runner needed) with single-flight guard + error logging.
- **Decline**: `RideRiderService.declineOffer` persists the canonical decline reason (locked `RIDE_OFFER_DECLINE_REASONS` list, free reasonCode stored for forward compatibility), marks offer `declined` + audit `rides.offer.declined`, then calls `advanceDispatch` (respecting `RIDE_REWAVE_ON_DECLINE`) so the next eligible driver in the wave is offered without waiting for the tick.
- **Driver cancel**: `RideCancelService.cancelByRider` performs the existing cancellation (policy snapshot, no customer fee, full paid refund, assignment/offers/availability release) then calls `RideDispatchService.reopenForRematch` when `RIDE_REMATCH_ON_DRIVER_CANCEL` is enabled: locked `cancelled_by_driver -> searching_driver` transition (realtime event + timeline + audit), assignment snapshot cleared, dispatch reset (`wave=1`, `startedAt=now`, `redispatchCount+1`), previous driver added to `excludedRiderIds`, then wave-1 re-wave. Cancellation DTO ride reflects the reopened `searching_driver` ride; policy/refund fields preserved. Failure/disabled leaves `cancelled_by_driver`.
- **Silent re-match**: `silentRematch({ rideId, companyId?, now?, env?, reasonCode?, note?, actor?, force? })`:
  - re-checks stall evidence unless `force` (tick passes force after scan), respects enabled/cap;
  - locked two-step transition `driver_assigned|en_route_pickup -> cancelled_by_driver -> searching_driver` (2 events + timeline + transition audits; no illegal edge);
  - old active assignment -> `status:'reassigned'`, `isActive:false`, `endedAt`, `leaseRevokedAt`, `leaseRevokeReason`, `reassignmentReason` (old lease rejected by `assertAssignmentLease`/validators);
  - releases old driver availability -> `ONLINE` and clears `activeJobId`/`activeAssignmentId`;
  - cancels open offers, keeps `fareSnapshot` / payment / fare totals byte-identical (locked fare), excludes previous driver, increments `silentRematchCount` + `redispatchCount`, audit `rides.ride.silent_rematch` with `fareLocked:true` and total charge;
  - restarts wave dispatch to remaining eligible drivers.
- **Reopen**: `reopenForRematch({ rideId, companyId, now?, env?, excludeRiderIds?, reasonCode? })` handles `cancelled_by_driver` and `no_driver_found` rides, resets dispatch age/waves, clears assignment snapshot, keeps fare locked, cancels open offers, and re-waves.

## 3. Ops manual reassign (`src/rides/rides/ride-ops.service.ts`, `ride-admin-ops.controller.ts`)

Route: `POST /api/v1/admin/rides/:id/reassign` - staff JWT + `rides.ops.manage` + `RIDES_ENABLED`, `Idempotency-Key` required, body `RideReassignDto { riderId?, reason, note? }`, response `RideDto`.

Allowed ride statuses: `searching_driver`, `driver_assigned`, `en_route_pickup`, `arrived_pickup`; anything later -> 409 `RIDE_INVALID_TRANSITION`. Tenant scope from `user.companyId` (missing -> 403; ride missing/cross-tenant -> 404 `RIDE_NOT_FOUND`).

**Direct target reassign (`riderId` supplied):**
1. Optional rider locks (shared `RideRiderLockService`; old + target sorted) to serialize with accepts.
2. Target validation: rider exists, `status='active'`, KYC approved, not suspended/support-blocked/cooldown/penalty hold -> 422 `RIDE_RIDER_NOT_ELIGIBLE` reason codes; availability present `ONLINE|IDLE`, `acceptingJobs`, no active job/assignment -> offline/missing 422, busy 409 `RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE`; no active rider assignment; active vehicle exists; no active vehicle assignment (409 `RIDE_VEHICLE_ALREADY_ASSIGNED`).
3. Old active assignment -> `reassigned` / `isActive=false` / `endedAt` / `reassignmentReason` / `leaseRevokedAt` / `leaseRevokeReason`; target availability claimed conditionally -> `BUSY` + `activeJobId=rideId` + `activeAssignmentId`; new active assignment + fresh `lease_<48hex>` (`RIDE_ASSIGNMENT_LEASE_TTL_SECONDS`), `assignedBy:'admin:<userId>'`.
4. Old driver availability released `ONLINE`; open offers cancelled `ADMIN_REASSIGNED`; locked transitions to `driver_assigned` (searching -> one edge; active pre-pickup -> `cancelled_by_driver -> searching_driver -> driver_assigned`) with new assignment snapshot + rider safe snapshot; fare untouched.
5. Audit transition events + `rides.ride.reassign` (`before {status,riderId,assignmentId}`, `after {riderId, assignmentId, vehicleId, leaseExpiresAt, reason, note, oldLeaseRevoked, oldRiderId, fareLocked}`). Standalone failures compensate old assignment/new assignment/availability.

**Queue reassign (`riderId` omitted):**
- Old assignment ended `reassigned` with lease revoke; old driver availability released; open offers cancelled `ADMIN_REASSIGNED`; ride reset to `searching_driver` (active pre-pickup via legal two-step transition; already-searching ride appends a redispatch `ride.state_changed` event + timeline) with dispatch reset, previous driver excluded, fare locked; `rides.ride.reassign` audit (`requeued:true`); dispatch wave restarts via `advanceDispatch`.

## 4. Tests (Phase 2.4)

- `src/rides/dispatch/ride-lifecycle.rules.spec.ts` - policy defaults/overrides/clamps + stall evaluation matrix.
- `src/rides/dispatch/ride-dispatch.lifecycle.spec.ts` - offer expiry + re-wave (and disabled re-wave), tick wave advancement/exhaustion, silent re-match (old lease revoked, availability freed, fare identical, new offers to other drivers, audit), skip paths (disabled/too early/moving/capped), reopen after driver cancel, tick scanned stall integration.
- `src/rides/rides/ride-rematch.spec.ts` - driver-cancel re-match call/exclusion/disable/skipped/customer-no-rematch + owner errors, decline re-wave and `RIDE_REWAVE_ON_DECLINE=false`.
- `src/rides/rides/ride-ops.service.spec.ts` - queue reassign, direct target reassign with fresh lease/availability/offers/audit, searching ride direct+queue, tenant/status/reason/target vehicle/availability/active assignment validation matrix + compensation-safe mocks.
- `src/rides/rides/ride-controllers.wiring.spec.ts` - admin controller path/permission/flag + ticker delegation/error safety.

## 5. Verification (Phase 2.4)

- `npx jest --runInBand "src/rides"` -> **37 suites / 199 tests passed**.
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0; `npm run build` -> exit 0.

## 6. Next (Phase 2.5)

Trip flow: geofenced arrival <=100m, pickup/drop OTP verification, start/end ride, waiting timer (grace + per-minute with evidence), route/pin share token, realtime ride channel events + tracking endpoint.
