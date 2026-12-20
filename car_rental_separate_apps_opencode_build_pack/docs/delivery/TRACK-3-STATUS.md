# Delivery & Rider Platform - Track 3 Status (Rider matching, dispatch, anti-double-booking)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 16, Track 3

| Chunk | Deliverable | Status | Evidence |
|---|---|---|---|
| 3.1 | Rider models + eligibility fields + geospatial indexes | **DONE** | `docs/delivery/RIDER-MODELS.md` |
| 3.2 | Hard eligibility gate service | **DONE** | `docs/delivery/ELIGIBILITY-GATE.md` |
| 3.3 | Weighted matching score engine | **DONE** | `docs/delivery/MATCHING-SCORE.md` |
| 3.4 | Wave dispatch + offer lifecycle | **DONE** | `docs/delivery/WAVE-DISPATCH.md` |
| 3.5 | Atomic accept + Redis lock + lease tokens | **DONE** | `docs/delivery/ATOMIC-ACCEPT.md` |
| 3.6 | Dispatch concurrency test harness | **DONE** | `docs/delivery/DISPATCH-RACE-HARNESS.md` |
| 3.7 | Dispatch ops support hooks | **DONE** | `docs/delivery/DISPATCH-OPS.md` |

---

## Chunk 3.1 summary

Built:
- `Rider` schema (`riders`, manifest indexes `ux_riders_company_phone`, `ix_riders_company_status`, `ix_riders_company_kyc`): identity/PII, onboarding/KYC status/enums, document/vehicle/zone eligibility fields, suspension/cooldown/penalty-hold/support-block gates, subscription snapshot (`subscriptionStatus/plan/expires/grace/quota/jobsUsed`), ratings/acceptance/completion/job counters, validated phone + safe non-eligible defaults.
- `RiderAvailability` schema (`rideravailability`): single row per rider, status enum `ONLINE|IDLE|BUSY|OFFLINE|PAUSED`, acceptingJobs, heartbeat/location timestamps, lat/lng, `geo` GeoJSON Point, `h3r8`/`h3r9`, accuracy/heading/speed/battery/platform, stale flag, lastSeq; `buildRiderAvailabilityGeo` + pre-validate hook deriving GeoJSON + H3 cells; manifest extended with `ix_rideravailability_geo_2dsphere`, `ix_rideravailability_h3r9`, `ix_rideravailability_h3r8` (30 collections / 80 indexes / 110 ops).
- `DeliveryAssignment` schema (`deliveryassignments`): 7 active + 6 terminal statuses, `isActive` synchronized from status via pre-validate hook, lease fields (`leaseToken/IssuedAt/ExpiresAt/RevokedAt`), lifecycle timestamps, assignedBy/reassignmentReason, optimistic `version`; unique partial indexes `ux_deliveryassignments_active_job` and `ux_deliveryassignments_active_rider` (`partialFilterExpression: { isActive: true }`) plus history indexes.
- `DeliveryOffer` schema (`deliveryoffers`): score/breakdown, wave 1–10, expiresAt/sentAt/respondedAt, status enum, decline reasons/notes, cancel reason, deviceId, upfront `offerSnapshot`, version; manifest indexes `ux_deliveryoffers_offer_id`, `ix_deliveryoffers_job_status`, `ix_deliveryoffers_rider_status_expiry`.
- `DeliveryRidersModule` + `DeliveryDispatchModule` registered in `AppModule` (Mongoose schemas/indexes).
- Real DB verifier `scripts/verify-rider-models.js`: throwaway local MongoDB DB -> creates indexes, checks unique phone/availability/offer, 2dsphere `$near` 2km/8km + H3 query, rejects duplicate active job/rider assignments (E11000 with index name), allows reassignment after terminal, concurrent race 1 winner/1 loser; drops DB.
- `delivery-rider-models.spec.ts`: schema/index parity, defaults/enums/validation, geo/H3 derivation, assignment isActive sync, offer fields, child-process DB verifier summary assertions with offline partial-unique simulator fallback.

