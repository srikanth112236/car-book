# Map Smoothing, Route Polyline + Geofenced Arrival (Chunk 4.4)

Date: 19 Dec 2026
Status: **Track 4 / Chunk 4.4 complete - Kalman-style GPS smoothing + route polyline snap adapter, provider/approximate route polyline in tracking API, smooth animated customer map preview, and <=100 m geofence-verified pickup/drop arrival APIs with audit/evidence**

Sources of truth:
- Geometry/smoothing helpers: `car-rental-backend/src/delivery/maps/delivery-map.geometry.ts`
- Map adapter/service/module: `src/delivery/maps/delivery-map.service.ts`, `delivery-map.module.ts`
- Routing geometry: `src/delivery/providers/provider.interfaces.ts` (`RouteResult.polyline?`), `dev-routing.provider.ts`
- Location smoothing/snap integration: `src/delivery/riders/rider-location.service.ts`, `rider-availability.schema.ts` (`smoothedLocation`)
- Arrival service/controller: `src/delivery/riders/rider-arrival.service.ts`, `rider-arrival.controller.ts`
- Arrival models/evidence: `delivery-job.schema.ts` (`arrival`), `delivery-job-state.service.ts` (`PATCH_FIELDS` + patch type), `delivery-stop.schema.ts` (arrival geo/accuracy/distance/radius/verifiedAt)
- Idempotency rider scope: `src/delivery/idempotency/delivery-idempotency.interceptor.ts` (`deliveryRider` company/actor fallback)
- Module wiring: `src/delivery/riders/delivery-riders.module.ts` (Map/Jobs/Idempotency modules, DeliveryStop model, RiderArrivalController/Service)
- Tracking polyline contract: `src/delivery/contracts/delivery.dto.ts` (`pickupGeo`, `dropGeo`, `routePolyline`, `DeliveryRoutePolylineDto`), `src/delivery/tracking/delivery-tracking.service.ts`, `delivery-tracking.module.ts`
- Frontend map/smoothing: `car-rental-frontend/src/features/public/lib/delivery-map-smoothing.ts`, `components/delivery/DeliveryTrackingMap.tsx`, `pages/DeliveryTrackingPage.tsx`, `types/delivery.ts`
- Tests: backend `delivery-map.spec.ts`, `rider-arrival.spec.ts`, `rider-location.spec.ts` (smoothing integration), `delivery-tracking.spec.ts` (polyline response); frontend `delivery-map-smoothing.test.ts`, `e2e/ui-delivery-tracking-fallback.spec.ts` (map test)
- Env: `.env.example` (`DELIVERY_MAP_SNAP_MAX_DISTANCE_M`, `DELIVERY_ARRIVAL_GEOFENCE_M`)

---

## 1. Kalman smoothing + route snap adapter

Pure geometry (`delivery-map.geometry.ts`):
- `buildApproximateRoutePolyline(origin, destination, {segments, source, approximate})` -> deterministic interpolated polyline, endpoints exact, segments clamp 2–32, always explicitly labelled `approximate:true` when used as fallback.
- `projectPointToSegment(point, a, b)` / `snapPointToPolyline(point, polyline, maxDistanceM)` -> local equirectangular metre projection onto nearest segment; returns closest `{lat,lng}`, distanceM, segmentIndex; snaps only when `distanceM <= maxDistanceM`, otherwise returns raw point with `snapped:false`.
- `smoothRiderLocation(previous, incoming)` -> accuracy-weighted Kalman-style position/velocity filter:
  - first fix exact (`smoothed:false, gain:1`);
  - subsequent fixes predict using damped velocity, compute gain from prior uncertainty/process noise vs GPS accuracy variance, blend prediction + raw fix, update damped velocity and reduced accuracy;
  - non-monotonic timestamps reset to raw (normal ingestion already rejects them before smoothing).
- `extractAddressGeo(address)` handles `{geo:{lat,lng}}`, GeoJSON `geoJson.coordinates`/`geo.coordinates`, or `{lat,lng}` and validates bounds.

`DeliveryMapService`:
- `routePolyline(origin, destination, {env, now})`: uses routing provider geometry when `RouteResult.polyline` has >=2 valid points; otherwise returns a straight-line polyline labelled approximate (`provider` fallback label). Provider failure / unavailable still returns explicitly approximate straight-line fallback, never claims road-exact geometry. Route lookups cached in memory for 5 minutes (max 500 entries).
- `snap(point, route, {env | maxDistanceM})` with `DELIVERY_MAP_SNAP_MAX_DISTANCE_M` default **40 m** (clamp 5–200).
- `smooth(previous, incoming)` delegate.
- `DevRoutingProvider.route` now supplies deterministic dev polyline (`source: 'dev-straight-polyline'`) alongside existing distance/duration; remains `approximate:true`.

