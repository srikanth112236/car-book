# Handover OTP Service (Pickup / Drop)

Status: Chunk 6.1 implemented and verified (19 Dec 2026).

Scope: formalizes the pickup/drop handover OTP lifecycle on top of the Chunk 5.8 hash-only fields in `deliveryjobs`: keyed HMAC hashes at rest, TTL, single-use atomic consumption, attempt lockout, resend cooldown + max-resend cap, per-channel delivery adapter (SMS/WhatsApp), best-effort initial delivery at job creation, and a rider-authenticated resend API.

## 1. Components

- `src/delivery/otp/handover-otp.service.ts`: `HandoverOtpService` (`verifyAndConsume`, `resendHandoverOtp`, `deliverInitialOtps`) + `normalizeOtpRecipientPhone`.
- `src/delivery/otp/delivery-otp.module.ts`: `DeliveryOtpModule` (imports `DeliveryProvidersModule` + `DeliveryJob` schema; exports `HandoverOtpService`), imported by `DeliveryJobsModule` and `DeliveryRiderFlowModule`.
- `src/delivery/jobs/delivery-job-otp.ts`: env rules and helpers (secret, TTL, max attempts, resend cooldown, max resends, channel normalization, dev/prod code generation, keyed HMAC hash/verify).
- `DeliveryJobStateMachineService.createJob` calls `deliverInitialOtps` after persisting the job (raw OTPs remain in memory only; hook is optional for legacy test harnesses).
- `RiderJobFlowService.verifyHandoverOtp` delegates to `HandoverOtpService.verifyAndConsume` for pickup/drop verification (fallback internal service when constructed directly in tests without DI).
- `RiderJobFlowService.resendHandoverOtp` + `RiderJobFlowController` expose `POST /api/v1/rider/jobs/{id}/otp/resend`.

## 2. Lifecycle + fields

All OTP state stays on `deliveryjobs` (additive fields, raw OTP never stored):

| Field (pickup / drop) | Purpose |
|---|---|
| `pickupOtpHash` / `dropOtpHash` | Keyed HMAC-SHA256 of `companyId|jobId|stage|otp`; cleared (`$unset`) on successful consume/resend replace |
| `pickupOtpExpiresAt` / `dropOtpExpiresAt` | TTL deadline (`DELIVERY_JOB_OTP_TTL_SEC`, default 86400s clamp 300-259200) |
| `pickupOtpAttempts` / `dropOtpAttempts` | Wrong-attempt counter; lockout at `DELIVERY_JOB_OTP_MAX_ATTEMPTS` (default 5 clamp 3-10) |
| `pickupOtpSentAt` / `dropOtpSentAt` | Last successful provider send time (cooldown basis) |
| `pickupOtpChannel` / `dropOtpChannel` | Last channel (`sms` \| `whatsapp`) |
| `pickupOtpResendCount` / `dropOtpResendCount` | Manual resend counter (max `DELIVERY_JOB_OTP_MAX_RESENDS`, default 5 clamp 1-20) |
| `pickupOtpConsumedAt` / `dropOtpConsumedAt` | Single-use consumption timestamp; job detail reports `*OtpRequired: false` once set |

### Initial delivery

At job creation (dev/real booking), `HandoverOtpService.deliverInitialOtps` sends pickup OTP to the pickup contact phone and drop OTP to the drop/receiver contact phone through the delivery OTP provider abstraction (`DeliveryProvidersService.otp.sendOtp`, channel `sms` by default). Delivery is best-effort for job creation: provider failures are audited (`delivery.otp.delivery_failed`) and never fail/rollback the job; `*OtpSentAt`/`channel` are set only after a successful provider send. Provider `fixtureCode` is discarded and never returned, persisted, audited or logged.

### Verification + single use

`verifyAndConsume` enforces in order:
1. Malformed OTP → `400` validation (`4-6 digit numeric`).
2. Stage `consumedAt` present → `409 <STAGE>_OTP_ALREADY_USED`.
3. No stored hash → `409 <STAGE>_OTP_NOT_ISSUED`.
4. Expired (`expiresAt <= now`) → `400 <STAGE>_OTP_EXPIRED` (no mutation).
5. Attempts at/above max → `429 <STAGE>_OTP_ATTEMPTS_EXCEEDED`.
6. Wrong HMAC → increment attempts atomically (audit `delivery.proof.otp_failed`, never includes OTP); 429 on final attempt, otherwise `401 <STAGE>_OTP_INVALID` with `remainingAttempts`.
7. Correct HMAC → atomic conditional update (`consumedAt` absent + hash matches): sets `consumedAt`, unsets hash/expiresAt; audit `delivery.proof.otp_verified`; a concurrent/replay verify gets `409 <STAGE>_OTP_ALREADY_USED`. Pickup and drop stages are independent (consuming pickup does not affect drop).

Job detail DTO uses `pickupOtpConsumedAt`/`dropOtpConsumedAt` to clear required hints/flags after consumption.

