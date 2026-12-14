# Week 5 — Production Readiness

This is the go/no-go runbook for the scheduler, load, chaos and tenant-isolation gates.

## 1. Scheduler parity

All recurring jobs live in one registry:

`car-rental-backend/src/common/scheduler/maintenance-jobs.ts`

Both the in-process scheduler and BullMQ read that registry. Startup now:

1. registers every registry job as a BullMQ repeatable scheduler
2. reads back the registered schedulers
3. compares them to the registry
4. reports `parity` on `GET /health/queue` and `GET /health/ready`
5. runs an in-process fallback for any missing job, or fails boot when strict

Environment:

| Variable | Default | Meaning |
|---|---|---|
| `BULLMQ_ENABLED` | `true` in production | Request BullMQ |
| `REQUIRE_REDIS` | `true` in production | Redis is required for readiness |
| `BULLMQ_REQUIRED` | `false` | Queue/worker required for readiness |
| `SCHEDULER_PARITY_STRICT` | `true` in production | Fail boot on a parity mismatch |

Pass criteria:

```bash
curl -s $API/health/queue -H "x-metrics-token: $METRICS_TOKEN" | jq '.parity'
# expected: { expected: [...], registered: [...], missing: [] }

curl -s $API/health/ready | jq '.checks.schedulerParity'
# expected: { ok: true, required: true, detail: "16/16 jobs registered" }
```

## 2. 100 concurrent bookings

Script: `infra/load/k6-concurrent-bookings.js`

```bash
k6 run infra/load/k6-concurrent-bookings.js \
  -e BASE_URL=https://staging.example.com/api/v1 \
  -e LOAD_EMAIL=admin@staging.example.com \
  -e LOAD_PASSWORD='...' \
  -e VUS=100
```

What it does:

- logs in once
- discovers a branch, package and available vehicle
- each VU creates a booking on a different future day, then cancels it
- asserts create + cancel both succeed and no server errors occur

Pass criteria:

- `checks` rate > 98%
- `http_req_failed` < 1%
- p95 < 2.5 s
- no stuck assets after the run: run the asset reconciler or check
  `/availability/dashboard` and `vehicles?status=Available`

If your template requires fields the auto-payload does not supply, pass an exact body:

```bash
-e BOOKING_BODY='{"bookingType":"self-drive","trip":{"pickup":"A","drop":"B"},"withDriver":false,"estimatedHours":4}'
```

## 3. 1,000 realtime sockets

Script: `infra/load/socket-load.mjs`
Frontend script: `npm run load:sockets`

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-frontend
SOCKET_URL=https://staging.example.com \
ACCESS_TOKEN=... \
SOCKET_COUNT=1000 \
SOCKET_CONCURRENCY=100 \
npm run load:sockets
```

Pass criteria:

- connect rate >= 99%
- p95 connect time <= 5 s
- at least 99% of sockets still open during the 3 s hold
- server memory and Redis adapter stable
- evidence written to `backups/socket-load-*.json`

If Redis is enabled, confirm the Socket.IO Redis adapter log:
`Socket.IO Redis adapter enabled`.

## 4. Chaos drills

### 4.1 Redis down

```bash
docker compose stop redis
```

Expected:

- API process stays up
- `/health` returns 200
- `/health/ready` may return 503 when `REQUIRE_REDIS=true`
- `GET /health/queue` reports `enabled:false`, `parity.missing` = all jobs
- the in-process scheduler runs the full registry (or the missing subset)
- booking reads/writes continue; realtime falls back to single-instance

Verify:

```bash
CHAOS_EXPECT_QUEUE_DISABLED=true npm run chaos:drill
```

Then restore:

```bash
docker compose start redis
```

Expected after restore: BullMQ reconnects, worker active, parity complete.

### 4.2 Worker down

Stop the worker process/container while the API stays up.

Expected:

- `/health/queue` reports `workerRunning:false`
- if `BULLMQ_REQUIRED=true`, readiness fails
- queued notifications/webhooks remain in Redis and drain when the worker returns
- no duplicate side effects on replay

Verify:

```bash
CHAOS_EXPECT_WORKER_DOWN=true npm run chaos:drill
```

### 4.3 Duplicate retries

`npm run chaos:drill` also:

1. finds a booking with an outstanding balance
2. posts the same ₹1 payment twice with the same `idempotencyKey`
3. asserts both responses reference the same payment id

Expected: one ledger row, same payment id, balance reduced once.

For notifications, the queue uses deterministic job ids (`notification-<id>`);
retries replace rather than duplicate. Outbox events use `eventId` upserts.

## 5. Cross-tenant penetration test

```bash
PEN_BASE_URL=https://staging.example.com/api/v1 \
PEN_A_EMAIL=admin-a@example.com PEN_A_PASSWORD='...' \
PEN_B_EMAIL=admin-b@example.com PEN_B_PASSWORD='...' \
npm run pen:cross-tenant
```

It lists bookings, customers, vehicles, drivers, leads and invoices as tenant A,
then tries to read the first id as tenant B, plus one cross-tenant vehicle PATCH.

Pass criteria:

- every cross-tenant read returns 403 or 404
- the cross-tenant PATCH returns 403 or 404
- `leaks: 0`
- evidence written to `backups/pen-cross-tenant-*.json`

Any 200 is a release blocker.

## 6. Evidence checklist

- [ ] `backups/chaos-*.json` passed (Redis down)
- [ ] `backups/chaos-*.json` passed (worker down)
- [ ] duplicate payment retry returned one id
- [ ] `backups/socket-load-*.json` passed at 1,000 sockets
- [ ] k6 concurrent bookings passed at 100 VUs
- [ ] `backups/pen-cross-tenant-*.json` has `leaks: 0`
- [ ] `/health/queue` shows full scheduler parity
- [ ] `/health/ready` is green with production env
- [ ] asset reconciler has no stuck terminal bookings after the load run

## 7. Rollback

- Disable BullMQ fallback only if the in-process scheduler is acceptable:
  set `BULLMQ_ENABLED=false`.
- Pause non-critical jobs by removing them from the registry only with a
  deployment PR; never edit Redis schedulers directly.
- If parity is strict and a deploy would fail, set
  `SCHEDULER_PARITY_STRICT=false` as a temporary break-glass setting, then
  deploy the missing job and restore strict mode.
