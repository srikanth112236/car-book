# Local Rides Redis GEO/H3 Presence Hot Path and Eligibility Projection Cache

Date: 21 Dec 2026
Status: **Phase 8.1 complete** (backend hardening; no HTTP route, DTO, schema, manifest, OpenAPI or frontend change). Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**. External gates listed under OPEN remain open.

## Scope

P8.1 moves the accepted `/rider/location` ping path off per-ping database writes and lets wave dispatch read live rider presence plus cached static eligibility projections from Redis. Redis is a short-TTL hot cache; Mongo remains the durable, DB-authoritative record and every Redis failure/cold-cache path falls back to the existing Mongo H3 query flow.

## Redis layout

All keys are namespaced under `rides:presence`; segments are URL-encoded:

| Key | Type | Content / TTL |
| --- | --- | --- |
| `rides:presence:rider:{companyId}:{riderId}` | string JSON | `RidePresenceSnapshot` (status, acceptingJobs, version, since, heartbeat/location timestamps, lat/lng, accuracy, h3r8/h3r9, seq, stale/mock flags, activeJobId/activeAssignmentId, SOS share fields, `persistedAt`) with `RIDES_PRESENCE_TTL_SEC` (default 45s). |
| `rides:presence:geo:{companyId}` | GEO sorted set | Latest accepted position per rider (`GEOADD lng lat riderId`), TTL refreshed on writes. |
| `rides:presence:h3:{companyId}:{h3r9}` | set | Rider ids in that H3 r9 bucket; old bucket membership is removed when a rider moves cells, and offline/removed riders are removed from both GEO and H3. |
| `rides:presence:eligibility:{companyId}:{riderId}` | string JSON | `RideEligibilityProjection` version 1 (rider profile/verification/restriction/scoring fields, active vehicle, documents, subscription, earnings model, compliance snapshot, `activeVehicleId`, `cachedAt`) with `RIDES_ELIGIBILITY_PROJECTION_TTL_SEC` (default 120s). |

Env knobs (defaults shown):

- `RIDES_LOCATION_PERSIST_INTERVAL_MS=10000` (clamp 1,000..30,000)
- `RIDES_PRESENCE_TTL_SEC=45` (clamp 5..300)
- `RIDES_ELIGIBILITY_PROJECTION_TTL_SEC=120` (clamp 10..900)

## Warm presence ingestion (`/rider/location`)

New `src/rides/presence/rides-presence.rules.ts` holds pure policy/key/snapshot/projection rules; `rides-presence.service.ts` owns Redis access and projection building; `rides-presence.module.ts` is imported by both `DeliveryRidersModule` (shared rider location/availability endpoints) and `RideLifecycleModule` (dispatch/accept/cancel/ops).

When Redis is ready:

- First ping for a rider (or after TTL expiry) reads the existing `rideravailability` row once and hydrates the Redis snapshot; later pings read the validated snapshot from Redis.
- Validation stays fail-closed and server-side: sequence/out-of-order, timestamp skew/staleness/monotonicity, impossible speed/teleport, accuracy, mock-location flag, active-job/device binding, geofence inputs and route smoothing remain unchanged and derive only from validated ping/or DB facts. No location, availability or ETA is fabricated.
- Accepted steady-state pings update only the Redis snapshot, GEO set and H3 bucket set (plus existing realtime room publications and metrics). They do **not** write `riderlocations`, `rideravailability` or the active delivery job snapshot per ping.
- Rejected pings update the hot snapshot (including a sticky mock-location flag) and the abuse metrics; DB abuse evidence/`riderlocations` row is written only on a sampled tick, not per rejected ping. (Redis failure still falls back to immediate DB writes.)
- Sampled persistence: a DB mirror write occurs at most once per `RIDES_LOCATION_PERSIST_INTERVAL_MS` per rider using `shouldPersistRideLocationSample`, and is forced on lifecycle changes (status change, stale/auto-offline restore, new mock-location flag). The sampled write persists `riderlocations` history, the `rideravailability` mirror (with existing sequence guard) and, when an active job exists, the job `riderLocation` snapshot. Independent lifecycle-owned fields (`status`, `acceptingJobs`, `activeJobId`, `activeAssignmentId`, `autoOfflineFromStatus`, SOS fields) are refreshed from the authoritative DB row on sampled ticks before computing the ping update, so a stale cache cannot overwrite an external shift/release/cancel change.
- Falls back to the original always-persist DB path when Redis is not ready, `savePresence` fails, or the cache is cold without a DB row to hydrate. `sweepStalePresence` also removes expired/auto-offline riders from Redis (and deletes their cached projection).

