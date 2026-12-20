# Delivery Realtime Resume Buffer + SSE/Polling Fallback (Chunk 4.2)

Date: 19 Dec 2026
Status: **Track 4 / Chunk 4.2 complete - per-stream replay buffer, `resume(lastSeq)` over WebSocket + HTTP, tracking read API, SSE stream + poll fallback, and client reconnect/backoff with out-of-order packet filtering**

Sources of truth:
- Buffer service: `car-rental-backend/src/delivery/realtime/delivery-realtime-buffer.service.ts`
- Resume gateway/auth changes: `src/delivery/realtime/delivery-realtime.gateway.ts`, `delivery-realtime-auth.service.ts`, `delivery-realtime.types.ts`
- Tracking service/controller/API: `src/delivery/tracking/delivery-tracking.service.ts`, `delivery-tracking.controller.ts`, `delivery-tracking.module.ts`
- Contract additions: `src/delivery/contracts/delivery.dto.ts`, `delivery-route-manifest.ts`, `delivery-openapi.ts`, `scripts/delivery-contract-lint.js`
- Generated contract/types: `docs/delivery/openapi-delivery.json`, `car-rental-frontend/src/generated/delivery-api-types.ts`
- Frontend client: `car-rental-frontend/src/features/public/lib/delivery-tracking-realtime.ts`
- Frontend page: `car-rental-frontend/src/features/public/pages/DeliveryTrackingPage.tsx`
- API client/types: `src/features/public/api/deliveryApi.ts`, `src/features/public/types/delivery.ts`
- Backend tests: `src/delivery/realtime/delivery-realtime-buffer.spec.ts`, `delivery-realtime-resume.spec.ts`, `src/delivery/tracking/delivery-tracking.spec.ts`
- Frontend tests: `src/features/public/lib/delivery-tracking-realtime.test.ts`, `e2e/ui-delivery-tracking-fallback.spec.ts`

---

## 1. Per-stream sequence buffer

`DeliveryRealtimeBufferService` stores every published `DeliveryRealtimeEnvelope` keyed by stream `(type, id)`:

- **Redis path**: sorted set key `delivery:rt:buf:<type>:<id>` with score = `seq`; `ZADD` envelope JSON, trim oldest with `ZREMRANGEBYRANK 0 -(capacity + 1)`, TTL via `EXPIRE`, read via `ZRANGE 0 -1`.
- **Memory fallback** (local dev/tests or Redis failure): bounded sorted array per key in-process.
- Append always updates local memory first, then Redis when available, so a Redis error never breaks live fan-out or local replay.
- `resume(streamType, streamId, lastSeq)` returns:
  `{ stream, fromSeq, events (seq > lastSeq ascending), latestSeq, earliestSeq, truncated }`.
  `truncated = true` when the first available event is beyond `lastSeq + 1` (buffer age/trim gap).
- Capacity/TTL env (`.env.example`):
  - `DELIVERY_REALTIME_BUFFER_SIZE` default **200**, clamp 10–1000.
  - `DELIVERY_REALTIME_BUFFER_TTL_SECONDS` default **3600**, clamp 60–86400.

Gateway `publishToRoom` appends the envelope after sequence allocation and before pub/sub publish.

## 2. `resume(lastSeq)` streams

### WebSocket
`job:subscribe { jobId, lastSeq?, resume? }`:
- Authorizes the room as before, then if `lastSeq` is provided or `resume: true`, validates the non-negative integer cursor (`INVALID_LAST_SEQ` otherwise) and replays buffered events with `seq > lastSeq` directly to the subscribing socket before returning `room:joined`.
- `room:joined` includes `{ resume: true, fromSeq, replayed, latestSeq, earliestSeq, hasGap }`.
- Live pub/sub events continue normally after replay; duplicate/out-of-order safety is enforced by sequence cursor on the client.