### Ingestion integration (Chunk 4.3 + 4.4)
When `DeliveryMapService` is wired:
- Raw verified `rideravailability.lat/lng` stays untouched for dispatch eligibility/geofence checks.
- Display coordinates are computed from `availability.smoothedLocation` + new raw fix (Kalman), then snapped to the active job's pickup→drop route polyline when available and within snap threshold.
- Smoothed display state stored in `rideravailability.smoothedLocation` `{lat,lng,rawLat,rawLng,accuracyM,ts,vLat,vLng,snapped,snapDistanceM,segmentIndex?,routeSource?}`.
- `deliveryjobs.riderLocation`, `rider:location_update` event coordinates and tracking read model use smoothed/snapped display coordinates; job snapshot also carries raw coords + `smoothed/snapped/snapDistanceM/routeSource` for transparency.
- `riderlocations` audit history keeps the raw accepted ping; monitoring/privacy retention unchanged.
- Without map adapter (unit wiring) display coords remain raw so existing Chunk 4.3 behavior is unchanged.

## 2. Tracking API polyline fields + customer map UI

Contract additions (additive within v1):
- `DeliveryTrackResponseDto` adds optional `pickupGeo`, `dropGeo`, `routePolyline`.
- New `DeliveryRoutePolylineDto` `{source, provider?, approximate, points: GeoPointDto[]}` -> OpenAPI schema count **112 -> 113**; routes unchanged **88 / 76 paths**; lint 84 required routes OK.
- `DeliveryTrackingService` injects optional `DeliveryMapService`; when present and job pickup/drop geo exist it returns endpoints + route polyline (max 33 points); without map adapter existing behavior/tests are unchanged.

Frontend:
- `DeliveryTrackingResult` types updated with optional `pickupGeo`, `dropGeo`, `routePolyline`.
- `DeliveryTrackingMap` (rendered in `DeliveryTrackingPage` only when route/geo data exists):
  - SVG route map with pickup `P` / drop `D` markers, polyline (`data-point-count`, `data-approximate`), explicit "Approximate route · source" or "Route geometry" badge, stale-location badge, honest waiting copy when no verified rider location exists.
  - Rider marker animates between verified server positions via `requestAnimationFrame` + ease-out cubic interpolation (`useAnimatedPoint`, 700ms; respects `prefers-reduced-motion`), exposing `data-lat`/`data-lng` for deterministic tests. No location is fabricated or shown without verified server data.
  - `DeliveryTrackingPage` already applies `rider:location_update` events from WebSocket/SSE/poll fallback; map marker updates smoothly and the existing `delivery-tracking-location` text reflects the new smoothed location.
- `delivery-map-smoothing.ts` pure helpers (interpolate, haversine, client route snap preview, aspect-preserving SVG projection, polyline point string, easeOutCubic) unit tested.

## 3. Geofence-verified arrival APIs

Routes (already in manifest, implemented now):
- `POST /api/v1/rider/jobs/{id}/arrived-pickup` -> 200 `RiderJobActionAckDto`
- `POST /api/v1/rider/jobs/{id}/arrived-drop` -> 200 `RiderJobActionAckDto`
- Auth: `RiderBearerGuard` rider-namespace Bearer JWT only.
- Idempotency: `DeliveryIdempotencyInterceptor` requires `Idempotency-Key`; scope now falls back to `req.deliveryRider.companyId` / `riderId` so rider keys are tenant/rider isolated.

Geofence policy `resolveDeliveryArrivalPolicy(env, override?)`:
- `DELIVERY_ARRIVAL_GEOFENCE_M` default **100 m**, clamped **25–100 m** (enforces <=100 m cap).
- Accuracy limit reuses location ingest max accuracy **50 m**; stale threshold reuses `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` **45 s**.

`RiderArrivalService.arrive(jobId, stage, dto, actor, {now, env, geofenceRadiusM?})`:
1. Validates jobId/stage/geo/accuracy; loads tenant+job -> 404 `JOB_NOT_FOUND`.
2. Requires active assignment `{companyId, jobId, riderId, isActive:true}` and job rider match -> 403 `ASSIGNMENT_NOT_ACTIVE`; rejects revoked/expired lease -> 409 `ASSIGNMENT_LEASE_REVOKED` / `ASSIGNMENT_LEASE_EXPIRED`.
3. If job already in target arrived state -> idempotent 200 ack without mutation/audit/realtime.
4. Requires job status `en_route_pickup` (pickup) or `in_transit` (drop) -> else 409 `INVALID_JOB_STATUS`; target pickup/drop geo must exist -> 422 `ARRIVAL_GEOFENCE_UNAVAILABLE`.
5. Requires server-verified location from `rideravailability`:
   - mock-location flag -> 422 `LOCATION_SPOOFED`;
   - request accuracy > limit (or stored server accuracy > limit) -> 422 `ARRIVAL_ACCURACY_TOO_LOW`;
   - missing verified location -> 422 `ARRIVAL_LOCATION_REQUIRED`;
   - last location older than stale limit -> 422 `ARRIVAL_LOCATION_STALE` with age/maxAge;
