# Admin Delivery Live Ops Console (Chunk 7.1)

Date: 20 Dec 2026
Status: **Track 7 / Chunk 7.1 complete - admin live ops console, zone demand heatmap, rider availability board, SLA timers, stale-GPS alerts, job detail drawer and audited manual reassign UI**

Sources of truth:
- Backend rules: `car-rental-backend/src/delivery/dispatch/ops-live.rules.ts`
- Backend ops service: `car-rental-backend/src/delivery/dispatch/delivery-dispatch-ops.service.ts` (`opsLive`, `listJobs`, `getJobDetail`, `reassignJob`)
- Backend controller: `car-rental-backend/src/delivery/dispatch/delivery-dispatch-ops.controller.ts` (`GET /admin/delivery/ops/live`)
- Contracts: `src/delivery/contracts/response.dto.ts` (`DeliveryOpsLiveDto`), `src/delivery/contracts/dto-registry.ts`, `src/delivery/contracts/delivery-route-manifest.ts`
- Frontend API + helpers: `car-rental-frontend/src/features/delivery-admin/api/delivery-ops.api.ts`
- Frontend page: `car-rental-frontend/src/features/delivery-admin/pages/DeliveryLiveOpsPage.tsx`
- Frontend wiring: `src/app/router.tsx` (`/admin/delivery/ops`), `src/app/nav.ts` (`Bookings > Delivery live ops`), `src/app/route-permissions.ts` (`deliveryOpsLive: 'settings.manage'`)
- Tests: `src/delivery/dispatch/delivery-dispatch-ops.spec.ts`, `src/delivery/dispatch/ops-live.rules.spec.ts`, `car-rental-frontend/src/features/delivery-admin/api/delivery-ops.api.test.ts`, `car-rental-frontend/e2e/ui-delivery-admin-live-ops.spec.ts`
- Docs: `docs/delivery/DISPATCH-OPS.md` (existing 3.7 reassign/candidate controls reused), `API-CONTRACTS.md`, `DATA-MIGRATION-PLAN.md`, `ENV-CHECKLIST.md`

---

## 1. API surface

Route (manifest `adminDeliveryOpsLive`, staff bearer, `settings.manage`):

| Route | Idempotency | Behavior |
|---|---|---|
| `GET /api/v1/admin/delivery/ops/live` | none (read-only) | Tenant-scoped live projection: active riders, pending jobs with SLA timers, stale-GPS alerts, zone heatmap, aggregate summary, effective thresholds and `generatedAt` (`DeliveryOpsLiveDto`). No audit or notification side effects. |

Existing Chunk 3.7 admin endpoints are reused unchanged for job operations:
- `GET /admin/delivery/jobs` (tenant-scoped list)
- `GET /admin/delivery/jobs/{id}` (detail with timeline, offers, assignments/lease timestamps and proof; lease token never returned)
- `POST /admin/delivery/jobs/{id}/reassign` (required `Idempotency-Key`, reason + optional `revokeOldLease`; writes `delivery.job.reassign` audit, revokes/retires old lease, releases old rider availability, cancels open offers, notifies old rider/new rider/customer)

`DeliveryOpsLiveDto` now exposes:
`onlineRiders[]`, `pendingJobs[]`, `staleGpsAlerts[]`, `zoneHeatmap[]`, `summary`, `thresholds`, `generatedAt`.

## 2. Projection rules (`ops-live.rules.ts`)

Pure/deterministic helpers keep the projection unit-testable without I/O.

### Rider presence (`onlineRiders`, `staleGpsAlerts`)
- Included rows are tenant `rideravailability` rows with status `ONLINE`, `IDLE`, `BUSY`, `PAUSED` or an `activeJobId`; `OFFLINE` rows without an active job are omitted. Other tenants are excluded by the service query (`companyId` filter).
- `state`: `ONLINE -> online`, `IDLE -> idle`, `BUSY -> busy`, `PAUSED -> paused`.
- Rider fields: `riderId`, optional display `name` (`rider.fullName`) and `phoneMasked` only, availability status, `acceptingJobs`, active job/assignment IDs, lat/lng, accuracy, heading, battery, platform, heartbeat/location timestamps and ages, stale flag/reason codes, mock-GPS flag, active SOS flag (if `sosActiveUntil > now`), `zoneIds`, `vehicleClasses`.
- Stale GPS reasons (deterministic order):
  - `HEARTBEAT_MISSING` — no `lastHeartbeatAt`;
  - `HEARTBEAT_STALE` — heartbeat age > `staleAfterSec` or >5s in the future;
  - `LOCATION_MISSING` — no valid lat/lng (top-level or `geo.coordinates`);
  - `LOCATION_STALE` — `availability.stale === true` or `lastLocationAt` older than `staleAfterSec`/future >5s;
  - `LOCATION_SPOOFED` — `mockLocationFlagged === true`;
  - `LOCATION_INACCURATE` — `accuracyM > maxLocationAccuracyM`.
