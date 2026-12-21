# Local Rides - App Skeleton Integration & Admin Live Ops Read Model (Phase 2.6)

Date: 20 Dec 2026
Status: **Phase 2.6 complete** — backend admin live rides read model (list/live snapshot + detail + reassign) and driver/rider + admin frontend skeletons wired to the Phase 2 APIs with a mocked coordinate map preview and dev geo provider.

## 1. Backend admin live ops read model (`RideOpsService`, `RideAdminOpsController`)

Routes (staff bearer + `rides.ops.manage` + `RIDES_ENABLED`, tenant-scoped by `user.companyId`):

| Method | Path | Response | Notes |
|---|---|---|---|
| GET | `/api/v1/admin/rides/live` | `RideLiveOpsSnapshotDto` | Read-only live snapshot: active rides in `searching_driver`, `driver_assigned`, `en_route_pickup`, `arrived_pickup`, `in_progress`, `arrived_drop`, `payment_pending`; counts (`active`, per-status counts, `waiting`, `staleGps`, `openOffers`); projected `activeRides` (ride/status/class/zone/customer/assigned rider+vehicle+assignment, safe pickup/drop point summary, lifecycle timestamps, dispatch wave/redispatch/offers/silentRematch, live waiting timer); `staleLocationRiderIds` from `rideravailability` stale / mocked / older than `RIDE_STALE_LOCATION_SECONDS` (default 60, clamp 10-600). |
| GET | `/api/v1/admin/rides/:id` | `RideDetailDto` + additive timeline/events | Tenant-scoped ride DTO, immutable financial snapshot (`fareSnapshot`, `appliedSnapshot`, commission base, amounts due/paid, payment mode/status/payment, pass/waiver flags, cancellation/waiting snapshots), offers history, assignments history (lease timestamps/revoke reason, `hasLease`, raw `leaseToken` never returned), timeline, events, `ledgerEntries: []` placeholder for Phase 3. Missing/cross-tenant -> 404 `RIDE_NOT_FOUND`. |
| POST | `/api/v1/admin/rides/:id/reassign` | `RideDto` | Existing Phase 2.4 manual reassign (direct target with fresh lease or queue return to `searching_driver`) unchanged. |

Live snapshot is read-only (no audit writes). Waiting timers are computed from verified pickup arrival evidence (`evaluateRideWaitingCharge` with ride rate-card grace/rate) for `arrived_pickup` rides; frozen `ride.waiting` snapshots are used afterwards. No fabricated GPS/ETA values.

## 2. Driver/rider app skeleton (frontend)

- `car-rental-frontend/src/features/rider/api/rider-rides.api.ts`: rider-namespace client for `GET /rider/rides/offers`, `POST offers/:id/accept`, `POST offers/:id/decline` (reasonCode), `GET /rider/rides/active`, `POST :id/arrived-pickup`, `POST :id/pickup-verify`, `POST :id/arrived-drop`, `POST :id/drop-verify`, `POST :id/cancel`; every mutation sends a fresh `Idempotency-Key`; active ride returns `null` on 404 `RIDE_NOT_FOUND`.
- `car-rental-frontend/src/features/rider/lib/rider-rides-view.ts`: pure status labels/tones, action capability gates by status, paise formatter, OTP/cancel validation, `resolveRideDevGeo` and `buildRideDevMapPreview`.
- Mocked map / dev providers:
  - Map preview is a coordinate-only card labelled **"Dev map preview — coordinates only (no map provider configured)"** — it uses real pickup/drop coordinates from the ride and never fabricates coordinates.
  - Dev GPS provider via Vite env: `VITE_RIDES_DEV_PROVIDER=true`, `VITE_RIDES_DEV_LAT`, `VITE_RIDES_DEV_LNG`, optional `VITE_RIDES_DEV_ACCURACY_M`. If not explicitly configured, the page uses browser `navigator.geolocation`; missing browser geo/device permission surfaces a clear error (no fake success).
- `car-rental-frontend/src/features/rider/pages/RiderRideModePage.tsx`: route **`/rider/ride`** inside the existing RiderAppShell (uses existing `wh-rider-access-token`). Shows active offers with net earnings/expiry, accept/decline, active ride status, mocked map preview, arrive pickup/drop, pickup/drop OTP verify, cancel with reason.

