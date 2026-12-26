# Delivery Realtime WebSocket Gateway (Chunk 4.1)

Date: 19 Dec 2026
Status: **Track 4 / Chunk 4.1 complete - `/delivery` Socket.IO namespace with JWT handshake, rider/customer/admin/support principals, job/rider/zone rooms, Redis Pub/Sub adapter, per-stream seq envelope, 15s heartbeat and stale-presence disconnect detection**

Sources of truth:
- Gateway: `car-rental-backend/src/delivery/realtime/delivery-realtime.gateway.ts`
- Types/authorization/timing helpers: `src/delivery/realtime/delivery-realtime.types.ts`
- Handshake auth: `src/delivery/realtime/delivery-realtime-auth.service.ts`
- Per-stream sequence: `src/delivery/realtime/delivery-realtime-sequence.service.ts`
- Redis Pub/Sub adapter + memory bus fallback: `src/delivery/realtime/delivery-realtime-pubsub.service.ts`
- Presence registry: `src/delivery/realtime/delivery-presence.service.ts`
- Module: `src/delivery/realtime/delivery-realtime.module.ts` (registered in `app.module.ts`)
- Tests: `src/delivery/realtime/delivery-realtime.spec.ts`
- Env template: `.env.example` (`DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS`, `DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS`)

---

## 1. Transport and namespace