### Guest tracking token handshake
The `/delivery` gateway now accepts job-scoped tracking tokens (single-dot HMAC token) as a restricted **`tracking`** principal:
- `DeliveryRealtimeAuthService` verifies the HMAC/expiry and maps it to `{ role:'tracking', companyId, trackingJobId, trackingTokenHash }`.
- `canSubscribeToJob` allows only that exact job of the same tenant, only while the stored job `tracking.tokenHash` matches and `tracking.revokedAt` is unset. Rotated/revoked links are denied (`ROOM_FORBIDDEN`).
- Tracking sockets are not auto-joined to any room and cannot join other jobs/zones.
- Ready payload includes `trackingJobId`.

### HTTP poll
`GET /api/v1/public/marketplace/delivery/track/{token}/events?lastSeq=<n>` returns
`DeliveryTrackPollResponseDto`: `{ jobId, room, stream, fromSeq, latestSeq, earliestSeq?, truncated, events, heartbeatIntervalMs, serverTime }`.
Missing `lastSeq` = 0; invalid cursor -> 400.

## 3. SSE + tracking status endpoints

All three public routes use the same expiring tracking token and also check the stored hash/revocation:

| Route | Purpose |
|---|---|
| `GET /api/v1/public/marketplace/delivery/track/{token}` | Implemented tracking read model (`DeliveryTrackResponseDto`): status, masked rider snapshot if present, non-stale/stale location if present, pickup/drop area, timeline, OTP flag, total. Optional fields are omitted rather than fabricated. |
| `GET /api/v1/public/marketplace/delivery/track/{token}/events` | JSON replay/poll fallback. |
| `GET /api/v1/public/marketplace/delivery/track/{token}/stream?lastSeq=<n>` | `text/event-stream` SSE fallback. |

