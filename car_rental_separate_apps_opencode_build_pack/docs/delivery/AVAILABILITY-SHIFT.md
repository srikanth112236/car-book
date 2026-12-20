# Rider Availability / Shift State Machine + Heartbeat (Chunk 5.4)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Sections 10.2 / 11.2 + Track 5 Chunk 5.4
Status: **DONE**

## Delivered

- `RiderAvailabilityController` (`DeliveryRidersModule`) implements the manifest routes:
  - `POST /api/v1/rider/availability/online` -> `200 RiderAvailabilityStateDto`, riderBearer only, required `Idempotency-Key`.
  - `POST /api/v1/rider/availability/offline` -> `200 RiderAvailabilityStateDto`, riderBearer only, required `Idempotency-Key`.
  - `POST /api/v1/rider/availability/pause` -> `200 RiderAvailabilityStateDto`, riderBearer only, required `Idempotency-Key`.
- `RiderAvailabilityService` + pure `rider-availability.rules.ts` state machine; additive metadata fields on `rideravailability` (`pausedAt`, `pausedFromStatus`, `pauseReason`, `offlineReason`; existing `offlineAt`, `autoOfflineFromStatus`, `lastHeartbeatAt`, etc.).
- Rider UI building blocks in `car-rental-frontend/src/features/rider/`:
  - `components/RiderAvailabilityPanel.tsx` (status pill, heartbeat freshness, checklist blockers, Go online/Resume, Pause offers, Go offline, honest disabled states + error alert);
  - `api/rider-availability.api.ts` (riderBearer calls to `/rider/me`, online/offline/pause with `Idempotency-Key`, location heartbeat ping);
  - `lib/rider-availability-view.ts` (status labels, 45s heartbeat staleness helper, blocker labels, action enablement rules).

## State machine

| Action | From | Result | Rules |
|---|---|---|---|
| `online` | any | `ONLINE` (no active job) or `BUSY` (active job), `acceptingJobs=true` | **Requires onboarding checklist pass** (`evaluateRiderOnboardingReadiness`): active rider/KYC, complete profile/emergency contact, zones, active vehicle/class, valid unexpired KYC+vehicle documents, valid shift-start selfie. Failure -> `409 ONLINE_CHECKLIST_FAILED` with `canGoOnline:false`, `blockingReasons`, `blockingDetails`; availability row is not mutated. |
| `pause` | `ONLINE`/`IDLE` | `PAUSED`, `acceptingJobs=false`, `pausedFromStatus` saved | Stops new offers only. |
| `pause` | `BUSY` with active job | remains `BUSY`, `acceptingJobs=false` | Stops new offers without dropping the active job. |
| `pause` | `OFFLINE`/missing | rejected `409 RIDER_OFFLINE` | Must be online to pause. |
| `online` | `PAUSED` | `ONLINE` (or `BUSY` if active job), `acceptingJobs=true` | Same checklist gate; clears pause fields; resumes offers. |
| `offline` | `ONLINE`/`IDLE`/`PAUSED` | `OFFLINE`, `acceptingJobs=false`, `offlineAt=now` | Blocked while an active job exists (`409 ACTIVE_JOB_IN_PROGRESS` with `activeJobId`). |
| `offline` | already `OFFLINE` | same state | Idempotent; does not create a row when none exists. |

- Active job detection checks `availability.activeJobId`/`activeAssignmentId` and an `isActive:true` `deliveryassignments` row for the rider/company.
- Repeating `online` while already in the same target state (no geo seed, no stale pause/offline flags) is a no-op: no version bump, no audit/presence spam.
- `RiderAvailabilityStateDto` adds optional `version`, `stale`, `offlineAt`, `pausedAt` in addition to `status`, `since`, `heartbeatAt`, `acceptingJobs`.
- Tenant/rider scoped from the rider bearer principal; missing rider -> `404`; missing identity -> `403`.
- Audit actions (PII-free): `delivery.rider.availability.online`, `.offline`, `.paused` with before/after status/acceptingJobs/activeJobId/heartbeatAt/locationSeeded/reason (+ checklist booleans on online). Presence events `rider:presence` publish to rider room and, when an active job exists, the job room.

## Location heartbeat + auto-offline

- `online` accepts optional `geo {lat,lng}` + required `accuracyM` when geo is present:
  - validates coordinates and accuracy (`<= DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M`, default 50 m; above -> `422 LOCATION_INACCURATE`);
  - seeds `lat/lng/accuracyM/geo/h3r8/h3r9`, `lastLocationAt=now`, `lastHeartbeatAt=now`, `stale=false` so the rider is immediately eligible after the first GPS fix;
  - without geo the rider still transitions `ONLINE`, but no heartbeat exists until `POST /rider/location` pings arrive; the stale-presence sweep will auto-offline an online rider with missing/stale heartbeat.