- `staleGpsAlerts` contains riders with at least one reason, carrying `primaryReason` (first in order), all `reasonCodes`, heartbeat/location ages, `staleAfterSec`, `accuracyM`/`maxAccuracyM`, coordinates and masked phone.
- Thresholds reuse existing dispatch policy envs: `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` (default 45, clamp 5-300) and `DELIVERY_LOCATION_MAX_ACCURACY_M` (default 150, clamp 10-5000).

### Pending jobs and SLA timers (`pendingJobs`)
- Statuses included: `booked`, `searching_rider`, `no_rider_found`, `rider_assigned`, `en_route_pickup`, `arrived_pickup`, `picked_up`, `in_transit`, `arrived_drop`, `rto_in_progress`, `disputed`.
- Each row includes job number/status/version context, vehicle class, rider id/name, total, payment mode, pickup zone/locality/city/pincode/drop locality/pincode, dispatch wave/start/redispatch count, waiting-timer state/deadline, pickup geo and SLA fields.
- SLA stage/deadline (configurable minutes):
  - `dispatch` (`booked|searching_rider|no_rider_found`): base `dispatch.startedAt ?? createdAt`, default 5m (clamp 1-60, `DELIVERY_OPS_DISPATCH_SLA_MINUTES`);
  - `pickup` (`rider_assigned|en_route_pickup|arrived_pickup`): base `schedule.pickupSlotAt ?? assignment.leaseIssuedAt ?? dispatch.startedAt ?? createdAt`, default 30m (clamp 5-240, `DELIVERY_OPS_PICKUP_SLA_MINUTES`);
  - `delivery` (picked up / in transit / arrived drop / RTO / disputed): base `timeline picked_up.at ?? dispatch.startedAt ?? createdAt`, default 60m (clamp 10-480, `DELIVERY_OPS_DELIVERY_SLA_MINUTES`).
- Emits `slaDeadline`, `slaRemainingSec`, `slaOverdueSec`, `slaBreached`; sorts breached first (most overdue first), then oldest `createdAt` first.
- `statusSince` uses the latest timeline entry for the current status.

### Zone demand heatmap (`zoneHeatmap`)
- Zones come from tenant `ServiceZone` rows (`servicezones`) plus zone IDs referenced by pending jobs/riders so unconfigured-but-referenced zones still appear.
- Per zone: active/name/city/bbox-derived `center` (or pickup-geo centroid when no bbox), `pincodeCount`, `onlineRiders`, `idleRiders`, `busyRiders`, `pausedRiders`, `staleRiders`, `pendingJobs`, `slaBreachedJobs`, `demandScore`, `demandLevel`.
- `demandScore = round2(pendingJobs * 2 + slaBreachedJobs * 3 + max(0, pendingJobs - idleRiders))`; `demandLevel = high` when score >= 10 or any SLA breach, `medium` when score >= 4, else `low`. Sorted by demand score desc then zone id.
- `summary`: active rider totals by state, stale alerts, pending/breached jobs, zone/high-demand counts and total demand score.

### PII discipline
- Live board emits only rider display name and masked phone; raw phone numbers, full address lines, customer contacts and lease tokens are never included in the projection. Backend test asserts serialized output excludes fixtures for raw phone, contact phone, address line, lease token and other-tenant IDs.

## 3. Backend implementation

- `DeliveryDispatchOpsService.opsLive(user, options?)` loads tenant-scoped pending `DeliveryJob` rows, `RiderAvailability`, referenced `Rider` profiles and tenant `ServiceZone` rows via `MongooseModule.forFeature` (`ServiceZone` added to `DeliveryDispatchModule`) then returns `buildOpsLiveBoard(...)`.
- `DeliveryDispatchOpsController` adds `@Get('ops/live') opsLive(user)` under existing `admin/delivery` controller, `settings.manage`, contract headers interceptor.
- Manual reassign UI calls the existing audited endpoint (`delivery.job.reassign`), so "audit on reassign" is enforced by the existing 3.7 transaction/audit flow and re-verified in the 7.1 flow test.

## 4. Frontend admin console

