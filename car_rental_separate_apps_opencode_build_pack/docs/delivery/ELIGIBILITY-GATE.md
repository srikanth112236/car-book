# Hard Eligibility Gate Service (Chunk 3.2)

Date: 19 Dec 2026
Status: **Track 3 / Chunk 3.2 complete - pure Section 7.1 eligibility matrix + DB-backed rider gate service verified for every failing condition**

Sources of truth:
- Pure matrix/rules: `car-rental-backend/src/delivery/riders/rider-eligibility.ts`
- DB-backed service: `car-rental-backend/src/delivery/riders/rider-eligibility.service.ts`
- Supporting schemas: `src/delivery/riders/schemas/rider-vehicle.schema.ts`, `rider-document.schema.ts`, `rider-subscription.schema.ts` (+ existing `rider.schema.ts`, `rider-availability.schema.ts`, `dispatch/schemas/delivery-assignment.schema.ts`)
- Module: `src/delivery/riders/delivery-riders.module.ts` (now also registers `DeliveryAssignment` + the three supporting schemas and provides/exports `RiderEligibilityGateService`)
- Tests: `car-rental-backend/src/delivery/riders/rider-eligibility.spec.ts`

---

## 1. Policy / config

| Env | Default | Clamp / semantics |
|---|---|---|
| `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` | **45** | 5–300; heartbeat older than limit (or missing/future >5s) blocks |
| `DELIVERY_LOCATION_MAX_ACCURACY_M` | **150** | 10–5000; `accuracyM` missing or greater blocks |
| `DELIVERY_BATCHING_ENABLED` | **false** | explicit opt-in for chained/batching offers; default strictly zero active jobs |
| `DELIVERY_CHAIN_MAX_DISTANCE_KM` | **0.5** | 0–5 km from rider to current active drop |
| `DELIVERY_CHAIN_MAX_ETA_MIN` | **2** | 0–30 min to current active drop |
| wave limits | wave 1: 2 km / 8 min; wave 2: 5 km / 20 min; wave 3: 10 km / 40 min | overridable via `options.waveLimits`; job.wave clamped 1–3 |

Defaults/requirements exportable: `DEFAULT_REQUIRED_KYC_DOCUMENTS = ['aadhaar','pan','driving_licence','selfie']`, `DEFAULT_REQUIRED_VEHICLE_DOCUMENTS = ['rc','insurance','puc']`, valid document statuses `verified|approved`. All optional overrides (`heartbeatMaxAgeSec`, `locationMaxAccuracyM`, `allowBatching`, `chainMaxDistanceKm`, `chainMaxEtaMin`, `requireDropZone`, `requiredKycDocuments`, `requiredVehicleDocuments`, `requireDocuments`, `allowGrace`, `allowCancelledAtPeriodEnd`, `waveLimits`) are supported on `RiderEligibilityOptions`.

## 2. Eligibility matrix (every condition must pass)

Each failing condition adds a `blockingReason { code, category, message, detail? }`; all failures are collected (deterministic order) and `eligible` is true only when zero blockers exist. Result includes `reasonCodes[]` (unique), per-category `checks` (`passed`, `codes`), `warnings[]` (grace/renewal_due/cancelled-at-period-end allowed with note), evaluated policy snapshot.

