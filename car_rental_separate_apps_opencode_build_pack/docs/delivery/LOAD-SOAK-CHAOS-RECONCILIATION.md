# Delivery Load / Soak / Chaos + Reconciliation Jobs (Chunk 7.6)

Date: 20 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 14 (Load/chaos/reconciliation), Track 7.6

Exit checks:
- Synthetic load/soak scripts + local load/soak report
- Chaos tests recover: WebSocket kill/reconnect with node restart, Redis outage/restart (rider lock + Pub/Sub fallback), routing/payout/UPI provider timeout/fail-closed recovery, booking-lock crash/contention recovery
- Outbox replay + ledger/COD/payout reconciliation jobs; reconciliation mismatch = 0 on fixtures

---

## 1. Synthetic load/soak harness

Script: `car-rental-backend/scripts/delivery-load-soak.js`
npm scripts: `load:delivery`, `soak:delivery:30m`

Runs production `DispatchAcceptService`, `DeliveryJobStateMachineService`, `RiderLockService` and real Mongoose schemas/indexes against an isolated MongoDB scratch database (dropped at the end unless `--keep-db=true` or an explicit `--uri` is supplied). Evidence JSON is written to `backups/delivery-load-soak-<timestamp>.json`.

Scenarios:
1. **Synthetic zone load** — `--jobs=N` (default 500; supported 1-5000) jobs × `--offers-per-job=3` riders, bounded `--concurrency=100`. Asserts exactly one winner per job, all losers clean `409 OFFER_ALREADY_TAKEN`, one active assignment per job/rider, zero double-assignment/orphan invariants (`evaluateRaceInvariants`), and reports setup/duration/throughput/p50/p95/p99/max.
2. **Soak** — `--soak-seconds` (default 15s local quick; `soak:delivery:30m` sets 1800s) continuously runs dispatch batches (`--soak-batch=25`, `--soak-interval-ms=1000` in the 30m script), verifies invariants and removes each batch from the scratch DB so the database stays bounded; reports cycles/jobs/offers/throughput/latency/memory peak/invariant failures.
3. **Reconciliation fixtures** — `--fixture-batches=100` payout batches recomputed via `reconcilePayoutBatchData` (append-only payout entries vs batch items/rider balances) and COD collections/remittances recomputed via `buildCodVarianceReport` + `summarizeCodVarianceReport`; asserts total mismatch count = 0.
4. **Outbox replay** — real `OutboxService` + `DeliveryReconciliationService.runOutboxReplay` against real `outboxevents`/`tenant-webhooks` documents: 10 dead events older than the 30m cooldown replay and publish through a stubbed successful webhook while 2 fresh dead events remain dead for the next cooldown; verifies `replayed=10`, `published=10`, `dead=2`.

Commands:
```powershell
cd car-rental-backend
npm run load:delivery
node scripts/delivery-load-soak.js --jobs=500 --concurrency=100 --soak-seconds=15 --soak-batch=10 --soak-interval-ms=200 --fixture-batches=100
node scripts/delivery-load-soak.js --jobs=5000 --concurrency=200 --soak-seconds=1800 --soak-batch=25 --soak-interval-ms=1000 --fixture-batches=100
```
`--p95-ms` sets the pass/fail latency ceiling per phase (default 5000ms). Exit codes: `0` pass, `1` invariant/threshold failure, `2` MongoDB unavailable.

### Local report (20 Dec 2026)

Command: `node scripts/delivery-load-soak.js --jobs=500 --concurrency=100 --soak-seconds=15 --soak-batch=10 --soak-interval-ms=200 --fixture-batches=100`
Evidence: `car-rental-backend/backups/delivery-load-soak-2026-12-20T03-00-25-240Z.json` (result `OK`, database `wheelhouse_delivery_load_...`, dropped afterwards).

