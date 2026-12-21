# Local Rides Queue/Stream Backbone, Delayed Scheduler, DLQ and Worker Deployment

Date: 21 Dec 2026
Status: **Phase 8.2 complete** (backend hardening; no HTTP route, DTO, schema, manifest, OpenAPI or frontend change). Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**. External gates and load/soak/chaos validation remain OPEN.

## Scope

P8.2 adds an event/queue backbone for Local Rides on top of Redis Streams and per-partition delayed sorted sets:

- persisted ride outbox events (`rides.events`) are relayed into **zone/city partitioned Redis Streams**;
- delayed scheduler jobs cover **offer expiry**, **waiting ticks**, **ride expiry** and **stream retries**;
- workers consume streams through a Redis consumer group, acknowledge/delete processed entries, reclaim stale pending entries, retry transient failures with exponential backoff and dead-letter permanent/exhausted failures;
- **DLQ tooling** is provided via service methods and a CLI (`scripts/rides-backbone-dlq.js`);
- **worker deployments are separated from API** processes via `RIDES_WORKER_ROLE` and a dedicated `scripts/rides-worker.js` entrypoint (Nest application context, no HTTP listener).

Redis is a durable-enough queue/stream cache with bounded streams and delayed sets; Mongo remains the source of truth for rides, offers, assignments and outbox events. If Redis is unavailable, backbone operations no-op/fail soft and the existing in-process lifecycle fallback still applies where the deployment role allows it.

## Partitioning and Redis keys

Partition key: `city:zoneId`, normalized to lowercase alphanumeric/hyphen segments (unknown values are explicitly labelled `unknown-city` / `unknown-zone`; nothing is invented). City comes from the ride's `dispatch.zoneSnapshot.city` / `city` / pickup city; zone from `ride.zoneId` or `dispatch.zoneSnapshot.zoneId`.

| Key | Type | Purpose |
| --- | --- | --- |
| `rides:backbone:stream:{city}:{zone}` | Redis stream | Partitioned ride events and delayed jobs; `XADD MAXLEN ~ RIDES_BACKBONE_STREAM_MAXLEN`. |
| `rides:backbone:dlq:{city}:{zone}` | Redis stream | Dead-letter stream with original fields + `dlqCode`, `dlqMessage`, `lastError`, `failedAt`, `attempts`. |
| `rides:backbone:delayed:{city}:{zone}` | sorted set | Delayed jobs scored by due time (ms), TTL `RIDES_BACKBONE_DELAYED_RETENTION_SEC`. |
| `rides:backbone:partitions` | set | Known stream partitions. |
| `rides:backbone:delayed:partitions` | set | Partitions with pending delayed jobs. |
| `rides:backbone:outbox:seen:{eventId}` | string NX/EX | Outbox relay dedupe (`rideId:seq`), TTL `RIDES_BACKBONE_DEDUPE_TTL_SEC`. |

## Outbox -> partition stream

`RidesBackboneService.relayRideOutbox()` scans rides updated within `RIDES_BACKBONE_OUTBOX_LOOKBACK_MS`, takes the last `RIDES_BACKBONE_OUTBOX_EVENTS_PER_RIDE` persisted events per ride, builds deterministic `eventId = rideId:seq` (or `rideId:iN` if seq missing), dedupes through Redis `SET NX EX`, and `XADD`s a bounded stream entry:

`{ eventId, kind:'ride_event', type, companyId, rideId, zoneId, city, partition, attempts:'0', createdAt, payload:{ seq, sentAt, data } }`

Payloads are bounded and malformed rows are counted/skipped. Dedupe keys are removed if the stream `XADD` fails so the next tick retries. Ride events remain persisted in Mongo as the outbox source of truth (no new collection/index).

## Delayed scheduler

Pure builders/jobs are in `rides-backbone.rules.ts`; `RidesBackboneService` stores them in the partition delayed sorted set. `promoteDelayedJobs()` iterates `rides:backbone:delayed:partitions`, reads due members (`ZRANGEBYSCORE -inf now LIMIT`), adds a stream entry, removes the sorted-set member, and clears empty partitions.

