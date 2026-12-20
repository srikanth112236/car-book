# RTO / No-show / Waiting Timer Workflows (Chunk 6.6)

Date: 19 Dec 2026
Status: **Track 6 / Chunk 6.6 complete - masked unreachable attempt log, waiting timer, RTO state/proof/fare policy, return OTP, admin override endpoints**

Sources of truth:
- Pure rules: `car-rental-backend/src/delivery/policy/delivery-edge-case-policy.ts`
- Policy service: `car-rental-backend/src/delivery/policy/delivery-policy.service.ts`
- HTTP controllers: `car-rental-backend/src/delivery/policy/delivery-policy.controller.ts`
- Module: `car-rental-backend/src/delivery/policy/delivery-policy.module.ts`
- RTO/no-show schema: `car-rental-backend/src/delivery/policy/schemas/rto-case.schema.ts` (`rtocases`)
- Rider integration: `car-rental-backend/src/delivery/rider-flow/rider-job-flow.service.ts` + `delivery-rider-flow.module.ts`
- Tests: `car-rental-backend/src/delivery/policy/delivery-rto.spec.ts` (+ existing `delivery-policy.spec.ts` and `rider-job-flow.spec.ts`)

Chunk 6.6 builds on the Chunk 2.8 policy matrix/service (no-rider, unreachable timer, parcel flags, self-fail, RTO skeleton, waivers) rather than duplicating it. It exposes the workflow over the rider and admin HTTP APIs, adds return OTP verification for RTO completion, adds waiting-fee / RTO fare / refund-quote calculations and audit records, and extends audited admin overrides.

All monetary outputs are **provisional D9 defaults pending commercial sign-off** and carry `provisional: true` plus a disclosure note. No live payment capture/refund is executed by this module.

---

## 1. Routes

### Rider (`riderBearer` namespace, contract headers, throttled; mutations require `Idempotency-Key`)

| Method + path | Request | Response | Notes |
|---|---|---|---|
| `GET /api/v1/rider/jobs/{id}/rto` | - | `RtoCaseDto` | Tenant + assigned-rider scoped; safe fields only (no OTP hash) |
| `POST /api/v1/rider/jobs/{id}/waiting-timer/start` | `RiderWaitingTimerStartDto { reason: customer_unreachable\|wrong_address, attempts[1-10], stopId?, note? }` | `RtoActionAckDto` | Allowed only at `arrived_pickup`/`arrived_drop`; masked attempts required |
| `POST /api/v1/rider/jobs/{id}/waiting-timer/attempts` | `RiderWaitingTimerAttemptsDto { attempts[1-10], note? }` | `RtoActionAckDto` | Appends masked attempts while timer active; total max 10 |
| `POST /api/v1/rider/jobs/{id}/waiting-timer/expire` | `RiderWaitingTimerExpireDto { note? }` | `RtoActionAckDto` | Enforces deadline; pickup -> no-show, drop -> RTO + return OTP issued |
| `POST /api/v1/rider/jobs/{id}/rto/otp/resend` | `RiderRtoOtpResendDto { channel?: sms\|whatsapp }` | `RtoActionAckDto` | Cooldown; fresh hash/TTL; resets attempts; no raw OTP returned |
| `POST /api/v1/rider/jobs/{id}/rto` (existing) | `RiderRtoDto` now accepts `returnOtp?` (4-6 digits) | `RiderJobActionAckDto` | Start unchanged; completion requires `returnOtp` when RTO case requires it |

All rider routes validate the job is assigned to the authenticated rider (`403 RIDER_NOT_ASSIGNED`); cross-tenant/job lookup is scoped by the rider's `companyId`.

### Admin (`bearerAuth`, `settings.manage`, tenant-scoped)

| Method + path | Request | Response | Notes |
|---|---|---|---|
| `GET /api/v1/admin/delivery/rto` | `AdminListQueryDto` (`status`, `q`, `from`, `to`, `page`, `limit`) | `RtoCaseDto[]` | Newest first; filters status/q (rtoId/jobId/reason)/created range; no OTP hash |
| `GET /api/v1/admin/delivery/rto/{id}` | - | `RtoCaseDto` | `{id}` may be `rtoId` or `jobId`; `404 RTO_CASE_NOT_FOUND` when absent/cross-tenant |
| `POST /api/v1/admin/delivery/rto/{id}/override` | `AdminRtoOverrideDto { action, reason(3-500), note?, amount?, feeWaived? }` | `RtoActionAckDto` | `200`; `Idempotency-Key` required; audited `delivery.policy.admin_override` |

