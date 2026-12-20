# Local Rides - Shared Mobility Dispatch Primitives + Ride Eligibility (Phase 2.1)

Date: 20 Dec 2026
Status: **Phase 2.1 complete** - generic dispatch primitives extracted into `src/mobility/dispatch/**`, delivery refactored to use them with full delivery regression green, and pure local-rides eligibility rules implemented (`src/rides/dispatch/ride-eligibility.ts`).

## 1. Shared primitives extracted (`src/mobility/dispatch/`)

| Module | Exports | Delivery integration |
|---|---|---|
| `eligibility.ts` | `DispatchEligibilityResult`, `DispatchEligibilityBlockingReason`, `DispatchEligibilityCategoryCheck`, `DispatchEligibilityGate<TCandidate,TContext,TResult,TOptions>`, `isDispatchEligible`, `DISPATCH_ELIGIBILITY_CATEGORIES` | `RiderEligibilityResult` is structurally compatible (regression type check); rides eligibility result implements the same contract |
| `weighted-score.ts` | `computeWeightedScore` (normalized 0..100 weighted average + rounded contributions + rawScore), `applyScorePenalty`, `compareScoredCandidates`, `roundFixed`, `clampScore` | `scoreRiderMatch` now uses `computeWeightedScore` (identical rounding/penalty math; delivery scoring specs unchanged and green) |
| `wave-policy.ts` | `resolveWavePolicy` (configurable env keys, wave windows 0-15/15-35/35-60s clamps, offer TTL 3-120s, micro-batch 2-3, max candidates 1-500, backhaul policy), `effectiveDispatchBatchSize`, `getWaveDefinition`, `resolveWaveAtElapsed`, `computeOfferExpiresAt`, `isOfferExpired`, constants | `resolveWaveDispatchPolicy` delegates to generic resolver with `DELIVERY_DISPATCH_*` env keys + delivery eligibility policy backhaul defaults; helper functions delegate to generic; delivery wave specs unchanged |
| `candidate-search.ts` | `extractLatLngPoint`, `buildH3CandidateFilter` (H3 r9 buckets + heartbeat freshness + status/acceptingJobs configurable fields, heartbeat clamped 5-300s, radius 0-50km) | `buildCandidateBucketFilter` delegates with delivery field/status/heartbeat config; regression test proves deep-equal filter/h3Cells/heartbeat/radius/pickup and identical validation errors |
| `accept-lock.ts` | `AcceptLockService` (Redis `SET key value PX ttl NX` + token-checked release + memory fallback, configurable prefix/env keys/clamps), `resolveLockDurationMs`, `buildAcceptLockKey` | `delivery/dispatch/rider-lock.service.ts` is now a thin adapter preserving public exports/constants/types/key format `lock:rider:{riderId}`, delivery env keys, `RiderLockHandle` shape and the `DELIVERY_ACCEPT_LOCK_TTL_MS`/`WAIT_MS` clamping; delivery lock specs unchanged |
| `lease.ts` | `resolveLeaseTtlSeconds` (configurable env key + defaults/clamps), `createAssignmentLease` (token `lease_<48hex>`, issuedAt/expiresAt), `validateAssignmentLease` (INACTIVE/REVOKED/TOKEN_MISMATCH/NOT_STARTED/EXPIRED), `revokeAssignmentLease` | `dispatch-accept` `resolveAssignmentLeaseTtlSeconds` delegates to generic resolver with `DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS` (default 3600, clamp 60-86400); regression test keeps parity |

Offer TTL/lifecycle helpers: `computeOfferExpiresAt(now, ttlSeconds)` and `isOfferExpired(expiresAt, now)` added for offer expiry handling (Phase 2.2/2.3).

## 2. Delivery regression evidence

- Delivery dispatch + rider eligibility suites: **9 suites / 93 tests passed** after wiring (`dispatch-race`, `delivery-dispatch-ops`, `dispatch-accept`, `wave-dispatch`, `rider-matching-score`, `ops-live.rules`, `rider-eligibility`, plus new mobility regression).
- Combined rides + mobility + delivery run: **84 suites / 752 tests passed** (169s).
- `mobility-dispatch.regression.spec.ts` (6 tests):
  - generic wave policy equals delivery output across defaults/env/overrides + helper parity (`effectiveDispatchBatchSize`, `getWaveDefinition`, `resolveWaveAtElapsed`);
  - generic lock key/ttl/wait resolvers equal delivery helpers; generic memory lock acquire/busy/release behaves identically;
  - generic lease resolver equals delivery env/clamp behaviour; token format/validators verified;
  - generic weighted score matches `scoreRiderMatch` raw score/contributions on a fixture + exact hand-computed check;
  - generic H3 candidate filter deep-equals `buildCandidateBucketFilter` (batching on/off, heartbeat env override) + identical validation messages;
  - delivery `RiderEligibilityResult` assignable to `DispatchEligibilityResult`.

## 3. Ride eligibility rules (`src/rides/dispatch/ride-eligibility.ts`)

