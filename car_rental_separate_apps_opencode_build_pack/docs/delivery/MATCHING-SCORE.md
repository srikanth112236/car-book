# Weighted Rider Matching Score Engine (Chunk 3.3)

Date: 19 Dec 2026
Status: **Track 3 / Chunk 3.3 complete - configurable weighted score, deterministic tie-breaks, routing fallback, H3 candidate buckets, subscription never bypasses the hard gate**

Sources of truth:
- Pure score/config math: `car-rental-backend/src/delivery/dispatch/rider-matching-score.ts`
- DB-backed ranking service: `car-rental-backend/src/delivery/dispatch/rider-matching.service.ts`
- Module wiring: `car-rental-backend/src/delivery/dispatch/delivery-dispatch.module.ts` (imports `DeliveryProvidersModule` + `DeliveryRidersModule`, exports `RiderMatchingScoreService`)
- Tests: `car-rental-backend/src/delivery/dispatch/rider-matching-score.spec.ts`
- Supporting rider fields: `car-rental-backend/src/delivery/riders/schemas/rider.schema.ts` (`priorityDispatchWeight`, `recentCancellations`, `activeWarnings`, `zoneJobCounts`)
- Env template: `car-rental-backend/.env.example`

---

## 1. Score model (Plan Section 7.2)

Raw weighted formula (normalized by total weight so custom weights still produce 0..100):

```
roadEtaToPickup       30   etaScore = clamp(1 - etaMin / etaMaxMin, 0, 1)
headingAlignment      10   cos-like bearing deviation = 1 - |bearing - heading| / 180 (0.5 unknown)
capacityFit           10   1 - 0.5 * utilization (clamped 0.5..1); 0 if unfit/missing capacity; 1 when no parcel load
rating                15   rating / 5 (0.5 when unrated; clamps 0..5)
acceptanceRate         5   acceptanceRate / 100 (0.5 unknown/NaN)
completionRate        10   completionRate / 100 (0.5 unknown/NaN)
subscriptionPriority   5-10 weight is plan priority (component 1 active / 0 inactive)
idleFairness           5   idleMinutes / idleMaxMinutes (0.5 if unknown; capped 1)
zoneFamiliarity        5   zoneCompletedJobs / zoneMaxJobs (0.5 if no pickup zone; capped 1)
```

`score = clamp(rawScore - penaltyTotal, 0, 100)` rounded to 2 decimals:

| Penalty | Default |
|---|---|
| `staleLocation` | flat 10 when candidate/availability marked stale |
| `recentCancellation` | 5 per recent cancellation, capped 15 |
| `activeWarnings` | 5 per active warning, capped 15 |

- Subscription priority is only a weighted component: **weight clamped 5..10** (`MIN_PLAN_PRIORITY_WEIGHT` / `MAX_PLAN_PRIORITY_WEIGHT`), component 0 if plan inactive. It is never a gate override.
- Output (`RiderMatchScore`) includes `score`, `rawScore`, `penaltyTotal`, `penalties` breakdown, all 9 `components`, `weightedContributions`, base/effective weights, `weightTotal`, `planPriorityWeight`, `eta {toPickupMin,distanceKm,approximate,source}`, `warnings`, and `tieBreaker`.
- Defaults are env-overridable and clamped: all `DELIVERY_MATCH_*` values documented in `.env.example`. ETA max default 20 min; idle max 30 min; zone max 10 jobs; exactRouteTopN 24; candidateLimit 100; Haversine factor 1.25 and speed 22 km/h.
- `DEFAULT_MATCHING_WEIGHTS` sums to 95 with plan priority at its minimum 5 (the plan's 5-10% band flexes with the rider's plan weight).

## 2. Determinism and ranking

Comparator `compareRiderMatchScores`:

1. `score` descending
2. ETA to pickup ascending (null/unavailable last)
3. rating component descending
4. idle fairness descending
5. zone familiarity descending
6. remaining components descending (`roadEtaToPickup`, `completionRate`, `acceptanceRate`, `capacityFit`, `headingAlignment`)
7. `riderId` ascending

`rankCandidateMatches` is a pure helper that excludes any candidate whose precomputed hard-eligibility result is `eligible === false`, records them in `excluded` with reason codes, scores the rest and sorts deterministically regardless of input order. Callers cannot bypass the gate through a high subscription priority.

## 3. `RiderMatchingScoreService`

