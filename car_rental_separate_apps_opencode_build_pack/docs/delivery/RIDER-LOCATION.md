# Rider Location Ingestion + Adaptive Throttle (Chunk 4.3)

Date: 19 Dec 2026
Status: **Track 4 / Chunk 4.3 complete - authenticated `POST /rider/location`, accuracy/spoof/speed/teleport/stale/sequence checks, battery/device fields, TTL-retained location history, adaptive ping interval hint, sequenced realtime location/presence events and stale-presence auto-offline**

Sources of truth:
- Policy/helpers: `car-rental-backend/src/delivery/riders/rider-location.policy.ts`
- Ingestion service: `src/delivery/riders/rider-location.service.ts`
- Controller: `src/delivery/riders/rider-location.controller.ts`
- Rider bearer auth: `src/delivery/riders/rider-bearer.guard.ts`
- Models: `src/delivery/riders/schemas/rider-location.schema.ts`, `rider-availability.schema.ts`
- Module wiring: `src/delivery/riders/delivery-riders.module.ts`
- DTO: `src/delivery/contracts/rider.dto.ts` (`RiderLocationPingDto` optional `deviceId`, `appVersion`)
- Generated contract/types: `docs/delivery/openapi-delivery.json`, `car-rental-frontend/src/generated/delivery-api-types.ts`
- Tests: `src/delivery/riders/rider-location.spec.ts`
- Env: `.env.example` (new location env vars)
- Tracking read-model null-hardening: `src/delivery/tracking/delivery-tracking.service.ts`, `car-rental-frontend/src/features/public/pages/DeliveryTrackingPage.tsx`

---

## 1. Route + auth

`POST /api/v1/rider/location` -> HTTP **202** `RiderLocationAckDto`.

- Route is marked `@Public()` only to bypass the global staff/customer `JwtAuthGuard`, then protected by `RiderBearerGuard` (`@UseGuards`).
- `RiderBearerGuard` accepts **only** `Authorization: Bearer <riderToken>` with the same `JWT_ACCESS_SECRET`; staff cookies and staff/non-rider JWTs are rejected.
- Rider claims must include a rider role/kind (`rider` / `delivery_rider`) plus `riderId` and `companyId`; optional `sub`/`deviceId` are carried into the principal.
- Missing/malformed/expired token -> 401; non-rider token or missing rider scope -> 403.
- Full rider OTP/device session issuance is Chunk 5.1; this guard establishes the rider-namespace inbound contract now and tokens with rider claims are also accepted by the `/delivery` WebSocket gateway.
- Controller adds `DeliveryContractHeadersInterceptor` (X-API-Version/X-Correlation-Id) and a 240/min throttle bucket.

## 2. Policy + env

`resolveDeliveryLocationPolicy(env)`:

| Env var | Default | Clamp | Meaning |
|---|---|---|---|
| `DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M` | **50** | 5–500 | Reject pings with `accuracyM` above this (Plan 8.4 noisy-GPS filter; separate from the 150 m eligibility gate env). |
| `DELIVERY_LOCATION_MAX_SPEED_KPH` | **120** | 20–300 | Reject reported or implied/teleport speed above this. |
| `DELIVERY_LOCATION_ACTIVE_INTERVAL_SEC` | **3** | 2–4 | `nextPingAfterSec` hint for active assigned/en-route/in-transit jobs. |
| `DELIVERY_LOCATION_IDLE_INTERVAL_SEC` | **20** | 15–30 | `nextPingAfterSec` hint for online idle riders. |
| `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` | **45** | 5–300 | Reused as the ping stale threshold (existing eligibility heartbeat limit, no drift). |
| `DELIVERY_LOCATION_PRESENCE_SWEEP_INTERVAL_MS` | **15000** | 1s–60s | Interval for stale-presence auto-offline sweep. |
| `DELIVERY_LOCATION_RETENTION_DAYS` | **30** | max 90 (manifest) | TTL index retention for `riderlocations` (`ttl_riderlocations_at`, key `{at:1}`). |

Throttle mapping:
- **active** (job status `rider_assigned`, `en_route_pickup`, `arrived_pickup`, `picked_up`, `in_transit`, `arrived_drop`, or activeJobId when job status unavailable): `nextPingAfterSec=3`, movement threshold **10 m**.
- **idle**: `nextPingAfterSec=20`, movement threshold **50 m**.
- Movement thresholds are policy constants returned by `locationThrottleForMode` for rider clients (Chunk 5.10/4.7); server accepts movement-triggered early pings and only returns the cadence hint, it does not reject a valid ping for arriving early.

## 3. Ping validation + reason codes

