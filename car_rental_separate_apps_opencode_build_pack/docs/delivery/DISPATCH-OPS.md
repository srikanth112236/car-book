# Dispatch Ops Support Hooks (Chunk 3.7)

Date: 19 Dec 2026
Status: **Track 3 / Chunk 3.7 complete - admin job list/detail, manual reassign with lease revoke + reason audit, candidate preview and re-dispatch controls, old lease rejection and both-party notifications**

Sources of truth:
- Ops service: `car-rental-backend/src/delivery/dispatch/delivery-dispatch-ops.service.ts`
- Ops controller: `car-rental-backend/src/delivery/dispatch/delivery-dispatch-ops.controller.ts`
- Wave candidate controls: `car-rental-backend/src/delivery/dispatch/wave-dispatch.service.ts` (`redispatchJob`, `previewCandidates`, persisted `excludedRiderIds`)
- Admin override seam: `car-rental-backend/src/delivery/jobs/delivery-job-state.service.ts` (`adminReassign` flag)
- Notifications catalog: `car-rental-backend/src/notifications/notification-events.ts` (`delivery.job.reassigned`, `delivery.job.redispatched`)
- Contract additions: `src/delivery/contracts/admin.dto.ts` (`RedispatchJobDto`, `DeliveryCandidatesQueryDto`), `response.dto.ts` (`DeliveryCandidateListDto`, `DeliveryRedispatchResultDto`), `delivery-route-manifest.ts` (86 routes / 74 paths / 108 schemas), regenerated `docs/delivery/openapi-delivery.json` + frontend `delivery-api-types.ts`
- Tests: `car-rental-backend/src/delivery/dispatch/delivery-dispatch-ops.spec.ts`

---

## 1. API routes

All are under `/api/v1/admin/delivery` with `bearerAuth` + the existing admin `settings.manage` permission decorator and `DeliveryContractHeadersInterceptor`.

| Route | Idempotency | Behavior |
|---|---|---|
| `GET /jobs` | none | Tenant-scoped job list: filters `status`, `zoneId` (pickup/rule snapshot zone), `q` (jobId/jobNumber/riderId regex), `from`/`to` createdAt, `page`/`limit`; returns `{jobId, jobNumber, status, vehicleClass, total, riderId?, createdAt?}` (mirrors `DeliveryJobSummaryDto[]` / existing admin list convention) |
| `GET /jobs/:id` | none | Tenant-scoped rich detail by jobId or jobNumber: timeline, offers summary, assignment history, proof entries, dispatch metadata, pickup/drop/parcel/pricing, active lease timestamps (lease token never exposed), `riderId`/`assignmentId`; 404 cross-tenant/missing |
| `POST /jobs/:id/reassign` | **required** (`Idempotency-Key`, `DeliveryIdempotencyInterceptor`) | Manual reassign to `ReassignJobDto.riderId` with reason and optional `revokeOldLease` (default true). HTTP 200 returns job detail + additive `reassign` result block |
| `GET /jobs/:id/candidates` | none | Read-only ranked candidate preview (`DeliveryCandidatesQueryDto`: `wave` 1-3 default 3, `limit` 1-200 default 100) using normal hard gate + weighted score + wave bounds; returns eligible/waveFiltered/excluded/priorOffers/manuallyExcluded |
| `POST /jobs/:id/redispatch` | **required** (`Idempotency-Key`, `DeliveryIdempotencyInterceptor`) | Candidate re-dispatch controls (`RedispatchJobDto`: `reason`, optional `excludeRiderIds` max 20, `cancelOpenOffers` default true, `resetWave` default true). HTTP 200 returns dispatch result summary |

`ReassignJobDto` remains `riderId` + `reason` + optional `revokeOldLease`. `RedispatchJobDto`/`DeliveryCandidatesQueryDto` are additive DTOs.

## 2. Manual reassign flow

Allowed job statuses: `searching_rider`, `rider_assigned`, `en_route_pickup`, `arrived_pickup`. Everything else -> **409 `JOB_NOT_REASSIGNABLE`**. Missing job/target rider -> 404 `JOB_NOT_FOUND` / `RIDER_NOT_FOUND` (tenant-scoped). Invalid ids/reason -> 400.