| Phase | Result |
|---|---|
| Load (500 jobs × 3 offers = 1500 offers) | 500 winners, 1000 `OFFER_ALREADY_TAKEN`, 0 unexpected; 168.12 offers/s; p50 532ms, p95 974ms, p99 1132ms; 500 active assignments, 500 events; zero double-assignment/orphan invariants |
| Soak (15s accelerated local run) | 41 cycles / 410 jobs / 1230 offers; 410 winners, 820 `OFFER_ALREADY_TAKEN`; 0 invariant failures/errors; p50 98ms, p95 152ms, p99 237ms; heap 203→314→148MB |
| Payout fixtures | 100 batches, 100 matched, 0 mismatches |
| COD fixtures | 200 collections, 5 remittances, 0 collection/remittance mismatches, collected/remitted INR 35147 |
| Outbox replay | 10/10 cooldown-eligible dead events replayed + published; 2 fresh dead left in cooldown |
| Reconciliation mismatch count | **0** |

Honest scope: this is a local single-process Mongo run at the lower end of the 500-5,000 job range with an accelerated 15s soak. The full 5,000-job / 30-minute soak command is wired and documented above; the 30m soak + multi-replica staging evidence remains a staging/ops task (tracked with the other staging-pending load evidence), not claimed from this local run.

---

## 2. Chaos recovery tests

Spec: `car-rental-backend/src/delivery/chaos/delivery-chaos.spec.ts` (5 tests)
npm script: `test:delivery:chaos`

- **WebSocket kill mid-job + node restart** — two real `DeliveryRealtimeGateway` instances share `DeliveryRealtimeSequenceService`/`DeliveryRealtimeBufferService` (simulating Redis persistence). A tracking socket joins `job:job_chaos`, receives seq 1, disconnects and its node is destroyed. Seq 2 is published through the surviving node (buffered); the socket reconnects on the surviving node with `lastSeq: 1` and replays only seq 2; a third restarted node publishes seq 3 and the socket receives it exactly once. Old presence is gone, new presence registered.
- **Redis restart** — `RiderLockService.acquire` falls back to the in-process lock when Redis `SET` fails, then returns to Redis mode after Redis recovers; `DeliveryRealtimePubSubService.publish` falls back to local handler delivery during a publish failure (delivered once), then resumes the normal Redis path without a duplicate local emit. No throws escape fallback paths.
- **Provider timeout + recovery** — `DeliveryDistanceService.route(..., { allowApproximate:false })` fails closed `503 ROUTING_PROVIDER_UNAVAILABLE` on provider timeout, then returns the exact road distance once the provider responds; `DeliveryMapService.routePolyline` returns labelled approximate geometry during a timeout and exact provider geometry after recovery.
- **Production provider fail-closed** — production UPI QR resolves `UnavailableUpiQrAdapter` (`503 UPI_QR_UNAVAILABLE`), production payout resolves `UnavailableRiderPayoutAdapter` (`503 PAYOUT_PROVIDER_UNAVAILABLE`); dev UPI/payout adapters remain deterministic, labelled dev/no-op fixtures outside production.
- **Mongo lock contention / crash recovery** — `DeliveryBookingLockService` waits for/steals an expired lease left by a crashed owner, runs the callback with a new token, releases the lock, and leaves the old owner's token invalid.

Duplicate accept/cancel races remain covered by the real-Mongo Chunk 3.6 harness (`scripts/verify-dispatch-concurrency.js`: `duplicate_retry_storm`, `job_cancel_vs_accept_race`, `lease_revoke_vs_transition_race`, `mixed_batch_load`) executed by `dispatch-race.spec.ts`; the load harness re-verifies duplicate offers and invariants at larger batch sizes.

---

## 3. Scheduled reconciliation jobs

Service/module: `car-rental-backend/src/delivery/reconciliation/`
- `reconciliation.rules.ts` — pure clamped policy/summarizers (`resolveOutboxReplayPolicy`, `outboxReplayCutoff`, `summarizePayoutReconciliations`, `summarizeCodVarianceReport`)
- `delivery-reconciliation.service.ts` — `runOutboxReplay`, `runPayoutReconciliation`, `runCodReconciliation`
- `delivery-reconciliation.module.ts` — `@Global()` module registered in `AppModule`