DTO validation (global pipe): lat/lng bounds, heading 0–360, speed 0–300, accuracy 0–5000, battery 0–100, non-negative integer `seq`, `ts` ISO date, platform `pwa|android|ios`, max-length job/device/appVersion. Service re-validates direct calls.

All policy rejects return HTTP 202 `{ accepted:false, stale, reasonCode, nextPingAfterSec }` and are persisted to `riderlocations` with `accepted:false` + `reasonCode`; availability/location heartbeat is **not** moved (except spoof flag):

| Condition | `reasonCode` | Side effects |
|---|---|---|
| `mockLocationFlagged:true` on ping or availability already flagged | `LOCATION_SPOOFED` | Sets `rideravailability.mockLocationFlagged=true`; flag is sticky so later clean pings stay rejected until cleared by support/admin flow. |
| `accuracyM > maxAccuracyM` (default 50; 50 accepted, 50.1 rejected) | `LOCATION_INACCURATE` | No availability change, no realtime publish. |
| `ts` more than 5s in future | `LOCATION_TIMESTAMP_INVALID` | Rejected record stored with `at=now` so future timestamps cannot evade TTL. |
| `now - ts > staleAfterSec` (default 45s; exactly 45s allowed) | `LOCATION_STALE` with `stale:true` | No heartbeat/location update. |
| `seq <= last accepted lastSeq` | `LOCATION_OUT_OF_ORDER` | No update. Atomic update also guards `seq > lastSeq` to close concurrent ping races. |
| `ts <= previous lastLocationAt` with newer seq | `LOCATION_TIMESTAMP_NOT_MONOTONIC` | No update. |
| Active job and `deviceId` differs from stored `lastDeviceId` | `LOCATION_DEVICE_MISMATCH` | No update (mid-job device change guard). |
| Active job and payload `jobId` mismatches `activeJobId` | `LOCATION_JOB_MISMATCH` | No update; cannot publish to another job. |
| No activeJobId and payload `jobId` has no active assignment for rider | `LOCATION_JOB_NOT_ASSIGNED` | No update/publish. |
| Reported `speedKph > maxSpeedKph` (default 120) | `LOCATION_SPEED_IMPOSSIBLE` | No update. |
| Distance between previous/new fix exceeds `maxSpeedKph/3.6 * dtSec + prevAccuracy + accuracy + 5 m` | `LOCATION_TELEPORT` | No update; accuracy grace prevents false positives from GPS jitter. |

## 4. Accepted ping behavior

`{ accepted:true, stale:false, nextPingAfterSec, seq }`:

1. **Availability update** (schema additions `lastDeviceId`, `autoOfflineFromStatus`, `offlineAt`; no new indexes/collections):
   - `lat/lng/geo/h3r8/h3r9`, `accuracyM`, `heading`, `speedKph`, `batteryPct`, `platform`, `stale:false`, `mockLocationFlagged:false`;
   - `lastLocationAt=ping.ts` (fix time), `lastHeartbeatAt=server now`, `lastSeq=seq`, `lastDeviceId=deviceId` when supplied, `version++`;
   - `status`: remains ONLINE/IDLE/BUSY; active job normalizes BUSY; if the row was auto-offlined by sweep, a fresh ping restores `autoOfflineFromStatus` (BUSY when a job is active), clears `stale/autoOfflineFromStatus/offlineAt`, and restores `acceptingJobs`.
2. **Retention history** (`riderlocations`, TTL on `at`): stores every validated ping with location fields, battery, platform, deviceId/appVersion, mock flag, `seq`, `accepted`, optional `reasonCode`, `at` (client fix time) and `receivedAt` (server time). Rejected policy pings are also stored for fraud/audit evidence under the same TTL. Highest-PII collection: never returned to customers.
3. **Active-job snapshot + realtime**:
   - Only when the rider has an active job (`availability.activeJobId`, or a validated active assignment), update `deliveryjobs.riderLocation` snapshot `{riderId,lat,lng,heading,speedKph,accuracyM,batteryPct,platform,seq,updatedAt,recordedAt,stale:false}` so the existing job-scoped tracking read API returns verified current location.
   - Publish sequenced `job` stream event **`rider:location_update`** to `job:{jobId}` with data `{ riderId, jobId, lat, lng, heading, speed, accuracy, batteryPct, seq, ts, recordedAt }` (nulls for absent optional fields). Uses existing `DeliveryRealtimeGateway.publishToJob` -> Redis Pub/Sub + replay buffer + SSE/poll fallback.
   - Idle/offline riders publish **no** location event and no job snapshot (privacy: customers see active-job location only).
