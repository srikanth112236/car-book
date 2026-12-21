# Local Rides Load, Soak, Chaos and Backup/Restore Drill (Phase 8.5)

Date: 21 Dec 2026
Status: **Phase 8.5 local harnesses + fault-injection tests complete** (backend tooling/tests only; no HTTP route, DTO, schema, manifest, OpenAPI or frontend change). Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**. The **24-hour at-target-peak staging soak**, deployed multi-pod network load and real production snapshot restore remain **OPEN** external gates.

## Scope and honesty

P8.5 adds the executable local load/soak/chaos/drill toolkit and deterministic verification rules:

- **Parallel dispatch/accept race at 100x**: real `RideAcceptService` + real Mongoose schemas/indexes against a scratch MongoDB run with **100 competing acceptors per ride** and concurrency 100 (default 20 rides = 2,000 competing accepts).
- **Soak**: bounded repeating race batches for a configurable duration with per-cycle invariant checks and scratch cleanup (`--soak-seconds=86400` wires a full 24h staging run; the local evidence below is an accelerated 15s local run only and reports `full24hSoakTargetMet: false`).
- **Redis / MongoDB / worker / provider fault injection**: Jest fault-injection suite against production services/toggles, plus recovery assertions.
- **Backup/restore rehearsal and RTO/RPO check**: isolated scratch source + scratch restore DB using `mongodump`/`mongorestore`, full rides manifest indexes, seeded docs and parity verification computed against RTO/RPO targets.
- **Pure hardening rules** shared by scripts and tests.

No production database is touched by the load/soak harness or backup drill: both create uniquely named scratch databases and drop them (load harness also drops unless `--keep-db=true`). Nothing here claims a real 24h staging soak, real DNS/network cluster failover, live provider outage or offsite Atlas/PITR recovery has passed.

## Pure rules (`src/rides/hardening/rides-hardening.rules.ts`)

- `resolveRideHardeningPolicy(env)` clamps load/soak/RTO/RPO policy env values.
- `summarizeRideLatencies(values)` / `percentile(values, pct)` produce count/p50/p95/p99/max.
- `evaluateRideRaceInvariants({ rides, offers, assignments, availabilities }, options)` verifies:
  - at most one active assignment per ride / rider / vehicle (real partial unique indexes are also active in the load harness),
  - at most one accepted offer per ride,
  - active assignment -> accepted offer linkage (ride/rider match) and accepted offer -> active assignment completeness,
  - active assignment -> ride `driver_assigned` status and reverse assigned-ride linkage when enabled,
  - availability status `BUSY` and `activeAssignmentId` linkage only for active assignments, with no stale BUSY rows.
- `evaluateRideSoakResult({ elapsedSec, targetSec, cycles, invariantFailures, errors, latenciesMs, latencyLimitMs, requireFullTarget })` separates local accelerated pass/fail from `fullTargetMet`; local harness passes `requireFullTarget: false` and exposes `full24hSoakTargetMet` explicitly.
- `evaluateRideBackupRestoreDrill(...)` computes `rtoSec`, `backupAgeSec`, `dataLossSec`, `rpoSec = max(backupAgeSec, dataLossSec)`, verifies collection/document/index counts, missing collections/indexes, key documents and latest restored write timestamp vs source, then checks targets.

### Environment defaults

| Variable | Default | Clamp |
| --- | --- | --- |
| `RIDES_LOAD_RACE_MULTIPLIER` | `100` | 10..500 competing offers/acceptors per ride |
| `RIDES_LOAD_P95_MS` | `5000` | 50..120,000ms latency ceiling |
| `RIDES_RTO_TARGET_SEC` | `3600` | 60..86,400s |
| `RIDES_RPO_TARGET_SEC` | `300` | 30..7,200s |
| `RIDES_SOAK_TARGET_SEC` | `86400` (24h) | 60..604,800s |
| `RIDES_SOAK_BATCH` | `10` | 1..100 rides per cycle |
| `RIDES_SOAK_INTERVAL_MS` | `1000` | 0..60,000ms |

`car-rental-backend/.env.example` and `package.json` are concurrently modified by other delivery/frontend work in this workspace and were intentionally not edited for P8.5; use the script CLI flags/env documented below or add keys in deployment config.

## Real-Mongo load/soak harness

Script: `car-rental-backend/scripts/rides-load-soak.js` (uses `ts-node/register`; run directly with `node`, `npm run build` not required for the script, though normal build/tests still apply).

It connects to a throwaway Mongo database (`wheelhouse_rides_load_<timestamp>_<rand>` on `127.0.0.1:27017` by default), applies the real Mongoose indexes (`rides`, `ride_offers`, `ride_assignments` partial unique active indexes, `rideravailability`), seeds synthetic rides/offers/online availabilities, then drives production `RideAcceptService` with `RideRiderLockService` through a concurrency pool.

