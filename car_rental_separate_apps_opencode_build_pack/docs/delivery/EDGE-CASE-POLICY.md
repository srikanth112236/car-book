# Delivery Edge-Case Policy Engine (Chunk 2.8)

Date: 19 Dec 2026
Status: **Track 2 / Chunk 2.8 complete - no-rider, unreachable/no-show timer, RTO skeleton, oversized/prohibited flags, self-fail, waiver rules, audited admin override**

Sources of truth:
- Pure policy matrix + helpers: `car-rental-backend/src/delivery/policy/delivery-edge-case-policy.ts`
- Policy service: `car-rental-backend/src/delivery/policy/delivery-policy.service.ts`
- Module: `car-rental-backend/src/delivery/policy/delivery-policy.module.ts`
- RTO/no-show case schema: `car-rental-backend/src/delivery/policy/schemas/rto-case.schema.ts` (`rtocases`, existing manifest entry)
- Job schema/service additions: `edgeCase` field + `updateEdgeCase()` on `DeliveryJobStateMachineService`
- Tests: `car-rental-backend/src/delivery/policy/delivery-policy.spec.ts`

Policy values (waiting timer minutes, cancellation fee, RTO return fare) are **provisional D9 defaults pending commercial sign-off**; every monetary result carries `provisional: true` and a disclosure note. No live refund/payment capture is performed here; policy results record fee/waiver decisions, transitions and audit for later ledger/refund/dispatch tracks.

---

## 1. Policy matrix (`EDGE_CASE_POLICY_MATRIX`)

| Event | Job outcome | Customer cancellation fee | Full refund eligible | Rider penalty | Support alert | Photos required | Return fare | Auto re-dispatch |
|---|---|---|---|---|---|---|---|---|
| `no_rider_available` | `no_rider_found` | waived | yes | none | yes | no | none | no |
| `customer_unreachable_pickup` | `failed` (no-show) | D9 `after_assign_before_pickup` fee applies | no | none | yes | no | none | no |
| `customer_unreachable_drop` | `rto_in_progress` | not applicable (RTO fee applies) | no | none | yes | no | provisional % of subtotal | no |
| `prohibited_item` | `failed` | waived | yes | waived (zero-penalty) | yes | **yes** | none | no |
| `oversized_item` | `failed` | waived | yes | waived (zero-penalty) | yes | **yes** | none | no |
| `unsafe_condition` | `failed` | waived | yes | waived (zero-penalty) | yes | **yes** | none | no |
| `self_fail_before_pickup` | `cancelled_by_rider` → `searching_rider` | waived | yes | support review | yes | no | none | yes (default) |
| `self_fail_after_pickup` | `rto_in_progress` | waived | yes | support review | yes | no | **waived** | no |

### Fee / return-fare helpers
- `calculateCancellationFee(pricingSnapshot, stage)`: reads the job's snapshotted `cancellationSchedule` (fallback `DEFAULT_DELIVERY_CANCELLATION_POLICY`, D9 proposed) and computes `fee` for `none` / `flat` / `percent_base` (percent of `base_fare` line item or rule `baseFare`, clamped 0–100%) / `not_allowed` (`notAllowed: true`, fee 0). Result: `{ stage, feeType, feeValue?, baseFare, fee, notAllowed, source: 'job_cancellation_schedule' | 'd9_default', provisional: true, note }`.
  - With the default schedule/rule, pickup no-show fee = 20% of base fare (e.g. base ₹30 → ₹6).
- `calculateRtoReturnFare(pricingSnapshot, env)`: `returnFare = round2(max(0, subtotal) × pct / 100)`; `pct` from `DELIVERY_RTO_RETURN_FARE_PCT` (default 50, clamp 0–100); `basis: 'subtotal'`, `provisional: true`, note `Provisional RTO return fare (N% of pre-tax subtotal); final D9 policy pending sign-off.` Example: subtotal ₹118 → ₹59.
- `resolveUnreachableTimerMinutes(env)`: `DELIVERY_UNREACHABLE_TIMER_MINUTES` default **10**, clamp 1–60.
- `normalizeUnreachableAttempts`: requires 1–10 attempts, each `{ channel: 'call' | 'chat', outcome?: 'no_answer' | 'busy' | 'unreachable' | 'delivered_read' | 'no_response' | 'other', at?: ISO }`; only channel/outcome/at are persisted (raw phone fields dropped).
- `normalizeProofIds` / `normalizeMoneyAmount`: photo refs required/non-empty/max 8; amounts 0–1,000,000 rounded to paise.

Every policy service call writes a `delivery.policy.*` audit entry via `AuditLogService` (companyId, actorId when present, entity `delivery.job`, before/after), in addition to the job state machine's own `delivery.job.transition`/outbox/event writes for status changes. Policy state is stored under job `edgeCase` and in `rtocases`.