`AdminRtoOverrideDto.action` enum: `waive_fee | override_fee | force_no_show | force_rto_in_progress | force_rto_completed | cancel_job | reinstate_search`.

---

## 2. Waiting timer + masked attempt log

- Attempts are normalized to `{ channel: 'call'|'chat', at: ISO, outcome? }`; any extra fields (e.g. raw phone numbers) are dropped. `outcome` enum: `no_answer|busy|unreachable|delivered_read|no_response|other`. At least 1 attempt is required to start; max 10 attempts total across the timer lifecycle.
- `startUnreachableTimer`:
  - requires job status `arrived_pickup` (stage `pickup`) or `arrived_drop` (stage `drop`) -> else `409 TIMER_NOT_ALLOWED_FOR_STATUS`;
  - rejects duplicate active timer -> `409 UNREACHABLE_TIMER_ALREADY_ACTIVE`;
  - timer minutes from `DELIVERY_UNREACHABLE_TIMER_MINUTES` (default 10, clamp 1-60); `deadlineAt = now + timerMinutes`;
  - does not change job status/version; writes `edgeCase.unreachable` and creates `rtocases` row (`status: timer_running`) with masked attempts + timeline `timer_started`; previews provisional fees/waiting fee; audit `delivery.policy.unreachable_timer_started`.
- `appendUnreachableAttempts`:
  - requires active timer + matching job status -> `409 NO_ACTIVE_UNREACHABLE_TIMER` / `409 JOB_STATUS_CHANGED`;
  - appends attempts to `edgeCase.unreachable.attempts` and the `rtocases` row; appends timeline `attempts_appended`; audit `delivery.policy.unreachable_attempts_appended` (`maskedOnly: true`, counts only).
- `expireUnreachableTimer`:
  - requires active timer; before deadline without `force` -> `409 UNREACHABLE_TIMER_NOT_EXPIRED` with `deadlineAt` + `remainingMs`; status mismatch -> `409 JOB_STATUS_CHANGED`;
  - **pickup**: transitions `arrived_pickup -> failed` (`CUSTOMER_UNREACHABLE_NO_SHOW`); `rtocases.status = no_show`; charges D9 no-show fee (`after_assign_before_pickup` schedule, e.g. 20% of base fare) + any waiting fee; stores `feeBreakdown` + `refundQuote`; audit `delivery.policy.unreachable_expired`;
  - **drop**: transitions `arrived_drop -> rto_in_progress` (`CUSTOMER_UNREACHABLE_RTO`); `rtocases.status = rto_in_progress`; computes provisional return fare (configured `%` of pre-tax subtotal, default 50%) + waiting fee; issues hash-only return OTP; stores `feeBreakdown` (`returnFare`, `rtoFareBreakdown`, `waitingFee`, `refundQuote`) + `refundQuote`; audit `delivery.policy.unreachable_expired` (never contains the raw OTP).

Scheduled auto-expiry is not added in this chunk: expiry is triggered by the rider expiry endpoint or admin `force_no_show` / `force_rto_in_progress` override (system force path supported by the service). A background timer sweep can call the same service methods later if Ops wants automatic expiry without a client trigger.

---

## 3. RTO return OTP