- Subsequent heartbeats use existing `POST /rider/location` (Chunk 4.3): accuracy/spoof/timestamp/sequence/speed/teleport validation, adaptive throttle hints, `lastHeartbeatAt` update, and SOS location sharing (Chunk 5.3).
- Existing auto-offline sweep (`RiderLocationService.sweepStalePresence`, `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` default 45s, sweep interval default 15s) marks `ONLINE/IDLE/BUSY` rows with stale/missing `lastHeartbeatAt` as `OFFLINE`, `acceptingJobs=false`, `stale=true`, `autoOfflineFromStatus=<previous>`, preserves an active job's `activeJobId`/`activeAssignmentId`, and publishes `rider:presence` OFFLINE (`reason: 'heartbeat_timeout'`) to rider/job rooms. A later fresh ping restores the prior online/busy state (Chunk 4.3 behavior).
- Exit check covered in `rider-availability.spec.ts`: go online with seeded heartbeat -> sweep at +40s keeps ONLINE -> sweep at +46s marks OFFLINE (`autoOfflineFromStatus: 'ONLINE'`) and publishes timeout presence.

## UI (Chunk 5.4 building block)

- `RiderAvailabilityPanel` renders live status, GPS heartbeat freshness (`data-heartbeat-stale`), checklist blockers from `/rider/me` (`data-blocker-code`), and action buttons whose disabled state matches server rules:
  - Go online / Resume offers only enabled when `me.canGoOnline === true`;
  - Pause enabled for `ONLINE`/`IDLE` or `BUSY` with `acceptingJobs !== false`;
  - Offline enabled for `ONLINE`/`IDLE`/`PAUSED` (not while `BUSY`/offline).
- `riderAvailabilityApi` sends `Authorization: Bearer <rider token>` plus caller-provided `Idempotency-Key` on every shift action and surfaces `RiderApiError` with `status/code/payload.blockingReasons`.
- The component/API are not mounted on a route yet: the rider auth/PWA shell and screens land in **Chunk 5.10**, which will pass the rider access token and live `/rider/me` state into this panel. Covered by Vitest render + API tests (no unauthenticated fake route).

## Contract / schema / env

- Manifest routes already existed; implementation adds no routes/schemas: OpenAPI remains **88 routes / 76 paths / 115 schemas**; frontend delivery types regenerated.
- `rideravailability` additive fields only; no new collections/indexes -> manifest remains **31 collections / 82 indexes / 113 ops**.
- No new env vars: heartbeat threshold/sweep cadence use existing `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS`, `DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M`, `DELIVERY_LOCATION_PRESENCE_SWEEP_INTERVAL_MS`.

## Subscription gate note

- D4's active-plan dispatch gate and fair-use quota are **Chunk 5.7** (plan catalog/purchase are 5.5/5.6). This chunk's online checklist enforces the onboarding/selfie/document/vehicle checklist; the dispatch eligibility gate remains the offer-time authority and will add the plan/quota checks in 5.7.

## Verification

- New `npx jest --runInBand rider-availability`: **1 suite / 7 tests passed** (pure state machine; online checklist + geo seed + idempotent no-op; blocked online expiry/selfie without mutation; pause/resume/offline + active job guards; geo validation/inactive/missing rider; stale heartbeat sweep auto-offline; controller guard/idempotency metadata).
- Full `npx jest --runInBand delivery`: **33 suites / 354 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend delivery types regenerated.
- Frontend `npm test`: **44 files / 201 tests passed** (new `rider-availability.test.ts` 4 tests: helpers, panel render states, API bearer/idempotency/error); frontend `tsc --noEmit` exit 0.
- Static quality gate: **3/3 green**.

## Honest limits / next chunks

- Subscription plan purchase/active-plan checklist is deferred to Chunks 5.5-5.7 per plan ordering; the offer-time eligibility gate remains authoritative.
- Auto-offline recovery still relies on the next accepted fresh location ping restoring the previous online/busy status (Chunk 4.3); if docs/selfie expired meanwhile, the dispatch eligibility/checklist still blocks offers/next online.
- Rider PWA login/routes/screens and periodic heartbeat scheduling UI are Chunk 5.10; this chunk supplies the panel, client and pure helpers.