## 2. Service methods (`DeliveryEdgeCasePolicyService`)

### No rider
- `handleNoRider({ jobId, companyId?, actor?, reason?, note?, now? })`:
  - requires job `searching_rider` (else 409 `NO_RIDER_NOT_APPLICABLE`);
  - transitions `searching_rider → no_rider_found` with `reason: NO_RIDER_AVAILABLE:<reason>`;
  - stores `edgeCase.noRider = { active, reason, at, wavesExhausted: true, supportAlert: true, options, cancellationFee: 0, waiver }`;
  - customer options: `wait`, `reschedule`, `cancel` (fee 0, refundEligible, waiver), `refund` (fee 0, refundEligible);
  - waiver `cancellation_fee` with `waivedAmount` = potential D9 fee, `chargedAmount: 0`, `fullRefundEligible: true`;
  - audit `delivery.policy.no_rider`.
- `resolveNoRider({ jobId, action: 'retry' | 'cancel' | 'refund', ... })` (requires `no_rider_found`):
  - `retry` → `searching_rider` (`CUSTOMER_RETRY_WAVE`), audit `delivery.policy.no_rider_resolved`;
  - `cancel` → `cancelled_by_customer` (`NO_RIDER_AVAILABLE_CUSTOMER_CANCEL`) with cancellation-fee waiver (charged 0, full refund eligible);
  - `refund` → `refunded` (`NO_RIDER_AVAILABLE_REFUND`) with `full_refund` waiver record;
  - invalid action 400; wrong status 409.

### Wrong address / customer unreachable timer
- `startUnreachableTimer({ jobId, reason: 'customer_unreachable' | 'wrong_address', attempts, stopId?, note?, env?, now? })`:
  - allowed only at `arrived_pickup` (stage `pickup`) or `arrived_drop` (stage `drop`) → else 409 `TIMER_NOT_ALLOWED_FOR_STATUS`;
  - rejects duplicate active timer → 409 `UNREACHABLE_TIMER_ALREADY_ACTIVE`;
  - deadline = `now + timerMinutes`; stores `edgeCase.unreachable { active, stage, reason, stopId, rtoId, timerStartedAt, deadlineAt, timerMinutes, attempts, note? }` without changing job status/version;
  - creates `rtocases` row `{ rtoId, companyId, jobId, stopId, reason, stage, status: 'timer_running', timerStartedAt, timerDeadlineAt, attempts, returnFare (drop preview / 0), noShowFee (pickup preview / 0), feeBreakdown: { returnFare, noShowFee, provisional: true }, proofRefs: [], timeline: [timer_started] }`;
  - audit `delivery.policy.unreachable_timer_started`.
- `expireUnreachableTimer({ jobId, force?, note?, env?, now? })`:
  - requires active timer (409 `NO_ACTIVE_UNREACHABLE_TIMER`); if `force !== true` and `now < deadlineAt` → 409 `UNREACHABLE_TIMER_NOT_EXPIRED` with `deadlineAt` + `remainingMs`; requires current status still matches timer stage (409 `JOB_STATUS_CHANGED`).
  - **pickup**: transitions `arrived_pickup → failed` (`CUSTOMER_UNREACHABLE_NO_SHOW`); updates case `status: 'no_show'`, `noShowFee` = D9 pre-pickup fee, `resolvedAt`; does not waive fee (admin can waive later); audit `delivery.policy.unreachable_expired` after `{ status: 'failed', outcome: 'no_show', stage: 'pickup', noShowFee, feeBreakdown, waiver: null }`.
  - **drop**: transitions `arrived_drop → rto_in_progress` (`CUSTOMER_UNREACHABLE_RTO`); updates case `status: 'rto_in_progress'`, `returnFare` = provisional RTO fare; stores `edgeCase.rto`; audit `delivery.policy.unreachable_expired` after `{ status: 'rto_in_progress', outcome: 'rto_in_progress', stage: 'drop', returnFare, provisional: true }`.

### RTO completion skeleton
- `completeRto({ jobId, actor, photoIds, signatureId?, note?, env?, now? })`:
  - requires job `rto_in_progress` (409 `RTO_NOT_IN_PROGRESS`);
  - requires at least one proof photo (400 `{ code: 'PROOF_REQUIRED' }`), max 8; optional signature id appended to `proofRefs`;
  - transitions `rto_in_progress → rto_completed` (`RTO_PROOF_CAPTURED`);
  - updates `rtocases` `status: 'rto_completed'`, `proofRefs`, `completedAt`, `resolvedAt`, preserves `returnFare`/`waiver`, appends timeline `rto_completed`;
  - clears `edgeCase.rto.active`; audit `delivery.policy.rto_completed` with proof count/refs/return fare/waiver.