- Issued when an RTO starts from the unreachable drop timer, a rider initiated RTO (`recordRiderRtoStart`, called by `RiderJobFlowService.submitRto` start path) or an after-pickup self-fail (`failJob` / `reportSelfFail`): generated with the OTP helper (`stage: 'rto'`), stored **hash-only** on `rtocases` (`returnOtpHash`, `returnOtpExpiresAt`, `returnOtpAttempts`, `returnOtpSentAt?`, `returnOtpConsumedAt?`, `returnOtpChannel?`, `returnOtpRequired: true`). Raw OTP is never persisted, returned, logged or audited.
- Delivery uses the OTP provider adapter (`purpose: 'rto_return'`, SMS default or WhatsApp). Dev adapter is deterministic (`DELIVERY_DEV_JOB_OTP_CODE`, default 123456) and the fixture code is discarded; production selection follows the existing OTP provider fail-closed rules. Initial delivery failure is logged and leaves the hashed OTP + resend path available; explicit resend with a provider failure fails closed (`503 RTO_OTP_DELIVERY_FAILED`) without mutating state.
- TTL: `DELIVERY_RTO_OTP_TTL_SEC` default 3600s, clamp 300-86400.
- Completion:
  - `completeRto` (policy service) requires at least one proof photo (`PROOF_REQUIRED`) and, when OTP is required, `returnOtp`:
    - missing -> `400 RTO_OTP_REQUIRED`;
    - malformed -> `400` (OTP format validation);
    - expired -> `400 RTO_OTP_EXPIRED`;
    - consumed -> `409 RTO_OTP_ALREADY_USED`;
    - no hash/case -> `409 RTO_OTP_NOT_ISSUED`;
    - wrong OTP increments attempts, audits `delivery.policy.rto_otp_failed` (no OTP) and returns `401 RTO_OTP_INVALID` with `remainingAttempts`; at `DELIVERY_JOB_OTP_MAX_ATTEMPTS` (default 5, clamp 3-10) or above returns `429 RTO_OTP_ATTEMPTS_EXCEEDED` (correct OTP also blocked while locked out);
    - success marks `returnOtpConsumedAt`, appends timeline `rto_completed` (`returnOtpVerified: true`), transitions `rto_in_progress -> rto_completed` (`RTO_PROOF_CAPTURED`), stores proof refs (photos + optional `signatureId`) and audits `delivery.policy.rto_completed` with `returnOtpVerified: true`.
  - Rider-flow completion (`POST /rider/jobs/{id}/rto` when job is `rto_in_progress`): requires proof photos (`RTO_PROOF_REQUIRED`); when `edgeCase.rto.returnOtpRequired` is true it calls `verifyRtoReturnOtpForJob` before any transition, records proof (`otpVerified: true`), writes audit `delivery.policy.rto_completed`, and syncs the case via `finalizeRiderRtoCompletion` (timeline `rto_completed` with `via: 'rider_flow'`, consumed timestamp, fare/refund quote; audit `delivery.policy.rto_otp_verified`).
  - Admin `force_rto_completed` bypasses OTP with an audited override; it marks `returnOtpOverride: true` and `returnOtpConsumedAt` when an OTP was still pending.
- Resend (`resendRtoOtp`):
  - requires job status `rto_in_progress`, existing case not consumed (`409 RTO_OTP_ALREADY_USED` if consumed), `returnOtpRequired`/hash present;
  - enforces cooldown `DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC` (reuses Chunk 6.1 env, default 30s, clamp 10-300): `429 RTO_OTP_RESEND_COOLDOWN` with `retryAfterSec`;
  - rotates hash/expiry, resets `returnOtpAttempts` to 0, updates channel (`sms`/`whatsapp`), appends timeline `rto_otp_resent`, audits `delivery.policy.rto_otp_resent` (no OTP), returns `returnOtpSent`, `returnOtpChannel`, `returnOtpExpiresAt`, `attemptsReset: true`.

---

## 4. Fare / refund calculations (provisional D9)

Pure helpers in `delivery-edge-case-policy.ts`:
- `calculateWaitingFee({ pricingSnapshot, waitingMinutes, stage, env })`
  - `waitingMinutes = max(0, minutes)`; first `DELIVERY_WAITING_FREE_MINUTES` (default 10, clamp 0-60) minutes free; additional minutes billed per **started** minute at `waitingFeePerMin` resolved from the job snapshot (`waitingFeePerMin`, `pricingRuleSnapshot.waitingFeePerMin`, or a `waiting_fee` line item); chargeable minutes capped at `DELIVERY_WAITING_FEE_CAP_MINUTES` (default 10, clamp 0-120); result carries `freeMinutes`, `billableMinutes`, `waitingFeePerMin`, `waitingFee`, `capReached`, `provisional: true`.
- `calculateRtoFareBreakdown({ pricingSnapshot, waitingFee, env })`
  - reference breakdown: `baseFare` + `returnLegKm * perKm` + `waitingFee = calculatedTotal`; also records `configuredReturnFare` / `configuredReturnFarePct` from `calculateRtoReturnFare` (the amount actually charged provisionally: configured percent of pre-tax subtotal, default 50%, env `DELIVERY_RTO_RETURN_FARE_PCT`, clamp 0-100).