6. Computes **both** request-geo distance and last-server-location distance to target via Haversine metres. Rejects if either > radius -> 422 `OUTSIDE_ARRIVAL_GEOFENCE` with `{distanceM, requestDistanceM, serverDistanceM, radiusM, verifiedLocationRequired:true, supportOption}`. A fake request claiming to be near target while the latest verified server location is far is rejected.
7. On success:
   - `DeliveryJobStateMachineService.transitionJob` from expected state to `arrived_pickup`/`arrived_drop`, rider actor, lease token, reason `arrival_geofence_verified`, patch `arrival[stage]` evidence + assignment arrived timestamps/geo/distance, payload distance/radius/accuracy/verifiedAt. State service still writes event/outbox/optimistic version and transition audit.
   - `deliverystops` stop updated `status:'arrived'`, `arrivedAt`, `arrivalGeo`, `arrivalAccuracyM`, `arrivalDistanceM`, `arrivalGeofenceRadiusM`, `arrivalVerifiedAt`.
   - Explicit audit `delivery.job.arrival.pickup|drop` with before/after status/version, assignmentId, geo/serverGeo, request/server/distance, radius, accuracy, timestamp.
   - Publishes sequenced `job:state_changed` to the job room with `prevState/nextState/status/otpRequired/note/seq/version/ts/arrival{stage,distanceM,radiusM,verified}` so tracking UI updates.
   - Response `{ok:true, jobId, status, otpRequired:true, message}`.

Additive schema fields (no collection/index manifest changes: **30/80/110**):
- `deliveryjobs.arrival` object storing per-stage arrival evidence.
- `deliverystops` arrival evidence fields.
- `rideravailability.smoothedLocation` object.

## 4. Env additions

| Env var | Default | Clamp | Meaning |
|---|---|---|---|
| `DELIVERY_MAP_SNAP_MAX_DISTANCE_M` | 40 | 5–200 | Max distance (m) from route polyline to snap smoothed display point. |
| `DELIVERY_ARRIVAL_GEOFENCE_M` | 100 | 25–100 | Arrival geofence radius; capped at <=100 m. |

## 5. Verification

| Check | Result |
|---|---|
| Backend `jest delivery-map rider-arrival rider-location delivery-tracking` | **4 suites / 33 tests passed** |
| Backend `jest delivery` | **28 suites / 310 tests passed** |
| Backend `npm run build` | exit 0 |
| `npm run openapi:delivery:check` | exit 0; **88 routes / 76 paths / 113 schemas**; lint 84 required routes OK; frontend delivery types regenerated |
| Frontend `vitest` map smoothing + tracking client + booking | **16 passed** (3 new map smoothing/projection tests) |
| Frontend `tsc --noEmit` | exit 0 |
| Playwright `ui-delivery-tracking-fallback.spec.ts` (desktop-chrome) | **3 passed** (new map test: route polyline 3 points, approximate label, pickup/drop markers, polling `rider:location_update` animates rider marker from initial to smoothed target and updates text; existing fallback/error tests stay green) |
| `quality-gate.mjs static` | **3/3 gates green** |

Coverage highlights:
- Map geometry: polyline construction/clamps, segment projection/snap boundary/empty/single, Kalman first-fix exact + noisy second damped + third continuity + invalid timestamp, geo extraction, env clamps.
- Map service: dev routing polyline + cache, provider exact geometry, provider failure labelled fallback, snap/smooth delegation.
- Ingestion integration: raw availability unchanged, smoothed/snapped display stored, job snapshot + realtime event use smoothed/snapped coords, second noisy ping damped.
- Tracking service: pickup/drop geo + route polyline fields with map adapter wired.
- Arrival: policy defaults/env/clamps; pickup within 50 m accepted with transition/stop/audit/realtime; drop from in_transit accepted; idempotent already-arrived replay; fake request outside 150 m and server-location-far 500 m rejected; 100 m boundary (99 accepted, 100.5 rejected); accuracy/stale/missing/mock/target-missing rejects; assignment/lease/job-status/not-found/payload errors; controller forwarding.
- Frontend/E2E: map helper interpolation/snap/projection; Playwright verifies route polyline + approximate label + marker animation after fallback polling update.

## 6. Follow-ups

- Chunk 4.5 push/notification abstraction (arrival events can feed notification matrix).
- Chunk 4.6 full customer tracking page: richer map (tiles/provider attribution, ETA, status stepper, marker route progress) can build on the 4.4 SVG preview and tracking polyline/geo fields; live route geometry exactness depends on Track 8 routing provider (OSRM/Google/Mapbox) keys.
- Chunk 5.8 rider active job flow: explicit en-route transition + lease header/device-session integration around arrival endpoints; OTP pickup/drop verification follows in Track 6.
- Track 7.4 fraud rules can consume arrival distance/server-location evidence and out-of-geofence attempts (currently returned 422 + job/audit logging; failed attempts are not persisted as risk events yet).
