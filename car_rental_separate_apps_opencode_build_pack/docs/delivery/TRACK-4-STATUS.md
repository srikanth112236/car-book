# Delivery & Rider Platform - Track 4 Status (Realtime tracking, GPS, notifications, offline UX)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 16, Track 4

| Chunk | Deliverable | Status | Evidence |
|---|---|---|---|
| 4.1 | WebSocket gateway foundation | **DONE** | `docs/delivery/REALTIME-GATEWAY.md` |
| 4.2 | Reconnect/resume buffer + SSE/polling fallback | **DONE** | `docs/delivery/REALTIME-RESUME-FALLBACK.md` |
| 4.3 | Rider location ingestion + adaptive throttle | **DONE** | `docs/delivery/RIDER-LOCATION.md` |
| 4.4 | Map smoothing + geofenced arrival | **DONE** | `docs/delivery/MAP-SMOOTHING-ARRIVAL.md` |
| 4.5 | Push/notification abstraction | **DONE** | `docs/delivery/PUSH-NOTIFICATIONS.md` |
| 4.6 | Customer tracking page + live status stepper | **DONE** | `docs/delivery/TRACKING-PAGE-STEPPER.md` |
| 4.7 | Offline queue + reconnect UX | **DONE** | `docs/delivery/OFFLINE-QUEUE-RECONNECT.md` |

---

## Chunk 4.1 summary

Built:
- `DeliveryRealtimeGateway` (`/delivery` Socket.IO namespace): JWT handshake auth (handshake.auth / Bearer header / `wh_access` cookie), principals rider/customer/admin/support, auto-join private `rider:{riderId}` room, tenant-scoped `job:{jobId}` room authorization (assigned rider, matching customer, same-tenant admin/support), admin/support-only tenant-verified `zone:{zoneId}` rooms, room subscribe/unsubscribe/error acks, `realtime:ready`.
- `DeliveryRealtimeAuthService` + pure `normalizeDeliveryRealtimePrincipal`/`canSubscribeToJob`/`canSubscribeToZone`: rejects missing/invalid/expired/under-scoped tokens, normalizes roles/claims, enforces tenant + assignment/customer identity rules.
- `DeliveryRealtimeSequenceService`: monotonic per-stream `seq` via Redis `INCR delivery:rt:seq:<type>:<id>` with in-memory fallback; envelope `{v:1,id,type,room,stream,seq,ts,data}`.
- `DeliveryRealtimePubSubService`: Redis Pub/Sub adapter on channel `delivery:realtime` with lazy dedicated subscriber connection, memory-bus fallback for dev/tests, publish-failure local fallback, cleanup on destroy; gateway `publishToRoom`/`publishToJob`/`publishToRider`/`publishToZone`; gateway emits locally only -> each socket receives once across multi-instance cluster.
- `DeliveryPresenceService` + gateway heartbeats: 15s default heartbeat interval / 45s default presence timeout (env clamps), `presence:heartbeat`/`presence:ack`, out-of-order client seq flagging, sweep timeout emits `presence:timeout` + disconnects stale socket, `presence:offline` sequenced event to job/zone rooms, normal disconnect detection + idempotent removal.
- `DeliveryRealtimeModule` registered in `AppModule`; `.env.example` adds `DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS` and `DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS`. No schema/collection/index or HTTP route manifest changes.

Verification:
- Backend `jest delivery-realtime`: 13 passed; `jest delivery`: 22 suites / 268 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 4.3** - Rider location ingestion + adaptive throttle (authenticated `POST /rider/location`, accuracy/speed/teleport/mock checks, stale thresholds, battery fields, retention, publishes `rider:location_update`/`rider:presence`, stale presence auto-offline).

---

## Chunk 4.2 summary

