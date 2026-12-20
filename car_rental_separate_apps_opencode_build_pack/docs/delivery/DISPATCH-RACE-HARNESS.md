# Dispatch Concurrency Test Harness (Chunk 3.6)

Date: 19 Dec 2026
Status: **Track 3 / Chunk 3.6 complete - automated race scenarios + load script + deterministic fixtures on real MongoDB, CI gate under 2 minutes, zero double-assignment invariant asserted**

Sources of truth:
- Race/load script: `car-rental-backend/scripts/verify-dispatch-concurrency.js`
- Deterministic fixtures + invariant checker: `car-rental-backend/src/delivery/dispatch/dispatch-race-fixtures.ts`
- Jest CI spec: `car-rental-backend/src/delivery/dispatch/dispatch-race.spec.ts`
- Services under test: `DispatchAcceptService` (`dispatch-accept.service.ts`), `RiderLockService`, `DeliveryJobStateMachineService` + real Mongoose schemas/indexes (`deliveryjobs`, `deliveryoffers`, `deliveryassignments`, `rideravailability`, `deliveryevents`)
- NPM script: `npm run verify:dispatch-race` (`car-rental-backend/package.json`)
- CI: `.github/workflows/ci.yml` backend job now provides a `mongo:7` service on 27017 and runs `npm run verify:dispatch-race` after unit tests.

---

## 1. Harness design

- Each run creates an isolated throwaway MongoDB database
  (`wheelhouse_dispatch_race_<timestamp>_<rand>` unless `--uri=` is passed),
  initializes all real delivery schemas/indexes (`Model.init()`), runs the race
  scenarios through the production services (memory rider lock + fake
  audit/outbox sinks), then drops the database. It never touches the app's
  configured database.
- Real unique partial indexes on `deliveryassignments` (`ux_deliveryassignments_active_job`
  and `ux_deliveryassignments_active_rider`) enforce first-commit-wins at the DB
  layer even on standalone MongoDB (no multi-document transactions).
- Every scenario asserts `evaluateRaceInvariants(...)`:
  - at most 1 active assignment per `jobId` and per `riderId`;
  - every accepted offer has exactly 1 matching active assignment;
  - every active assignment references an accepted offer for the same job/rider;
  - every active assignment references an existing job;
  - global check across all docs accumulated in the scratch DB after all scenarios.
- Script fails closed if any assertion fails or total duration reaches
  `RACE_TIME_BUDGET_MS = 120_000` (2 minutes). It exits `2` only when MongoDB
  is unreachable (`DISPATCH_RACE_NO_DB`); any other failure exits `1`.
- CLI options:
  `--concurrency=100`, `--rounds=8`, `--retry-concurrency=25`, `--jobs=25`,
  `--scenarios=all|name1,name2`, `--uri=mongodb://...`
  (`DISPATCH_RACE_URI` env is also supported).

## 2. Scenarios and verified invariants

| Scenario | Load | Assertions verified |
|---|---|---|
| `single_job_race` | 100 riders each hold an offer for 1 job; all accept concurrently | exactly **1 fulfilled**, **99 rejected 409 `OFFER_ALREADY_TAKEN`**; 1 active assignment; 1 accepted offer; 99 cancelled sibling offers (`cancelReason: 'OFFER_ALREADY_TAKEN'`); 1 BUSY / 99 ONLINE riders; job `rider_assigned`; job assignment + winner lease token match active assignment; duplicate job/rider counts max 1 |
| `same_rider_two_jobs_race` | 8 rounds; same rider concurrently accepts offers for two different jobs | each round exactly 1 fulfilled + 1 rejected 409 `RIDER_ALREADY_ON_ACTIVE_JOB`; 1 active assignment for rider; winning job `rider_assigned`, losing job `searching_rider`; winning offer accepted, losing offer stays `sent`; availability BUSY with winning `activeJobId`/`activeAssignmentId`; 8 active assignments total |
| `duplicate_retry_storm` | 25 concurrent duplicate accepts of one offer by one rider | all 25 fulfilled; 1 original (`replayed:false`) + 24 replays (`replayed:true`); unique assignmentId set size 1; unique leaseToken set size 1; exactly 1 assignment doc; offer/job versions stay 1; 1 job state event |
| `expiry_exact_race` | 5 rounds x 20 attempts at exact `expiresAt` | all 100 attempts rejected 409 `OFFER_EXPIRED`; offer persisted `expired` with `expiredAt == expiresAt`; 0 assignments, 0 accepted offers, job `searching_rider`, rider ONLINE/version 0 |
| `expiry_boundary_duel` | 8 rounds; accept at `expiresAt-1ms` races accept at exact `expiresAt` | either 0 assignments + offer expired + job searching + rider ONLINE, or 1 assignment + 1 accepted offer + job rider_assigned + rider BUSY; never an orphan; replay only possible alongside the winning assignment; no >1 assignment/accepted offer per round |
| `job_cancel_vs_accept_race` | 8 rounds; accept races `transitionJob(searching_rider -> cancelled_by_customer)` | exactly one settles successfully each round: accept-wins -> job rider_assigned + 1 active assignment + 1 accepted offer + rider BUSY; cancel-wins -> job cancelled_by_customer + 0 active assignments + 0 accepted offers + offer reverted/still sent + rider ONLINE/version 0; zero orphan active assignment/accepted offer; all rounds deterministic and consistent |
| `lease_revoke_vs_transition_race` | 8 rounds; after accept, `revokeAssignmentLease` races rider `rider_assigned -> en_route_pickup` with the lease token | revoke always succeeds; transition either wins before revoke or is rejected 409 `ASSIGNMENT_LEASE_REVOKED`; final job status matches transition outcome; assignment + job snapshot `leaseRevokedAt == revoke time`; after both, `assertAssignmentLease` and any further job transition with the old token are rejected `ASSIGNMENT_LEASE_REVOKED` every round |
| `mixed_batch_load` | 25 jobs x 3 offers (75 concurrent accepts across jobs/riders) | exactly 25 fulfilled / 50 rejected `OFFER_ALREADY_TAKEN`; per job one active assignment/one accepted offer/two cancelled; all jobs `rider_assigned`; 25 BUSY / 50 ONLINE riders; per-job and per-rider active max 1; p95 latency reported |

