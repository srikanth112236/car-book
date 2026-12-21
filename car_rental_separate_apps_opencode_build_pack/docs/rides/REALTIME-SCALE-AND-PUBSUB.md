# Local Rides Realtime Scale: Gateway Pods, Per-Ride/Zone Pub/Sub, Sequence/Resume and Fallbacks (Phase 8.3)

Date: 21 Dec 2026
Status: **Phase 8.3 complete** (backend-only; no HTTP route, DTO, schema, manifest, OpenAPI or frontend change). Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**. External Redis Cluster/network soak and external sign-offs remain OPEN.

## Scope

P8.3 scales the `/rides` realtime gateway from per-socket polling to multi-pod fan-out:

- **Per-ride and per-zone Pub/Sub channels** on standard Redis Pub/Sub. Gateway pods subscribe only to channels with local subscribers and fan out only to their own local sockets, so a socket receives each sequenced ride event once regardless of which pod holds it.
- **Backbone worker -> Pub/Sub bridge**: consumed `ride_event` outbox entries (persisted `rides.events`) are published to the ride channel and, when the ride has a zone, the tenant zone channel; failures are best-effort and do not dead-letter or block the stream.
- **Sequence/resume** stays anchored on persisted `ride.events`: `ride:subscribe { rideId, lastSeq, resume:true }` replays exactly `seq > lastSeq`; live Pub/Sub events are deduped by `seq`, and a live sequence gap triggers bounded replay from the persisted log before further live delivery. Reconnect on any pod resumes from the last confirmed cursor.
- **SSE/poll fallback**: public share-token tracking SSE now subscribes to the ride channel while retaining periodic persisted-event polling and gap drain; its existing `/events` and snapshot read remain the poll fallback. Socket clients keep persisted-event polling + snapshot polling when Redis/Pub/Sub is disabled or unavailable.
- **Connection load harness** (`scripts/rides-realtime-load.js`) exercises multi-pod fan-out, room isolation, zone fan-out, duplicate suppression and cross-pod resume with fake sockets and the in-memory Pub/Sub bus.

No new Mongo collection/index/field, no new HTTP route, no new DTO and no frontend change. No GPS, driver, ETA, fare/refund state is fabricated; Pub/Sub only carries already-persisted sanitized ride event envelopes.

## Channels and messages

Partition keys are tenant-scoped and URL-encoded per segment to avoid separator ambiguity; whitespace/control characters and empty values are rejected. Standard Redis Pub/Sub channels are used (`PUBLISH`/`SUBSCRIBE`), which broadcast through any node/proxy of a Redis Cluster; sharded `SSUBSCRIBE` is not required and not claimed.

| Purpose | Channel | Notes |
| --- | --- | --- |
| Ride | `rides:rt:ride:<companyId>:<rideId>` | One channel per tenant ride; subscribed only while a gateway pod has local sockets in `ride:{rideId}`. |
| Zone | `rides:rt:zone:<companyId>:<zoneId>` | One channel per tenant zone; subscribed only while a gateway pod has local ops sockets in `zone:{zoneId}`. |

Ride message (`RideRealtimeRideMessage`):

```json
{
  "v": 1,
  "kind": "ride_event",
  "companyId": "comp_a",
  "rideId": "rd_1",
  "zoneId": "zone_a",
  "city": "Hyderabad",
  "room": "ride:rd_1",
  "channel": "rides:rt:ride:comp_a:rd_1",
  "envelope": {
    "v": 1,
    "id": "rre_rd_1_4",
    "type": "ride.state_changed",
    "rideId": "rd_1",
    "room": "ride:rd_1",
    "stream": { "type": "ride", "id": "rd_1" },
    "seq": 4,
    "ts": "2026-12-21T10:00:00.000Z",
    "data": { "from": "arrived_drop", "to": "payment_pending" }
  }
}
```

Zone message (`RideRealtimeZoneMessage`): `{ v:1, kind:'zone_ride_event', companyId, zoneId, room:'zone:{zoneId}', channel, rideId, envelope }`. Every inbound/outbound message is rebuilt/validated by pure rules (`rides-realtime-pubsub.rules.ts`): envelope room/ride/stream must match, sequence must be a positive integer, channel/room must equal the canonical names, and non-string/extra-sensitive fields are dropped. Sockets only receive sanitized `RideRealtimeEnvelope` shapes.

## Gateway behavior

`RidesRealtimeGateway` (`src/rides/realtime/rides-realtime.gateway.ts`) now keeps a per-room local socket index and a per-room channel subscription reference (`roomChannels`). When the first local socket subscribes to `ride:{rideId}` the gateway joins `rides:rt:ride:<companyId>:<rideId>`; when the last local socket unsubscribes/disconnects it unsubscribes that channel. The same applies to admin/support zone subscriptions on `zone:{zoneId}`.