- Socket.IO gateway namespace **`/delivery`** (`DELIVERY_REALTIME_NAMESPACE = 'delivery'`), CORS same explicit origin allow-list as existing `/realtime` (configured `WEB_URL` + localhost/127.0.0.1).
- Gateway lifecycle: `onModuleInit` subscribes to shared Pub/Sub channel `delivery:realtime` and starts heartbeat sweep interval (unref'd); `onModuleDestroy` clears interval and unsubscribes.
- `DeliveryRealtimeGateway` is injectable/exported for dispatch/job services to call `publishToJob / publishToRider / publishToZone / publishToRoom`.

## 2. Handshake auth + principals

Token extraction order:
1. `handshake.auth.token` / `accessToken` / `deliveryToken` / `authorization`
2. `Authorization: Bearer <token>` header
3. `wh_access` cookie (`accessTokenFromCookie`)

`DeliveryRealtimeAuthService.authenticate(token)` verifies JWT via `JwtService.verifyAsync` using `app.jwtAccessSecret`; errors map to:
- missing token -> `AUTH_REQUIRED`
- invalid signature/claims -> `AUTH_INVALID`
- expired token -> `AUTH_TOKEN_EXPIRED`

`normalizeDeliveryRealtimePrincipal(claims)` rejects tokens without `companyId` or a permitted delivery role and returns one of:

| Principal | Claims accepted | Room authorization |
|---|---|---|
| `rider` | `role: rider/delivery_rider`, `kind/tokenType: rider`, or `riderId`; requires `riderId` | Auto-joins only `rider:{riderId}`; job room only if assigned rider |
| `customer` | `role: customer/user`, `kind: customer`; requires `customerId` or `userId`/`sub` or `phone` | Job room only when job `customerId`/`customerUserId`/contact phone matches |
| `support` | `role: SUPPORT_ENGINEER/SUPPORT_AGENT/...` or `kind: support` | Job room (same tenant), zone rooms (same tenant verified zone) |
| `admin` | ops role (`TENANT_ADMIN`, `ADMIN`, `STAFF`, `DISPATCHER`, `MANAGER`, ...) or permission `*` / `delivery.ops` / `delivery.admin` / `settings.manage`, or `kind: admin` | Job room (same tenant), zone rooms (same tenant verified zone) |

Handshake failure emits `realtime:error {ok:false, code, message, ts}` and calls `socket.disconnect(true)`; failed sockets are not registered in local sockets/presence. Success emits `realtime:ready`:
`{ok, socketId, role, companyId, userId, riderId, customerId, rooms, heartbeatIntervalMs, presenceTimeoutMs, serverTime}`.

## 3. Rooms and isolation

Room naming:
- `job:{jobId}` — customer + assigned rider + authorized admin/support of the same company.
- `rider:{riderId}` — private rider room; rider sockets auto-join their own room and never another rider's.
- `zone:{zoneId}` — admin/support only, verified against tenant `ServiceZone` (`{companyId, zoneId}`).

Client events:
- `job:subscribe {jobId}` -> validates tenant-scoped job (`{companyId, jobId}`), falls back to active assignment record if job snapshot lacks `riderId`, checks `canSubscribeToJob`, joins room, records presence room; response/ack `room:joined {ok, room, jobId}` or `room:error {ok:false, code, ...}`.
- `job:unsubscribe {jobId}` -> leaves room, updates presence, `room:left`.
- `zone:subscribe {zoneId}` / `zone:unsubscribe {zoneId}` -> ops-only + tenant zone existence verified; `room:joined`/`room:left`/`room:error`.
- `presence:heartbeat {seq?}` -> refreshes presence, returns/acks `presence:ack` with `{ok, socketId, ts, lastHeartbeatAt, nextHeartbeatMs, presenceTimeoutMs, stalePacket, role}`; optional client `seq` monotonic check flags/drops stale out-of-order packet (`stalePacket:true`) while still updating heartbeat.

Authorization errors:
- `INVALID_JOB_ID`, `INVALID_ZONE_ID` (400-style validation code)
- `JOB_NOT_FOUND` (wrong tenant or missing job; scoped query never reveals cross-tenant rows)
- `ZONE_NOT_FOUND` (wrong tenant or missing zone)
- `ROOM_FORBIDDEN` (rider not assigned, customer mismatch, non-ops zone attempt)

Denied joins never call `socket.join`.

## 4. Event envelope and per-stream sequence

`DeliveryRealtimeEnvelope`:
```json
{
  "v": 1,
  "id": "drt_<random hex>",
  "type": "job:state_changed",
  "room": "job:job_1",
  "stream": { "type": "job", "id": "job_1" },
  "seq": 1,
  "ts": "2026-12-19T10:00:00.000Z",
  "data": {}
}
```

- `DeliveryRealtimeSequenceService.next(streamType, streamId)` allocates monotonic `seq` per `job|rider|zone` stream:
  - Redis ready: `INCR delivery:rt:seq:<type>:<id>` (cluster-shared sequence)
  - fallback/local dev/tests: per-service in-memory map (same key shape).
- `publishToRoom(room, event, data)` validates room prefix (`job:`, `rider:`, `zone:`), allocates seq, builds envelope and publishes `{room, event, envelope}` on channel `delivery:realtime`.
- Wrappers: `publishToJob(jobId, event, data)`, `publishToRider(riderId, event, data)`, `publishToZone(zoneId, event, data)`.
- Plan event names used by later chunks (`job:offer`, `job:offer_closed`, `job:state_changed`, `rider:location_update`, `rider:presence`, `chat:message`) are free-form `type` strings; foundation tests use `job:state_changed`, `job:offer_closed`, `job:offer`, `zone:heatmap`, `presence:offline`.

## 5. Redis Pub/Sub adapter + multi-instance delivery

`DeliveryRealtimePubSubService`:
- `subscribe(channel, handler)` registers local handler and (when Redis available) lazily creates a dedicated ioredis subscriber connection via `RedisService.connectionOptions()`, subscribes channel, parses JSON and dispatches locally. Without Redis, handlers join a module-level shared in-memory bus keyed by channel.
- `publish(channel, message)` uses shared Redis client when available; on publish failure falls back to local handlers. Without Redis dispatches the shared memory bus (JSON-cloned message).
- `unsubscribe` removes handlers from local + memory maps; `onModuleDestroy` clears handlers and quits subscriber connection.
- Gateway subscribes once in `onModuleInit`; on incoming message it validates `room`, `event`, `envelope.room === room`, `envelope.type === event`, then `deliverLocal(room, event, envelope)`.
- `deliverLocal` iterates only this instance's local sockets in that room (presence fallback) and emits once. Because every instance receives one Pub/Sub message and emits only locally, a socket receives an event exactly once cluster-wide; publishing from instance A reaches sockets on A and B with the same envelope/id/seq.
- Multi-instance simulation test creates two gateways/two pubsub services sharing the memory bus and asserts exactly one delivery per socket on both instances for job/rider/zone events, same seq ordering, and no cross-room leakage.

## 6. Presence heartbeat and disconnect detection

Timing (`resolveDeliveryRealtimeTiming`, env overridable):
- `DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS`: default **15,000 ms**, clamp 1,000–60,000.
- `DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS`: default **45,000 ms** (3 missed beats), clamp 5,000–300,000 and always > heartbeat interval by at least 1s.

`DeliveryPresenceService` stores per-socket `{socketId, principal, connectedAt, lastHeartbeatAt, rooms[]}`:
- `register` on authenticated connection; `heartbeat` refreshes timestamp; `addRoom/removeRoom` on subscribe/unsubscribe; `remove` on disconnect; `sweepStale(now, timeoutMs)` removes sockets with `now - lastHeartbeatAt >= timeoutMs`.
- Gateway runs sweep on heartbeat interval (unref'd) and exposes `sweepStalePresence(now?)`: for each stale socket emits `presence:timeout {code:'PRESENCE_TIMEOUT', socketId, lastHeartbeatAt, ts}`, calls `socket.disconnect(true)`, removes local socket/presence; if the principal was a rider in `job:*`/`zone:*` rooms, publishes `presence:offline` (`status:'OFFLINE'`, `reason:'heartbeat_timeout'`) to those rooms so other participants see it once with a sequence envelope.
- `handleDisconnect`: removes local socket + presence; for rider in job/zone rooms publishes `presence:offline` (`reason:'disconnect'`); idempotent against double disconnect/sweep.
- `getPresence / listPresence / getLocalSocketIds / getTiming` are exposed diagnostics/test seams.

## 7. Verification

| Check | Result |
|---|---|
| `jest delivery-realtime` | **13 passed** |
| `jest delivery` | **22 suites / 268 tests passed** |
| `npm run build` | exit 0 |
| `quality-gate.mjs static` | 3/3 gates green |

Coverage highlights in `delivery-realtime.spec.ts`:
- principal normalization for rider/customer/admin/support + rejection of missing company/role/riderId/unknown claims; job/zone authorization matrix incl. cross-tenant denial and active-assignment fallback; room parsing helpers; timing default/env/clamp resolution;
- handshake auth: missing token `AUTH_REQUIRED`, bad signature `AUTH_INVALID`, expired `AUTH_TOKEN_EXPIRED`, missing company/role `AUTH_INVALID`, clean disconnect and zero presence; valid rider via `handshake.auth`, admin via Bearer header, customer via `wh_access` cookie; ready payload, private rider room auto-join, presence registration;
- room isolation: assigned rider/matching customer/same-tenant admin+support allowed on job room; unassigned rider, other customer, other-tenant admin and cross-tenant job denied without join; zone rooms ops-only + tenant verified; invalid payload and unsubscribe;
- presence: fake-clock heartbeat update, ack timing, out-of-order client seq flagged; stale sweep at exact 45s timeout disconnects rider and notifies job-room participant with `presence:offline` once; normal disconnect removes presence/socket and publishes offline event; double-disconnect idempotent;
- sequences: memory monotonic per stream independent, Redis `INCR` key/result path, validation;
- multi-instance simulation: two gateway instances + two pubsub services, `publishToJob`/`publishToRider`/`publishToZone`, exact once per socket on both instances, seq 1/2 ordering, same envelope/id, no cross-room delivery; pubsub subscribe/unsubscribe semantics; unknown room/event rejection.

## 8. Follow-ups

- Chunk 4.2 reconnect/resume buffer: build per-stream ring/Redis buffer keyed by `(stream.type, stream.id, seq)` and `resume(lastSeq)` with SSE/polling fallback + client reconnect/backoff; reuse `DeliveryRealtimeSequenceService`/pubsub channel.
- Chunk 4.3 rider location ingestion: validate GPS/teleport/mock, publish `rider:location_update` envelope + `rider:presence` status updates; wire stale presence -> rideravailability offline.
- Chunk 4.5 push/notification matrix and Chunk 4.6 customer tracking consume these room/event contracts; Chunk 5.1 rider auth should issue rider JWTs accepted by `normalizeDeliveryRealtimePrincipal` (role/kind `rider`, `riderId`, `companyId`).
- Role-masked payloads per room member (e.g. hide rider/customer phone raw fields) can be layered in 4.6/7.3; current foundation enforces room membership/tenant isolation and does not expose raw phone in ready/presence events.
- Redis multi-instance path is implemented via dedicated subscriber connection and verified by memory-bus simulation; staging/live Redis integration evidence belongs to Track 8/ops.

---

## Fully realtime customer tracking + fan-out scale (20 Dec 2026)

- Assigned-rider card is now delivered live over Socket.IO (no reload): `buildTrackingRealtimePatch` (`src/delivery/tracking/delivery-tracking.service.ts`) projects a compact safe patch (status, rider snapshot, eta, pickup/drop proof, receipt, rating/cancellation/dispute) that is embedded in `job:state_changed`/`tracking:updated` envelopes from rider accept (`rider_assigned` then `en_route_pickup`), arrival, cancel, rate, dispute open and admin reassign. The customer page applies it through the pure `applyTrackingEnvelope` reducer (`car-rental-frontend/src/features/public/lib/delivery-tracking-realtime-state.ts`) and never regresses live state from a slower snapshot read (snapshot refresh only fills missing fields after a live event).
- Admin manual reassign now writes the target rider snapshot (`assignment.rider`) and publishes `tracking:updated`; dispute opening publishes the dispute patch; rating/cancel publish their action state.
- Truncated resume (`hasGap`/`truncated` on `room:joined`, SSE ready, poll or gap fill) triggers a coalesced verified-snapshot refresh instead of leaving stale UI.
- Scale work in the realtime gateway:
  - Room-indexed fan-out (`roomSockets` map) so delivering an event costs O(members of that room), not O(all connected sockets); index maintained on join/leave/subscribe/unsubscribe/disconnect/stale sweep, with a compatibility fallback only when a room was joined outside gateway handlers.
  - Bounded in-memory sequence counters (10,000 streams LRU) with 24h Redis TTL on sequence keys.
  - Replay buffer skips the sort in the common monotonic append case and refreshes Redis TTL only on creation/trim.
- Load harness `car-rental-backend/scripts/realtime-fanout-load.js` (in-process gateway with fake sockets; not a production load test): **20,000 sockets across 2,000 job rooms** -> 2,000 published events fanned out to exactly 20,000/20,000 expected socket deliveries, **0 isolation failures**, publish 76 ms (~26,300 events/s in-process), connect+subscribe 13.2 s. Evidence `car-rental-backend/backups/realtime-fanout-2026-12-20T11-31-38-060Z.json` (gitignored).
- Multi-user browser test `e2e/delivery-realtime-multicustomer.spec.ts`: 5 rider/customer pairs, each customer page opened before acceptance, then each of 5 distinct riders accepts via API -> every page shows only its own rider/status live without reload, no cross-job or raw-phone leak (passed 15.2 s).
- Final regression: backend delivery Jest **64 suites / 633 tests passed**; frontend Vitest **56 files / 261 tests passed**; frontend tsc/build and backend tsc/build exit 0; OpenAPI **123 routes / 107 paths / 150 schemas**; manifest **39 collections / 114 indexes / 153 ops**; realtime browser E2E **19/19 headless + 19/19 headed**; delivery Playwright **24/24**; static gate **3/3 green**.