- New route `/admin/delivery/ops` (`DeliveryLiveOpsPage`) guarded by `ROUTE_PERMISSIONS.deliveryOpsLive` (`settings.manage`) with nav entry under **Bookings -> Delivery live ops**.
- API client `deliveryOpsApi`: `live()`, `listJobs(...)`, `getJob(id)`, `reassignJob(id, input, idempotencyKey)` sending `Idempotency-Key`; helper validators/formatting (`validateReassignInput`, `slaTimerView`, `formatOpsDuration`, `isReassignableStatus`, `staleReasonLabel`, `newOpsIdempotencyKey`).
- Page sections:
  - summary metrics (active riders by state, pending/breached jobs + thresholds, stale alerts, high-demand zones);
  - stale GPS alert cards with reason badges, ages and accuracy context;
  - zone heatmap cards with demand-level styling (`data-demand`), pending/breached/stale counts and online/idle/busy/paused supply mix;
  - rider columns for Online / Idle / Busy / Paused with stale badges and active job indicators;
  - pending job list with live SLA countdown ticking every second from `slaDeadline`, overdue styling and job open action;
  - job detail drawer: pickup/drop areas, timeline, assignment/lease metadata, offers, proof summary, and manual reassign form (target rider ID, reason, revoke-old-lease checkbox, client validation matching backend, `Idempotency-Key` shown, success/error status, live refresh after success);
  - auto-refresh every 20s plus manual refresh; loading skeletons and accessible error/retry states.
- Avoids native `<select>`/date inputs; uses shared Input/Textarea/Checkbox/Button/Card/Drawer/Badge.

## 5. Schema / contract / env changes

- No new collections or indexes; manifest remains **37 collections / 106 indexes / 143 ops** (rollback OK).
- `DeliveryOpsLiveDto` expanded with `zoneHeatmap`, `summary`, `thresholds`; OpenAPI remains **118 routes / 103 paths / 138 schemas** (lint 84 required routes OK); frontend `delivery-api-types.ts` regenerated.
- Env additions:
  - `DELIVERY_OPS_DISPATCH_SLA_MINUTES=5` (clamp 1-60)
  - `DELIVERY_OPS_PICKUP_SLA_MINUTES=30` (clamp 5-240)
  - `DELIVERY_OPS_DELIVERY_SLA_MINUTES=60` (clamp 10-480)
  - Existing `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` and `DELIVERY_LOCATION_MAX_ACCURACY_M` are reused for stale GPS detection.

## 6. Verification

| Check | Result |
|---|---|
| `npx jest --runInBand src/delivery/dispatch/delivery-dispatch-ops.spec.ts src/delivery/dispatch/ops-live.rules.spec.ts` | **2 suites / 17 tests passed** |
| Full `npx jest --runInBand delivery` | **45 suites / 463 tests passed** |
| `npm run build` / `npx tsc --noEmit` (backend, frontend) | exit 0 |
| `npm run openapi:delivery:check` | exit 0 — 118 routes / 103 paths / 138 schemas, lint 84 required routes OK, frontend types regenerated |
| `node scripts/delivery-migrations.js plan` / `rollback-check` | 37 collections / 106 indexes / 143 ops, rollback OK |
| Frontend `npx vitest run` | **47 files / 217 tests passed** |
| Playwright `e2e/ui-delivery-admin-live-ops.spec.ts` | **2 passed** (desktop + mobile mocked admin flow) |
| `quality-gate.mjs static` | **3/3 gates green** |

Coverage highlights:
- Backend rules tests cover env clamps/defaults, stale reason classification (missing/stale/future/spoofed/inaccurate), dispatch/pickup/delivery SLA computation and phone masking.
- Backend service tests cover tenant-scoped projection, online/idle/busy/paused classification, stale alert trigger rows, pending job SLA breach/countdown ordering, zone heatmap counts/centroid/demand level, summary, PII/secret exclusion, read-only behavior (no audit/notifications), configurable thresholds, cross-tenant isolation and live reflection of manual reassign with `delivery.job.reassign` audit.
- Controller contract test asserts `GET admin/delivery/ops/live` metadata and delegation alongside existing admin job route coverage.
- Frontend unit tests cover API paths/query strings, `Idempotency-Key` header on reassign, validation parity, SLA countdown formatting and helper behavior.
- Playwright admin E2E covers summary/stale alerts/zone heatmap/rider states/SLA timer, job detail drawer, client validation, reassign POST with reason + Idempotency-Key, success state and live board refresh on desktop and mobile viewports.

## 7. Follow-ups

- Chunk 7.2 builds the rider admin directory/plan/payout management screens on top of the same admin delivery API patterns.
- Chunk 3.7 candidate preview/redispatch endpoints are not surfaced in the 7.1 page yet; wire candidate preview + click-to-reassign when 7.4 fraud/abuse tooling or ops feedback requests it.
- Live polling is 20s + 1s timer tick; consider subscribing to realtime ops room events when Track 7.5 observability/realtime admin presence lands.
