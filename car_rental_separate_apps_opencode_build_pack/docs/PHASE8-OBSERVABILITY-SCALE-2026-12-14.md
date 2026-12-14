# Phase 8 — Observability & scale (S11 + S10)

_Executed 14 Dec 2026. Code and local evidence complete; the staging load gates
(10× multi-replica, 24h soak, 100 same-slot writers) still need a deployed
cluster._

## 1. Metrics contract

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/v1/health/metrics` | `x-metrics-token` when `METRICS_TOKEN` is set | Prometheus text (cluster + per-pod series) |
| `GET /api/v1/health/slo` | same token | JSON snapshot: requests, errors, avg, p95, SLO flags, per-instance heartbeat |
| `GET /api/v1/health/realtime` | same token | Socket event emit/ack p50/p95/p99 |
| `GET /api/v1/health/queue` | same token | BullMQ enabled/worker/parity state |
| `GET /api/v1/health/release` | same token | Version/commit, readiness, SLO |

### Cluster vs per-pod series

| Series | Scope | Notes |
|---|---|---|
| `car_rental_http_requests_total{method,route,status}` | **cluster** | Aggregated in Redis (`metrics:http`); every pod exposes the same totals |
| `car_rental_http_request_duration_ms_*` | **cluster** | Histogram aggregated from `metrics:duration` + `metrics:duration:buckets` |
| `car_rental_http_p95_ms`, `car_rental_http_error_rate` | **cluster** | Derived gauges for simple alerting |
| `car_rental_instance_info{instance}` | per pod | Always `1`; `instance` = `INSTANCE_ID` / `HOSTNAME` / generated id |
| `car_rental_instance_uptime_seconds{instance}` | per pod | Local uptime |
| `car_rental_instance_http_requests_total{instance,...}` | per pod | Local counters (no Redis needed) |
| `car_rental_instance_http_error_rate{instance}` | per pod | Local 5xx ratio |
| `car_rental_cluster_instances` | cluster | Number of pods with a heartbeat in the last 10s window |
| `car_rental_cluster_instance_last_seen_seconds{instance}` | cluster | Heartbeat timestamp per pod |
| `car_rental_process_*`, `car_rental_nodejs_heap_used_bytes` | per pod | Runtime gauges |

Redis keys used for aggregation: `metrics:http`, `metrics:duration`,
`metrics:duration:buckets`, `metrics:instances`. With Redis absent the same
endpoint falls back to local-only values; nothing throws and nothing retries.

### Prometheus scrape

```yaml
scrape_configs:
  - job_name: car-rental-api
    metrics_path: /api/v1/health/metrics
    scheme: https
    http_headers:
      X-Metrics-Token:
        values: ["${METRICS_TOKEN}"]
    static_configs:
      - targets: ["api-1.internal:4000", "api-2.internal:4000", "api-3.internal:4000"]
```

### Dashboard queries

```promql
# cluster RPS
sum(rate(car_rental_http_requests_total[5m]))
# cluster 5xx rate
sum(rate(car_rental_http_requests_total{status=~"5.."}[5m]))
  / clamp_min(sum(rate(car_rental_http_requests_total[5m])), 1e-9)
