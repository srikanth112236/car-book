# Wave Dispatch + Offer Lifecycle (Chunk 3.4)

Date: 19 Dec 2026
Status: **Track 3 / Chunk 3.4 complete - deterministic wave windows, offer TTLs, sequential/micro-batch caps, decline/expiry cooldown, re-dispatch and backhaul rules**

Sources of truth:
- Pure policy/snapshot/backhaul helpers: `car-rental-backend/src/delivery/dispatch/wave-dispatch-policy.ts`
- DB-backed dispatch service: `car-rental-backend/src/delivery/dispatch/wave-dispatch.service.ts`
- Models: `src/delivery/dispatch/schemas/delivery-offer.schema.ts` (`expiredAt`), `src/delivery/jobs/schemas/delivery-job.schema.ts` (`dispatch` metadata)
- State service metadata seam: `src/delivery/jobs/delivery-job-state.service.ts` (`updateDispatch`, `dispatch` patch field)
- Bucket bucket extension: `src/delivery/dispatch/rider-matching-score.ts` + `rider-matching.service.ts` (`allowBatching` includes `BUSY` candidates for backhaul)
- Module wiring: `src/delivery/dispatch/delivery-dispatch.module.ts` (imports `DeliveryJobsModule`, provides/exports `WaveDispatchService`)
- Tests: `car-rental-backend/src/delivery/dispatch/wave-dispatch.spec.ts`
- Env template: `car-rental-backend/.env.example`

---

## 1. Wave / dispatch policy (Plan Section 7.3)

| Setting | Default | Clamp / notes |
|---|---|---|
| wave 1 window | `0-15s` | `DELIVERY_DISPATCH_WAVE1_END_SECONDS`, clamp 5-300s |
| wave 2 window | `15-35s` | `DELIVERY_DISPATCH_WAVE2_END_SECONDS`, must be > wave 1 |
| wave 3 window | `35-60s` | `DELIVERY_DISPATCH_WAVE3_END_SECONDS`, must be > wave 2 |
| wave radius / max ETA | wave 1 `2 km / 8 min`; wave 2 `5 km / 20 min`; wave 3 `10 km / 40 min` | aligns with Chunk 3.2 wave limits; per-wave option overrides |
| offer TTL | **15s** | `DELIVERY_DISPATCH_OFFER_TTL_SECONDS`, clamp 3-120s |
| dispatch mode | **sequential** (top-1) | `DELIVERY_DISPATCH_MODE=sequential|micro_batch`; invalid -> sequential |
| micro-batch size | `2` | `DELIVERY_DISPATCH_MICRO_BATCH_SIZE`, clamp 2-3; sequential always effectively 1 |
| offers per wave cap | `3` | each wave offers top 1-3 riders total (sequential can walk top 1→2→3 on decline/expiry; micro-batch fills up to batch size) |
| bucket candidate cap | `100` | `DELIVERY_DISPATCH_MAX_CANDIDATES`, clamp 1-500 |
| backhaul enabled | `false` | follows explicit `DELIVERY_BATCHING_ENABLED` (Plan 7.3 explicit opt-in) |
| backhaul max distance / ETA | `0.5 km / 2 min` | follows `DELIVERY_CHAIN_MAX_DISTANCE_KM` / `DELIVERY_CHAIN_MAX_ETA_MIN`, clamped |
| backhaul customer confirmation | `true` | `DELIVERY_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION` |

Timeline boundaries are deterministic: elapsed `< 15s` wave 1, `15-34.999s` wave 2, `35-59.999s` wave 3, `>= 60s` exhausted. If an offer from an earlier wave is still open past the wave window, the service waits for its TTL/response before ending the job (`no_rider_found` only when elapsed `>= 60s` and no open offers remain).

## 2. `WaveDispatchService`

### Start / tick

- `startDispatch({companyId, jobId, now?, env?, policy?, actor?})`
  - `booked -> searching_rider` (job state machine transition + event/outbox/audit; dispatch metadata initialized `startedAt`, `waveStart`, `offersIssued`, `redispatchCount`);
  - `searching_rider` is idempotent: resumes existing dispatch state and never duplicates an open offer;
  - `no_rider_found` / `cancelled_by_rider` -> `searching_rider` with `redispatchCount + 1`, stale open offers cancelled, wave clock reset to `now`; all previously offered riders remain excluded;
  - any later/terminal status rejects with **409 `JOB_NOT_DISPATCHABLE`**.
- `advanceDispatch({companyId, jobId, now?, env?, policy?, actor?})` (timer/event tick, no wall-clock dependency):
  1. expires `sent` offers where `expiresAt <= now` (server clock, inclusive; `expiredAt` set, version incremented, audited);
  2. computes elapsed time from `dispatch.startedAt` to choose wave window;
  3. if current wave has capacity (`targetBatch - activeSent` and `maxOffers - waveOffers`) dispatches next highest-ranked fresh candidates;
  4. if elapsed `>= 60s` with no open offers: `searching_rider -> no_rider_found` with reason `WAVE_EXHAUSTED`, persists `dispatch.exhaustedAt`/`lastReason`, audits `delivery.dispatch.exhausted`;
  5. non-searching jobs return `skipped: true, skipReason: 'JOB_NOT_SEARCHING'` (safe against accept/cancel races).