Built:
- `DeliveryRealtimeBufferService`: bounded per-stream sequence buffer keyed by `(type,id)` using Redis sorted set (`ZADD`/`ZREMRANGEBYRANK`/`EXPIRE`/`ZRANGE`, TTL default 3600s, capacity default 200) with in-process fallback; `resume(stream, lastSeq)` returns events `> lastSeq` ascending + `latestSeq`/`earliestSeq`/`truncated` gap flag. Env: `DELIVERY_REALTIME_BUFFER_SIZE`, `DELIVERY_REALTIME_BUFFER_TTL_SECONDS`.
- Gateway `publishToRoom` appends every envelope to the buffer before pub/sub publish. `job:subscribe {lastSeq, resume:true}` now replays missed buffered envelopes before `room:joined` and returns `replayed/latestSeq/earliestSeq/hasGap`; invalid cursor -> `INVALID_LAST_SEQ`.
- Guest tracking token support on `/delivery` handshake: restricted `tracking` principal from HMAC tracking token, room join requires matching tenant/job + stored `tracking.tokenHash` + not revoked; rotated/revoked links denied; no auto-rooms/other jobs.
- Public tracking APIs: implemented `GET /track/{token}` read model (status, areas, timeline, masked rider/location only if present, total/OTP), `GET /track/{token}/events?lastSeq` polling/buffer resume, `GET /track/{token}/stream?lastSeq` SSE fallback (ready event + replay/live data frames in seq order, 15s heartbeat comment, pubsub subscribe-before-replay race handling, cleanup on abort/close). All verify HMAC expiry + stored hash/revocation.
- Contract additions: `DeliveryTrackResumeQueryDto`, `DeliveryRealtimeStreamDto`, `DeliveryRealtimeEnvelopeDto`, `DeliveryTrackPollResponseDto`; +2 public routes -> **88 routes / 76 paths / 112 schemas**, OpenAPI generator/lint supports `text/event-stream`; generated OpenAPI + frontend delivery types refreshed. Manifest collections/indexes/ops unchanged (30/80/110).
- Frontend `DeliveryTrackingRealtime` client: WebSocket primary via tracking token + `job:subscribe {lastSeq,resume:true}`, 5s handshake watchdog, socket loss -> immediate SSE fallback + exponential WS reconnect backoff (500ms-8s, jitter, reset on live), SSE failure -> adaptive polling (1.5s base/8s cap), out-of-order/duplicate ignored, sequence gap buffered fetch ordered, auth errors stop, full cleanup.
- `DeliveryTrackingPage`: loads verified tracking status, renders transport badge (`connecting/live/sse/polling/reconnecting/offline`), status, last seq, pickup/drop, optional rider/location, timeline, presence notes, honest error/loading states with no fabricated location; applies live `job:state_changed`, `rider:location_update`, `rider:presence`, `presence:offline`.
- `.env.example` adds realtime buffer env vars; frontend API client adds `getTracking`/`getTrackingEvents`.

Verification:
- Backend `jest delivery-realtime delivery-tracking`: 4 suites / 27 tests passed; full `jest delivery`: **25 suites / 282 tests passed**; build exit 0.
- `openapi:delivery:check`: exit 0, 88 routes / 76 paths / 112 schemas, lint 84 required routes OK, client types regenerated.
- Frontend `vitest`: tracking realtime 7 passed + delivery-booking 6 passed; `tsc --noEmit` exit 0.
- Playwright desktop-chrome: new `ui-delivery-tracking-fallback.spec.ts` **2 passed** (Socket.IO + SSE unavailable -> polling fallback updates UI to Rider assigned/timeline; invalid token honest error); `ui-delivery-booking.spec.ts` **8 passed**.
- Static quality gate: **3/3 green**.

Next: **Chunk 4.3** - Rider location ingestion + adaptive throttle.

---

## Chunk 4.3 summary