### Resend (`POST /rider/jobs/{id}/otp/resend`)

Request: `RiderHandoverOtpResendDto { stage: 'pickup'|'drop', channel?: 'sms'|'whatsapp' (default sms) }`; riderBearer only, `Idempotency-Key` required, throttle 10/min, responds 200 `DeliveryActionAckDto { ok: true, status: 'sent', message: '<Pickup|Drop> OTP sent via <channel>' }` (never contains the code).

Checks enforced:
- Job exists in rider's company (`404 JOB_NOT_FOUND`).
- Job `assignment.riderId` matches rider; revoked/expired lease rejected (`409 ASSIGNMENT_LEASE_REVOKED` / `ASSIGNMENT_LEASE_EXPIRED`).
- Stage not consumed (`409 *_OTP_ALREADY_USED`).
- Stage/status pairing: pickup allowed in `rider_assigned|en_route_pickup|arrived_pickup`; drop allowed in `picked_up|in_transit|arrived_drop` (`409 INVALID_JOB_STATUS` otherwise).
- Cooldown: if `now - lastSentAt < DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC` → `429 <STAGE>_OTP_RESEND_COOLDOWN { retryAfterSec }` with no provider call / no mutation.
- Max resends reached → `429 <STAGE>_OTP_RESEND_LIMIT_EXCEEDED { maxResends }`.
- Recipient phone resolved from stage contact/stop/customer contact; missing/invalid → `400 OTP_RECIPIENT_UNAVAILABLE`.
- Provider call happens **before** job mutation; provider exception (including production fail-closed `PROVIDER_NOT_CONFIGURED` 503) or `delivered:false` leaves the existing hash, attempts and cooldown untouched (audit `delivery.otp.resend_failed` on exception); `delivered:false` → `503 OTP_DELIVERY_FAILED`.
- Success replaces hash/expiry with a fresh generated OTP (new TTL from now), resets attempts to 0, updates sentAt/channel, increments resendCount atomically with filter on unconsumed + previous hash; concurrent conflict → `409 <STAGE>_OTP_RESEND_CONFLICT` (or already-used). Audit `delivery.otp.resent` includes stage/channel/provider/messageId/resendCount/expiresAt/devMode — never OTP.

## 3. Env

Added to `.env.example` / `ENV-CHECKLIST.md`:
- `DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC` (default `30`, clamp 10-300)
- `DELIVERY_JOB_OTP_MAX_RESENDS` (default `5`, clamp 1-20)

Existing: `DELIVERY_JOB_OTP_SECRET`, `DELIVERY_JOB_OTP_TTL_SEC`, `DELIVERY_JOB_OTP_MAX_ATTEMPTS`, `DELIVERY_DEV_JOB_OTP_CODE`, `DELIVERY_OTP_PROVIDER` (dev default; production fail-closed until Track 8.4).

## 4. Contracts / schema

- New route: `POST /api/v1/rider/jobs/{id}/otp/resend` → OpenAPI **97 routes / 85 paths / 121 schemas** (was 96/84/120; +1 route, +1 path, +1 schema `RiderHandoverOtpResendDto`); lint 84 required routes OK; frontend delivery types regenerated.
- Additive `deliveryjobs` fields only: manifest unchanged **34 collections / 91 indexes / 125 ops**; rollback OK.

## 5. Verification (Chunk 6.1)

- `npx jest --runInBand handover-otp`: **1 suite / 7 tests passed** (env bounds/channel/phone rules; initial delivery both channels + failure + missing phone, no raw leaks; brute-force wrong attempts lockout incl. correct code blocked; single-use consume + replay + independent drop + expiry/missing/malformed/not-found; resend fresh OTP replaces hash/resets attempts/channel whatsapp; cooldown 429 + retryAfterSec, max-resend 429, consumed/lease/status/phone guards, provider outage/not-delivered fail-closed with no mutation; OTP never logged/audited/persisted in job/response).
- `delivery-job-state` + `rider-job-flow`: **2 suites / 25 tests passed** (new `createJob` handover delivery hook tests; existing full accept -> pickup OTP -> drop OTP -> delivered flow passes through the new single-use verifier; existing OTP expiry/attempt/lease tests pass).
- Full backend delivery suite: **40 suites / 418 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **97 routes / 85 paths / 121 schemas**, lint 84 required routes OK, frontend types regenerated.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **34 collections / 91 indexes / 125 ops**, rollback OK.
- Frontend `npx tsc --noEmit` exit 0; Vitest **46 files / 212 tests passed**; static quality gate **3/3 green**.

## 6. Deferred / open items

- Live SMS/WhatsApp provider integration, DLT templates, delivery receipts: Track 8.4 (production OTP provider stays fail-closed).
- Customer-facing resend/deep-link and rider UI resend control can be added alongside later notification/UI polish; the API and idempotency contract are ready.
- COD OTP confirmation and RTO/return handover OTP reuse this service in Chunks 6.5/6.6.