- `offer_expiry`: scheduled by `RideDispatchService` when each offer is created (`expiresAt` due time, payload `{jobId, offerId, riderId, wave}`).
- `waiting_tick` / `ride_expiry`: scheduled by `RideTripService.arriveAtStage('pickup')` after verified pickup arrival (`waitingTickMs`, and arrived + free-minutes + 60s grace for ride expiry).
- `stream_retry`: scheduled by the worker for transient stream processing failures; promotion re-publishes the original event with incremented `attempts`.

Worker dispatch:
- `offer_expiry` -> `RideDispatchService.expireDueOffers({ companyId, rideId, now, env })` (same idempotent expiry/re-wave rules as before).
- `waiting_tick` / `ride_expiry` -> `RideDispatchService.tick({ companyId, now, env, limit: 25 })` (idempotent lifecycle evaluation).
- `ride_event` -> acknowledged as an observable outbox stream event (no extra side effects in this phase).
- Invalid kind/job/event -> permanent DLQ immediately.

## Stream consumption, retry and DLQ

`RidesBackboneWorkerService` consumes partitions with consumer group `RIDES_BACKBONE_CONSUMER_GROUP` (default `rides-workers`) and consumer name `RIDES_BACKBONE_CONSUMER` (default pid/random). Each drain:
1. reclaims stale pending entries (`XPENDING IDLE` + `XCLAIM`) older than `workerPollIntervalMs * 5`;
2. reads up to `RIDES_BACKBONE_DRAIN_BATCH` new entries (`XREADGROUP ... COUNT ... STREAMS key >`);
3. on success `XACK` + `XDEL` (bounded stream size);
4. on error classifies permanent vs transient:
   - permanent (`VALIDATION`/`RIDE_NOT_FOUND`/`RIDE_*_INVALID*`/`BACKBONE_INVALID*`, etc.) or `attempts + 1 >= RIDES_BACKBONE_MAX_ATTEMPTS` -> add to DLQ stream, ack/delete source;
   - transient -> schedule a `stream_retry` delayed job with exponential backoff `min(RIDES_BACKBONE_RETRY_MAX_MS, RIDES_BACKBONE_RETRY_BASE_MS * 2^(attempt-1))`, ack/delete source; if scheduling fails the source stays pending for reclaim.
- Every asynchronously processed failure remains observable in the retry scheduler or DLQ with its original stream fields; no fabricated success is acknowledged as processed state.

### DLQ tooling

Service methods: `stats()`, `listDlq()`, `replayDlq()` (re-enqueues original event with a fresh `attempts:0` budget, removes DLQ row), `discardDlq()`.
CLI (`car-rental-backend/scripts/rides-backbone-dlq.js`, uses `REDIS_URL`):

```
node scripts/rides-backbone-dlq.js stats
node scripts/rides-backbone-dlq.js list [partition] [limit]
node scripts/rides-backbone-dlq.js replay <partition> [limit]
node scripts/rides-backbone-dlq.js discard <partition> [limit]
```

## Worker / API deployment separation

`RIDES_WORKER_ROLE`:
- `api` (default in `NODE_ENV=production`): no inline ride lifecycle ticker and no backbone worker loop; API still can relay/schedule if called (producer methods remain available).
- `worker`: runs backbone worker + inline lifecycle ticker; intended for a dedicated deployment with no HTTP listener.
- `all` (default in non-production/test): backward-compatible single-process local mode.

`RIDES_BACKBONE_ENABLED=false` / `RIDES_BACKBONE_WORKER_ENABLED=false` disable the backbone/worker respectively. `RIDE_LIFECYCLE_TICKER_ENABLED=false` still disables the in-process lifecycle ticker.

Dedicated worker deployment (after `npm run build` in `car-rental-backend`):

```
RIDES_WORKER_ROLE=worker node scripts/rides-worker.js
```

The script creates a Nest application context (DI/Mongo/Redis, no `listen`) and installs SIGINT/SIGTERM graceful shutdown. Generic non-rides queues/schedulers (existing BullMQ maintenance/notification/outbox worker) are unchanged by this phase; deploy a worker role and point API pods at `RIDES_WORKER_ROLE=api` to separate ride work from HTTP traffic.

## Environment defaults