Pre-checks:
- target rider exists in tenant, `status === 'active'`, not `suspended`, not `supportBlocked`, `kycStatus === 'approved'`, cooldown/penalty-hold not in future -> else 409 `RIDER_NOT_ELIGIBLE`;
- target rider cannot already have an active assignment -> 409 `RIDER_ALREADY_ON_ACTIVE_JOB`; cannot equal current rider -> 409 `SAME_RIDER_ALREADY_ASSIGNED`.

Locks: both old + target rider IDs acquired in sorted order via `RiderLockService` (Redis `SET NX PX`/memory fallback), preventing races with accept/transition; failure -> 409 `REASSIGN_LOCK_BUSY`.

Transaction (join session where replica set supported; compensating undo on standalone):
1. Re-read job; require allowed status; re-check target active assignment.
2. Target `rideravailability` must exist, be `ONLINE` or `IDLE`, `acceptingJobs === true`, with no `activeJobId`/`activeAssignmentId` -> else 409 `RIDER_NOT_AVAILABLE` / `RIDER_ALREADY_ON_ACTIVE_JOB`.
3. Re-read old active assignment (`{companyId, jobId, isActive:true}`).
4. Old assignment conditional update: `status:'reassigned'`, `isActive:false`, `endedAt:now`, `reassignmentReason:reason`, `leaseRevokedAt:now` when `revokeOldLease !== false`, `version+1`. Missing concurrent change -> 409 `ASSIGNMENT_REASSIGN_CONFLICT`. This frees the unique partial active-job index before inserting the replacement.
5. Old rider availability released only if still pointing at this job/old assignment: `status` -> `IDLE` (or `OFFLINE` if `acceptingJobs=false`), unset `activeJobId`/`activeAssignmentId`, `version+1`.
6. Insert new active assignment: `status:'assigned'`, `isActive:true`, fresh `assignmentId`, `leaseToken`, `leaseIssuedAt=now`, `leaseExpiresAt=now + leaseTtl` (default `DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS` 3600, clamp 60-86400), `assignedAt=now`, `assignedBy:'admin:<user>'`, `reassignmentReason`, `version:0`. Duplicate active job/rider unique index maps to 409 `JOB_ALREADY_ASSIGNED` / `RIDER_ALREADY_ON_ACTIVE_JOB`.
7. Conditional target availability -> `BUSY`, `activeJobId`, `activeAssignmentId` with version/active guard.
8. Cancel all open (`sent`) offers for the job -> `cancelled`, `cancelledAt`, `cancelReason:'ADMIN_REASSIGNED'`, `version+1` (prevents stale accept).
9. Job transition via `DeliveryJobStateMachineService.transitionJob` with `adminReassign:true`: any allowed pre-pickup status (including same `rider_assigned` or `en_route_pickup`/`arrived_pickup`) resets to `rider_assigned` with the new assignment snapshot (`assignmentId`, `riderId`, `leaseToken`, `leaseIssuedAt`, `leaseExpiresAt`, `assignedBy`, `reassignedFrom`), optimistic version, timeline entry, `job.state_changed` delivery event + outbox. `adminReassign` bypasses old lease checks and status-edge table; it still requires `to === 'rider_assigned'` and allowed `from` status.

Standalone failure compensation (reverse undo): restore old assignment snapshot, old availability (status/active fields/version), delete newly inserted assignment, restore target availability, restore cancelled open offers to `sent`, leaving job untouched.

After commit:
- Audit `delivery.job.reassign` (actor, job, before `{status, riderId, assignmentId}`, after `{status, riderId, assignmentId, leaseExpiresAt, reason, revokeOldLease, oldLeaseRevoked, offersCancelled, previousRiderId, notifications}`) plus state service `delivery.job.transition` audit.
- Notify old rider (`data.riderRole='former_rider'`, includes reason), new rider (`data.riderRole='assigned_rider'`, pickup/drop area only, no lease token), and customer (when `customerId`/`customerUserId`/`customerContact.phone` present) through `NotificationsService.notify` with event **`delivery.job.reassigned`** (channel in-app; distinct idempotency keys; best-effort — notification failure does not undo reassign and is recorded per-party `{party, ok, notificationId|error}`). Lease token is never placed in notifications.
- Returned result = job detail + additive `reassign {fromRiderId, toRiderId, previousAssignmentId, assignmentId, leaseTtlSeconds, leaseExpiresAt, oldLeaseRevoked, reason, offersCancelled, notifications}`.