### Oversized / prohibited / unsafe parcel flags
- `flagParcelIssue({ jobId, actor, flag: 'prohibited_item' | 'oversized_item' | 'unsafe_condition', photoIds, note?, now? })`:
  - photo proof required (400 `{ code: 'FLAG_PROOF_REQUIRED' }`); only before pickup (`rider_assigned`, `en_route_pickup`, `arrived_pickup`) else 409 `FLAG_NOT_ALLOWED_FOR_STATUS`;
  - transitions job → `failed` (`RIDER_FLAGGED_<FLAG>`) and appends flag to `riskFlags` + `edgeCase.parcelFlags[]` (photoIds, note, supportReview: 'required', riderPenalty: 'waived', customerCancellationFee: 0, fullRefundEligible: true, waiver);
  - customer cancellation fee waived; rider zero-penalty; support review flagged; audit `delivery.policy.parcel_flagged`.

### Rider self-fail
- `reportSelfFail({ jobId, actor, reason: 'vehicle_breakdown' | 'accident' | 'unsafe_condition' | 'other', photoIds?, note?, autoRedispatch?, env?, now? })`:
  - `reason: 'other'` requires note or photo (400 `SELF_FAIL_EVIDENCE_REQUIRED`); only applicable from `rider_assigned`/`en_route_pickup`/`arrived_pickup` or `picked_up`/`in_transit`/`arrived_drop` (409 `SELF_FAIL_NOT_APPLICABLE` otherwise).
  - **before pickup**: `status → cancelled_by_rider` (`RIDER_SELF_FAIL_<REASON>`) then, unless `autoRedispatch === false`, `cancelled_by_rider → searching_rider` (`AUTO_REDISPATCH_AFTER_SELF_FAIL`); customer cancellation fee waived (full refund eligible), support review, `edgeCase.selfFail`; audit `delivery.policy.self_fail` (action `redispatch` / `cancelled_by_rider`).
  - **after pickup**: transitions `status → rto_in_progress` (`RIDER_SELF_FAIL_RTO_<REASON>`); creates `rtocases` `status: 'rto_in_progress'`, `returnFare: 0`, `waiver: { type: 'return_fare', waivedAmount: computed RTO fare, chargedAmount: 0 }`, proof refs; audit `delivery.policy.self_fail` after `{ status: 'rto_in_progress', returnFare: 0, returnFareComputed, waiver }`.

### Audited admin overrides
- `adminOverride({ jobId, companyId?, admin, action, reason, note?, amount?, feeWaived?, env?, now? })`:
  - requires `admin.id` and tenant-admin role (`TENANT_ADMIN`/`SUPER_ADMIN`/`ADMIN`), `isTenantAdmin`, or permission `*`/`delivery.jobs.override`/`settings.manage` → else 403 `ADMIN_OVERRIDE_FORBIDDEN`;
  - `reason` required 3–500 chars; tenant scoping via job lookup.
  - Actions:
    - `waive_fee`: waives no-show/return fee (or explicit `amount`), zeros `noShowFee`/`returnFare` on the RTO case, records `admin_waiver` in case/job edgeCase + `feeWaived`, no status change.
    - `override_fee`: sets explicit non-negative `edgeCase.adminFeeOverride { amount, reason, adminId, at }`.
    - `force_no_show`: requires `arrived_pickup`; transitions `→ failed` (`ADMIN_FORCED_NO_SHOW`), writes/updates RTO case `no_show` with `overriddenBy`/`overrideReason`, optional `feeWaived: true` → waiver; fee zero if waived else `amount ?? D9 fee`.
    - `force_rto_completed`: requires `rto_in_progress`; transitions `→ rto_completed` (`ADMIN_FORCED_RTO_COMPLETED`), preserves proof refs/return fare, marks case `overriddenBy`/`overrideReason` + timeline.
    - `cancel_job`: pre-pickup statuses only → `cancelled_by_customer` (`ADMIN_CANCELLED`), waiver `cancellation_fee` waivedAmount = D9 fee (or explicit amount), charged 0, full refund eligible; active timer/RTO case marked `cancelled`.
    - `reinstate_search`: `no_rider_found`/`cancelled_by_rider` → `searching_rider` (`ADMIN_REINSTATE_SEARCH`); clears active no-rider/self-fail flags.
  - Every successful override appends `edgeCase.adminOverrides[]` and writes **`delivery.policy.admin_override`** audit with `actorId: admin.id`, `before { status, edgeCase summary }`, `after { override { action, reason, note?, amount?, feeWaived? }, status, rtoStatus?, waiver?, ... }`. State-changing overrides also write the normal job transition audit/event/outbox. Forbidden/invalid/cross-tenant attempts write no audit entry.

## 3. `rtocases` collection (Chunk 2.8 schema)