Built:
- `POST /api/v1/rider/location` (202 `RiderLocationAckDto`) with `RiderBearerGuard` on `@Public` route: only Authorization Bearer rider JWT (`role/kind rider` + `riderId` + `companyId`) accepted; staff tokens/cookies rejected. Full OTP/refresh issuance remains 5.1.
- Policy/env: ingest accuracy default **50 m** (`DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M`), max speed **120 kph** (`DELIVERY_LOCATION_MAX_SPEED_KPH`), active cadence **3s** (`DELIVERY_LOCATION_ACTIVE_INTERVAL_SEC`, 2-4), idle **20s** (`DELIVERY_LOCATION_IDLE_INTERVAL_SEC`, 15-30), stale uses `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` (45s), sweep interval `DELIVERY_LOCATION_PRESENCE_SWEEP_INTERVAL_MS` (15s); movement thresholds active 10m/idle 50m exported for clients.
- Checks + reason codes (202 accepted false, stored as rejected history, no follow-on update): `LOCATION_SPOOFED` (mock flag sticky), `LOCATION_INACCURATE`, `LOCATION_TIMESTAMP_INVALID`, `LOCATION_STALE` (`stale:true`), `LOCATION_OUT_OF_ORDER`, `LOCATION_TIMESTAMP_NOT_MONOTONIC`, `LOCATION_DEVICE_MISMATCH`, `LOCATION_JOB_MISMATCH`, `LOCATION_JOB_NOT_ASSIGNED`, `LOCATION_SPEED_IMPOSSIBLE`, `LOCATION_TELEPORT` (distance/time + accuracy grace).
- Accepted ping: atomic `lastSeq`-guarded update of `rideravailability` (lat/lng/geo/H3, accuracy, heading, speedKph, batteryPct, platform, lastDeviceId, lastHeartbeatAt=now, lastLocationAt=ping.ts, stale=false, status restore from auto-offline); persists TTL-bound `riderlocations` audit row (`at` fix time, `receivedAt`, accepted/reasonCode, battery/device/appVersion); active-job only updates `deliveryjobs.riderLocation` snapshot and publishes sequenced `rider:location_update` `{riderId,jobId,lat,lng,heading,speed,accuracy,batteryPct,seq,ts,recordedAt}` to job room; idle/offline never publishes location to customers; status changes publish `rider:presence` to rider + active job rooms.
- Stale presence auto-offline: periodic sweep marks stale ONLINE/IDLE/BUSY rows (lastHeartbeatAt missing or `< now - 45s`, strict boundary parity with eligibility) as OFFLINE/acceptingJobs false/stale true/autoOfflineFromStatus previous, preserves activeJobId/assignment, publishes `rider:presence` OFFLINE `reason:heartbeat_timeout` to rider + active job; next fresh ping restores status/BUSY and clears stale markers.
- Models/module: new `RiderLocationRecord` schema backing existing manifest TTL collection (`ttl_riderlocations_at`, 30d default/max 90 via `DELIVERY_LOCATION_RETENTION_DAYS`); `RiderAvailability` additive fields `lastDeviceId`, `autoOfflineFromStatus`, `offlineAt`; `DeliveryRidersModule` imports `DeliveryRealtimeModule`, registers job/location models + guard/controller/service. DTO adds optional `deviceId`/`appVersion`; contract counts unchanged 88 routes / 76 paths / 112 schemas; manifest 30/80/110 unchanged; OpenAPI + frontend types regenerated.
- Null-hardened optional location fields in tracking read model + page (absent heading/accuracy stay omitted, not 0).

Verification:
- Backend `jest rider-location`: **13 passed**; full `jest delivery`: **26 suites / 295 tests passed**; build exit 0.
- `openapi:delivery:check`: exit 0 (88 routes / 76 paths / 112 schemas; 84 required routes lint OK; frontend types regenerated).
- Frontend `vitest`: tracking client 7 + booking 6 = 13 passed; `tsc --noEmit` exit 0; existing Playwright tracking fallback spec 2 passed after page null-hardening.
- Static quality gate: **3/3 green**.

Next: **Chunk 4.4** - Map smoothing + geofenced arrival (Kalman/map snap adapter, route polyline, <=100 m arrival geofence API/audit).

---

## Chunk 4.4 summary