| Category | Condition | Blocking code(s) |
|---|---|---|
| profile | rider exists / same company | `RIDER_NOT_FOUND`, `RIDER_COMPANY_MISMATCH` |
| profile | rider active, not suspended (`suspended` flag or `status=suspended`) | `RIDER_NOT_ACTIVE`, `RIDER_SUSPENDED` |
| profile | KYC approved | `KYC_NOT_APPROVED` |
| documents | no document rows supplied → rider snapshot `documentsVerified` / `documentsExpireAt` | `DOCUMENTS_NOT_VERIFIED`, `DOCUMENTS_EXPIRED` |
| documents | **when `requireDocuments` (default true)**: for each required KYC + vehicle doc type, at least one `verified`/`approved` copy attached to rider or selected vehicle and not expired at job start | `DOCUMENT_MISSING`, `DOCUMENT_NOT_APPROVED`, `DOCUMENT_EXPIRED` (detail `type`) |
| subscription | exists and status allowed: `active`, `renewal_due`, `grace` (within `graceEndsAt`), `cancelled_at_period_end` (within `endsAt`); other statuses (`none/scheduled/past_due/expired/admin_suspended`) block; `allowGrace`/`allowCancelledAtPeriodEnd` can disable | `SUBSCRIPTION_INACTIVE` |
| subscription | company matches job | `SUBSCRIPTION_COMPANY_MISMATCH` |
| subscription | `startsAt <= jobStart <= effectiveEnd` (`graceEndsAt` for grace, else `endsAt`) | `SUBSCRIPTION_NOT_STARTED`, `SUBSCRIPTION_EXPIRED` |
| subscription | if `zoneIds` non-empty, covers pickup and drop zone (`requireDropZone` default true; empty = all zones) | `SUBSCRIPTION_ZONE_NOT_COVERED` |
| subscription | if `vehicleClasses` non-empty, includes job class (empty = all classes) | `SUBSCRIPTION_CLASS_NOT_COVERED` |
| subscription | fair-use quota: if `jobQuotaFairUse`/`jobQuota`/`quota` present and `jobsUsed >= quota` (undefined/null = unlimited) | `FAIR_USE_QUOTA_EXCEEDED` |
| vehicle | selected vehicle exists/active, same company, job class matches vehicle *and* rider profile enables class | `VEHICLE_MISSING`, `VEHICLE_INACTIVE`, `VEHICLE_COMPANY_MISMATCH`, `VEHICLE_CLASS_MISMATCH`, `RIDER_VEHICLE_CLASS_NOT_ENABLED` |
| vehicle | parcel `weightKg <= capacityKg`, `volumeCbm <= capacityCbm` (missing/invalid/<=0 `capacityCbm` when parcel has volume fails closed with `VEHICLE_CAPACITY_VOLUME_MISSING`; real shortfall is `VEHICLE_CAPACITY_VOLUME_EXCEEDED`; exact equality passes) | `VEHICLE_CAPACITY_WEIGHT_EXCEEDED`, `VEHICLE_CAPACITY_VOLUME_MISSING`, `VEHICLE_CAPACITY_VOLUME_EXCEEDED` |
| availability | online status `ONLINE`/`IDLE` (`BUSY` only allowed with explicit batching), same company, `acceptingJobs === true` | `RIDER_OFFLINE`, `AVAILABILITY_COMPANY_MISMATCH`, `NOT_ACCEPTING_JOBS` |
| availability | heartbeat present and age `<= heartbeatMaxAgeSec` (not future >5s) | `HEARTBEAT_STALE` |
| location | valid `geo` GeoJSON or `lat/lng`; `accuracyM` finite and `<= 150` default; not `stale` and `lastLocationAt` fresh; `mockLocationFlagged !== true` | `LOCATION_MISSING`, `LOCATION_INACCURATE`, `LOCATION_STALE`, `LOCATION_SPOOFED` |
| workload | active assignments count (`activeAssignments` rows with `isActive=true`/active status, or explicit `activeJobCount`) is 0; >1 always blocks; ==1 blocks unless batching enabled; batching requires active job status `in_transit`/`arrived_drop` (if present) and chain metrics `<=` limits | `MULTIPLE_ACTIVE_JOBS`, `RIDER_ALREADY_ON_ACTIVE_JOB`, `ACTIVE_JOB_NOT_NEAR_COMPLETION`, `CHAIN_DISTANCE_TOO_FAR`, `CHAIN_ETA_TOO_HIGH` |
| restrictions | no current cooldown / penalty hold / support block | `COOLDOWN_ACTIVE`, `PENALTY_HOLD_ACTIVE`, `SUPPORT_BLOCKED` |
| zone | route serviceable, service zone active, rider `zoneIds` covers pickup/drop zones (if job has zones) | `ROUTE_NOT_SERVICEABLE`, `SERVICE_ZONE_INACTIVE`, `RIDER_ZONE_NOT_COVERED` |
| wave | when `distanceToPickupKm`/`etaToPickupMin` supplied, within current wave limits | `WAVE_DISTANCE_EXCEEDED`, `WAVE_ETA_EXCEEDED` |

Grace/failed-renewal note: a new offer requires an active/grace/cancelled-at-period-end subscription covering the job start; an already in-flight job can still complete (gate only blocks new offers, as required by the Plan/Chunk 5.7 rule).

## 3. Supporting schemas (manifest parity)

Added for real gate data (all collection/index definitions match the existing manifest — no manifest count change: **30 collections / 80 indexes / 110 ops**):
- `ridervehicles` (`RiderVehicle`): `vehicleId`, `riderId`, `companyId`, `vehicleClass`, uppercase `registrationNumber` (pre-validate), `capacityKg` 1–3000, `capacityCbm` required (`> 0`, ≤ 100 on create/update; legacy rows without it remain readable and fail closed for volume parcels / online readiness with `VEHICLE_CAPACITY_VOLUME_MISSING`), make/model, `status` (`active|inactive|suspended|expired`), `documentIds[]`, `verifiedAt?`; indexes `ux_ridervehicles_company_registration` unique `{companyId, registrationNumber}`, `ix_ridervehicles_rider_class_status` `{riderId, vehicleClass, status}`.
- `riderdocuments` (`RiderDocumentRecord` class): `documentId`, `riderId`, `companyId`, `vehicleId?`, `type` (`RIDER_DOCUMENT_TYPES`), `status` (`pending|verified|approved|rejected|expired`), `numberMasked?`, `fileReference`, `expiresAt?`, `verifiedAt?`, `rejectionReason?`, `uploadedAt`; indexes `ix_riderdocuments_rider_type` `{riderId, type}`, `ix_riderdocuments_company_status_expiry` `{companyId, status, expiresAt}`.
- `ridersubscriptions` (`RiderSubscription`): `subscriptionId`, `riderId`, `companyId`, `planCode`, `durationType`, `durationHours?`, `status` (`scheduled|active|renewal_due|grace|past_due|expired|cancelled_at_period_end|admin_suspended`), `startsAt`, `endsAt`, `graceEndsAt?`, `autoRenew`, `jobsUsed`, `jobQuotaFairUse?`, `vehicleClasses[]`, `zoneIds[]`, commission/priority/price/gst; indexes `ux_ridersubscriptions_subscription_id` unique, `ux_ridersubscriptions_one_active_per_rider` unique partial `{status:'active'}`, `ix_ridersubscriptions_rider_ends` `{riderId, endsAt:-1}`.
- `RiderAvailability` gained `mockLocationFlagged` boolean default false (spoof guard; manifest indexes unchanged).