- Wave moves audit `delivery.dispatch.wave_escalated` with from/to wave and new bounds.

### Offer creation

- Candidate retrieval: H3 r9 bucket around pickup for the wave radius (`rider-matching.service.findCandidateRiderIdsForBucket`), then `rankRidersForJob` (hard gate + weighted score).
- Wave filter: only ranked candidates with `eta.distanceKm <= wave.radiusKm` and `eta.toPickupMin <= wave.maxEtaMin` receive offers; failures are reported as `WAVE_DISTANCE_EXCEEDED` / `WAVE_ETA_EXCEEDED` (they can still be considered in a wider later wave).
- Offer document: `offerId`, company/job/rider, `score`, full `scoreBreakdown` (components, weighted contributions, penalties, plan priority, ETA, weights, warnings), `wave`, `sentAt`, `expiresAt = now + offerTtlSeconds`, `status: 'sent'`, sanitized `offerSnapshot`, `version: 0`.
- **No duplicate offers**: any rider with an existing offer for the job (`sent|declined|expired|accepted|cancelled`) is skipped before ranking and re-checked with `findOne({companyId,jobId,riderId})` before insert. Declined/expired prior offers are reported as `DECLINED_SAME_JOB_COOLDOWN` / `EXPIRED_SAME_JOB_COOLDOWN`; other prior offers as `ALREADY_OFFERED_SAME_JOB` / `ALREADY_ACCEPTED`.
- **Sequential top-1**: only one open offer at a time; decline/expiry immediately triggers next ranked rider in the same wave (up to 3 per wave).
- **Micro-batch 2-3**: sends up to N offers simultaneously; on decline/expiry tops up remaining slots up to the wave cap (3). First-commit-wins accept semantics land in Chunk 3.5; losers will receive `OFFER_ALREADY_TAKEN` and sibling cancellation uses `cancelOpenOffersForJob`.

### Offer lifecycle methods

- `declineOffer({offerId, riderId, companyId?, reason, note?, now?, autoRedispatch?})`
  - validates reason against `OFFER_DECLINE_REASONS` (400), ownership (403 `OFFER_RIDER_MISMATCH`), missing (404), non-open (409 `OFFER_NOT_OPEN`);
  - expiry check uses server clock: at `expiresAt <= now`, marks `expired`, audits and returns **409 `OFFER_EXPIRED`**;
  - otherwise atomically updates `sent -> declined` (`respondedAt`, `declineReason`, `declineNote`, version++), audits, and by default auto-runs `advanceDispatch` (next rider / next wave).
- `cancelOffer({offerId, companyId?, reason?, now?, autoRedispatch?})` - cancels an open offer (`cancelledAt`, `cancelReason`), defaults to auto re-dispatch (covers rider cancel before accept / support cancel); same expiry rule.
- `cancelOpenOffersForJob({companyId, jobId, reason, now?, actor?})` - cancels/expires every open offer for a job without dispatching; seam for Chunk 3.5 atomic accept sibling-cancel.
- `expireOffers({now?, companyId?})` - cron/worker sweep of lapsed `sent` offers; returns `{now,count,expired,jobIds}`; only touches due offers (future/declined/other tenant untouched).

### Upfront offer snapshot (safe before accept)

`buildOfferSnapshot(job, options)` copies only:
- `pickupArea` / `dropArea`: `locality`, `city`, `pincode`, `zoneId?`, **rounded approximate geo** (`approxGeo` to 2 decimals)
- `pickupZoneId`, `dropZoneId`, `vehicleClass`
- `roadKm`, `roadDistanceApproximate`, `durationMin`
- `weightKg`, `volumeCbm`, `itemCategory`, `parcelFlags {fragile, coldChain, loadingHelp}`
- `fare`, `earnings` (`pricingSnapshot.payoutPreview`), `paymentMode`
- `pickupSlotAt`, `wave`, `offerTtlSeconds`, `expiresAt`
- ETA metadata `etaToPickupMin`, `roadDistanceFromRiderKm`, `etaApproximate`, `etaSource`, `backhaul`

Never included: `line1`, contact name/phone, notes, full customer address, `customerContact`, tracking tokens/hashes. Missing fare/earnings/distance are `null`, never fabricated `0`.

## 3. Backhaul / chained dispatch rules

`evaluateBackhaulEligibility(input, options)` is pure and collects all failures:

| Rule | Code |
|---|---|
| explicit batching/backhaul opt-in required | `BACKHAUL_DISABLED` |
| must have active assignment | `BACKHAUL_NO_ACTIVE_ASSIGNMENT` |
| active job must be `in_transit` or `arrived_drop` | `BACKHAUL_ACTIVE_JOB_NOT_NEAR_COMPLETION` |
| assignment lease token present, not revoked, not expired (`leaseExpiresAt > now`) | `BACKHAUL_LEASE_INVALID` |
| rider within `<= 500 m` of current active drop | `BACKHAUL_DISTANCE_EXCEEDED` |
| ETA to current drop `<= 2 min` | `BACKHAUL_ETA_EXCEEDED` |
| new parcel weight/volume fits capacity (pure check; service relies on hard gate for vehicle capacity) | `BACKHAUL_CAPACITY_WEIGHT_EXCEEDED`, `BACKHAUL_CAPACITY_VOLUME_EXCEEDED` |
| customer confirmation required by default (`backhaulCustomerConfirmed` / `edgeCase.backhaulCustomerConfirmed` / `backhaul.customerConfirmed`) | `BACKHAUL_CUSTOMER_NOT_CONFIRMED` |

Service integration when `policy.allowBackhaul` is true:
- bucket query includes `BUSY` status (`allowBatching: true`);
- busy/chained candidates are pre-checked for active assignment, near-completion status, lease, confirmation and proximity using the active job's drop coordinates; failures are reported in `backhaulExcluded`;
- eligible chained candidates receive chain metrics (`chainDistanceToDropKm`, `chainEtaToDropMin`) passed to `rankRidersForJob` and gate `allowBatching`/chain limits; hard gate still enforces vehicle capacity/docs/zone/etc;
- offer snapshot marks `backhaul: true` for chained recipients; `dispatch.backhaulOffersIssued` increments.

## 4. Model / schema changes (manifest unchanged: 30 collections / 80 indexes / 110 ops)

- `deliveryjobs`: added `dispatch` object metadata (Mixed) - no new index.
- `deliveryoffers`: added `expiredAt` Date - no new index.
- `delivery-job-state.service.ts`: `patch` accepts `dispatch`; new `updateDispatch({jobId, companyId?, dispatch, now?})` updates metadata without incrementing job state version (state machine transitions remain optimistic-locked).
- `delivery-dispatch.module.ts`: imports `DeliveryJobsModule`, provides/exports `WaveDispatchService`.
- `.env.example`: wave dispatch / micro-batch / TTL / backhaul env variables.

## 5. Verification

| Check | Result |
|---|---|
| `jest wave-dispatch` | **14 passed** |
| `jest delivery` | **18 suites / 228 tests passed** |
| `npm run build` | exit 0 |
| `quality-gate.mjs static` | 3/3 gates green |

Coverage highlights in `wave-dispatch.spec.ts`:
- policy defaults/env overrides/clamps/custom wave overrides; wave boundaries at 14.999/15/34.999/35/59.999/60s; bucket filter `BUSY` inclusion with `allowBatching`;
- offer snapshot exact sanitized fields, rounded geo, all secrets/address/contact/token strings absent, honest nulls for missing pricing/category/distance;
- backhaul matrix: disabled, missing assignment, non-near-completion status, lease revoked/expired/missing, exact 0.5 km / 2 min boundaries, weight/volume exact and exceeded/missing capacity, optional capacity skip, customer confirmation required/optional, confirmation field aliases;
- service with fake clock and in-memory models: booked→searching dispatch, top-1 offer + snapshot/score breakdown, duplicate-free repeated ticks/start, bucket/rank call contract, audit actions;
- decline auto re-dispatch top1→top2→top3 within wave 1, same-job decline cooldown, wave-1 cap blocks r4, exact 15s wave 2 escalation with r4 only, rank called only with fresh rider;
- offer expiry at exact TTL, wave escalation 1→2→3, distance/ETA wave filtering, exhausted job transitions to `no_rider_found` at exact 60s, open wave-3 offer waiting beyond window before exhaustion;
- micro-batch 2 offers + top-up after decline + wave cap 3, micro-batch 3 offers, sequential ignores micro-batch size;
- restart from `no_rider_found` increments redispatchCount and excludes prior declined rider; decline validation (invalid reason, wrong rider, missing offer, non-open, exact-expiry `OFFER_EXPIRED` persisted); cancel + auto re-dispatch; sibling `cancelOpenOffersForJob`; global/tenant `expireOffers` sweep; advance skip / start guard on assigned jobs; backhaul service integration with busy candidate qualification, lease/distance rejection, chain metrics passed to gate and customer confirmation gating.

## 6. Follow-ups

- Chunk 3.5 atomic accept: acquire Redis/DB locks, accept only a `sent` unexpired offer via server clock, create active assignment + lease, update job `rider_assigned`, cancel sibling offers with `cancelOpenOffersForJob`, and reject losers with `OFFER_ALREADY_TAKEN` (no penalty).
- Chunk 3.6 concurrency harness: run accept/expiry/decline races against these lifecycle transitions, asserting zero double-assignment and one winner.
- Chunk 3.7 support ops: manual reassign should cancel open offers/re-dispatch with reason, revoke old lease and audit both parties (stale GPS/reassign hooks reuse `cancelOffer`/`advanceDispatch`/`startDispatch`).
- Track 4/later: async worker/cron calls `expireOffers` + `advanceDispatch` on a timer and notification provider consumes offer lifecycle events; currently timed tests drive dispatch with explicit fake-clock `now`.
