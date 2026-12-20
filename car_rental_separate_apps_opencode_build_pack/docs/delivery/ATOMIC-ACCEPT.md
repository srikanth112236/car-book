# Atomic Accept + Redis Lock + Lease Tokens (Chunk 3.5)

Date: 19 Dec 2026
Status: **Track 3 / Chunk 3.5 complete - three-layer zero double-booking (Redis rider lock + conditional DB updates/unique active assignments + assignment lease tokens), idempotent retry, expiry race, sibling offer cancellation, lease assert/revoke and concurrency verification**

Sources of truth:
- Accept + lease service: `car-rental-backend/src/delivery/dispatch/dispatch-accept.service.ts`
- Redis/memory rider lock: `car-rental-backend/src/delivery/dispatch/rider-lock.service.ts`
- Job state integration: `car-rental-backend/src/delivery/jobs/delivery-job-state.service.ts` (`session?` join, lease revocation/expiry guard)
- Models: `delivery-offer.schema.ts`, `delivery-assignment.schema.ts`, `rider-availability.schema.ts` (active job/assignment + version fields)
- Module wiring: `src/delivery/dispatch/delivery-dispatch.module.ts` (registers `DeliveryJob` schema, provides/exports `RiderLockService`, `DispatchAcceptService`)
- Tests: `car-rental-backend/src/delivery/dispatch/dispatch-accept.spec.ts`
- Env template: `car-rental-backend/.env.example`

---

## 1. Redis rider lock (`RiderLockService`)

- Key: `lock:rider:{riderId}` (`RIDER_LOCK_KEY_PREFIX`).
- Command: `SET lock:rider:{riderId} <jobId>:<lockToken> PX <ttlMs> NX` (Plan 7.4 Layer 2 `SET NX PX`; unique token suffix enables safe compare-and-delete release).
- Release: Lua compare-and-delete (`if get(KEY) == ARGV[1] then del(KEY) else 0 end`) so an expired/foreign lock holder cannot delete a newer owner's lock; fallback `get`+`del` if the Redis client lacks `eval`.
- Busy lock: retries until wait budget (`DELIVERY_ACCEPT_LOCK_WAIT_MS`, default 1500 ms, clamp 0-10,000; poll default 20 ms, clamp 5-250) then returns `null` -> accept returns 409 `RIDER_ACCEPT_IN_PROGRESS` unless the offer became accepted (then idempotent replay).
- Degradation: when Redis is unavailable/not ready it uses an in-process lease map with expiry and token-checked release. Cross-process safety still comes from MongoDB transactions and unique partial active-assignment indexes; same-rider races within one process are serialised by the memory lock.
- Policy env: `DELIVERY_ACCEPT_LOCK_TTL_MS` default 5000 (clamp 500-60000), `DELIVERY_ACCEPT_LOCK_WAIT_MS` default 1500 (clamp 0-10000), `DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS` default 3600 (clamp 60-86400).

## 2. Atomic offer acceptance (`DispatchAcceptService.acceptOffer`)

Input: `{companyId, offerId, riderId, idempotencyKey?, deviceId?, now?, env?, leaseTtlSeconds?, lockTtlMs?, lockWaitMs?, lockPollMs?}`. Server time `now` (injectable fake clock) decides expiry: `expiresAt <= now` marks the offer `expired` and returns **409 `OFFER_EXPIRED`**.

### Preconditions / error codes

| Condition | HTTP / code |
|---|---|
| missing input/company/offer/rider | 400 `BadRequestException` |
| offer not found in tenant | 404 `OFFER_NOT_FOUND` |
| offer belongs to another rider | 403 `OFFER_RIDER_MISMATCH` |
| offer expired (or status expired) | 409 `OFFER_EXPIRED` (offer persisted `expired` + `expiredAt`) |
| offer declined or cancelled (non-taken reason) | 409 `OFFER_NOT_OPEN` |
| offer cancelled because job taken / job already assigned / active assignment for job | 409 `OFFER_ALREADY_TAKEN` |
| job not in `searching_rider` (other non-assigned states) | 409 `OFFER_NOT_OPEN` with `jobStatus` |
| rider already has active assignment (other job) | 409 `RIDER_ALREADY_ON_ACTIVE_JOB` |
| rider availability missing/offline/paused | 409 `RIDER_NOT_AVAILABLE` |
| rider availability BUSY / has `activeJobId` | 409 `RIDER_ALREADY_ON_ACTIVE_JOB` |
| rider lock busy beyond wait budget | 409 `RIDER_ACCEPT_IN_PROGRESS` |

### Atomic commit sequence

Within the rider lock, one transaction where MongoDB supports replica-set transactions (direct callback + compensating undo on standalone Mongo):