# cluster p95 (histogram) and pre-computed gauge
histogram_quantile(0.95, sum(rate(car_rental_http_request_duration_ms_bucket[5m])) by (le))
car_rental_http_p95_ms
# per-pod RPS
sum by (instance) (rate(car_rental_instance_http_requests_total[5m]))
# pod count / stale pod
car_rental_cluster_instances
time() - car_rental_cluster_instance_last_seen_seconds > 30
# memory per pod
car_rental_nodejs_heap_used_bytes / 1024 / 1024
```

Recommended alerts: p95 > 1500ms for 10m; 5xx rate > 1% for 5m;
`car_rental_cluster_instances < expected replicas`; pod heartbeat age > 30s;
heap > 80% of limit.

## 2. Distributed cache invalidation

- Channels: `tenant-cache-invalidate` (payload = companyId or `*`) and
  `role-cache-invalidate`. Publishers are registered by `RedisService`; the
  TtlCache local copies (tenant 5s, entitlements 30s, role 5s) are always
  cleared locally first, then the publish is best-effort.
- With Redis available every replica clears within one message. With Redis
  down, each replica still expires on its TTL; correctness is preserved, only
  cross-pod immediacy is lost.
- Redis client hardening: `retryStrategy: () => null`, `reconnectOnError:
  () => false`, `enableOfflineQueue: false`, `maxRetriesPerRequest: 2`. A
  missing Redis therefore never spins in a retry loop; the app continues in
  cache/queue-disabled mode and reconnects on the next process start.
  `REQUIRE_REDIS=true` (or production default) makes readiness fail instead of
  silently degrading.
- Unit coverage: `src/redis/redis.service.spec.ts` (unreachable Redis resolves,
  `getClient()` null, ping disabled; TLS/credential/db parsing) and the S6
  entitlement invalidation tests.

## 3. Local load evidence (14 Dec 2026)

All runs target the local API + local MongoDB; one Node process.

| Harness | Load | Result |
|---|---|---|
| `scripts/load-smoke.js` (10× read mix) | 80 concurrent, 60s | **1,673 requests · 27.88 rps · p50 2,801ms · p95 4,618ms · p99 6,645ms · 0 errors** — p95 above the 1500ms target; single-pod event-loop saturation |
| `scripts/capacity-test.js` | 10 concurrent, 60s, 10% writes | **2,147 requests · 35.78 rps · read p95 556ms · write p95 401ms · 0 errors · reads 1,765 / writes 382 · passed** |
| `scripts/counter-scale-test.js` | 100,000 increments at seq 1,000,000, concurrency 50 | **100,000 unique contiguous IDs · BK-1000001 → BK-1100000 · p50 10.78ms · p95 14.31ms · p99 18.87ms · 0 errors · passed** |
| `scripts/verify-slot-booking.js` | 2 real writers, same slot | **201 + 400 · exactly one booking · slot row created, released on cancel, assignment path created/released · passed** |
| `scripts/verify-slot-lock.js` | two Mongo connections | lease + bounded wait conflict · passed |

Snapshot after the runs: `/health/slo` reported **4,031 requests, 0 errors,
p95 250ms, 1 instance**, `slo.latencyOk=true`, `slo.errorRateOk=true`.

### Finding

The local 10× mix saturates a single Node process (p95 ≈ 4.6s) even though error
rate is 0. The capacity mix and all write paths stay sub-second. Horizontal
replicas + the Redis cache/metrics path are required for the 10× gate; this is a
capacity constraint, not an error-path failure.

## 4. Staging gates still open

```bash
# 10x read mix against multi-replica staging (k6)
BASE_URL=https://staging.example.com/api/v1 VUS=80 DURATION=10m \
  k6 run scripts/k6-10x.js

# 24h soak
BASE_URL=https://staging.example.com/api/v1 VUS=20 DURATION=24h \
  k6 run scripts/k6-soak.js

# 100 same-slot writers (BOOKING_BODY = a valid seeded create payload)
BASE_URL=https://staging.example.com/api/v1 VUS=100 BOOKING_BODY='{...}' \
  k6 run scripts/k6-same-slot.js
```

Record p95/p99/error rate + `car_rental_cluster_instances` per stage. The local
report is stored in `backups/phase8-load-report-*.json`; regenerate with
`npm run phase8:report`.

## 5. Remaining external/human items

- Multi-replica staging cluster with Redis (required for cross-pod metrics and
  cache invalidation evidence).
- 24h soak and 10× k6 runs with recorded p95/p99/error budget.
- Dashboard/alert deployment (Grafana/Prometheus or cloud equivalent).
- On-call rota and incident process (M10).