Verification:
- Backend `jest delivery-rider-models`: 11 passed; `jest delivery`: 15 suites / 185 tests passed; build exit 0.
- `node scripts/verify-rider-models.js`: OK (summary in `RIDER-MODELS.md`).
- `delivery-migrations.js plan` / `rollback-check`: 30 collections / 80 indexes / 110 ops; rollback OK for all 110.
- Static quality gate: 3/3 green.

Next: **Chunk 3.2** - Hard eligibility gate service (KYC/docs/subscription/vehicle/zone/online/heartbeat/no-active-job/quota/cooldown matrix tests).

## Chunk 3.2 summary

Built:
- Supporting schemas (manifest parity, no manifest count change: 30/80/110): `RiderVehicle` (`ridervehicles`, unique company+registration, uppercase registration), `RiderDocumentRecord` (`riderdocuments`, type/status/expiry), `RiderSubscription` (`ridersubscriptions`, statuses/lifecycle window/zone+class/quota, unique active-per-rider partial index); `RiderAvailability` adds `mockLocationFlagged` default false. `DeliveryRidersModule` registers all + `DeliveryAssignment` and exports `RiderEligibilityGateService`.
- `rider-eligibility.ts`: pure Section 7.1 hard-gate matrix with config helpers/env clamps (`DELIVERY_HEARTBEAT_MAX_AGE_SECONDS=45`, `DELIVERY_LOCATION_MAX_ACCURACY_M=150`, `DELIVERY_BATCHING_ENABLED=false`, chain 0.5 km/2 min, wave limits 2/8, 5/20, 10/40) and 9 categories (profile, documents, subscription, vehicle, availability, location, workload, restrictions, zone, wave). Every failing condition collects a stable reason code + message + detail; `eligible` true only with zero blockers; warnings for grace/renewal_due/cancelled-at-period-end coverage.
- `RiderEligibilityGateService`: `evaluate` pure; `checkRiderForOffer` tenant-scoped parallel loads rider/availability/vehicles/documents/subscriptions/active assignments, selects pinned/active vehicle and best subscription (fallback to rider snapshot when no rows), accepts wave/chain metrics; `assertRiderEligibleForOffer` throws 409 `RIDER_NOT_ELIGIBLE` with all reason codes; missing rider returns `RIDER_NOT_FOUND`; invalid inputs 400.
- `.env.example`: heartbeat/accuracy/batching/chain env vars.

Verification:
- Backend `jest rider-eligibility`: 18 passed; `jest delivery`: 16 suites / 203 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 3.3** - Weighted matching score engine (ties deterministic; subscription never bypasses hard gate); tests.

## Chunk 3.3 summary

Built:
- `rider-matching-score.ts`: pure deterministic score engine with default weights (ETA 30, heading 10, capacity 10, rating 15, acceptance 5, completion 10, plan priority 5-10 clamped, idle fairness 5, zone familiarity 5), normalized 0..100 raw score, penalties (stale location 10, recent cancellation 5 each max 15, active warning 5 each max 15), component breakdown, labels for approximate vs exact road ETA, deterministic comparator (score → ETA → rating → idle → zone → remaining components → riderId), pure ranking helper that never scores ineligible candidates, and H3 r9 bucket filter builder.
- `rider-matching.service.ts`: `RiderMatchingScoreService` — hard-gates all riders first, loads scoring inputs for eligible only, computes Haversine ETA for all, exact provider road ETA for deterministic top N only, falls back with warnings/labels on routing errors or missing provider, sorts deterministically, exposes `findCandidateRiderIdsForBucket` (fresh heartbeat, ONLINE/IDLE, acceptingJobs, H3 ring, distance order) and `scoreCandidate`.
- `rider.schema.ts`: added `priorityDispatchWeight`, `recentCancellations`, `activeWarnings`, `zoneJobCounts` matching inputs (no manifest count/index change: 30/80/110).
- `DeliveryDispatchModule`: imports `DeliveryProvidersModule` + `DeliveryRidersModule`, exports service; `.env.example` documents all `DELIVERY_MATCH_*` weights, scales, penalties, top-N and Haversine settings.
- Fixed pre-existing wall-clock time-bomb in `delivery-idempotency.spec.ts` by passing explicit `now` within the TTL window.