| Variable | Default | Clamp |
| --- | --- | --- |
| `RIDES_WORKER_ROLE` | prod `api`; else `all` | `api|worker|all` |
| `RIDES_BACKBONE_ENABLED` | `true` | boolean |
| `RIDES_BACKBONE_WORKER_ENABLED` | `true` | boolean |
| `RIDES_BACKBONE_OUTBOX_LOOKBACK_MS` | `300000` | 10,000..3,600,000 |
| `RIDES_BACKBONE_OUTBOX_BATCH_RIDES` | `200` | 1..1000 |
| `RIDES_BACKBONE_OUTBOX_EVENTS_PER_RIDE` | `50` | 1..500 |
| `RIDES_BACKBONE_DEDUPE_TTL_SEC` | `3600` | 60..86,400 |
| `RIDES_BACKBONE_STREAM_MAXLEN` | `10000` | 100..1,000,000 |
| `RIDES_BACKBONE_DLQ_MAXLEN` | `10000` | 100..1,000,000 |
| `RIDES_BACKBONE_MAX_ATTEMPTS` | `5` | 1..20 |
| `RIDES_BACKBONE_RETRY_BASE_MS` | `2000` | 100..60,000 |
| `RIDES_BACKBONE_RETRY_MAX_MS` | `300000` | 1,000..3,600,000 |
| `RIDES_BACKBONE_DRAIN_BATCH` | `50` | 1..500 |
| `RIDES_BACKBONE_DELAYED_BATCH` | `100` | 1..1000 |
| `RIDES_BACKBONE_DELAYED_RETENTION_SEC` | `3600` | 60..86,400 |
| `RIDES_BACKBONE_WAITING_TICK_MS` | `60000` | 1,000..3,600,000 |
| `RIDES_BACKBONE_WORKER_POLL_MS` | `1000` | 250..60,000 |
| `RIDES_BACKBONE_XREADGROUP_BLOCK_MS` | `2000` | 0..30,000 |
| `RIDES_BACKBONE_CONSUMER_GROUP` | `rides-workers` | sanitized token |
| `RIDES_BACKBONE_CONSUMER` | pid-random | sanitized token |
| `RIDE_LIFECYCLE_TICKER_ENABLED` | `true` | boolean |

## Verification

- New `src/rides/backbone/rides-backbone.rules.spec.ts` (7 tests): policy defaults/clamps, API/worker role separation, partition/key helpers, outbox record mapping, delayed job builders/round-trip, stream field encoding/decoding, permanent/transient error classification and capped backoff.
- New `src/rides/backbone/rides-backbone.service.spec.ts` (5 tests): outbox relay partition streams + dedupe + MAXLEN, delayed scheduling/promotion + stream retry re-publish, DLQ list/replay/discard/stats, Redis-offline/error degradation.
- New `src/rides/backbone/rides-backbone.worker.spec.ts` (6 tests): worker role gating, offer expiry via dispatch, waiting/ride tick + outbox entry consumption, transient retry/backoff/exhaustion/DLQ/replay, permanent/malformed immediate DLQ, stale pending reclaim.
- Extended `ride-dispatch.presence.spec.ts` (offer expiry scheduled on offer creation) and `ride-trip.service.spec.ts` (waiting/ride expiry scheduled after verified pickup arrival).
- `npx jest --runInBand src/rides/backbone src/rides/dispatch/ride-dispatch.presence.spec.ts src/rides/trip/ride-trip.service.spec.ts src/rides/rides/ride-controllers.wiring.spec.ts` -> **6 suites / 44 tests passed**. Full rides suite and backend checks recorded in roadmap P8.2 status.

## OPEN / not claimed

- No Kafka/Redpanda/NATS migration; Redis Streams/sorted sets are the Stage B backbone. Large-scale cluster, soak, chaos and DLQ drill validation belong to P8.5/P8.3.
- Generic tenant webhook/notification/delivery queues remain on their existing patterns; P8.2 only adds the Local Rides backbone.
- Real multi-pod Redis cluster failover/stream trimming under sustained load, and external provider/legal/finance/DPDP sign-offs remain OPEN.
- Delayed jobs are best-effort additive scheduling: the existing idempotent lifecycle tick and DB constraints remain authoritative; a missing/delayed backbone job never fabricates a state transition.