## 3. Lease rejection (old rider)

- With `revokeOldLease=true` (default): old assignment has `leaseRevokedAt`; `DispatchAcceptService.assertAssignmentLease` with old token -> **409 `ASSIGNMENT_LEASE_REVOKED`**; job transitions with old token rejected by job assignment snapshot lease mismatch/revocation.
- With `revokeOldLease=false`: old assignment is still terminal/inactive (`status:'reassigned'`, `isActive:false`); old token -> **409 `ASSIGNMENT_NOT_ACTIVE`** (revocation timestamp not set), and job snapshot now carries the new token so old token cannot mutate the job.
- New assignment's lease validates via `assertAssignmentLease` and allows rider transitions.

## 4. Candidate re-dispatch controls

`GET /jobs/:id/candidates` (`WaveDispatchService.previewCandidates`):
- defaults `wave=3` (10 km / 40 min), `limit=100`; uses H3 bucket + normal matching rank (hard gate + score) without creating/cancelling offers;
- returns `{jobId, companyId, wave, radiusKm, maxEtaMin, generatedAt, eligible[], waveFiltered[], excluded[], priorOffers[], manuallyExcluded[], routing}`;
- eligible rows include `riderId, score, etaToPickupMin, distanceKm, etaApproximate, etaSource, planPriorityWeight, previousOffer {offerId,status,wave}|null`; wave-failing rows carry `WAVE_DISTANCE_EXCEEDED`/`WAVE_ETA_EXCEEDED`; `manuallyExcluded` comes from persisted `job.dispatch.excludedRiderIds`.