Commands:
```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
# local default (20 rides x 100 offers = 2,000 competing accepts at concurrency 100, 15s accelerated soak)
node scripts/rides-load-soak.js
# explicit 100x race + local quick soak
node scripts/rides-load-soak.js --rides=20 --offers-per-ride=100 --concurrency=100 --soak-seconds=15 --soak-batch=5 --soak-offers-per-ride=10 --soak-interval-ms=200
# full 24h staging soak command (must be run against a staging scratch Mongo/isolated cluster, not claimed locally)
node scripts/rides-load-soak.js --soak-seconds=86400 --soak-batch=25 --soak-offers-per-ride=20 --soak-interval-ms=1000
# explicit scratch URI (not dropped when supplied)
node scripts/rides-load-soak.js --uri=mongodb://127.0.0.1:27017/wheelhouse_rides_load_scratch
```

CLI options: `--rides`, `--offers-per-ride`, `--concurrency`, `--soak-seconds`, `--soak-batch`, `--soak-offers-per-ride`, `--soak-interval-ms`, `--p95-ms`, `--keep-db`, `--uri`, `--base-uri`, `--evidence-dir`. Env equivalents: `RIDES_LOAD_RIDES`, `RIDES_LOAD_OFFERS_PER_RIDE`, `RIDES_LOAD_CONCURRENCY`, `RIDES_SOAK_SECONDS`, `RIDES_SOAK_BATCH`, `RIDES_SOAK_OFFERS_PER_RIDE`, `RIDES_SOAK_INTERVAL_MS`, `RIDES_LOAD_P95_MS`, `RIDES_LOAD_URI`, `RIDES_LOAD_BASE_URI`.

Exit codes: `0` pass, `1` invariant/threshold failure, `2` MongoDB unavailable. Evidence JSON: `backups/rides-load-soak-<timestamp>.json`.

### Local run evidence (21 Dec 2026)

Command: `node scripts/rides-load-soak.js` (default 20 rides x 100 offers, concurrency 100, 15s accelerated soak).

Evidence: `car-rental-backend/backups/rides-load-soak-2026-12-21T12-50-01-523Z.json` (`passed: true`; scratch DB dropped; total 21.7s including setup/index/soak).

| Phase | Result |
| --- | --- |
| Race: 20 rides x 100 competing offers | **2,000 attempts; 20 winners; 1,980 clean `RIDE_OFFER_ALREADY_TAKEN` conflicts; 0 unexpected errors** |
| Race latency | p95 **446.72ms** (limit 5000ms) |
| Race invariants | **OK** — 20 accepted offers, 20 active assignments, 20 BUSY availabilities, 0 duplicate active ride/rider/vehicle, 0 stale busy/availability/offer-link/status failures; all 20 rides `driver_assigned` |
| Soak (15s accelerated, batch 5 rides x 10 offers, 200ms interval) | **72 cycles / 360 jobs / 3,600 attempts; 0 invariant failures; 0 errors; p95 149.84ms; heap peak 354.83MB** |
| 24h at target peak | **NOT executed locally** — `full24hSoakTargetMet: false`, `stagingRequired: true`; command above is wired for the external staging soak |

Local run is a single-process, single-host Mongo scratch run. It does not replace a deployed 24h multi-replica soak with network traffic, Redis cluster/Mongo replica failover and provider sandboxes (P8.5 staging/open gate).

## Fault injection and recovery tests

Spec: `src/rides/hardening/rides-fault-injection.spec.ts` (**5 tests**). Exercises real services with toggled/injected failures:

1. **Redis outage/restart (presence)**: `RidesPresenceService` fails closed to null/false during Redis errors (read/write/sync/remove) without wiping prior good state, then resumes writes/reads after recovery.
2. **Redis outage/restart (backbone relay + worker)**: `RidesBackboneService.relayRideOutbox` returns error/no publish during outage then publishes after restart; `RidesBackboneWorkerService.drainPartition` contains Redis errors (no throw/partial ack), leaves the stream entry intact, then consumes/acks it once Redis recovers with empty DLQ.
3. **MongoDB transient failure during accept**: one-shot `MongoNetworkError` on the ride transition update rejects the accept, standalone compensation deletes the assignment and restores offer `sent`/availability `ONLINE`/ride `searching_driver` with no active claim; retry succeeds once, creating exactly one active assignment. Also covers **Mongo unique-index duplicate** (`E11000` on active ride assignment) mapping to clean `409 RIDE_OFFER_ALREADY_TAKEN` (`ACTIVE_RIDE_ASSIGNMENT_EXISTS`) with zero partial state.
4. **Worker/provider recovery**: the worker outage path above plus dispatch/provider failure recovery. Provider path (below) verifies timeout fail-closed then success on next call.
5. **Provider timeout/recovery**: `RidesPaymentProviderService` with injected fetch `ETIMEDOUT` maps to `503 RIDE_PAYMENT_PROVIDER_UNAVAILABLE` (no state change), then a recovered Razorpay test-mode response returns a normal created order; production missing provider config fails closed with `PAYMENT_PROVIDER_NOT_CONFIGURED`.

Redis/Mongo/worker/provider faults are simulated locally via toggles/injected errors; live Redis Cluster/Atlas/provider fault injection in staging remains OPEN.

## Backup/restore rehearsal and RTO/RPO check