1. Re-read offer inside transaction; verify ownership/status/server expiry.
2. Re-read job; require `searching_rider`; require no active assignment on `jobId`.
3. Require no active assignment on `riderId`.
4. Require `rideravailability` row `status ∈ {ONLINE, IDLE}` and no `activeJobId`/`activeAssignmentId`.
5. **Insert active assignment first** (`status: 'accepted'`, `isActive: true`, `offerId`, `leaseToken`, `leaseIssuedAt`, `leaseExpiresAt`, `assignedAt`, `acceptedAt`, `assignedBy: 'rider_accept'`, `version: 0`). Unique partial indexes `ux_deliveryassignments_active_job` / `ux_deliveryassignments_active_rider` are the DB-level guard; duplicates map to 409 `OFFER_ALREADY_TAKEN` (same job) or `RIDER_ALREADY_ON_ACTIVE_JOB` (same rider). Inserting first means losing racers fail before mutating any other document, even without transactions.
6. Conditional offer claim: `{companyId, offerId, riderId, status:'sent', expiresAt:{$gt:now}}` -> `status:'accepted'`, `acceptedAt`, `respondedAt`, optional `deviceId`, `version+1`.
7. Conditional availability update: `{companyId, riderId, status:{$in:['ONLINE','IDLE']}, no activeJobId, version matches}` -> `status:'BUSY'`, `activeJobId`, `activeAssignmentId`, `version+1`.
8. Job transition via state machine **joined to the same session**: `searching_rider -> rider_assigned` with assignment snapshot (`assignmentId`, `riderId`, `offerId`, `status`, `leaseToken`, `leaseIssuedAt`, `leaseExpiresAt`, `assignedAt`, `acceptedAt`); writes delivery event + `job.state_changed` outbox.
9. Cancel sibling open offers (`status:'sent'`, same job, other offerId) -> `status:'cancelled'`, `cancelledAt`, `cancelReason:'OFFER_ALREADY_TAKEN'`, `version+1`.
10. Enqueue `delivery.assignment.accepted` outbox event (same transaction; payload excludes the lease token, includes assignment/job/offer/rider/leaseExpiresAt).

On standalone Mongo without a transaction, a failure after steps 5-7 triggers compensating undo (delete inserted assignment, revert offer to `sent` with prior version/unset accept fields, restore availability prior status/version/unset active fields).

Post-commit audits: `delivery.offer.accepted`, `delivery.assignment.accepted`, `delivery.offers.siblings_cancelled` (when count > 0). Job transition audit `delivery.job.transition` also written by the state service.

Response: `{accepted:true, replayed:false, offer, assignment, job, lease:{token, issuedAt, expiresAt, ttlSeconds}}`. Full `job.pickup`/`job.drop`/contact are available in `job` after accept (before accept only the sanitized `offerSnapshot` area exists). Lease token is 48 hex chars prefixed `lease_`, generated with `crypto.randomBytes`.

### Idempotent duplicate retry

- If the offer is already `accepted` for the same rider, `acceptOffer` returns the existing assignment/job/offer and lease with **`replayed: true`** — no new assignment, offer version bump, event, outbox or audit.
- Concurrent duplicate retries on the same offer are serialised by the rider lock; the first commits, subsequent callers replay the same assignment ID and lease token.
- Explicit endpoint `Idempotency-Key` handling: Chunk 2.6 `DeliveryIdempotencyInterceptor`/`DeliveryIdempotencyService` remains the HTTP-layer middleware for the rider accept route (Track 5); offer acceptance itself is naturally idempotent via accepted offer + assignment lookup.

## 3. Assignment lease tokens

- `assertAssignmentLease({companyId, assignmentId?, jobId?, riderId?, leaseToken, now?})` finds the lease-matching or active assignment and checks in order:
  - token mismatch/missing -> 409 `ASSIGNMENT_LEASE_INVALID` (message includes "lease")
  - `leaseRevokedAt` set -> 409 `ASSIGNMENT_LEASE_REVOKED`
  - `leaseExpiresAt` missing or `<= now` -> 409 `ASSIGNMENT_LEASE_EXPIRED`
  - `isActive === false` or status not an active assignment status -> 409 `ASSIGNMENT_NOT_ACTIVE`
  - returns the assignment on success.