4. **Presence update**: when status changes (including stale recovery) publish `rider:presence` `{riderId,status,jobId?,seq,ts}` to `rider:{riderId}` and, when active, `job:{jobId}`. Normal unchanged pings send only location.

## 5. Stale presence auto-offline

`RiderLocationService` runs an unref'd interval sweep (`onModuleInit`/`onModuleDestroy`) every `DELIVERY_LOCATION_PRESENCE_SWEEP_INTERVAL_MS` and exposes `sweepStalePresence({now, env, companyId?, limit?})` for tests/ops.

- Finds `rideravailability` rows with status `ONLINE|IDLE|BUSY` whose `lastHeartbeatAt` is missing/null or `< now - staleAfterSec` (strict `<`: exact 45s boundary remains valid, matching eligibility gate; `PAUSED`/`OFFLINE` untouched).
- Conditionally updates each to `status:'OFFLINE'`, `acceptingJobs:false`, `stale:true`, `autoOfflineFromStatus:<previous>`, `offlineAt:now`, `version++`; preserves `activeJobId`/`activeAssignmentId` so an in-flight job is not silently released.
- Publishes sequenced `rider:presence` OFFLINE `{riderId,status:'OFFLINE',reason:'heartbeat_timeout',jobId?,lastHeartbeatAt,ts}` to `rider:{riderId}` and, when active, `job:{jobId}`.
- Next fresh accepted ping restores the previous status/active BUSY, clears stale/auto-offline markers and emits restored `rider:presence`.

## 6. Contract / module changes

- `RiderLocationPingDto` adds optional `deviceId` and `appVersion` (additive v1 fields); route count/counts unchanged: **88 routes / 76 paths / 112 schemas**; OpenAPI + generated frontend delivery types refreshed.
- `DeliveryRidersModule` now imports `DeliveryRealtimeModule`, registers `RiderLocationRecord` + `DeliveryJob` models, and provides `RiderBearerGuard`, `RiderLocationService`, `RiderLocationController`; service exported for later rider features.
- Index manifest/migration collections/indexes/ops unchanged (**30 / 80 / 110**); `riderlocations` already existed in manifest with the TTL + trailing indexes now backed by its Mongoose schema.
- No rider PWA UI in this chunk; existing customer `DeliveryTrackingPage` already applies `rider:location_update` / `rider:presence`; null optional fields now stay omitted instead of becoming `0`.

## 7. Verification

| Check | Result |
|---|---|
| Backend `jest rider-location` | **13 passed** (policy/clamps/throttle; retention TTL schema; idle sample payload; active-job payload + snapshot + event; accuracy boundary/spoof sticky; speed/teleport; stale/future/non-monotonic/out-of-order; job/device mismatch; unknown rider/invalid payload; sweep auto-offline + recovery; controller forwarding; guard accept/reject matrix) |
| Backend `jest delivery` | **26 suites / 295 tests passed** |
| Backend `npm run build` | exit 0 |
| `npm run openapi:delivery:check` | exit 0; **88 routes / 76 paths / 112 schemas**; lint 84 required routes OK; frontend types regenerated |
| Frontend `vitest` tracking client + booking | **13 passed** |
| Frontend `tsc --noEmit` | exit 0 |
| Playwright `ui-delivery-tracking-fallback.spec.ts` (desktop-chrome) | **2 passed** (regression check after tracking-page null-hardening; socket+SSE unavailable -> polling fallback UI) |
| `quality-gate.mjs static` | **3/3 gates green** |

## 8. Follow-ups

- Chunk 4.4: route-polyline map snap + Kalman smoothing, <=100 m arrival geofence API/audit (server already stores verified coordinates/accuracy/time).
- Chunk 4.5/5.1/5.4: rider device binding/session issuance (guard already accepts rider JWTs), authoritative availability online/offline/pause state machine, push notifications; mock-location flag clear/support flow belongs with admin ops/security hardening.
- Chunk 4.7/5.10: rider PWA adaptive GPS scheduler using `nextPingAfterSec` + movement thresholds + offline queue; Chunk 8.5 client foundation adds `rider-gps-policy.ts` + `native-background-gps.ts` (PWA foreground `watchPosition` tracker, adaptive schedule, injectable `WheelHouseNative` bridge contract) and the Shift GPS panel with explicit Start/Stop; native Android/iOS wrapper, store signing/review and real-device background tracking evidence remain Track 8.5 owner blockers (`docs/delivery/RIDER-NATIVE-BACKGROUND-GPS.md`).
- Track 7.4 fraud rules: velocity/mock/device-change evidence is now retained; add risk-flag/penalty/alert workflows on top of `riderlocations`/audit.
- Real Redis/Mongo integration soak for high-frequency pings belongs Track 7.6/8.7.