## 4. `RiderEligibilityGateService`

- `evaluate(candidate, job, options?)`: synchronous pure evaluation (no DB I/O).
- `checkRiderForOffer(riderId, job, options?, metrics?)`: loads in parallel (tenant-scoped `{riderId, companyId}`):
  - rider (`findOne().lean()`), availability (`findOne().lean()`), vehicles (`find().lean()`), documents (`find().lean()`), subscriptions (`find().lean()`), active assignments (`find({..., isActive:true}).lean()`);
  - vehicle selection: pinned `rider.activeVehicleId` (fails closed if pinned row inactive/missing), else first active matching job class → first active → first matching class → first row;
  - subscription selection: priority `active > renewal_due > grace > cancelled_at_period_end > scheduled > past_due/expired/admin_suspended`, tie-break latest `endsAt`; no subscription rows → `undefined` so pure evaluator falls back to rider snapshot fields;
  - missing rider returns `eligible:false` with `RIDER_NOT_FOUND` (no throw); invalid riderId/company/vehicleClass throws 400.
  - optional `metrics { distanceToPickupKm, etaToPickupMin, chainDistanceToDropKm, chainEtaToDropMin }` passed to the pure evaluator for wave/chain checks.
- `assertRiderEligibleForOffer(...)`: returns result when eligible; otherwise throws **409 `{ code:'RIDER_NOT_ELIGIBLE', riderId, jobId?, reasonCodes, blockingReasons, checks }`**.

## 5. Verification

| Check | Result |
|---|---|
| `jest rider-eligibility` | **18 passed** |
| `jest delivery` | **16 suites / 203 tests passed** |
| `npm run build` | exit 0 |
| `quality-gate.mjs static` | 3/3 gates green |

Coverage highlights in `rider-eligibility.spec.ts`:
- policy defaults/env overrides/clamps + custom options/wave overrides;
- fully eligible candidate (all categories pass, boundaries: heartbeat 45s, accuracy 150m, weight/volume exact capacity, wave 2km/8min, IDLE status, geo without lat/lng);
- **every failing condition blocks** with expected code/category: rider missing/wrong company/not-active/suspended/pending KYC; missing/not-approved/expired document per required type, wrong-vehicle doc, snapshot fallback (unverified/expired) and `requireDocuments:false`; subscription null/undefined fallback/none/scheduled/past_due/expired/admin_suspended, company/start/end/grace/cancelled-period-end variants, zone/class coverage (incl. drop-zone + `requireDropZone:false` + empty=all), quota boundary/unlimited, rider snapshot fallback; vehicle missing/inactive/expired/company/class/rider-class + weight/volume exact-boundary/over-capacity; availability missing/offline/paused/busy/IDLE, company mismatch, acceptingJobs false, heartbeat missing/45s boundary/46s/custom/env; location missing/invalid/accuracy 150/151/custom/stale/lastLocationAt/mock flagged; workload 1 active, 2 active, explicit count, inactive history ignored, batching disabled/BUSY, batching enabled near-status/chain distance 0.5 boundary/over, ETA 2 min boundary/over, missing metrics, custom/env chain limits; cooldown/penalty/support; route/zone inactive, rider zone pickup/drop gaps + boundary; wave 1/2/3 limits, NaN distance, clamped wave 9, overrides, omitted metrics; multi-failure aggregation with duplicate reason code collapse;
- service wiring: tenant-scoped filter calls, vehicle/subscription selection, pinned vehicle fail-closed, snapshot fallback when no subscription rows, DB-loaded documents/active assignments, batching metrics, missing rider, invalid inputs, `assertRiderEligibleForOffer` 409 payload;
- manifest parity for all three new supporting schemas + one-active-subscription partial unique index.

## 6. Follow-ups
- Chunk 3.3 matching score engine will call `checkRiderForOffer` as the hard gate before scoring candidates and use `scoreBreakdown` fields.
- Chunk 3.4 wave dispatch will pass `metrics` and wave number; Chunk 5.2/5.5/5.6 will extend the supporting vehicle/document/subscription schemas and lifecycle APIs.