Staging integration steps:
1. Deploy backend with `RIDES_ENABLED=true`, `RIDE_QUOTE_SECRET`, `RIDE_OTP_SECRET`, `RIDE_TRACKING_SECRET` (or non-prod dev fixtures), `RIDE_DEV_OTP_CODE=1234` for staging OTPs, routing provider fail-closed config (`DELIVERY_ROUTING_PROVIDER` etc), Redis for shared accept locks.
2. Seed zone + rate cards via admin APIs / `scripts/seed-ride-ratecards.js`.
3. Frontend set `VITE_API_URL` to staging API and optionally `VITE_RIDES_DEV_PROVIDER=true` + coordinates near a seeded zone for staging skeleton demos (behind staging env only; never production).
4. Rider OTP login yields rider token in `wh-rider-access-token`; open `/rider/ride`. Customer/portal flows use existing customer auth.

## 3. Admin frontend skeleton (frontend)

- `car-rental-frontend/src/features/rides-admin/api/rides-ops.api.ts`: `ridesOpsApi.live()`, `.getRide(id)`, `.reassign(id, input, idempotencyKey)`; helpers `isRideReassignableStatus`, `validateRideReassignInput`, `newRidesOpsIdempotencyKey`, `formatRideOpsDuration`, `formatRidePaise`.
- `car-rental-frontend/src/features/rides-admin/pages/RidesLiveOpsPage.tsx`: route **`/admin/rides/ops`** (nav entry "Rides live ops", permission `rides.ops.manage` via `ROUTE_PERMISSIONS.ridesOpsLive`). Shows counts, active rides table (status/class/driver/pickup→drop/waiting), stale GPS badges, detail panel (timeline/offers/assignments/financial summary) and manual reassign form (optional target driver, reason, note) with Idempotency-Key and refresh. **Phase 7.3 upgrade:** SLA targets/breach column, map preview, fare/ledger detail, ops cancel, dues/cap override panel, config screens - see `docs/rides/ADMIN-OPS-CONSOLE.md`.

Phase 7.3 addendum: `GET /admin/rides/:id` now populates `ledgerEntries` from `MobilityLedgerService.listRideEntries` (append-only ride entries; read failure stays additive `[]`); `RiderComplianceUpdateDto` adds `duesCaps`/`clearDuesCaps`; admin `GET /admin/rides/pass/config` exposes read-only env-resolved pass plan config. Contract now **84 routes / 73 paths / 104 schemas / 33 global error codes**.

## 4. Tests & verification (Phase 2.6)

- Backend: extended `src/rides/rides/ride-ops.service.spec.ts` (live snapshot counts/waiting/stale GPS/tenant isolation/read-only; detail financial/offers/assignments/timeline/events/no lease token leak/404/cross-tenant) and controller wiring spec (`live`/`detail` methods); rides suite **41 suites / 218 tests passed**; `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` green.
- Frontend: `src/features/rider/lib/rider-rides-view.test.ts` (5 tests) and `src/features/rides-admin/api/rides-ops.api.test.ts` (3 tests) -> **2 files / 8 tests passed** via Vitest; `npx tsc --noEmit` in `car-rental-frontend` green. Routes `/rider/ride` and `/admin/rides/ops`, nav entry, and `ROUTE_PERMISSIONS.ridesOpsLive='rides.ops.manage'` wired.

## 5. Phase 2 exit-gate status

- Race suite: covered by Phase 2.3 unit/in-memory concurrency specs (same offer/same ride race -> exactly 1 active assignment; same driver across rides -> exactly 1 active ride); real Mongo 100-concurrency harness for rides not run in this environment (no Mongo/Redis instance assumed).
- State machine exhaustive: Phase 2.2 16x16 transition matrix test green.
- Fake-clock unit tests: offer expiry, arrival geofence, waiting grace, stale GPS rejection green.
- E2E staging + load check at >=10x pilot peak: not executed here (requires staging deployment/infra); skeleton routes/dev providers documented above for staging wiring.
- Flag-off test: delivery suites untouched/regression green in Phase 2.1 baseline; `RIDES_ENABLED` default off.