- `calculateCancellationFee(pricingSnapshot, stage)`: unchanged Chunk 2.8 D9 schedule math (pickup no-show = `after_assign_before_pickup` fee, e.g. 20% of base fare = 6 on the reference snapshot).
- `calculateJobRefundQuote({ pricingSnapshot, stage, collectedAmount?, cancellationFee?, rtoReturnFare?, waitingFee?, feeWaived?, feeOverride? })`
  - `paidAmount` = explicit `collectedAmount` or snapshot `total` (rounded);
  - `baseCharge` = cancellationFee (before assignment), rtoReturnFare (after pickup), or 0 (before assign); set to 0 when `feeWaived`, replaced when `feeOverride` set;
  - `totalCharged = baseCharge + waitingFee`;
  - `refundableAmount = max(0, paidAmount - totalCharged)`; `excessDue = max(0, totalCharged - paidAmount)`; `provisional: true`.
- Reference example (snapshot: base fare 30, subtotal 118, total 139.24, waitingFeePerMin 2, RTO pct 50):
  - pickup timer 8 min with 5 free minutes -> waiting fee 3 x 2 = 6; no-show fee 6; total charged 12; refundable 127.24;
  - default drop timer 10 min (10 free) -> waiting fee 0; RTO return fare 59; total charged 59; refundable 80.24;
  - self-fail after pickup with return-fare waiver -> charged 0; refundable 139.24;
  - admin fee override 2.5 on a waived/no-show case -> charged 2.5; refundable 136.74.
- Quotes and breakdowns are stored on `rtocases.refundQuote` / `rtocases.feeBreakdown` and echoed in timer expiry, RTO completion, rider-flow finalization, and admin override responses/audits.

---

## 5. Admin overrides

Existing Chunk 2.8 actions (`waive_fee`, `override_fee`, `force_no_show`, `force_rto_completed`, `cancel_job`, `reinstate_search`) remain behind `adminOverride` role/permission checks (`403 ADMIN_OVERRIDE_FORBIDDEN`, reason 3-500 chars, tenant scoping) and now also persist/return `refundQuote`/waiting fee breakdowns where relevant. New action:
- `force_rto_in_progress`: requires `arrived_drop` + active drop-stage waiting timer (`409 ADMIN_OVERRIDE_NOT_APPLICABLE` / `409 NO_ACTIVE_UNREACHABLE_TIMER` otherwise); transitions to `rto_in_progress` (`ADMIN_FORCED_RTO_START`), issues hash-only return OTP (hash stored, raw OTP never stored/audited), stores waiting/RTO fare + refund quote, marks the RTO case `overriddenBy`/`overrideReason`, appends timeline `rto_started`, audits `delivery.policy.admin_override`.

Every successful admin override appends `edgeCase.adminOverrides[]` and writes `delivery.policy.admin_override` audit (`actorId`, `before`, `after` including override stamp and provisional fee/refund data, no raw OTP). List/detail responses sanitize `rtocases` rows (`toRtoCaseDto`) and never expose `returnOtpHash` or raw OTP.

---

## 6. Data / manifest / env

- `rtocases` (existing collection, manifest index added):
  - additive fields: `returnOtpHash?`, `returnOtpExpiresAt?`, `returnOtpAttempts`, `returnOtpSentAt?`, `returnOtpConsumedAt?`, `returnOtpChannel?`, `returnOtpRequired`, `waitingFee`, `refundQuote`, plus existing `feeBreakdown`, `proofRefs`, `timeline`, etc.;
  - new index `ix_rtocases_company_status_created` on `{ companyId: 1, status: 1, createdAt: -1 }` for the admin queue;
  - manifest totals: **37 collections / 105 indexes / 142 ops** (was 37/104/141); rollback check OK.