Verification:
- Backend `jest rider-matching-score`: 11 passed; `jest delivery`: 17 suites / 214 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 3.4** - Wave dispatch + offer lifecycle (wave timers/radius, TTL, decline/expiry, top-1/micro-batch, re-dispatch, upfront offer snapshot); tests.

## Chunk 3.4 summary

Built:
- `wave-dispatch-policy.ts`: pure dispatch policy (sequential/micro-batch 2-3, 15s offer TTL, waves 0-15s @ 2km/8min, 15-35s @ 5km/20min, 35-60s @ 10km/40min with 3-offer cap/wave, env overrides/clamps), sanitized upfront offer snapshot (area locality/city/pincode + rounded geo only, road km, weight/category, fare/earnings, ETA metadata; never full address/phone/tracking secrets; honest nulls), and backhaul rules (explicit batching, active job `in_transit`/`arrived_drop`, valid unrevoked/unexpired lease, <=0.5 km/2 min, capacity check, customer confirmation).
- `wave-dispatch.service.ts`: `WaveDispatchService` with `startDispatch`, `advanceDispatch`, `declineOffer`, `cancelOffer`, `cancelOpenOffersForJob`, `expireOffers`; server-clock expiry (`expiresAt <= now`), wave escalation, sequential top-1 with same-wave re-dispatch to top 3, micro-batch top-ups capped at 3/wave, no duplicate offers per job/rider (prior declined/expired riders in same-job cooldown), booked→searching_rider / searching_rider→no_rider_found transitions, idempotent ticks, audit writes for start/escalate/offer sent/declined/expired/cancelled/exhausted, optional busy backhaul candidates with chain metrics passed to the hard gate.
- Schemas/module: `deliveryjobs.dispatch` metadata, `deliveryoffers.expiredAt`, `DeliveryJobStateMachineService.updateDispatch` + `dispatch` patch field, bucket filter `allowBatching` includes BUSY, `DeliveryDispatchModule` imports `DeliveryJobsModule` and exports `WaveDispatchService`; `.env.example` wave/TTL/micro-batch/backhaul env vars. Manifest unchanged (30 collections / 80 indexes / 110 ops).

Verification:
- Backend `jest wave-dispatch`: 14 passed; `jest delivery`: 18 suites / 228 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 3.5** - Atomic accept + Redis lock + lease tokens (SET NX PX, DB conditional update, assignment insert, job/rider state commit, sibling offers cancel, lease issue/revoke; 100 concurrent accepts => 1 success; same rider 2 jobs => 1 success; duplicate retry idempotent; lease rejection).

## Chunk 3.5 summary