Built:
- `delivery-map.geometry.ts`: deterministic approximate polyline builder, local-metre segment projection/snap (`snapPointToPolyline`), accuracy-weighted Kalman-style smoothing (`smoothRiderLocation`) with damped velocity, geo extraction helper from address/geoJson shapes.
- `DeliveryMapService` + `DeliveryMapModule`: routing provider polyline adapter (uses provider geometry; dev `DevRoutingProvider` now returns `polyline`; provider failure/exactness labelled approximate fallback), 5-min in-memory route cache, `DELIVERY_MAP_SNAP_MAX_DISTANCE_M` default 40m clamp 5-200, snap/smooth facade.
- Location ingestion integration: raw `rideravailability.lat/lng` preserved for dispatch/geofence; display coords Kalman-smoothed and snapped to active job route polyline, stored in `rideravailability.smoothedLocation`; active-job `deliveryjobs.riderLocation` snapshot and `rider:location_update` use smoothed/snapped coords with raw/smoothed/snapped metadata; `riderlocations` history keeps raw ping.
- Tracking read/API + contract: `DeliveryTrackResponseDto` optional `pickupGeo`, `dropGeo`, `routePolyline`; new `DeliveryRoutePolylineDto`; tracking service injects optional map adapter and returns route polyline (max 33 points); OpenAPI regenerated -> **88 routes / 76 paths / 113 schemas**. No index manifest changes (30/80/110).
- Customer map UI: `DeliveryTrackingMap` SVG route map with pickup/drop markers, polyline (`data-point-count`, `data-approximate`), honest approximate-route badge, stale badge, and rider marker animated between verified server locations via rAF ease-out cubic interpolation (700ms; respects prefers-reduced-motion). Rendered only when route/geo exists; no fabricated location. `DeliveryTrackingPage` keeps existing WS/SSE/polling location updates feeding the map.
- Arrival APIs: `POST /rider/jobs/{id}/arrived-pickup` and `/arrived-drop` (200 `RiderJobActionAckDto`, riderBearer auth, required Idempotency-Key; idempotency scope fallback to `req.deliveryRider` company/rider):
  - <=100m geofence (`DELIVERY_ARRIVAL_GEOFENCE_M` default 100 clamp 25-100), accuracy <=50m, fresh server location <=45s, non-mock; checks both request geo and last server-verified location -> rejects fake/outside GPS with 422 `OUTSIDE_ARRIVAL_GEOFENCE` + distance/radius/support option; other codes `ARRIVAL_ACCURACY_TOO_LOW`, `ARRIVAL_LOCATION_REQUIRED`, `ARRIVAL_LOCATION_STALE`, `LOCATION_SPOOFED`, `ARRIVAL_GEOFENCE_UNAVAILABLE`.
  - Active assignment + lease validity checks (403/409 codes), job status `en_route_pickup`/`in_transit`, idempotent already-arrived ack.
  - On success: `transitionJob` patch `arrival[stage]` evidence + assignment arrived geo/timestamps; job schema additive `arrival`; DeliveryStop updated status arrived + arrivalGeo/Accuracy/Distance/Radius/VerifiedAt; explicit audit `delivery.job.arrival.pickup|drop` with before/after evidence; publishes sequenced `job:state_changed` to job room with arrival metadata.
- Env `.env.example` adds `DELIVERY_MAP_SNAP_MAX_DISTANCE_M`, `DELIVERY_ARRIVAL_GEOFENCE_M`.

Verification:
- Backend `jest delivery-map rider-arrival rider-location delivery-tracking`: 4 suites / 33 tests passed; full `jest delivery`: **28 suites / 310 tests passed**; build exit 0.
- `openapi:delivery:check`: exit 0, **88 routes / 76 paths / 113 schemas**, lint 84 required routes OK, frontend types regenerated.
- Frontend `vitest`: map smoothing/projection 3 + tracking client 7 + booking 6 = **16 passed**; `tsc --noEmit` exit 0.
- Playwright `ui-delivery-tracking-fallback.spec.ts`: **3 passed** (new map test verifies route polyline/approximate label/pickup+drop markers and animated rider marker update after fallback polling `rider:location_update`; existing fallback/error tests green).
- Static quality gate: **3/3 green**.

Next: **Chunk 4.5** - Push/notification abstraction (Web Push/FCM/APNs/SMS-WhatsApp dev adapter, device token store, notification matrix/dedupe/DLQ, invalid token pruning, duplicate/stale seq client-side drop).

---

## Chunk 4.5 summary