Registry/service wiring:
- `MAINTENANCE_JOBS` adds:
  - `delivery-outbox-replay` (every 15 min): finds tenants with dead outbox rows whose `deadLetteredAt <= now - cooldown`, replays up to `DELIVERY_OUTBOX_REPLAY_LIMIT` per tenant (guarded `status:'dead'` update resets attempts/availableAt), audits per tenant `delivery.outbox.replay_job`; the existing `outbox` job delivers pending events.
  - `delivery-payout-reconcile` (every 60 min): loops tenants from `tenants.companyId`, paginates `RiderPayoutService.reconcileAll` (limit 100, max 100 pages), aggregates batches/mismatch batches/mismatch lines, warns + audits mismatching tenants (`delivery.payout.reconcile_mismatch`), emits `delivery_reconciliation_*` metrics.
  - `delivery-cod-reconcile` (every 60 min): when `DELIVERY_COD_ENABLED` is false (D7 default) returns an explicit skipped result with no error/query; when enabled loops tenants calling `DeliveryCodService.getVarianceReport`, sums collection/remittance mismatches/amounts, warns + audits mismatching tenants (`delivery.cod.reconcile_mismatch`).
- Both `SchedulerService.runJob` and durable `QueueService.process` handle the three job names so in-process and BullMQ paths run the same implementation (parity check auto-includes them because the registry is the single source of truth). One tenant failure is isolated and does not stop remaining tenants.
- Outbox additions in `OutboxService`: `deadCompanyIds(cutoff)` and `replayDeadBefore(companyId, cutoff, limit)` (capped 200, guarded update, metric `delivery_outbox_events_total{event='replayed'}`).
- No new collections, fields or indexes: manifest stays **39 collections / 114 indexes / 153 ops** (rollback OK). No new API routes: OpenAPI stays **123 routes / 107 paths / 149 schemas**.

Environment additions (`.env.example`):
- `DELIVERY_OUTBOX_REPLAY_COOLDOWN_MINUTES=30` (clamp 5-1440)
- `DELIVERY_OUTBOX_REPLAY_LIMIT=25` (clamp 1-100)

Load harness env equivalents: `DELIVERY_LOAD_JOBS`, `DELIVERY_LOAD_CONCURRENCY`, `DELIVERY_LOAD_OFFERS_PER_JOB`, `DELIVERY_SOAK_SECONDS`, `DELIVERY_SOAK_BATCH`, `DELIVERY_SOAK_INTERVAL_MS`, `DELIVERY_LOAD_P95_MS`, `DELIVERY_FIXTURE_BATCHES`, `DELIVERY_LOAD_URI`.

Runbook notes:
- Dead outbox events replay only after cooldown; if the receiver is still broken they exhaust attempts again and return to dead (no infinite hot loop).
- Payout/COD mismatches must be corrected via compensating entries/remittance workflow with audit; jobs never edit or delete ledger rows.
- Reconciliation mismatch counters are emitted as `delivery_reconciliation_runs_total{job,result}` and `delivery_reconciliation_mismatches_total{domain}`; critical mismatches remain visible in scheduler logs/audits and Chunk 7.5 observability.

---

## 4. Verification

- `npx jest --runInBand src/delivery/chaos/delivery-chaos.spec.ts src/delivery/reconciliation/delivery-reconciliation.spec.ts src/common/outbox/outbox.service.spec.ts src/common/scheduler/maintenance-jobs.spec.ts`: **4 suites / 23 tests passed**.
- Full `npx jest --runInBand delivery`: **53 suites / 534 tests passed** (was 51 / 520).
- `npm run build` / `npx tsc --noEmit`: exit 0; `npx eslint --quiet` on new/changed files: exit 0.
- `npm run openapi:delivery:check`: exit 0 — **123 routes / 107 paths / 149 schemas**, lint 84 required routes OK, frontend types regenerated (no contract change).
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **39 collections / 114 indexes / 153 ops**, rollback OK.
- `node scripts/delivery-load-soak.js --jobs=500 --concurrency=100 --soak-seconds=15 --soak-batch=10 --soak-interval-ms=200 --fixture-batches=100`: **OK** — report summarized in §1 above.
- `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**.
- Frontend unchanged for this chunk (no new UI/API surface); existing Playwright specs and Vitest baseline remain unaffected.