Pure deterministic `evaluateRideRiderEligibility(candidate, context, options)` implementing the shared `DispatchEligibilityGate` (`rideEligibilityGate` adapter). No I/O; returns `{ eligible, riderId, rideId?, companyId, evaluatedAt, reasonCodes, blockingReasons, checks, warnings, policy }` with 12 categories: profile, documents, plan, vehicle, permits, availability, location, workload, restrictions, zone, compliance, wave.

| Check | Rules / blocking codes |
|---|---|
| Profile/KYC | company match (`RIDER_COMPANY_MISMATCH`), active/not suspended (`RIDER_NOT_ACTIVE`/`RIDER_SUSPENDED`), `kycStatus='approved'` (`KYC_NOT_APPROVED`), missing rider -> `RIDER_NOT_FOUND` |
| Documents | required rider docs default `['driving_licence']`, vehicle docs `['rc','insurance','puc']` (configurable); document rows validated for type/vehicleId/status verified|approved/expiry > start; snapshot fallback requires `documentsVerified=true` and funds non-expired; codes `DOCUMENT_MISSING`, `DOCUMENT_EXPIRED`, `DOCUMENT_NOT_APPROVED`, `DOCUMENTS_NOT_VERIFIED` |
| Earnings model | default `commission` (marginal 15/12/10 model, `commissionModeActive!==false` else `COMMISSION_MODE_INACTIVE`); `plan` requires subscription same company, status active/renewal_due/grace, started, ends/grace after start, optional zoneIds/vehicleClasses coverage -> `PLAN_INACTIVE`, `PLAN_NOT_STARTED`, `PLAN_EXPIRED`, `PLAN_ZONE_NOT_COVERED`, `PLAN_CLASS_NOT_COVERED`; unknown model -> `PLAN_INACTIVE` |
| Vehicle class/seats/AC | vehicle present/active/same company, `vehicleClass` exact match; min seats per class `BIKE 1, AUTO 3, CAB_MINI 4, CAB_PRIME 4, CAB_SUV 6` (`VEHICLE_SEATS_MISSING`, `VEHICLE_SEATS_INSUFFICIENT`); `context.requiresAc` requires `vehicle.isAC===true` (`VEHICLE_AC_REQUIRED`) |
| Permits | class permit key map `BIKE->bikeTaxi, AUTO->auto, CAB_*->cab`; zone `permitFlags[permitKey]` must be explicitly `true` (`PERMIT_NOT_ALLOWED`, fail closed); disable via option `requireZonePermit:false` |
| Availability/location | status ONLINE/IDLE + `acceptingJobs=true` + heartbeat fresh (default 45s, clamp 5-300) -> `RIDER_OFFLINE`, `NOT_ACCEPTING_JOBS`, `HEARTBEAT_STALE`; location present/valid, accuracy <=150m default clamp 10-5000 (`LOCATION_MISSING`/`LOCATION_INACCURATE`), capturedAt/stale flag (`LOCATION_STALE`), mocked/spoofed (`LOCATION_SPOOFED`) |
| Workload/restrictions | `activeRideCount>0` -> `RIDER_ALREADY_ON_ACTIVE_RIDE`; support block, future cooldown/penalty hold -> `SUPPORT_BLOCKED`/`COOLDOWN_ACTIVE`/`PENALTY_HOLD_ACTIVE` |
| Zone | `zoneActive===false` -> `ZONE_INACTIVE`; if `zoneEnabledVehicleClasses` provided, class must be included -> `RIDE_VEHICLE_CLASS_NOT_ENABLED` |
| Compliance | `blocked===true` -> `COMPLIANCE_BLOCKED`; dues caps by class from locked `RIDE_DUES_CAPS_PAISE` (override via `compliance.caps`): dues >= hard -> `DUES_HARD_CAP_EXCEEDED`; dues >= soft -> warning only (eligible stays true); `paymentPolicy='online_only'` + ride `paymentMode='cash'` -> `ONLINE_ONLY_CASH_BLOCKED` |
| Wave | wave 1/2/3 limits same as delivery (2km/8min, 5km/20min, 10km/40min, overridable); distance/eta exceeded -> `WAVE_DISTANCE_EXCEEDED`/`WAVE_ETA_EXCEEDED` |

Policy defaults returned on every result: heartbeat 45s, location accuracy 150m, docs required, permit required, wave limits.

Tests: `ride-eligibility.spec.ts` (7 tests) cover valid commission/plan modes, all plan/document failures, vehicle seats/AC/permits, availability/location/heartbeat, compliance dues caps & online-only cash, zone/wave limits, deterministic category checks and invalid context rejection.

## 4. Verification (Phase 2.1)

- `npx jest --runInBand "src/rides" "src/mobility" "src/delivery"` -> **84 suites / 752 tests passed**.
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/mobility/**/*.ts" "src/rides/dispatch/**/*.ts" "src/delivery/dispatch/**/*.ts" --quiet` -> exit 0.

## 5. Next (Phase 2.2)

Ride domain schema/state machine + offer/assignment schemas using shared dispatch primitives; wire `rideEligibilityGate` with a DB-loading gate service for dispatch; then atomic accept/locks/leases/offers in Phase 2.3.