Built:
- `rider-lock.service.ts`: `RiderLockService` using `SET lock:rider:{riderId} <jobId>:<token> PX <ttl> NX` via Redis with wait/poll budget and Lua token-checked release; degrades to an in-process lease map when Redis is unavailable (DB indexes/transactions still enforce cross-process safety). Env/clamps for lock TTL (5000ms), wait (1500ms), poll.
- `dispatch-accept.service.ts`: `DispatchAcceptService.acceptOffer` — pre-check/idempotent replay/lock/re-check, then atomic commit inside transaction (rider lock -> active assignment insert guarded by unique partial indexes on job/rider -> conditional offer claim with server-clock `expiresAt > now` -> conditional availability update ONLINE/IDLE + no active job + version -> BUSY/activeJobId/activeAssignmentId -> job state transition `searching_rider -> rider_assigned` with assignment/lease snapshot + event/outbox -> sibling offers cancelled `OFFER_ALREADY_TAKEN` -> `delivery.assignment.accepted` outbox event). Standalone Mongo failure compensation reverts assignment/offer/availability. Error codes: 404 `OFFER_NOT_FOUND`, 403 `OFFER_RIDER_MISMATCH`, 409 `OFFER_EXPIRED`/`OFFER_NOT_OPEN`/`OFFER_ALREADY_TAKEN`/`RIDER_ALREADY_ON_ACTIVE_JOB`/`RIDER_NOT_AVAILABLE`/`RIDER_ACCEPT_IN_PROGRESS`. Response includes offer, assignment, job and lease token/issuedAt/expiresAt/ttlSeconds; duplicate retry returns same result with `replayed: true` and no writes.
- Lease APIs: `assertAssignmentLease` (active status, token, revoked, expiry <= now) and `revokeAssignmentLease` (sets `leaseRevokedAt`/reason on active assignment, mirrors job assignment, audits); `DeliveryJobStateMachineService.transitionJob` now accepts caller `session` and rejects revoked/expired leases in addition to token mismatch.
- Schema/module: `rideravailability` adds `activeJobId`, `activeAssignmentId`, `version`; `DeliveryDispatchModule` registers `DeliveryJob` model and provides/exports `RiderLockService` + `DispatchAcceptService`; `.env.example` lease/lock env vars. Manifest unchanged (30 collections / 80 indexes / 110 ops).

Verification:
- Backend `jest dispatch-accept`: 14 passed (incl. 100 concurrent accept race -> 1 success/99 `OFFER_ALREADY_TAKEN`, same rider 2 jobs -> 1 success, 5 concurrent duplicate retries -> 1 assignment/4 replays, lease assert/revoke/expiry and expiring job transitions, rollback compensation); `jest delivery`: 19 suites / 242 tests passed; build exit 0.
- Static quality gate: 3/3 green; migrations plan/rollback-check green (30/80/110).

Next: **Chunk 3.6** - Dispatch concurrency test harness (automated race simulations/load script + fixtures + CI test; race suite under 2 minutes; zero double-assignment invariant asserted).

## Chunk 3.6 summary

Built:
- `scripts/verify-dispatch-concurrency.js`: real-MongoDB scratch-DB race/load script using production `DispatchAcceptService` + `DeliveryJobStateMachineService` + `RiderLockService` and real schemas/indexes (`Model.init()`), CLI options (`--concurrency`, `--rounds`, `--retry-concurrency`, `--jobs`, `--scenarios`, `--uri`), JSON summary, global zero-double-assignment invariant checks, fail-closed on invariant or 120s budget; drops its throwaway DB and exits 2 only when MongoDB is unreachable.
- 8 scenarios: `single_job_race` (100 riders same job -> 1 winner / 99 `OFFER_ALREADY_TAKEN`), `same_rider_two_jobs_race` (8 rounds -> 1 winner / `RIDER_ALREADY_ON_ACTIVE_JOB`), `duplicate_retry_storm` (25 concurrent retries -> 1 write + 24 replays), `expiry_exact_race` (all `OFFER_EXPIRED`, 0 assignments), `expiry_boundary_duel` (accept at -1ms vs exact expiry -> 0/1 assignment no orphan), `job_cancel_vs_accept_race` (deterministic assigned XOR cancelled, zero orphan), `lease_revoke_vs_transition_race` (old lease always rejected after revoke), `mixed_batch_load` (25 jobs x 3 offers -> 25 winners/50 losers, p95 latency).
- `src/delivery/dispatch/dispatch-race-fixtures.ts`: deterministic job/offer/availability builders, scenario list/time budget constants and `evaluateRaceInvariants` checker (duplicate active job/rider IDs, orphan accepted offers/active assignments, active assignments without job, max per-job/per-rider occupancy).
- `src/delivery/dispatch/dispatch-race.spec.ts`: spawns the script child process with 115s timeout and a 120s Jest timeout; asserts every scenario summary + invariant + `underTwoMinutes`; exit 2 falls back to pure fixture/invariant assertions, any other failure fails the test.
- `package.json`: `verify:dispatch-race` script; `.github/workflows/ci.yml` backend job now runs a `mongo:7` service and explicit `Dispatch concurrency race suite (under 2 min)` step.