- OpenAPI delivery contract: **114 routes / 100 paths / 136 schemas** (was 107/94/129; +7 routes, +6 paths, +7 schemas: `UnreachableAttemptDto`, `RiderWaitingTimerStartDto`, `RiderWaitingTimerAttemptsDto`, `RiderWaitingTimerExpireDto`, `RiderRtoOtpResendDto`, `AdminRtoOverrideDto`, `RtoActionAckDto`; `RtoCaseDto` expanded; `RiderRtoDto` gains optional `returnOtp`); lint 84 required routes OK; frontend `delivery-api-types.ts` regenerated.
- Env additions (`.env.example` + `ENV-CHECKLIST.md`):
  - `DELIVERY_RTO_OTP_TTL_SEC=3600` (clamp 300-86400)
  - `DELIVERY_WAITING_FREE_MINUTES=10` (clamp 0-60)
  - `DELIVERY_WAITING_FEE_CAP_MINUTES=10` (clamp 0-120)
  - existing `DELIVERY_UNREACHABLE_TIMER_MINUTES=10` (clamp 1-60), `DELIVERY_RTO_RETURN_FARE_PCT=50` (clamp 0-100), `DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC`, `DELIVERY_JOB_OTP_MAX_ATTEMPTS`, `DELIVERY_DEV_JOB_OTP_CODE` are reused for RTO return OTP issuance/resend/lockout/cooldown.
- Audit actions added: `delivery.policy.unreachable_attempts_appended`, `delivery.policy.rto_otp_resent`, `delivery.policy.rto_otp_failed` (existing), `delivery.policy.rto_otp_verified`, `delivery.policy.rto_started`; existing `delivery.policy.unreachable_timer_started`, `delivery.policy.unreachable_expired`, `delivery.policy.rto_completed`, `delivery.policy.admin_override`.

---

## 7. Verification

| Check | Result |
|---|---|
| `npx jest --runInBand src/delivery/policy/delivery-rto.spec.ts` | **1 suite / 12 tests passed** |
| `npx jest --runInBand src/delivery/policy/delivery-rto.spec.ts src/delivery/policy/delivery-policy.spec.ts src/delivery/rider-flow/rider-job-flow.spec.ts` | **3 suites / 38 tests passed** |
| `npx jest --runInBand delivery` | **43 suites / 447 tests passed** |
| `npm run build` / `npx tsc --noEmit -p tsconfig.json` | exit 0 |
| `npx eslint --quiet` on new/modified files | clean |
| `node scripts/delivery-migrations.js plan` / `rollback-check` | **37 collections / 105 indexes / 142 ops**; rollback OK |
| `npm run openapi:delivery:check` | exit 0 - **114 routes / 100 paths / 136 schemas**, lint 84 required routes OK, frontend types regenerated |
| Frontend `npx tsc --noEmit` | exit 0 |
| Frontend `npx vitest run` | **46 files / 212 tests passed** |
| `node scripts/quality-gate.mjs static --no-report` | **3/3 gates green** |

Coverage highlights:
- pure waiting-fee (free minutes, per-started-minute, cap), RTO fare breakdown, refund quotes (before assign, no-show fee with waiver/override, after-pickup RTO fare + waiting fee, short collection excess) and env clamps;
- timer start with masked attempts (raw phone dropped), append attempts order/cap/ownership/no-active-timer, expiry preconditions, pickup no-show with waiting fee + refund quote, drop RTO with return OTP hash/delivery/TTL/attempt lockout/cooldown resend/whatsapp channel/proof-gated completion/consumption/duplicate completion rejection and raw OTP never present in stored docs/audits/responses;
- expired OTP rejection; rider-flow adapter start/verify/finalize + self-fail waiver path;
- tenant-scoped admin list filters/pagination/detail/safe-field redaction, `rtoId`/`jobId` resolution, cross-tenant and wrong-rider denial;
- admin `force_rto_in_progress` (OTP + fare/refund + audit) and `force_rto_completed` (return OTP override), waive/override/force-no-show refund quote math and zero-charge waivers;
- manifest route metadata + controller path/method/status/idempotency/permission/scope wiring tests.

## 8. Follow-ups / notes
- D9 fee/waiting/RTO percentages and waiting fee values remain provisional defaults pending Ops/Finance sign-off; live refund execution remains with payment/ledger tracks (no fake refunds here).
- Return OTP delivery uses the shared OTP provider adapter; production relies on the live provider selected in Track 8 (`DELIVERY_OTP_PROVIDER`), while dev uses the deterministic fixture code.
- Optional later enhancement: a scheduled maintenance job to auto-expire overdue waiting timers (service already supports forced expiry and return-OTP issuance).
