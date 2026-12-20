# Rider Subscription Dispatch Gate + Fair-Use Usage (Chunk 5.7)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Sections 7.1 / 9.3 / 10.3, D4/D5 + Track 5 Chunk 5.7
Status: **DONE**

## Delivered

- Hard dispatch gate (existing Chunk 3.2 evaluator, tightened for Chunk 5.7):
  - `src/delivery/riders/rider-eligibility.ts` now treats a plan ending exactly at the job start instant as expired (`effectiveEnd <= jobStart` -> `SUBSCRIPTION_EXPIRED`), matching strict rolling-plan validity ("covers job start window").
  - Active-like statuses remain `active`, `renewal_due`, `grace` (until `graceEndsAt`), `cancelled_at_period_end` (until `endsAt`); `scheduled`, `past_due`, `expired`, `admin_suspended`, `none` are blocked with `SUBSCRIPTION_INACTIVE`.
  - Zone coverage (`SUBSCRIPTION_ZONE_NOT_COVERED` for pickup + drop when required), vehicle-class coverage (`SUBSCRIPTION_CLASS_NOT_COVERED`) and fair-use quota (`jobsUsed >= jobQuotaFairUse` -> `FAIR_USE_QUOTA_EXCEEDED`) are checked before any offer. Quota `0` blocks every offer; omitted/null quota is unlimited; snapshot-only riders fall back to `rider.jobsUsedInPeriod` / `jobQuotaFairUse`.
  - Dispatch ranking (`RiderMatchingScoreService.rankRidersForJob`, used by wave dispatch) runs the gate per candidate; excluded riders never receive offers.
- New pure rules `src/delivery/riders/rider-fair-use.rules.ts`:
  - `evaluateFairUseUsage` / `isFairUseExhausted`: normalizes usage/quota, exposes `used`, `quota`, `remaining`, `unlimited`, `exhausted` (used >= quota), `overLimit` (used > quota), `nearLimit` (>=80% but not exhausted) and `periodEndsAt`.
  - `evaluateInFlightCompletion`: allows completion only when the rider holds the active assignment on an in-flight job (`rider_assigned`..`arrived_drop`). It deliberately does **not** accept or check subscription status/window/quota (`subscriptionChecked: false`, `quotaChecked: false`; allowed result carries warning `IN_FLIGHT_COMPLETION_BYPASSES_SUBSCRIPTION_AND_QUOTA_GATE`). Wrong rider/job, revoked lease, inactive/terminal assignment, non-in-flight or already completed jobs return deterministic reason codes.
  - `shouldRecordJobCompletionUsage(from, to)`: true only when a transition reaches `delivered` (never on intermediate steps or repeat delivered transitions).
- New `DeliveryUsageService` + `DeliveryUsageModule` (`src/delivery/usage/`), wired into `DeliveryJobsModule`:
  - `recordJobCompletionUsage({ companyId, jobId, riderId, completedAt?, session? })`: atomically increments `ridersubscriptions.jobsUsed` on the gate-selected (best) subscription row with filter `countedJobIds: { $ne: jobId }`, adds `jobId` to `countedJobIds`, sets `lastJobCompletedAt`, mirrors `jobsUsedInPeriod` / `lastJobCompletedAt` / `usageCountedJobIds` on `riders`, and audits `delivery.rider.usage.recorded` (no PII). Duplicate calls for the same job are no-ops (`counted: false, alreadyCounted: true`). If no subscription row exists, it increments the rider snapshot counter once per job via `usageCountedJobIds`. Missing rider/subscription never throws, so completion is never blocked by missing plan data.
  - `assertInFlightCompletionAllowed({ companyId, jobId, riderId, job?, assignment? })`: loads tenant-scoped job + active assignment and applies `evaluateInFlightCompletion`; rejects with `409 IN_FLIGHT_COMPLETION_NOT_ALLOWED` + reason codes, missing job -> `404 JOB_NOT_FOUND`. Exposed for the rider job-completion flow in later chunks.
  - `getFairUseForRider(companyId, riderId)`: subscription row first, then rider snapshot, else unlimited none.