## Cached eligibility projection and dispatch hot path

- `RideDispatchService.findEligibleCandidates` first asks Redis for H3 r9 bucket candidates around pickup (`RIDES_PRESENCE` valid status `ONLINE/IDLE`, `acceptingJobs`, fresh heartbeat, valid coordinates, bounded 500 candidates), computing straight-line `pickupDistanceKm` exactly as the existing approximate selector.
- Each candidate carries its cached static projection; dispatch combines it with live presence (availability heartbeat/status, location/accuracy/spoof flags, active job/assignment workload) through the same pure `evaluateRideRiderEligibility` + `scoreRideCandidate` gates. No per-candidate DB reads for rider/vehicle/documents/subscription/compliance are needed on a cache hit.
- A missing projection is hydrated once via `ensureEligibilityProjection` (DB read + cache set). If Redis errors, returns no hot rows (cold cache) or the service is not wired, dispatch falls back to the existing Mongo H3 candidate query path unchanged.
- The static projection is refreshed on rider availability actions (online/pause) and toggled by TTL; offline removes both presence and projection. `RiderLocationService` sampling refreshes independent lifecycle fields as above.
- Availability lifecycle services mirror their authoritative DB outcomes into Redis: `RiderAcceptService` (BUSY + active ride/assignment, additive after accept), `RideCancelService` (release to ONLINE, clear active fields), `RideOpsService` target claim/release and `RideDispatchService.releaseRiderAvailability` (silent rematch/rematch reopen). Redis is best-effort on these paths: failures never block or roll back the durable ride transaction.

## Tests

- New `src/rides/presence/rides-presence.rules.spec.ts` (7 tests): policy defaults/clamps, key encoding, snapshot round-trip/normalization, patch clearing, sample persistence boundaries, projection/candidate mapping, spoof/busy behavior.
- New `src/rides/presence/rides-presence.service.spec.ts` (4 tests): Redis JSON+GEO+H3 writes/TTL/move/remove, projection cache build/hit/invalidate, H3 candidate filtering with distance/projection/corrupt-row handling, Redis-offline/error degradation.
- New `src/delivery/riders/rider-location.hotpath.spec.ts` (5 tests): accepted ping with zero DB writes, sampled persistence after interval, sampled spoof-flag rejection, stale cache cannot overwrite external release, cold-cache hydration without per-ping write.
- New `src/rides/dispatch/ride-dispatch.presence.spec.ts` (3 tests): dispatch from presence + cached projection with no rider/vehicle/document models wired, missing-projection hydration, Mongo H3 fallback for empty/error Redis.
- Extended `src/delivery/riders/rider-availability.spec.ts`, `src/rides/rides/ride-rematch.spec.ts` and `src/rides/dispatch/ride-accept.service.spec.ts` for lifecycle presence sync.
- Verification: `npx jest --runInBand "src/rides"` -> **103 suites / 599 tests passed**; `npx jest --runInBand "src/delivery/riders"` -> **8 suites / 83 tests passed**; `npx tsc --noEmit` clean; ESLint changed files **0 errors** (pre-existing `any`/unused warnings only); `npm run build` green.

## OPEN / not claimed

- Real load/soak/chaos against a live Redis cluster (P8.5) and multi-instance `/rides` Pub/Sub fan-out (P8.3) are not in this chunk; Redis is exercised with an in-memory fake and unit/integration harnesses.
- Delivery job/SOS/availability state updated by modules not touched in P8.1 is picked up on the next sampled DB tick (bounded by the persist interval) rather than pushed into Redis; production ops should keep `RIDES_LOCATION_PERSIST_INTERVAL_MS` below the heartbeat max age (defaults 10s < 45s).
- Client GPS accuracy, device attestation/mock-location detection quality and real route-provider behavior remain provider/device-policy dependent.
- Live Razorpay/Route/webhook/provider staging E2E, external finance/CA/GST/TDS/escrow/legal/insurance/DPDP sign-offs remain OPEN.