Verification:
- Local `verify:dispatch-race` real MongoDB run: `OK`, ~2.6s, all 8 scenarios green, global active assignments == accepted offers == 43, max active per job/rider = 1, no duplicates/orphans; DB dropped.
- Backend `jest dispatch-race`: 2 passed; `jest delivery`: 20 suites / 244 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 3.7** - Dispatch ops support hooks (manual reassign API with reason/lease revoke/audit; candidate re-dispatch controls; admin reassign test; old lease rejected; both parties notified).

## Chunk 3.7 summary

Built:
- `delivery-dispatch-ops.service.ts` + `delivery-dispatch-ops.controller.ts`: tenant-scoped `GET /admin/delivery/jobs`, `GET /admin/delivery/jobs/:id`, `POST /admin/delivery/jobs/:id/reassign` (Idempotency-Key required), `GET /admin/delivery/jobs/:id/candidates`, `POST /admin/delivery/jobs/:id/redispatch` (Idempotency-Key required). Module registers controller/service and imports `NotificationsModule`.
- Manual reassign: sorted dual rider locks, pre-check target rider active/approved/not held + availability ONLINE/IDLE acceptingJobs + no active assignment; old assignment -> `reassigned`/`isActive:false`/`endedAt`/`reassignmentReason`/lease revocation (default) and old rider availability released IDLE/OFFLINE; new active `assigned` assignment + fresh lease inserted under unique active-job/rider partial indexes; target availability -> BUSY; open offers cancelled `ADMIN_REASSIGNED`; job admin override transition to `rider_assigned` with new assignment snapshot/timeline/event/outbox and optimistic version (also allowed from `searching_rider`, `en_route_pickup`, `arrived_pickup`); standalone compensation restores all mutations on failure; reason-rich audit `delivery.job.reassign` before/after plus notifications to old rider (`delivery.job.reassigned` former_rider, reason included), new rider (assigned_rider, no lease token) and customer (when identity present), best-effort with per-party results and idempotency keys.
- Candidate controls: `WaveDispatchService.previewCandidates` read-only ranked candidate preview (wave 1-3, limit, prior offers, manually excluded, waveFiltered, gate-excluded, routing) using normal hard gate/score; `WaveDispatchService.redispatchJob` persists `excludedRiderIds` in job dispatch state, skips admin-excluded riders (`adminExcluded`), cancels open offers (all or excluded-only), resets wave/redispatchCount and clears exhaustion, transitions eligible statuses back to `searching_rider`, audits `delivery.dispatch.redispatch_requested` + ops audit `delivery.job.redispatch` and notifies customer `delivery.job.redispatched`.
- State/contract/docs: `DeliveryJobStateMachineService.transitionJob` accepts `adminReassign` override (pre-pickup statuses -> `rider_assigned`, skips old lease/status-edge checks, keeps event/outbox/optimistic version); added DTOs `RedispatchJobDto`, `DeliveryCandidatesQueryDto`, response `DeliveryCandidateListDto`, `DeliveryRedispatchResultDto`; manifest routes +2 -> 86 routes / 74 paths / 108 schemas; OpenAPI + frontend delivery types regenerated; notification catalog adds direct-only `delivery.job.reassigned`, `delivery.job.redispatched`; manifest collections/indexes/ops unchanged (30/80/110).

Verification:
- Backend `jest delivery-dispatch-ops`: 11 passed; `jest delivery`: 21 suites / 255 tests passed; `jest notification-events`: 5 passed.
- `npm run openapi:delivery:check` green (86 routes / 74 paths / 108 schemas; 84 required routes lint OK).
- Build exit 0; static quality gate 3/3 green.

Track 3 complete (chunks 3.1-3.7 DONE). Next track: **Track 4 / Chunk 4.1** - WebSocket gateway foundation (auth handshake, rider/job rooms, Redis pubsub adapter, presence heartbeat, event envelope with `seq`).