- Job completion hook: `DeliveryJobStateMachineService.transitionJob` calls `recordJobCompletionUsage` inside the transition transaction when `to === 'delivered'` and a rider is present (`updated.assignment.riderId ?? current.assignment.riderId`). No subscription lookup or gate runs on completion, so a plan that expires mid-job does not block finishing the active job. New offers for that rider remain blocked by the gate.
- Subscription usage visibility: `RiderSubscriptionDto` adds optional `fairUseRemaining`, `fairUseExhausted`, `fairUseOverLimit` (computed in `RiderSubscriptionService.subscriptionDto` via `evaluateFairUseUsage`); `jobsUsed` / `jobQuota` already existed. Activation/renewal resets `jobsUsed` to 0 on the subscription row and rider snapshot (Chunk 5.6); `countedJobIds` is retained so the same job id can never be counted twice.
- Schema additions (no new collections/indexes):
  - `ridersubscriptions`: `countedJobIds: string[]` (default `[]`), `lastJobCompletedAt?: Date`.
  - `riders`: `usageCountedJobIds: string[]` (default `[]`), `lastJobCompletedAt?: Date`.

## Final behavior matrix

| Condition | New offers (`checkRiderForOffer` / dispatch ranking) | Active job completion (`transitionJob` to `delivered` / `assertInFlightCompletionAllowed`) |
|---|---|---|
| Active plan, covered zone/class, `jobsUsed < quota` | Allowed (subject to all other Section 7.1 checks) | Allowed; usage increments once |
| Plan expired, `past_due`, `scheduled`, `admin_suspended`, `none`, or `endsAt <= jobStart` | Blocked (`SUBSCRIPTION_INACTIVE` / `SUBSCRIPTION_EXPIRED`) | Allowed for the assigned active job; usage still recorded once |
| Zone or class not covered by plan | Blocked (`SUBSCRIPTION_ZONE_NOT_COVERED` / `SUBSCRIPTION_CLASS_NOT_COVERED`) | Allowed for the assigned active job |
| Fair-use exhausted (`jobsUsed >= quota`, including quota `0`) or over quota | Blocked (`FAIR_USE_QUOTA_EXCEEDED`) | Allowed for the assigned active job; usage records over-limit for subsequent gate checks |
| No active assignment / wrong rider / revoked lease / job not in-flight / already delivered | n/a | Blocked with explicit reason codes (`assertInFlightCompletionAllowed`) |

## Contract / manifest / env

- Routes unchanged: **88 routes / 76 paths / 115 schemas**; `RiderSubscriptionDto` only gained optional properties.
- Manifest unchanged: **33 collections / 88 indexes / 121 ops**; `delivery-migrations.js rollback-check` OK.
- No new env vars.

## Verification

- `npx jest --runInBand rider-fair-use`: **1 suite / 10 tests passed** (pure fair-use boundaries/zero/unlimited; in-flight completion matrix; usage transition rule; schema fields; service subscription increment + audit + duplicate idempotency + over-limit + tenant isolation; snapshot fallback; getFairUseForRider; assertInFlightCompletionAllowed expired-plan/quota/inactive/wrong rider/missing job; job state machine completion after plan expiry with single usage count; quota-exhausted gate blocked in dispatch ranking and active job completes over quota).
- `npx jest --runInBand rider-eligibility rider-subscriptions delivery-job-state`: **3 suites passed** (extended strict expiry boundary/zero quota/snapshot quota tests; fair-use DTO fields + renewal reset; existing job state tests unaffected).
- Full `npx jest --runInBand delivery`: **36 suites / 384 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 - **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `npx tsc --noEmit` exit 0.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **33 collections / 88 indexes / 121 ops**, rollback OK.
- Static quality gate: **3/3 green**.

## Honest limits / dependencies

- The rider-facing completion API (`POST /rider/jobs/:id/deliver-verify`) is not implemented yet (Chunk 5.8 / Track 6 proof+OTP). The completion rule and usage hook are wired at the job state machine, so any completion flow that transitions the job to `delivered` records usage once; future flows should also call `assertInFlightCompletionAllowed` before mutating completion proof/status.
- No live payload provider is called in this chunk; usage/audit are database-only, dev-tested with in-memory model fakes. Production DB verification of `countedJobIds` atomic `$ne`/`$addToSet`/`$inc` uses standard MongoDB single-document operators.
- Admin manual reassign remains an explicit ops override (Chunk 3.7) and does not pass through the offer gate.