- `scoreCandidate(input, job, options?)` - pure wrapper over `scoreRiderMatch`.
- `rankRidersForJob(riderIds, job, options?, metricsById?)`:
  1. Dedupe rider IDs, validate `job.companyId` (400 on invalid IDs/input).
  2. Run `RiderEligibilityGateService.checkRiderForOffer` for every rider in parallel (tenant-scoped, with optional per-rider wave/chain metrics). Ineligible riders go to `excluded` with reason codes; subscription priority never bypasses.
  3. Load rider/availability/vehicle/subscription scoring inputs for eligible riders only. Best active subscription via `pickBestSubscription`; best active vehicle via `pickVehicle`.
  4. Compute approximate Haversine ETA for all eligible located riders (labelled `source: 'haversine-fallback'`, `approximate: true`).
  5. Route exact road ETA only for the deterministic top N by approximate ETA (`riderId` tie-break) through the optional routing provider adapter. Provider failures/invalid routes fall back to labelled approximate ETA and add warnings; never fail the ranking.
  6. Score (`planPriorityWeight` from active subscription/rider snapshot), apply penalties from stale flag, rider recent cancellations and active warnings, sort deterministically.
  7. Return `{jobId?, companyId, eligibleCount, rejectedCount, ranked, excluded, routing{provider,exactRouteTopN,exactRouteAttempted,exactRouteSucceeded,approximateRiderIds,fallbackUsed,warnings}, policy}`.
- `findCandidateRiderIdsForBucket(job, options)`:
  - H3 r9 cell ring around pickup radius (`h3CellsForRadius(..., 9)`) + `{companyId, status: {$in:['ONLINE','IDLE']}, acceptingJobs:true, h3r9:{$in:cells}, lastHeartbeatAt:{$gte: now - heartbeatMaxAge}}` filter (freshness from Chunk 3.2 policy).
  - Returns deduped candidate rider IDs ordered by straight-line distance with `riderId` tie-break, plus generated `h3Cells` and filter for reuse.
- `buildCandidateBucketFilter` pure helper validates company/pickup/radius (400 on invalid) and is exported for tests/reuse.

## 4. Rider schema additions

`RiderSchema` already had performance counters; added/confirmed matching inputs (no manifest index/count change: **30 collections / 80 indexes / 110 ops**):

- `priorityDispatchWeight` (0..10 snapshot, default 5; effective weight still clamped 5..10 in scoring)
- `rating`, `ratingCount`, `acceptanceRate`, `completionRate`, `completedJobs`, `cancelledJobs`
- `recentCancellations` (default 0), `activeWarnings` (default 0), `zoneJobCounts` (map of zoneId -> completed jobs, default `{}`)
- `lastActiveAt` (used to derive idle minutes when availability `since` is absent)

## 5. Verification

| Check | Result |
|---|---|
| `jest rider-matching-score` | **11 passed** |
| `jest delivery` | **17 suites / 214 tests passed** |
| `npm run build` | exit 0 |
| `quality-gate.mjs static` | 3/3 gates green |

Coverage highlights in `rider-matching-score.spec.ts`:
- policy/weights defaults, env overrides, clamps, plan-priority 5..10 clamp, custom weights normalization;
- coordinate extraction, bearing directions, bucket filter validation and env heartbeat override;
- every score component on exact boundaries (ETA 0/10/20/25 min, headings 0/90/180/270/360 + missing, capacity utilization exact/missing/over, rating/acceptance/completion unknown/clamped, plan priority 5/8/10 + inactive, idle explicit/derived/unknown, zone explicit/derived/missing); exact expected 85.37 score, contribution sum, duplicate/tie fields;
- stale/cancellation/warning penalties, caps, overrides, combined penalty, score floor 0 and ceiling 100;
- deterministic tie-break chain and input-order independence, ineligible rider with perfect stats + max priority excluded with reason codes (gate never bypassed), missing eligibility object scoreable in pure helper;
- sampled property checks for boundedness, finite scores and monotonic/penalty behavior across random combinations;
- service integration with real eligibility gate + fake models + routing provider: eligible count/rejected count, suspension/missing rider exclusion, tenant-scoped filters, subscription plan priority applied, exact route top-N limiting, routing failure fallback warnings, no-provider fallback labels, H3 bucket filters + distance ordering and input validation;
- fixed a pre-existing time-bomb in `delivery-idempotency.spec.ts` (replay calls now pass an explicit `now` inside the 120s TTL instead of relying on wall-clock before 10:02 UTC).

## 6. Follow-ups

- Chunk 3.4 wave dispatch + offer lifecycle consumes `findCandidateRiderIdsForBucket` / `rankRidersForJob`, enforces sequential top-1 / micro-batch, offer TTLs and decline/expiry cooldown exclusion.
- Chunk 3.5 atomic accept applies the Redis/DB guards and lease tokens against the selected ranked rider.