Collection name and indexes match existing manifest entry (`rtocases`):
- `rtoId` (unique), `companyId`, `jobId`, `stopId?`, `reason`, `stage: 'pickup' | 'drop'`, `status: 'timer_running' | 'no_show' | 'rto_in_progress' | 'rto_completed' | 'overridden' | 'cancelled'`, `timerStartedAt?`, `timerDeadlineAt?`, `attempts[]`, `returnFare`, `noShowFee`, `waiver`, `proofRefs[]`, `feeBreakdown`, `notes?`, `resolvedAt?`, `completedAt?`, `overriddenBy?`, `overrideReason?`, `timeline[]`, timestamps.
- Indexes: `ux_rtocases_rto_id` unique `{ rtoId: 1 }`, `ix_rtocases_job_status` `{ jobId: 1, status: 1 }`.

Job schema gained `edgeCase: {}` (policy blob: `unreachable`, `rto`, `noRider`, `parcelFlags`, `selfFail`, `waivers`, `adminOverrides`, `adminFeeOverride`, `feeWaived`); `DeliveryJobStateMachineService.updateEdgeCase()` patches it without a state change, and `transitionJob` accepts `edgeCase` in `patch`.

## 4. Env / wiring

- `.env.example`: `DELIVERY_UNREACHABLE_TIMER_MINUTES=10`, `DELIVERY_RTO_RETURN_FARE_PCT=50`.
- `DeliveryPolicyModule` (imports `DeliveryJobsModule`, Mongoose `RtoCase`) registered in `AppModule`; uses global `AuditLogService`.
- No manifest count change (30 collections / 77 indexes / 107 ops); `rtocases` schema/index parity asserted.

## 5. Verification

| Check | Result |
|---|---|
| `jest delivery-policy` | **16 passed** |
| `jest delivery` | **14 suites / 173 tests passed** |
| `npm run build` | exit 0 |
| `quality-gate.mjs static` | 3/3 gates green |

Coverage highlights:
- complete policy matrix assertions for all 8 events + provisional fee/return-fare math + env clamps + masked attempts/proof/amount validation;
- no-rider: state transition `searching_rider → no_rider_found`, 4 customer options, support alert, zero cancellation fee + waiver, audit `delivery.policy.no_rider`; retry/cancel/refund resolutions + audit; invalid status rejection;
- unreachable timer: masked attempts logged (no raw phone), pickup/drop stage detection, job status unchanged while timer active, RTO case `timer_running`, duplicate timer rejection, not-expired 409 with remainingMs, exact deadline expiry pickup → `failed`/no_show with D9 fee ₹6 + audit; drop → `rto_in_progress` with provisional return fare ₹59 + audit; env timer override 5 min; job-status-changed rejection; proof-gated `completeRto` → `rto_completed` with proofRefs, ₹59 return fare, audit + duplicate completion 409;
- parcel flags: prohibited/oversized/unsafe with photo proof → `failed`, riskFlags, zero-penalty rider, zero customer fee + waiver, support review + audit; missing proof 400, invalid flag 400, after-pickup 409;
- self-fail: before pickup → `cancelled_by_rider → searching_rider` auto re-dispatch (2 version bumps/events/outbox) with waived fee + support review + audit; `autoRedispatch=false` stays `cancelled_by_rider`; after pickup `in_transit → rto_in_progress` with return fare waived (₹59 computed/₹0 charged), RTO case waiver/proofs, completion preserves waiver; validation for `other` evidence/status;
- admin override: waive_fee (RTO case zeroed, `admin_waiver`, audit with actorId/reason/before-after), override_fee (permission-scoped OPS admin, explicit amount validation), force_no_show (transition + override audit + transition audit, `feeWaived`, RTO case `overriddenBy`), force_rto_completed (RTO case + override audit), cancel_job (active timer cancelled, fee waiver, audit), reinstate_search (no-rider flags cleared, audit); forbidden role/missing id 403, invalid action/reason 400, cross-tenant 404, zero audit on failures;
- `rtocases` schema/index parity with manifest + job `edgeCase` path.

## 6. Follow-ups
- Chunk 2.9 customer UI consumes booking/tracking endpoints; later Tracks 4/6/7 expose rider RTO/fail endpoints, customer cancel/dispute APIs and admin ops override endpoints on top of these tested service methods. **Chunk 6.6 done:** rider waiting-timer/RTO/return-OTP routes and admin `rto` list/detail/override endpoints are implemented in `delivery-policy.controller.ts` with hash-only RTO return OTP, waiting-fee/RTO fare/refund quote calculations and `force_rto_in_progress`; see `docs/delivery/RTO-NOSHOW-WAITING-TIMER.md`.
- Provisional D9 fee/return-fare/waiting-fee defaults remain configurable env defaults pending business sign-off; refund execution remains with payment/ledger tracks (no fake refunds here).
- Optional later enhancement: scheduled auto-expiry sweep for overdue waiting timers (service supports forced expiry today via rider/system/admin paths).