Built:
- Push provider abstraction: `PushTransport` interface for Web Push/FCM/APNs + deterministic `dev-webpush`/`dev-fcm`/`dev-apns` dev transports (`push-transports.provider.ts`), `DevPushProvider` routes by explicit transport/endpoint/platform, production fail-closed transports; SMS/WhatsApp fallback dev transport (`DevDeliveryMessagingTransport`, `invalid-phone` rejection) and fail-closed production transport. Provider selection now accepts live `apns` with `DELIVERY_APNS_*` credential requirements and fails closed (`MISSING_PROVIDER_CREDENTIALS`/`LIVE_ADAPTER_NOT_IMPLEMENTED`) until Track 8.4.
- Rider device token store: `RiderDevice` schema on existing manifest collection `riderdevices` with unique `ux_riderdevices_rider_device` `{riderId,deviceId}` and `ix_riderdevices_rider_status` `{riderId,status}`; `DeliveryDeviceService` idempotent register/list/mark-invalid/revoke with audit; `DeliveryDeviceController` implements `POST /api/v1/rider/devices` (201 `DeliveryActionAckDto`, riderBearer only, Idempotency-Key required, 60/min throttle).
- Notification matrix: 19 Plan 8.5 events (customer/rider/admin channels, priority, deep links, offer critical data-only/sound/60s TTL, optional channels). `DeliveryNotificationService` dedupes by `(companyId,notificationId)`, carries `notificationId`+`eventSeq`+`expiresAt`, routes realtime `delivery:notification`, per-platform push, optional SMS/WhatsApp fallback, prunes invalid device tokens on provider feedback (device row retained + audit `delivery.rider.push_token_pruned`), retries transient failures with exponential backoff (max 3 clamp 1-10, 5s base) and moves permanent/exhausted failures to DLQ with requeue support. Env: `DELIVERY_NOTIFICATION_MAX_ATTEMPTS`, `DELIVERY_NOTIFICATION_RETRY_BACKOFF_MS`, `DELIVERY_NOTIFICATION_INCLUDE_OPTIONAL`; `.env.example` adds APNs credential names.
- Frontend push gate: `delivery-notifications.ts` (`normalizeDeliveryPushPayload`, `DeliveryNotificationGate`, `DeliveryPushClient`) drops duplicate `notificationId`, stale `eventSeq` per scope, expired offers (`expiresAt`), invalid payloads; `DeliveryTrackingPage` renders accepted latest notification + dropped counters only after push activity; `public/sw.js` forwards metadata, suppresses expired OS notifications and tags by notificationId.
- Tests: backend `delivery-notifications` + `delivery-providers` = **2 suites / 28 tests** (includes matrix per event, platform transport routing, device store/prune, dedupe/DLQ/requeue, APNs fail-closed); full `jest delivery` = **29 suites / 323 tests**; build exit 0; `openapi:delivery:check` exit 0 (88 routes / 76 paths / 113 schemas unchanged; manifest 30/80/110 unchanged).
- Frontend: Vitest **40 files / 185 tests** passed (new push gate 5 tests); `tsc --noEmit` exit 0; Playwright desktop-chrome `ui-delivery-notifications.spec.ts` **1 passed** + `ui-delivery-tracking-fallback.spec.ts` **3 passed** (duplicate/stale/expired/invalid drops and latest accepted notification rendered); static quality gate **3/3 green**.

Next: **Chunk 4.6** - Customer tracking page + live status stepper (map, marker interpolation, ETA, status timeline, masked chat/call, proof view, cancel/dispute/rate hooks).

---

## Chunk 4.6 summary

Built:
- Tracking read model (`delivery-tracking.service.ts` + `DeliveryTrackResponseDto`): additive safe `proofOfPickup`/`proofOfDrop` `DeliveryTrackProofStageDto` projection from job proof/arrival evidence (OTP verified, geofence arrival + distance, photo count, signature, capturedAt; pending/unrecorded honest, no raw OTP/photo URLs/server geo/provider IDs) and `DeliveryTrackReceiptDto` for delivered/closed jobs (job number, total, currency, prepaid mode, payment status, deliveredAt, payment disclosure). Jobs without proof/receipt data keep the same shape as before.
- Customer tracking page (`DeliveryTrackingPage.tsx`): status ETA chip from server `etaSec` (updates on sequenced `job:state_changed` `etaSec`), live `DeliveryStatusStepper` (8-stage journey, done/current/upcoming, exception handling for cancel/RTO/dispute/failed/no-rider with timeline-only progress), proof card, receipt card, masked contact card (`phoneMasked` only, disabled masked call/chat buttons with honest note), cancel/dispute/rate action hooks (non-mutating honest notice), and one-time tracking read-model refresh when a realtime terminal `delivered`/`closed` arrives so receipt/proof load from server. Existing map/marker interpolation, timeline, push card and WS→SSE→polling reconnect fallback preserved. `DeliveryBookingPage` lookup note updated to point to tracking link.
- Helpers/UI/tests: `delivery-tracking-view.ts` (`buildDeliveryStatusStepper`, `formatDeliveryEta`, exception/terminal helpers), `DeliveryStatusStepper.tsx`, frontend types; new `ui-delivery-tracking-stepper.spec.ts` Playwright covers fallback reconnect, rider movement + marker interpolation, ETA revision, arrived_drop → delivered stepper, proof + receipt, masked contact and action hook.
- Contract: new `DeliveryTrackProofStageDto`, `DeliveryTrackReceiptDto`; OpenAPI **113 -> 115 schemas** (88 routes / 76 paths unchanged; manifest 30/80/110 unchanged); frontend delivery types regenerated.