## 3. Observed local run (real MongoDB)

Command: `npm run verify:dispatch-race` (direct `node scripts/verify-dispatch-concurrency.js`)

| Metric | Result |
|---|---|
| `result` | `OK` |
| `mode` | `mongodb` (scratch DB auto-dropped) |
| `durationMs` | **~2.6s** (budget 120,000ms; under 2 minutes true) |
| `single_job_race` | 1 winner / 99 `OFFER_ALREADY_TAKEN`; 1 active assignment; 99 cancelled sibling offers |
| `same_rider_two_jobs_race` | 8 rounds x 1 winner / 1 `RIDER_ALREADY_ON_ACTIVE_JOB` |
| `duplicate_retry_storm` | 25 fulfilled (1 original + 24 replays), 1 assignment, 1 lease token, 1 event |
| `expiry_exact_race` | 100/100 rejected `OFFER_EXPIRED`, 0 assignments |
| `expiry_boundary_duel` | 8 rounds consistent (either expired or 1 accepted assignment) |
| `job_cancel_vs_accept_race` | 8 rounds consistent (assigned XOR cancelled), 0 orphans |
| `lease_revoke_vs_transition_race` | 8 rounds, old lease always rejected after revoke |
| `mixed_batch_load` | 25 winners / 50 `OFFER_ALREADY_TAKEN`; 25 active assignments; p95 ~324ms |
| Global invariants | `zeroDoubleAssignment: true`; duplicate job/rider arrays empty; orphan accepted/active arrays empty; active assignments == accepted offers == 43; max active per job = 1; max active per rider = 1 |
| Collections (scratch) | jobs 72, offers 221, assignments 43, active assignments 43, availabilities 213, busy riders 43 |

## 4. CI integration

- `car-rental-backend/package.json`: `"verify:dispatch-race": "node scripts/verify-dispatch-concurrency.js"`.
- `.github/workflows/ci.yml` `backend` job:
  - adds `services.mongo` (`mongo:7` on `27017` with health check) so the script runs in real MongoDB mode in CI;
  - adds step **"Dispatch concurrency race suite (under 2 min)"** running `npm run verify:dispatch-race`.
- `dispatch-race.spec.ts` is also discovered by `npm test -- --runInBand`:
  - spawns the script in a child process (Jest VM BSON workaround, same pattern as Chunk 3.1 verifier) with 115s child timeout;
  - asserts every scenario summary and `underTwoMinutes === true` against a **120s Jest test timeout**;
  - if the child exits `2` (`DISPATCH_RACE_NO_DB`) it records the offline state and still runs the deterministic fixture/invariant assertions; any other child failure fails the test (never hidden). With the CI Mongo service, the script always runs in `mongodb` mode.

## 5. Verification

| Check | Result |
|---|---|
| `node scripts/verify-dispatch-concurrency.js` | exit 0, `result: OK`, ~2.6s, all 8 scenarios + global invariants green |
| `jest dispatch-race` | **2 passed** (fixtures/invariant unit test + real-Mongo race suite assertions) |
| `jest delivery` | **20 suites / 244 tests passed** |
| `npm run build` | exit 0 |
| `quality-gate.mjs static` | 3/3 gates green |

## 6. Follow-ups

- Chunk 3.7 dispatch ops support hooks: manual reassign API with reason/lease revoke/audit + both-party notifications; should add reassign-vs-reconnect race into this harness (old lease rejected, new rider assigned, no duplicate active assignment).
- Track 4/5 realtime/API load validation can extend `mixed_batch_load` with HTTP/WS clients and Redis-backed lock; current harness covers service + DB unique-index layer deterministically in under 3 seconds.
- Real Redis multi-instance race remains a provider/infra integration test (Chunk 3.5 unit tests verify exact `SET ... PX ... NX` and Lua release contract; memory fallback is used in the standalone script for zero-dependency CI determinism).