SSE behavior (`DeliveryTrackingController.stream`):
- Headers: `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`; `flushHeaders()`.
- Subscribes to `delivery:realtime` before replay, queues concurrently arriving envelopes, merges replay + queued in ascending `seq`, and skips `seq <= lastSeq` so each envelope is written once.
- First writes named event `event: realtime:ready` with stream/cursor/timing metadata; then each envelope as default `data: <DeliveryRealtimeEnvelope JSON>\n\n`.
- Sends `: heartbeat <ts>\n\n` comments every heartbeat interval (default 15s, unref'd).
- On response `close` / request `aborted` (or write failure): clears heartbeat, unsubscribes from pub/sub, ends response; no writes after close.
- Invalid/expired/rotated/revoked token rejects with 400/404 before SSE headers are written.

Contract changes:
- New DTOs: `DeliveryTrackResumeQueryDto`, `DeliveryRealtimeStreamDto`, `DeliveryRealtimeEnvelopeDto`, `DeliveryTrackPollResponseDto`.
- Manifest +2 public routes (`/stream`, `/events`) -> **88 routes / 76 paths / 112 schemas**; OpenAPI generator/lint support `responseContentType: 'text/event-stream'` for the SSE route.
- No new collections/indexes/migration ops: manifest remains **30 collections / 80 indexes / 110 ops**.

## 4. Frontend reconnect/backoff + fallback UI

`DeliveryTrackingRealtime` (`delivery-tracking-realtime.ts`):
1. **Primary WebSocket**: connects to `/delivery` with `auth.token = trackingToken`; on `realtime:ready` emits `job:subscribe { jobId, lastSeq: cursor, resume: true }`; becomes `live` on `room:joined`.
2. **Handshake watchdog**: 5s timeout for connection/ready/subscribe; falls back if the socket hangs.
3. **On socket loss/connect error**: immediately swaps to SSE fallback (`/stream?lastSeq=<cursor>`) and retries WebSocket with exponential backoff (500ms -> 8s cap + jitter; reset on successful live join).
4. **On SSE error**: switches to adaptive HTTP polling (`/events?lastSeq=<cursor>`; base 1.5s, doubles on transient failure to 8s cap, resets on success).
5. **Out-of-order/duplicate gate**: envelopes require valid `v:1`, matching job stream/room, and `seq > cursor`; duplicate/out-of-order packets are ignored. A forward sequence gap triggers a buffer resume fetch and ordered drain.
6. **Auth failure**: polling 400/401/403/404/410 stops retries and surfaces the error.
7. **Cleanup**: `stop()` removes socket handlers, closes SSE, clears poll/reconnect/watchdog timers, and ignores stale callbacks.

`DeliveryTrackingPage`:
- Loads `GET /track/{token}`; shows loading/error/honest no-fabrication state on invalid links.
- Renders `delivery-tracking-transport` badge (`connecting | live | sse | polling | reconnecting | offline`), current status (`delivery-tracking-status` + `data-status`), last seq, pickup/drop, rider snapshot if present, verified location if present, timeline, and live presence notes.
- Applies `job:state_changed` events to status + timeline and `rider:location_update` to location; `rider:presence`/`presence:offline` to live note.
- Full map/interpolation/status stepper remain Chunk 4.6; location ingestion/smoothing remain 4.3/4.4.

## 5. Verification

| Check | Result |
|---|---|
| Backend `jest delivery-realtime delivery-tracking` | **4 suites / 27 tests passed** (new 14 tests across buffer, gateway resume/tracking token, tracking status/SSE) |
| Backend `jest delivery` | **25 suites / 282 tests passed** |
| Backend `npm run build` | exit 0 |
| `npm run openapi:delivery:check` | exit 0; **88 routes / 76 paths / 112 schemas**; lint **84 required routes OK**; frontend delivery types regenerated |
| Frontend `vitest` tracking realtime + booking | **13 passed** (7 new realtime client tests) |
| Frontend `tsc --noEmit` | exit 0 |
| Playwright `ui-delivery-tracking-fallback.spec.ts` (desktop-chrome) | **2 passed** (socket + SSE unavailable -> polling fallback updates status/timeline; honest invalid-token error state) |
| Playwright `ui-delivery-booking.spec.ts` (desktop-chrome) | **8 passed** (updated landing/error honesty check; no regression) |
| `quality-gate.mjs static` | **3/3 gates green** |

Coverage highlights:
- Buffer: memory append/resume per stream, cursor filtering, capacity trim + truncated gap, Redis sorted-set `ZADD/ZREMRANGEBYRANK/EXPIRE/ZRANGE` path across two service instances, Redis failure fallback, env clamps.
- Gateway: tracking-token handshake/ready, tampered/expired/wrong-secret/tampered rejected, rotated/revoked hash denied, cross-job denied, resume replay + live continuation, invalid cursor rejection, shared multi-instance buffer replay with `hasGap`.
- Tracking API: read-model mapping (areas, timeline, masked rider, stale/fresh location, total, OTP), tampered/expired/revoked/rotated/unknown-job errors, poll cursor/lastSeq validation/truncation, SSE headers + ready + replay + live once + duplicate/other-room ignore + heartbeat + abort cleanup, invalid token rejected before headers.
- Client: auth token handshake/subscribe, out-of-order/duplicate/malformed/wrong-job ignored, socket loss -> SSE fallback with cursor, SSE failure -> polling with cursor, adaptive polling retry/auth stop, WS reconnect after disconnect with cursor, reconnect after watchdog timeout, gap fill ordered, stop cleanup.
- E2E: blocks Socket.IO WebSocket/HTTP and SSE route; page falls back to polling badge and updates status to Rider assigned + timeline after next poll; invalid token shows honest error with no fabricated data.

## 6. Follow-ups

- Chunk 4.3 rider location ingestion: authenticate rider pings, accuracy/speed/teleport/mock checks, stale thresholds/battery, publish `rider:location_update` / `rider:presence`, and wire stale presence to availability offline. Tracking read model already consumes optional verified `riderLocation` and `rider:location_update`.
- Chunk 4.4 map smoothing + geofenced arrival; Chunk 4.6 full map/status timeline UI; Chunk 4.7 offline queue/idempotent replay.
- Track 8/ops: real Redis integration soak/chaos for multi-node Pub/Sub + sorted-set buffer; verify TTL/eviction behavior under production Redis.
- Tracking endpoints are throttled per public default bucket; if product requires stricter per-token rate limits, add token-aware throttler in Track 7 security hardening.