`POST /jobs/:id/redispatch` (`WaveDispatchService.redispatchJob`):
- allowed job statuses: `booked`, `searching_rider`, `no_rider_found`, `cancelled_by_rider`; assigned jobs -> 409 `JOB_ALREADY_ASSIGNED` (use reassign); other terminal -> 409 `JOB_NOT_DISPATCHABLE`;
- merges `excludeRiderIds` into persisted `job.dispatch.excludedRiderIds` (deduped; max 20 checked, service also enforces); excluded riders are skipped in `advanceWithJob` and reported as `adminExcluded [{riderId, reasonCode:'ADMIN_EXCLUDED'}]`; persisted across future start/redispatch cycles;
- cancels open offers (`cancelOpenOffers` default true -> `cancelReason:'admin_redispatch'`; when false only excluded riders' open offers are cancelled with `cancelReason:'admin_candidate_excluded'`); expired offers handled by server-clock sweep;
- `resetWave` default true resets clock/wave to wave 1, increments `redispatchCount`, clears `exhaustedAt`/`lastReason`, persists state; transitions `booked`/`no_rider_found`/`cancelled_by_rider` -> `searching_rider`;
- audits `delivery.dispatch.redispatch_requested` (before/after exclusions, wave, reset flags, cancelled/expired counts) and then runs normal wave dispatch (same hard gate/score/rules; no bypass);
- ops service adds audit `delivery.job.redispatch` (admin actor/reason/offer ids/adminExcluded/notifications) and notifies customer `delivery.job.redispatched` when customer identity exists; returns `DeliveryRedispatchResultDto` shape incl. `dispatchedOffers/activeOffers/expiredOffers/cancelledOffers/alreadyOffered/adminExcluded/excluded/backhaulExcluded/policy/notifications`.

## 5. Schema / contract changes

- No new Mongoose collection/index changes; manifest remains **30 collections / 80 indexes / 110 ops**.
- Job state machine `TransitionDeliveryJobInput.adminReassign?` additive flag; existing normal transitions/lease guards unchanged.
- Route manifest: +2 admin routes (`GET /admin/delivery/jobs/{id}/candidates`, `POST /admin/delivery/jobs/{id}/redispatch`) -> **86 routes / 74 paths / 108 schemas**; `openapi:delivery:check` green and generated frontend types refreshed.
- Notification catalog: added direct-only events `delivery.job.reassigned` and `delivery.job.redispatched` (category dispatch, `notifyOnPublish:false`, admin delivery deep link); existing catalog tests stay green.

## 6. Verification

| Check | Result |
|---|---|
| `jest delivery-dispatch-ops` | **11 passed** |
| `jest delivery` | **21 suites / 255 tests passed** |
| `jest notification-events` | **5 passed** |
| `npm run openapi:delivery:check` | exit 0, 86 routes / 74 paths / 108 schemas, contract lint 84 required routes OK, frontend types regenerated |
| `npm run build` | exit 0 |
| `quality-gate.mjs static` | 3/3 gates green |

Coverage highlights in `delivery-dispatch-ops.spec.ts`:
- manual reassign happy path: old assignment reassigned/inactive/lease revoked, target assignment/lease issued, old availability released IDLE, target BUSY, open offer cancelled, job snapshot/timeline/event/outbox/audit `delivery.job.reassign`, 3 notifications (old rider/new rider/customer) with distinct idempotency keys and no lease token leak; old lease rejected `ASSIGNMENT_LEASE_REVOKED` by `assertAssignmentLease` + job transition while new lease validates;
- reassign from `searching_rider` (no old rider -> new rider + customer notified) and from `en_route_pickup` resetting to `rider_assigned` with version/timeline;
- `revokeOldLease=false`: old assignment inactive without revoked timestamp; old lease rejected `ASSIGNMENT_NOT_ACTIVE`;
- notification failure best-effort reporting + reassign still consistent;
- standalone compensation on simulated job transition failure restores old assignment/availability/offers and deletes new assignment, no reassign audit/notifications;
- validation matrix: 400 malformed ids/reason, 404 missing/cross-tenant job/rider, 409 non-reassignable status, same rider, blocked/suspended/pending-KYC/cooldown/penalty target, target active assignment, missing/offline/not-accepting/BUSY availability;
- job list tenant scoping + status/q/zone/date filters; rich detail timeline/offers/assignments/proof/lease without lease token; cross-tenant 404;
- candidate preview wave/limit filtering, prior-offer annotation, manually excluded omitted from rank, waveFiltered + gate-excluded reasons, no offer mutation;
- redispatch control persists exclusions, cancels open offers, resets wave/redispatchCount, skips admin-excluded and prior-offered riders, dispatches next candidate, audits both dispatch + ops entries, notifies customer; restart from `no_rider_found`; assigned/terminal rejects; invalid input rejects;
- controller contract: Idempotency-Key validation/delegation for reassign + redispatch, list/detail/candidates delegation, and route metadata coverage for all manifest `/admin/delivery/jobs*` routes.

## 7. Follow-ups

- Track 4.5 / 5.10: rider PWA inbox should resolve `delivery.job.reassigned` notifications via `data.recipientType='rider'`/`recipientRiderId` once rider auth maps to device/user channels; current notification service seam is exercised/tested in-app.
- Chunk 7.1 admin live-ops console consumes these endpoints; Chunk 7.3 adds IDOR/RBAC suite over cross-tenant admin calls (tenant scoping already enforced in service).
- Extend `verify-dispatch-concurrency.js` with an explicit reassign-vs-old-rider-lease race scenario if desired; current 3.7 tests cover old-lease rejection and reassign compensation deterministically.

## 8. Track 7.1 live ops board

`GET /api/v1/admin/delivery/ops/live` (Chunk 7.1, `settings.manage`, tenant-scoped, read-only) projects the same tenant `deliveryjobs`, `rideravailability`, `riders` and `servicezones` data into the admin live-ops console: online/idle/busy/paused riders, stale-GPS alerts, pending jobs with dispatch/pickup/delivery SLA timers and a zone demand heatmap. Manual reassign in the `/admin/delivery/ops` UI calls the existing 3.7 `POST /admin/delivery/jobs/{id}/reassign` path unchanged (Idempotency-Key + reason, old lease revoke, offer cancellation, party notifications and `delivery.job.reassign` audit). See `docs/delivery/ADMIN-LIVE-OPS.md` for projection rules, thresholds and verification.