Script: `car-rental-backend/scripts/rides-backup-restore-drill.js` (uses `ts-node/register`, local `mongodump`/`mongorestore` via `scripts/lib/mongo-tools.js`).

Flow:
1. Creates an isolated synthetic source DB (`wheelhouse_rides_bk_src_<suffix>`) with **all 24 rides collections and 98 indexes** from `rides-index-manifest.ts`; seeds 500 rides, 1,500 offers and 250 inactive assignments (2,250 docs) with the same latest write timestamp.
2. Runs `mongodump --gzip --archive=<file>` from the source scratch DB.
3. Simulates an incident immediately after the backup; runs `mongorestore --gzip --archive=<file> --nsFrom=<source>.* --nsTo=<restore>.* --drop` into a separate scratch restore DB.
4. Verifies collection count, document count, index names/counts, a seeded ride sample, latest restored write timestamp and computes RTO/RPO against targets.
5. Drops both scratch DBs and removes the archive unless `--keep=true`.

Commands:
```powershell
node scripts/rides-backup-restore-drill.js --rides=500 --offers=1500 --assignments=250
node scripts/rides-backup-restore-drill.js --uri=mongodb://127.0.0.1:27017/app --keep=true
```
Options: `--rides`, `--offers`, `--assignments`, `--uri`, `--keep`, `--evidence-dir`. Env: `MONGODB_URI` (host/base reused only; the app DB is not dumped/restored), `RIDES_DRILL_URI`, `RIDES_RTO_TARGET_SEC`, `RIDES_RPO_TARGET_SEC`, `BACKUP_DIR`, `KEEP_DRILL`.
Exit codes: `0` pass, `1` verification/RTO/RPO failure, `2` MongoDB unavailable. Evidence: `backups/rides-backup-restore-drill-<timestamp>.json`.

### Local drill evidence (21 Dec 2026)

Command: `node scripts/rides-backup-restore-drill.js --rides=500 --offers=1500 --assignments=250`

Evidence: `car-rental-backend/backups/rides-backup-restore-drill-2026-12-21T12-48-11-334Z.json` (`ok: true`; both scratch DBs dropped and archive removed).

| Metric | Result |
| --- | --- |
| Restored manifest | **24 collections / 98 indexes** (source = restored) |
| Restored documents | **2,250** (500 rides + 1,500 offers + 250 assignments) |
| Archive | gzip archive 30,324 bytes, dumped and restored to isolated namespace |
| Collection/document/index parity | all match; 0 missing collections; 0 missing indexes |
| Key document + latest write parity | matched sample ride and latest restored write = source (`dataLossSec = 0`) |
| Backup age at incident | 0s (backup completed immediately before the synthetic incident in this local drill) |
| **RTO** | **1.4s** (restore + verification) vs target **3,600s** — PASS |
| **RPO** | **0s** vs target **300s** — PASS |

This validates the manifest/archive/restore mechanics and RTO/RPO evaluator locally. Real provider backup retention/PITR cadence, production-scale restore duration, offsite/region failover and restore-to-staging app smoke remain operational gates and are not claimed by this synthetic quick drill.

## Verification

- New `rides-hardening.rules.spec.ts` (**5 tests**): env clamps, latency percentiles, pass/fail race invariants, accelerated vs full soak evaluation, backup/restore count/index/key-doc/RTO/RPO checks.
- New `rides-fault-injection.spec.ts` (**5 tests**): Redis presence outage/recovery, backbone relay + worker outage/recovery, Mongo transient compensation + retry, Mongo duplicate-key clean conflict, provider timeout/recovery/prod fail-closed.
- `node scripts/rides-load-soak.js` default local run: **passed** (numbers above; evidence JSON written).
- `node scripts/rides-backup-restore-drill.js --rides=500 --offers=1500 --assignments=250`: **PASS** (24 collections / 2,250 docs / 98 indexes, RTO 1.4s, RPO 0s).
- `npx jest --runInBand "src/rides"`: **111 suites / 641 tests passed**; `npx tsc --noEmit` clean; ESLint changed files **0 errors**; `node --check` on new scripts passed; `npm run build` green.
- Contract/manifest unchanged: **84 routes / 73 paths / 104 schemas / 33 global error codes**; **24 collections / 98 indexes / 122 migration ops**.

## OPEN / not claimed

- **24h soak at target peak** on deployed multi-replica staging with real network traffic/Redis Cluster/Mongo replica set and provider sandbox is NOT run locally; `--soak-seconds=86400` command is wired and the local 15s run explicitly reports `full24hSoakTargetMet: false`.
- Real multi-host fault injection (kill Redis/Mongo primary/worker pod/provider HTTP) and network-level chaos/failover are staging/ops work; local tests inject toggles/errors in-process.
- Real staging/Atlas/provider snapshot backup, PITR/offsite restore, full app smoke after restore, and measured production backup cadence/recovery across regions remain OPEN external operations gates.
- Live Razorpay/Route/webhook/provider staging E2E and external finance/CA/GST/TDS/escrow/legal/insurance/DPDP sign-offs remain OPEN.