- **Live fan-out**: a valid `ride_event` message with `seq === sub.lastSeq + 1` emits `ride:event` to that local socket and advances `sub.lastSeq`. Messages with `seq <= sub.lastSeq` are ignored (dedupe). A message with `seq > sub.lastSeq + 1` calls `pollRoom(room)`, which reads persisted `ride.events` once and emits all missing events in ascending order for each local subscriber. This keeps ordering and avoids emitting a live event before missing predecessors.
- **Resume**: `ride:subscribe` still returns `room:joined { ok, room, rideId, resume, fromSeq, replayed, latestSeq, earliestSeq, hasGap, hasMore, pollIntervalMs, fallbackPollIntervalMs, transports }`; `transports` is `['websocket','redis-pubsub','poll']` when Redis is ready, otherwise `['websocket','poll']`.
- **Ops zone channel**: admin/support principals can emit `zone:subscribe { zoneId }` / `zone:unsubscribe { zoneId }`. `room:joined` acknowledges `{ ok:true, kind:'zone', room:'zone:{zoneId}', zoneId, liveOnly:true }`; live ride events in that tenant zone arrive as `zone:event { v, kind:'zone_ride_event', companyId, zoneId, room, rideId, envelope, ts }`. Rider/customer/tracking roles receive `ZONE_FORBIDDEN`; invalid/empty zone ids receive `INVALID_ZONE_ID`; other tenants are isolated by company-scoped channels.
- **Subscription bound**: total ride + zone subscriptions per socket stays max 5 (`RIDE_REALTIME_MAX_SUBSCRIPTIONS_PER_SOCKET`); exceeding returns `TOO_MANY_SUBSCRIPTIONS`.
- **Fallback polling**: when Pub/Sub is ready, `pollSubscriptions()` is a lower-frequency safety sweep every `RIDES_REALTIME_FALLBACK_POLL_MS` (default 5000ms). Without a ready Redis client it runs at the existing `RIDES_REALTIME_POLL_INTERVAL_MS` (default 1000ms), preserving cross-instance convergence when Pub/Sub is absent or disabled. `pollRoom()` fetches the ride once per room and delivers to each subscriber according to its own cursor.
- **Pub/Sub failure isolation**: Redis publish errors fall back to local delivery on the publishing service; subscribe/connection errors log and leave polling active. No realtime failure changes ride state or blocks HTTP mutations.

## Backbone bridge (worker -> Pub/Sub)

`RidesBackboneWorkerService` now lazily resolves `RidesRealtimePubSubService` (via `ModuleRef`, optional) when consuming a `ride_event` stream entry. It parses the stream `payload { seq, sentAt, data }` and calls `publishRideEvent({ companyId, rideId, zoneId, city, event })`; the service publishes the ride channel and, when `zoneId` exists, the zone channel. Publish/serialization errors are logged and swallowed so the stream entry is still acknowledged: persisted `ride.events` + polling remain authoritative. In deployments where only API pods run without the dedicated worker role, no bridge publish happens and polling fallback remains functional.

## Public tracking SSE / poll fallback

`RideTrackingController` (`GET /api/v1/public/rides/track/:token/stream`) now optionally injects `RidesRealtimePubSubService`:

- After token authorization it subscribes to the ride's channel and emits live persisted events immediately as the same event JSON shape as `/events` (`seq`, `rideId`, `type`, `data`, `sentAt`).
- `realtime:ready` adds `room`, `transport: 'pubsub+poll' | 'poll'`, `pollIntervalMs`, and keeps `heartbeatIntervalMs`.
- Periodic polling via `RideTrackingService.pollEvents(token, lastSeq, { limit: 500 })` remains active as the fallback and fills any sequence gap (`seq > lastSeq + 1`) before continuing. Poll/heartbeat timers are cleared and the Pub/Sub subscription is removed on response close/abort. Token expiry/invalidity still stops the stream during drain.
- Existing `GET /api/v1/public/rides/track/:token` and `GET .../events?lastSeq=` endpoints are unchanged. Authenticated customer/rider pages keep their verified snapshot polling fallback alongside the `/rides` WebSocket client.

## Environment defaults

| Variable | Default | Clamp / behavior |
| --- | --- | --- |
| `RIDES_REALTIME_PUBSUB_ENABLED` | `true` | Boolean-style; `false` disables Pub/Sub publish/subscribe and leaves polling/SSE fallback. |
| `RIDES_REALTIME_FALLBACK_POLL_MS` | `5000` | 1,000..60,000ms; used for the periodic safety sweep when Redis Pub/Sub is ready. |
| `RIDES_REALTIME_POLL_INTERVAL_MS` | `1000` | 250..10,000ms (existing); primary fallback poll interval when Redis is unavailable and reported as client snapshot poll timing. |
| `RIDE_TRACKING_POLL_MS` | `1000` | 250..10,000ms (existing); public SSE persisted-event drain interval. |
| `RIDE_TRACKING_HEARTBEAT_MS` | `15000` | 5,000..60,000ms (existing); SSE heartbeat comment interval. |
| `RIDES_WORKER_ROLE` | prod `api`; local/test `all` | Backend worker role must permit workers (`worker`/`all`) for outbox -> Pub/Sub bridge and backbone consumption. |
| `RIDES_ENABLED` | off by default | Existing fail-closed flag for `/rides` connections/subscriptions and public tracking routes. |