- `revokeAssignmentLease({companyId, assignmentId? | jobId? | riderId?, reason?, now?, actor?})` sets `leaseRevokedAt` (+ `reassignmentReason`, `version+1`) on the active assignment, mirrors `assignment.leaseRevokedAt` onto the job, writes audit `delivery.assignment.lease_revoked`, returns updated assignment; 404 `ASSIGNMENT_NOT_FOUND` when no active assignment matches.
- Job state transitions (`DeliveryJobStateMachineService.transitionJob`) now enforce Layer 3 against the job assignment snapshot in addition to the existing token match: revoked lease -> 409 `{code:'ASSIGNMENT_LEASE_REVOKED'}`, expired (`leaseExpiresAt <= now`) -> 409 `{code:'ASSIGNMENT_LEASE_EXPIRED'}`; mismatch remains `'Invalid delivery assignment lease'`. `transitionJob` accepts optional `session` so accept joins the caller transaction without nesting.

## 4. Schema / module changes (manifest unchanged: 30 collections / 80 indexes / 110 ops)

- `rideravailability`: added `activeJobId?`, `activeAssignmentId?`, `version` (default 0) for conditional rider state updates; no new index.
- `deliveryoffers.expiredAt` (from Chunk 3.4) used for expiry persistence; no new index.
- `DeliveryDispatchModule`: registers `DeliveryJob` schema model, provides/exports `RiderLockService` and `DispatchAcceptService`.
- `delivery-job-state.service.ts`: `TransitionDeliveryJobInput.session?`, lease revoked/expiry guards, transaction execution refactored to accept caller session.
- `.env.example`: `DELIVERY_ACCEPT_LOCK_TTL_MS`, `DELIVERY_ACCEPT_LOCK_WAIT_MS`, `DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS`.

## 5. Verification

| Check | Result |
|---|---|
| `jest dispatch-accept` | **14 passed** |
| `jest delivery` | **19 suites / 242 tests passed** |
| `npm run build` | exit 0 |
| `quality-gate.mjs static` | 3/3 gates green |

Coverage highlights in `dispatch-accept.spec.ts`:
- `RiderLockService`: exact `SET lock:rider:{riderId} <jobId>:<token> PX 5000 NX`, busy -> null, Lua token-checked release, wait/release handoff, memory fallback token ownership, env resolution/clamps for lock + lease TTL;
- happy-path atomic accept: active assignment fields, offer accepted/deviceId/version, job `rider_assigned` + assignment snapshot + event/outbox, availability `BUSY` + active job/assignment + version, sibling cancellation `OFFER_ALREADY_TAKEN`, full post-accept job details, audits (`delivery.offer.accepted`, `delivery.assignment.accepted`, `delivery.offers.siblings_cancelled`, `delivery.job.transition`) and outbox payload not leaking lease token;
- duplicate retry returns same assignment/lease with `replayed:true`, no extra docs/events/outbox/audit; 5 concurrent retries -> 1 real + 4 replays, one assignment;
- expiry at exact `expiresAt` -> 409 `OFFER_EXPIRED`, offer persisted expired, no assignment/job/availability changes, `delivery.offer.expired` audit; accept at `expiresAt - 1ms` succeeds;
- sibling accept after first commit -> 409 `OFFER_ALREADY_TAKEN`, winning assignment untouched, losing rider stays ONLINE;
- compensating rollback on simulated job transition failure: assignment deleted, offer restored `sent`/version 0/accept fields unset, availability restored ONLINE/version 0/active fields unset, job still searching;
- validation/conflict matrix: 400/404/403, declined/cancelled/expired offers, job assigned/cancelled, missing/offline/paused/BUSY/activeJob availability, existing active rider/job assignments;
- lease issue/assert: correct token, mismatch, missing locator/token, exact-expiry, correct job transition (`en_route_pickup`), revoke -> job snapshot revoked, old token rejected by assert + transition, revoke audit, missing assignment 404; expired lease rejected by job transition;
- concurrency: **100 riders accept offers for same job -> 1 fulfilled, 99 clean 409 `OFFER_ALREADY_TAKEN`**, exactly 1 active assignment, 1 accepted offer/99 cancelled, 1 BUSY/99 ONLINE, job rider_assigned; **same rider accepts 2 jobs simultaneously -> 1 fulfilled**, loser 409 `RIDER_ALREADY_ON_ACTIVE_JOB`, losing job still searching/offer still sent; no double assignment.

## 6. Follow-ups

- Chunk 3.6 dispatch concurrency harness: wire these services into automated race suite/load script with real Mongo/Redis fixtures; include cancel-vs-cancel race and lease/reassign race in CI under 2 minutes.
- Chunk 3.7 support ops: manual reassign should use `revokeAssignmentLease`, end active assignment/release rider availability, audit reason and notify both parties; old lease must remain rejected by `assertAssignmentLease` and job transitions.
- Track 5 rider auth/API: expose accept route guarded by rider auth and Chunk 2.6 idempotency interceptor; return full job pickup/drop/contact details only after accept.
- Track 4/6: lease token validation must be required on rider location/status/proof mutation endpoints (call `assertAssignmentLease` before mutating).