Verification:
- Backend `jest delivery-tracking delivery-contracts`: **2 suites / 18 tests**; full `jest delivery`: **29 suites / 324 tests**; build exit 0.
- `openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend types regenerated.
- Frontend `vitest`: **41 files / 190 tests**; `tsc --noEmit` exit 0.
- Playwright desktop-chrome: `ui-delivery-tracking-stepper.spec.ts` **1 passed** + `ui-delivery-tracking-fallback.spec.ts` **3 passed** (reconnect fallback/map/error unchanged).
- Static quality gate: **3/3 green**.

Next: **Chunk 4.7** - Offline queue + reconnect UX (IndexedDB/SQLite queue for status/OTP/photo actions with idempotency replay; no duplicate proof/job mutation; reconnect banner).

---

## Chunk 4.7 summary

Built:
- `delivery-offline-queue.ts`: IndexedDB-backed durable queue (separate `WheelHouseDeliveryOfflineDB` v1 / `delivery_actions` store, Blob attachments, scope index; memory-store fallback) for `status`, `otp`, `photo` actions with path/attachment/key validation, per-scope FIFO ordering, pending/failed statuses, retry/discard/clear, browser queue-change event.
- Idempotency replay: every action gets one stable `Idempotency-Key` at enqueue; `flush()` sends JSON or multipart FormData (`payload` + `files`) to `${baseUrl}${path}` with caller-supplied headers (no persisted auth tokens), deletes only on 2xx, retries network/5xx/408/429 in order with the same key, marks permanent 4xx `failed` (no auto-retry), detects `Idempotency-Replayed`, and skips concurrent flushes for the same queue+scope. Coalesces repeated pre-attempt status/OTP taps without changing id/key; after an attempt, repeated taps return existing row instead of creating another mutation; photo uploads stay separate.
- `DeliveryOfflineQueueController` + `useDeliveryOfflineQueue` hook: listens to online/offline events, tracks `{online,pending,failed,syncing,lastSynced,lastError}`, auto-replays on reconnect/start, supports retry/discard/clear.
- `DeliveryReconnectBanner` (`data-testid="delivery-reconnect-banner"`, states `offline|reconnecting|queued|syncing`) integrated into `DeliveryTrackingPage` with browser online/offline listeners.
- Backend unchanged: reuses `DeliveryIdempotencyInterceptor` replay/caching guarantees and idempotent rider arrival endpoints; OpenAPI 88 routes / 76 paths / 115 schemas, manifest 30/80/110 unchanged.

Verification:
- Frontend Vitest: new `delivery-offline-queue.test.ts` **5 passed** (offline replay of status/OTP/photo with dropped-response same-key retry -> exactly 3 server mutations for 3 actions; transient/permanent handling; coalesce/validation; concurrency/offline guards; controller auto-replay on `online`) + `delivery-reconnect-banner.test.ts` **2 passed**; full Vitest **43 files / 197 tests**; `tsc --noEmit` exit 0.
- Playwright desktop-chrome: new `ui-delivery-reconnect-banner.spec.ts` **1 passed** (offline banner appears while verified status stays, clears on reconnect; existing delivery specs green).
- Backend targeted `jest delivery-idempotency rider-arrival`: green (full delivery baseline 29 suites / 324 tests unchanged).
- Static quality gate: **3/3 green**.

**Track 4 is complete.** Next: **Track 5 / Chunk 5.1** - Rider auth namespace + device sessions (`/rider/auth/otp/*`, refresh rotation, login/logout, device binding/revoke, rate limits).