`car-rental-backend/.env.example` and `package.json` are concurrently modified by other delivery/frontend work in this workspace and were intentionally not edited for P8.3; add the two new `RIDES_REALTIME_*` keys via deployment config when rolling out.

## Connection load harness

`car-rental-backend/scripts/rides-realtime-load.js` (after `npm run build`) creates multiple in-process gateway pods sharing the Pub/Sub service's in-memory bus fallback, connects fake customer sockets across rides and admin zone sockets across tenant zones, publishes one persisted next-sequence event per ride, checks exact-once room/zone isolation, then reconnects a sample to a different pod from `lastSeq=1` and verifies persisted replay.

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
npm run build
node scripts/rides-realtime-load.js
# larger run:
node scripts/rides-realtime-load.js --sockets=5000 --rides=500 --pods=3 --zones=20 --zone-sockets=60 --resume-sockets=100
```

Evidence JSON is written under `car-rental-backend/backups/rides-realtime-load-<timestamp>.json`. This harness measures gateway room-index/Pub/Sub fan-out behavior with fake sockets and an in-memory bus; it is **not** a network Socket.IO or real Redis cluster load test (those remain P8.5).

Recorded runs on 21 Dec 2026:

| Run | Sockets / rides / pods | Zone sockets / resume checks | Delivered / expected ride events | Zone delivered / expected | Failures | Publish throughput | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Default | 2,000 / 200 / 3 | 30 / 50 | 2,000 / 2,000 | 600 / 600 | 0 isolation/duplicate/zone/resume | 2,667 rides/s (`publishMs=75`) | `backups/rides-realtime-load-2026-12-21T12-29-23-071Z.json` |
| Larger | 5,000 / 500 / 3 | 60 / 100 | 5,000 / 5,000 | 1,500 / 1,500 | 0 isolation/duplicate/zone/resume | 4,808 rides/s (`publishMs=104`) | `backups/rides-realtime-load-2026-12-21T12-30-07-029Z.json` |

## Verification

- New `src/rides/realtime/rides-realtime.pubsub.spec.ts` (**7 tests**): policy defaults/clamps and disable switch, channel/room encoding, ride/zone message build/parse/validation and malformed rejection, in-memory per-channel fan-out and unsubscribe, Redis publish + dedicated subscriber delivery/validation/unsubscribe/quit, Redis publish-failure local fallback, subscribe/connectionOptions failure degradation.
- New `src/rides/realtime/rides-realtime.scale.spec.ts` (**4 tests**): two-pod ride fan-out exactly once with duplicate suppression and room isolation, channel cleanup on unsubscribe/disconnect, sequence-gap replay from persisted `ride.events`, cross-pod reconnect resume from cursor, tenant-scoped admin zone events with role denial, and Poll fallback when Pub/Sub is disabled.
- New `src/rides/trip/ride-tracking-stream.spec.ts` (**2 tests**): public tracking SSE live ride Pub/Sub streaming, sequence-gap drain from persisted polling, unsubscribe/close cleanup, and periodic poll fallback/heartbeat when Pub/Sub is disabled.
- Extended `src/rides/backbone/rides-backbone.worker.spec.ts` (**1 new test**): consumed `ride_event` outbox entry fans out to realtime Pub/Sub best-effort and is still acknowledged with no retry/DLQ when publish fails.
- Existing `rides-realtime.spec.ts` (7) still passes unchanged; `npx jest --runInBand "src/rides"` -> **109 suites / 631 tests passed**.
- `npx tsc --noEmit` clean; ESLint on changed files **0 errors** (warnings only); `node --check scripts/rides-realtime-load.js` passed; `npm run build` green.
- Contract/manifest unchanged: **84 routes / 73 paths / 104 schemas / 33 global error codes**; **24 collections / 98 indexes / 122 migration ops**.

## OPEN / not claimed

- Real Socket.IO transport + Redis Cluster (or managed Redis proxy) multi-pod load/soak, failover/partition/chaos and reconnection storms remain P8.5; the in-process load harness does not exercise network sockets, TLS, Redis Cluster sharding or Mongo.
- Sharded Redis Pub/Sub (`SSUBSCRIBE`) is not implemented; standard broadcast Pub/Sub channels are used. Managed Redis Cluster deployment topology/credentials must be validated in staging.
- Server-side push notification dispatch/native APNs/FCM for ride events, real GPS/device attestation, live Razorpay/Route/webhook/provider staging E2E, and external finance/CA/GST/TDS/escrow/legal/insurance/DPDP sign-offs remain OPEN.
- Authenticated customer/rider clients use the `/rides` WebSocket plus HTTP snapshot polling fallback; only public share tracking exposes an HTTP SSE endpoint. No new HTTP route was added in this phase.
