# Delivery & Rider Platform - Track 5 Status (Rider app, onboarding and subscriptions)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 16, Track 5

| Chunk | Deliverable | Status | Evidence |
|---|---|---|---|
| 5.1 | Rider auth namespace + device sessions | **DONE** | `docs/delivery/RIDER-AUTH.md` |
| 5.2 | Rider profile/docs/vehicles + expiry checks | **DONE** | `docs/delivery/RIDER-PROFILE.md` |
| 5.3 | Selfie/liveness + SOS safety | **DONE** | `docs/delivery/SELFIE-SOS-SAFETY.md` |
| 5.4 | Availability/shift + heartbeat | **DONE** | `docs/delivery/AVAILABILITY-SHIFT.md` |
| 5.5 | Subscription plan catalog + admin CRUD | **DONE** | `docs/delivery/RIDER-PLANS.md` |
| 5.6 | Subscription purchase/renew/grace/expire | **DONE** | `docs/delivery/RIDER-SUBSCRIPTIONS.md` |
| 5.7 | Dispatch/subscription gate + fair-use usage | **DONE** | `docs/delivery/SUBSCRIPTION-DISPATCH-GATE.md` |
| 5.8 | Rider offer/active job flow | **DONE** | `docs/delivery/RIDER-JOB-FLOW.md` |
| 5.9 | Rider ledger, payouts, penalties, appeals | **DONE** | `docs/delivery/RIDER-LEDGER-PAYOUTS.md` |
| 5.10 | Rider PWA/screens + docs/notification reminders | **DONE** | `docs/delivery/RIDER-PWA.md` |

---

## Chunk 5.1 summary

Built:
- `src/delivery/auth/delivery-rider-auth.service.ts`, `delivery-rider-auth.controller.ts`, `delivery-rider-auth.module.ts` registered in `AppModule`.
- Public rider auth namespace: `POST /rider/auth/otp/request` (200, 6/min), `POST /rider/auth/otp/verify` (200, required Idempotency-Key, 10/min), `POST /rider/auth/refresh` (200, 30/min), `POST /rider/auth/logout` (200, riderBearer, 60/min).
- OTP: keyed HMAC hash at rest, TTL 300s (60-900), resend cooldown 60s (15-300), max 5 attempts (3-10), single-use atomic consume, device bound, provider outage fails closed before state persisted, no raw OTP returned/logged/audited. Dev OTP provider fixture code (`DELIVERY_DEV_OTP_CODE`).
- Sessions: rider access JWT (`kind:rider`, 900s clamp 60-3600, `jti`), opaque refresh token stored hash-only on existing `riderdevices` row (30d clamp 1-90), atomic rotation with old/stolen/expired/mismatched-device rejection, blocked rider revokes session, logout current/all devices clears refresh + push tokens idempotently.
- Namespace isolation: `RiderBearerGuard` only accepts Bearer rider JWTs (rejects staff tokens/cookies); staff `JwtAuthGuard` rejects rider tokens (403) before user lookup.
- Schema additive fields on `riders` + `riderdevices`; manifest 30/80/110 unchanged; OpenAPI 88/76/115 unchanged. `DeliveryDeviceService.revoke` clears refresh fields too.
- Env: `DELIVERY_RIDER_OTP_SECRET`, `DELIVERY_RIDER_OTP_TTL_SEC`, `DELIVERY_RIDER_OTP_RESEND_SEC`, `DELIVERY_RIDER_OTP_MAX_ATTEMPTS`, `DELIVERY_RIDER_REFRESH_TTL_DAYS`, `DELIVERY_RIDER_ACCESS_TTL_SECONDS`, `DELIVERY_RIDER_DEFAULT_COMPANY_ID` added to `.env.example`/`ENV-CHECKLIST.md`.

Verification:
- `npx jest --runInBand delivery-rider-auth`: **1 suite / 8 tests passed**.
- Full `npx jest --runInBand delivery`: **30 suites / 332 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend types regenerated; manifest 30/80/110 unchanged.
- Static quality gate: **3/3 green**. No frontend code changes in this backend-only chunk.

Next: **Chunk 5.2** - Rider profile/docs/vehicles + expiry checks (onboarding APIs, document metadata/masking, expiry validation state, vehicle capacity/class).

---

## Chunk 5.2 summary

Built:
- `rider-profile.rules.ts`: pure masking/expiry/readiness helpers (`maskRiderPhone`, `maskDocumentNumber`, `documentExpiryState`, `effectiveDocumentStatus`, `evaluateRiderOnboardingReadiness`, `resolveDocumentExpiryWarnDays` clamp 7-90 default 30). Readiness mirrors eligibility gate required docs (`aadhaar/pan/driving_licence/selfie`, `rc/insurance/puc` for active vehicle), expiry strictly after now, profile/emergency/zone/vehicle/class/KYC/status checks; returns `canGoOnline`, `blockingReasons`, `details`, `documentsVerified`, `documentsExpireAt`, `effectiveKycStatus`.
- `RiderProfileService` + `RiderProfileController` wired in `DeliveryRidersModule`: `GET/PATCH /rider/me`, `POST/GET /rider/documents`, `POST/GET /rider/vehicles` (riderBearer only; POST docs/vehicles 201 with required Idempotency-Key).
  - Me: masked phone/emergency contact, additive city/zoneIds/vehicleClasses/emergency contact/doc snapshot/KYC fields; live readiness; 404 missing rider.
  - PATCH me: validated fullName/email/city/zoneIds/emergencyContact (trim/dedupe/lowercase email), blocked rider 403, masked audit.
  - Documents: KYC provider verification (`verified` -> verified, `manual_review` -> pending + manualReview, `rejected` -> rejected + reason; provider outage fails closed before persistence); raw number passed only to provider, only `numberMasked` stored/returned; expired upload -> 422 `DOCUMENT_EXPIRED`; expiryState/daysUntilExpiry computed live; provider metadata fields additive on `riderdocuments`; snapshot refresh (kyc approved + kycVerifiedAt when all KYC docs valid; documentsVerified/documentsExpireAt earliest expiry; approved KYC flips expired if docs invalid).
  - Vehicles: class/capacity/registration validation (uppercase/no spaces), duplicate per company -> 409 `VEHICLE_REGISTRATION_EXISTS`, documentIds ownership check + link unassigned docs to vehicle, updates rider `vehicleClasses`/`activeVehicleId`, refreshes readiness snapshot.
- Expiry blocks online + offers: readiness returns `DOCUMENT_EXPIRED`/`canGoOnline=false` live even when rider snapshot was verified; existing `evaluateRiderEligibility` rejects same expired fixture with `DOCUMENT_EXPIRED`.
- Contract/schema/env: additive fields on `RiderMeDto` and `RiderDocumentDto` (`expiryState`, `daysUntilExpiry`, `verifiedAt`, `uploadedAt`, `manualReview`); `riderdocuments` additive `verificationProvider`/`verificationReasonCode`/`manualReview`; manifest 30/80/110 unchanged; OpenAPI 88/76/115 unchanged. Env `DELIVERY_DOCUMENT_EXPIRY_WARN_DAYS=30`.

Verification:
- `npx jest --runInBand rider-profile`: **1 suite / 7 tests passed**.
- Full `npx jest --runInBand delivery`: **31 suites / 339 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend delivery types regenerated; manifest 30/80/110 unchanged.
- Static quality gate: **3/3 green**. No hand-written frontend changes in this backend-only chunk.

Next: **Chunk 5.3** - Selfie/liveness + SOS safety (shift-start randomized selfie verification hook, SOS endpoint with live location share/alert, audit).

---

## Chunk 5.3 summary

Built:
- `src/delivery/safety/` + `DeliverySafetyModule` registered in `AppModule`: `RiderSafetyController`, `RiderSafetyService`, `rider-safety.rules.ts` (`evaluateShiftSelfieState`, `resolveShiftSelfieTtlSec`, `resolveSelfieChallengeTtlSec`, `resolveSosLocationShareMinutes`), `schemas/safety-event.schema.ts`.
- `POST /api/v1/rider/shift/selfie-verify` (200, riderBearer, required Idempotency-Key): server-random single-use device-bound challenge nonce (hash-only at rest, TTL default 120s clamp 30-600) -> provider `kyc.verifySelfie` -> verified selfie window default 8h clamp 1-24h; rejection/manual_review/expiry/replay/provider outage clear shift verification (`shiftSelfieLastStatus='failed'`), block readiness with `SELFIE_VERIFICATION_FAILED`/`EXPIRED`/`REQUIRED` and return 200 `{verified:false,reasonCode}` (provider outage rethrows 503 fail-closed after recording failure). Non-active/blocked/suspended rider 403, device mismatch 403, missing rider 404.
- Provider interface adds `verifySelfie`; dev fixtures: reference containing `FAIL` -> rejected, `MANUAL`/ending `0` -> manual_review, else verified; `manual-kyc` always manual_review (`verified:false`); unavailable live adapter throws 503.
- `POST /api/v1/rider/sos` (201, riderBearer, required Idempotency-Key): safety-first (works even if rider profile/availability/job missing or job unlinked to this rider) creates `safetyevents` row (`type:'sos'`, `status:'open'`, `priority:'critical'`, geo, accuracy, linked job if `assignment.riderId` matches, zoneIds, `locationShareUntil` default 30m clamp 5-120, evidence with masked phone/note/availability snapshot), updates `rideravailability` SOS state (upsert), publishes `rider:sos` to rider room + ops zone rooms (`publishToZone`, never customer/job room), and audit `delivery.rider.sos.raised` without raw phone/note. While SOS share window active, `RiderLocationService.ingest` mirrors accepted pings as `rider:sos_location` to rider's zone rooms and stops after window.
- Selfie readiness integrated into `evaluateRiderOnboardingReadiness` (`shiftSelfieVerified`, `shiftSelfieVerifiedAt`, `shiftSelfieExpiresAt` on readiness + `RiderMeDto`), so selfie failure blocks `canGoOnline`/shift. Raw selfie references/nonces never stored or audited (SHA-256 hashes only).
- Schema/manifest: new `safetyevents` collection (`ux_safetyevents_event_id`, `ix_safetyevents_company_type_status_created`) -> manifest **31 collections / 82 indexes / 113 ops** (was 30/80/110), rollback-check OK; additive selfie/SOS fields on `riders`/`rideravailability`; OpenAPI **88 routes / 76 paths / 115 schemas** unchanged; env `DELIVERY_SHIFT_SELFIE_TTL_SEC`, `DELIVERY_SHIFT_SELFIE_CHALLENGE_TTL_SEC`, `DELIVERY_SOS_LOCATION_SHARE_MINUTES` added to `.env.example`/`ENV-CHECKLIST.md`.
- Docs: `docs/delivery/SELFIE-SOS-SAFETY.md`; updated `API-CONTRACTS.md`, `DATA-MIGRATION-PLAN.md`, `ENV-CHECKLIST.md`.

Verification:
- `npx jest --runInBand rider-safety`: **1 suite / 7 tests passed**; `rider-profile` + `rider-location`: 2 suites / 22 tests passed; `delivery-providers`: 17 tests passed.
- Full `npx jest --runInBand delivery`: **32 suites / 347 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `tsc --noEmit` exit 0.
- `delivery-migrations.js plan` / `rollback-check`: 31 collections / 82 indexes / 113 ops, rollback OK.
- Static quality gate: **3/3 green**. No hand-written frontend changes in this backend-only chunk.

Next: **Chunk 5.4** - Availability/shift + heartbeat (go online/offline/pause state machine + location heartbeat + availability UI; online requires checklist/readiness pass including valid selfie and document expiry; auto-offline on stale heartbeat).

---

## Chunk 5.4 summary

Built:
- `rider-availability.rules.ts`: pure state machine (`resolveAvailabilityTransition`, `normalizeAvailabilityStatus`, `isRiderAcceptingOffers`, `AVAILABILITY_ERROR_CODES`). Online requires checklist pass (`409 ONLINE_CHECKLIST_FAILED`); pause stops new offers (idle -> PAUSED, active job stays BUSY with `acceptingJobs=false`) and requires online; offline blocked while active job (`409 ACTIVE_JOB_IN_PROGRESS`); idempotent no-ops avoid version/audit churn.
- `RiderAvailabilityService` + `RiderAvailabilityController` wired in `DeliveryRidersModule`: `POST /rider/availability/online|offline|pause` (200, riderBearer, required Idempotency-Key, 60/min).
  - Online runs `evaluateRiderOnboardingReadiness` live (profile/KYC/docs expiry/vehicle/zone/selfie), returns all `blockingReasons`/`blockingDetails` on failure without mutation; optional `geo`+`accuracyM` seeds `lat/lng/accuracyM/geo/h3r8/h3r9/lastLocationAt/lastHeartbeatAt` (accuracy >50m -> `422 LOCATION_INACCURATE`); active job -> `BUSY acceptingJobs=true`; clears pause/offline fields; publishes `rider:presence`; audits `delivery.rider.availability.online` with checklist booleans.
  - Pause from ONLINE/IDLE -> `PAUSED acceptingJobs=false`; from BUSY/active job stays `BUSY acceptingJobs=false`; saves `pausedAt/pausedFromStatus/pauseReason`; audit `delivery.rider.availability.paused`.
  - Offline from ONLINE/IDLE/PAUSED -> `OFFLINE acceptingJobs=false`, `offlineAt/offlineReason`; blocked active job; already offline/missing row idempotent; audit `delivery.rider.availability.offline`.
  - Active-job detection checks availability `activeJobId`/`activeAssignmentId` and active `deliveryassignments`; tenant/rider scoped; missing rider 404; identity missing 403.
  - `RiderAvailabilityStateDto` additive optional `version`, `stale`, `offlineAt`, `pausedAt`.
- Heartbeat/auto-offline: reuses Chunk 4.3 `POST /rider/location` + `sweepStalePresence` (45s default heartbeat max age); new spec proves online with seeded geo stays ONLINE at +40s, auto-offlines at +46s (`OFFLINE acceptingJobs=false stale=true autoOfflineFromStatus='ONLINE'`, presence event `heartbeat_timeout`). Availability schema gains additive `pausedAt/pausedFromStatus/pauseReason/offlineReason` (no new indexes -> manifest 31/82/113 unchanged).
- UI building blocks in `car-rental-frontend/src/features/rider/`: `components/RiderAvailabilityPanel.tsx` (status, heartbeat freshness, blocker checklist, Go online/Resume/Pause/Offline with honest disabled states + error alert), `api/rider-availability.api.ts` (riderBearer `/rider/me`, online/offline/pause with Idempotency-Key, location ping; `RiderApiError` with checklist payload), `lib/rider-availability-view.ts` (labels, 45s heartbeat staleness, blocker labels, action enablement). Not mounted on a route yet; Chunk 5.10 rider PWA shell supplies auth/live token and mounts it.
- Contract/env: routes/schemas unchanged (**88 routes / 76 paths / 115 schemas**); manifest unchanged **31/82/113**; no new env vars (uses `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS`, `DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M`, `DELIVERY_LOCATION_PRESENCE_SWEEP_INTERVAL_MS`).
- Docs: `docs/delivery/AVAILABILITY-SHIFT.md`; updated `API-CONTRACTS.md`.

Verification:
- `npx jest --runInBand rider-availability`: **1 suite / 7 tests passed**.
- Full `npx jest --runInBand delivery`: **33 suites / 354 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `tsc --noEmit` exit 0.
- Frontend `npm test`: **44 files / 201 tests passed** (new `rider-availability.test.ts`: 4 tests).
- Static quality gate: **3/3 green**.

Next: **Chunk 5.5** - Subscription plan catalog + admin CRUD (Daily/Weekly/Monthly plan models, validation, GST, quota, priority weights, invoices schema; plan CRUD tests; invalid duration/price rejected; admin audit).

---

## Chunk 5.5 summary

Built:
- New `DeliverySubscriptionsModule` (`src/delivery/subscriptions/`) registered in `AppModule`; `DeliveryAdminModule` now also exports `MongooseModule` for tenant zone validation.
- Models: `RiderPlan` (`riderplans`) with uppercase code pre-validate, duration/price/GST/classes/zones/quota/commission/priority/active-window fields; `RiderInvoice` (`riderinvoices`) schema with amounts/status/payment refs/period refs (creation lifecycle Chunk 5.6).
- `RiderPlanAdminService` + `RiderPlanAdminController` (`admin/rider-plans`, `settings.manage`): `GET` list tenant plans; `POST` (required Idempotency-Key, 201) create with `planId` (`plan_*`), normalized code, derived durationHours (D5 24/168/720), `price`/`gstPct` validation+rounding and derived `taxAmount`/`totalPrice`, launch vehicle classes default `2W/3W`, `zoneIds` validated against tenant `servicezones` (empty = all zones), fair-use quota default 50, priority weight default 5, optional commission override, grace/refund policy, active window checks (`activeFrom < activeTo`), duplicate code `409 RIDER_PLAN_CODE_EXISTS`; `PATCH :id` merges optional fields, re-derives hours/totals, enforces tenant isolation/duplicate guard; audits `delivery.riderPlan.create`/`.update` with before/after summary (no PII).
- `RiderPlanCatalogService` + `RiderPlanCatalogController` (`rider/subscription/plans`, riderBearer only): active tenant plans within active window only, sorted daily -> weekly -> monthly then price then code.
- `RiderPlanDto` additive optional `planId`, `companyId`, `taxAmount`, `totalPrice`, `active`, `createdAt`, `updatedAt`.
- Manifest: new `riderplans` (`ux_riderplans_company_code` unique, `ix_riderplans_company_active`) and `riderinvoices` (`ux_riderinvoices_invoice_id` unique, `ux_riderinvoices_company_number` unique, `ix_riderinvoices_company_rider_issued`) -> **33 collections / 87 indexes / 120 ops** (was 31/82/113); rollback-check OK. OpenAPI counts unchanged **88 routes / 76 paths / 115 schemas**; frontend delivery types regenerated; no new env.
- Docs: `docs/delivery/RIDER-PLANS.md`; updated `API-CONTRACTS.md`, `DATA-MIGRATION-PLAN.md`.

Verification:
- `npx jest --runInBand rider-plans`: **1 suite / 7 tests passed** (rules/GST/DTO validation; manifest/schema parity + model defaults/enums; create normalization/defaults/audit; invalid duration/price/GST/quota/code/zones/window + duplicate codes rejected; update audit/rederivation/tenant isolation/duplicate guard; catalog active-window filter/ordering; controller permissions/guards/idempotency metadata).
- Full `npx jest --runInBand delivery`: **34 suites / 361 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `tsc --noEmit` exit 0.
- `delivery-migrations.js plan` / `rollback-check`: 33 collections / 87 indexes / 120 ops, rollback OK.
- Static quality gate: **3/3 green**.

Next: **Chunk 5.6** - Subscription purchase/renew/grace/expire (purchase via payment adapter, idempotent webhook renewal, grace/past_due/expired, cancel-at-period-end, invoices; boundary/time-travel tests in IST-safe rolling hours; duplicate webhook idempotent; failed renewal grace flow).

---

## Chunk 5.6 summary

Built:
- `rider-subscription.rules.ts` + `RiderSubscriptionService` + `RiderSubscriptionController` + `DeliveryPaymentWebhookController` + `RiderSubscriptionAdminController` wired in `DeliverySubscriptionsModule`; main.ts excludes `webhook/delivery/payment` from the `/api` global prefix.
- `POST /rider/subscription/plans/:code/purchase` (201, Idempotency-Key required): validates plan/tenant/window/coverage/auto-renew/duplicate active-or-pending; computes GST totals; calls payment adapter `createOrder` with deterministic idempotency key (outage fails closed before persistence); persists `scheduled` subscription + `issued` purchase invoice + rider snapshot + `delivery.riderSubscription.purchase` audit; dev adapter labelled no-charge disclosure (activation only by signed webhook).
- `POST /webhook/delivery/payment` (version-neutral, raw body + `X-Delivery-Signature`/`X-Delivery-Timestamp`): verifies via payment provider adapter (invalid -> 401; unavailable -> 503); supports `payment.captured/paid/success|subscription.paid/activated/renewed|renewal.paid` and failure types; persists processed event ids on subscription with conditional `$ne`+`$addToSet` atomic update so duplicate event ids and duplicate paid order notifications are no-ops; activation starts rolling window at activation time; renewal extends from current `endsAt` when early else payment time, increments `renewalCount`, resets `jobsUsed`, creates paid renewal invoice; failure handling: initial scheduled -> expired + invoice failed; active failure records failed invoice; grace failure -> `past_due`; failed renewal/expiry flow audits `payment_failed`/`status_changed`.
- `GET /rider/subscription/current` (refresh lifecycle + snapshot + audit); `POST /rider/subscription/cancel` (200, Idempotency-Key required; cancel-at-period-end -> `cancelled_at_period_end` with short-circuit `/no auto-renew`; immediate `atPeriodEnd:false` -> `expired` at now, clears grace); `GET /rider/subscription/invoices` (paginated newest-first, tenant/rider scoped); `GET /admin/riders/:id/subscriptions` (settings.manage tenant-scoped history).
- Pure lifecycle rules: D5 exact UTC rolling hours (24/168/720h; IST only invoice number date), renewal_due lead window (default 1h clamp 1-24), active->renewal_due->grace (if autoRenew + gracePeriodHours>0)->past_due (failure during grace)->expired at graceEndsAt, cancelled_at_period_end->expired at endsAt, scheduled pending TTL expiry -> expired + invoice void. Existing eligibility gate consumes the updated row/snapshot.
- Schema/contract: `ridersubscriptions` additive plan/payment/renewal/cancel/failure fields + index `ix_ridersubscriptions_company_payment_order` (manifest **33 collections / 88 indexes / 121 ops**, rollback OK); `riderinvoices` additive order/kind/failure/disclosure fields; `RiderSubscriptionDto`/`RiderInvoiceDto`/`WebhookAckDto` additive fields; OpenAPI counts unchanged **88 routes / 76 paths / 115 schemas**; frontend types regenerated; env `DELIVERY_SUBSCRIPTION_RENEWAL_LEAD_HOURS=1`, `DELIVERY_SUBSCRIPTION_PENDING_PAYMENT_TTL_MINUTES=30`.
- Docs: `docs/delivery/RIDER-SUBSCRIPTIONS.md`; updated `API-CONTRACTS.md`, `DATA-MIGRATION-PLAN.md`, `ENV-CHECKLIST.md`, `.env.example`.

Verification:
- `npx jest --runInBand rider-subscriptions`: **1 suite / 12 tests passed** (pure lifecycle/IST boundaries; schema/manifest parity; purchase via adapter + validation/outage; signed webhook activation/dedupe/invalid signature; idempotent early renewal + invoice; failed renewal grace->past_due->expired + duplicate no-op + failed initial payment; cancel at period end/immediate/time travel/repurchase; active->renewal_due->grace->expired getCurrent; invoice pagination/isolation/admin history; pending TTL; controller metadata).
- Full `npx jest --runInBand delivery`: **35 suites / 373 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `tsc --noEmit` exit 0.
- `delivery-migrations.js plan` / `rollback-check`: 33 collections / 88 indexes / 121 ops, rollback OK.
- Static quality gate: **3/3 green**.

Next: **Chunk 5.7** - Dispatch/subscription gate + fair-use usage (check active plan + zone/class + quota before offer; usage counters; in-flight completion rule; expired plan blocks offers; active job can finish; fair-use over-limit blocked).

---

## Chunk 5.7 summary

Built:
- `rider-fair-use.rules.ts`: pure fair-use evaluation (`used/quota/remaining/unlimited/exhausted/overLimit/nearLimit/periodEndsAt`; quota 0 blocks all, missing quota unlimited, snapshot fallback), pure in-flight completion rule (`evaluateInFlightCompletion`: active assignment on in-flight job allowed without checking subscription/quota; wrong rider/job, revoked lease, inactive assignment, non-in-flight/already delivered rejected with codes) and `shouldRecordJobCompletionUsage` (delivered only).
- Eligibility gate tightened: plan `effectiveEnd <= jobStart` is now `SUBSCRIPTION_EXPIRED` (strict coverage; equality boundary blocked) in addition to existing status/window/zone/class/quota checks. Dispatch ranking excludes gate-ineligible riders before offers.
- New `DeliveryUsageService` + `DeliveryUsageModule` wired into `DeliveryJobsModule`: atomic/idempotent `recordJobCompletionUsage` increments `ridersubscriptions.jobsUsed` with `countedJobIds: { $ne: jobId }` + `$addToSet`/`lastJobCompletedAt`, mirrors rider snapshot `jobsUsedInPeriod`/`usageCountedJobIds`/`lastJobCompletedAt`, audits `delivery.rider.usage.recorded` (no PII); snapshot-only fallback increments rider counter once per job; missing rider/sub does not throw. `assertInFlightCompletionAllowed` loads job/active assignment and throws `409 IN_FLIGHT_COMPLETION_NOT_ALLOWED` with reason codes (missing job `404 JOB_NOT_FOUND`). `getFairUseForRider` returns subscription -> snapshot -> none.
- Job completion hook: `DeliveryJobStateMachineService.transitionJob` calls `recordJobCompletionUsage` inside the transition transaction when reaching `delivered` with a rider on the assignment. Completion never re-checks plan/quota, so expired plan mid-job does not block finishing; duplicate delivered transition rejected by state machine and never double-counts.
- Subscription visibility: `RiderSubscriptionDto` additive optional `fairUseRemaining`, `fairUseExhausted`, `fairUseOverLimit` computed via `evaluateFairUseUsage`; activation/renewal reset `jobsUsed` to 0 while retaining `countedJobIds` for idempotency.
- Schema additions (no new collections/indexes): `ridersubscriptions.countedJobIds`/`lastJobCompletedAt`; `riders.usageCountedJobIds`/`lastJobCompletedAt`. Manifest unchanged **33 collections / 88 indexes / 121 ops**; OpenAPI unchanged **88 routes / 76 paths / 115 schemas**; no new env.

Verification:
- `npx jest --runInBand rider-fair-use`: **1 suite / 10 tests passed** (pure fair-use/in-flight/transition boundaries; schema fields; service subscription increment/audit/duplicate/over-limit/tenant isolation; snapshot fallback; getFairUseForRider; assertInFlightCompletionAllowed; job state machine completion after plan expiry with single usage count; quota-exhausted dispatch ranking blocked and active job completes over quota).
- `rider-eligibility` + `rider-subscriptions` + `delivery-job-state`: 3 suites passed (strict expiry/zero quota/snapshot quota tests; fair-use DTO + renewal reset test).
- Full `npx jest --runInBand delivery`: **36 suites / 384 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 - **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `npx tsc --noEmit` exit 0.
- `delivery-migrations.js plan` / `rollback-check`: 33 collections / 88 indexes / 121 ops, rollback OK.
- Static quality gate: **3/3 green**.
- Docs: `docs/delivery/SUBSCRIPTION-DISPATCH-GATE.md`; updated `API-CONTRACTS.md`, `DATA-MIGRATION-PLAN.md`, `RIDER-SUBSCRIPTIONS.md`.

Next: **Chunk 5.8** - Rider offer/active job flow (offer accept/decline/expiry UI, full upfront card, active job navigation, pickup/drop OTP+photo, fail/RTO hooks; rider E2E completes job; wrong/expired offer rejected; proof captured).

---

## Chunk 5.8 summary

Built:
- Backend `delivery-job-otp.ts`: production fail-closed handover OTP secret (`DELIVERY_JOB_OTP_SECRET` with rider/quote/tracking/JWT fallback), TTL 86400s clamp 300-259200 (`DELIVERY_JOB_OTP_TTL_SEC`), max attempts 5 clamp 3-10 (`DELIVERY_JOB_OTP_MAX_ATTEMPTS`), dev/prod OTP generation (`DELIVERY_DEV_JOB_OTP_CODE` default `123456`; production random 4-digit), keyed HMAC-SHA256 hash/verify with `timingSafeEqual`.
- `DeliveryJobStateMachineService.createJob` hashes pickup/drop OTPs at creation, stores `pickupOtpHash`/`dropOtpHash` + expiry + attempt counters on `deliveryjobs`, and stop snapshot `otpHash`. `ProofOfDelivery` model (`proofofdelivery`) implemented with stage (`pickup|drop|rto`), OTP flag, photo refs, signature/receiver/note, geo, watermark, SHA-256 canonical payload hash (`imageHash` reserved for 6.2).
- New `RiderJobFlowService` + `RiderJobFlowController` + `DeliveryRiderFlowModule` (registered in `AppModule`) implement 9 manifest routes (all riderBearer; mutations required Idempotency-Key): `GET /rider/offers`, `POST /rider/offers/:id/accept`, `POST /rider/offers/:id/decline`, `GET /rider/jobs/active`, `GET /rider/jobs/:id`, `POST /rider/jobs/:id/pickup-verify`, `POST /rider/jobs/:id/deliver-verify`, `POST /rider/jobs/:id/fail`, `POST /rider/jobs/:id/rto`.
- Offers: safe area/km/fare/earnings/payment/class fields only (full address/contact revealed after accept); expired offers atomically marked `expired` (`delivery.offer.expired` + `job:offer_closed`) and omitted/rejected `409 OFFER_EXPIRED`; accept atomically transitions `rider_assigned -> en_route_pickup` with assignment+lease; decline delegates to `WaveDispatchService.declineOffer`; idempotent replay.
- Active job: `RiderJobDetailDto` additive full address/contact/geo/parcel/insurance/payment/lease/OTP-hint/proof fields; pickup verify requires `arrived_pickup` + active assignment/lease + valid pickup OTP + at least one photo -> `arrived_pickup -> picked_up -> in_transit` + pickup proof; deliver verify requires `arrived_drop` + valid drop OTP + at least one photo + `DeliveryUsageService.assertInFlightCompletionAllowed` -> `delivered` + drop proof + single Chunk 5.7 usage record + assignment/availability release. Wrong/expired/revoked/exhausted OTP errors (`*_OTP_INVALID` 401, `*_OTP_EXPIRED`/`*_OTP_NOT_ISSUED`/`INVALID_JOB_STATUS` 400, `*_OTP_ATTEMPTS_EXCEEDED` 429) never mutate job state.
- Fail/RTO hooks: pre-pickup parcel issues require photos (`FAIL_PROOF_REQUIRED`) -> `failed` (`delivery.policy.parcel_flagged`); pre-pickup other failures -> `cancelled_by_rider` then `searching_rider`; post-pickup failures -> `rto_in_progress`; `/rto` starts from `picked_up|in_transit|arrived_drop` and completes from `rto_in_progress` with required photo proof (`RTO_PROOF_REQUIRED`) -> `rto_completed`; assignment/rider released; audits/realtime safe (no OTP/PII).
- Frontend: `src/features/rider/lib/rider-job-flow-view.ts`, `api/rider-job-flow.api.ts`, `components/RiderOfferCard.tsx` (full upfront card + countdown + decline reasons + disabled expiry), `components/RiderActiveJobPanel.tsx` (full details, navigation `geo:` link from real coordinates, arrival with device geolocation, pickup/drop OTP+photo forms, fail/RTO forms), `pages/RiderJobFlowPage.tsx` mounted at `/rider` + `/rider/jobs` in `router.tsx` (reads `localStorage['wh-rider-access-token']`; honest sign-in message without token; full PWA shell stays 5.10).
- Schema/manifest: additive fields on `deliveryjobs`/`deliverystops`; `proofofdelivery` schema maps existing manifest collection/indexes -> manifest unchanged **33 collections / 88 indexes / 121 ops** (rollback-check OK). OpenAPI unchanged **88 routes / 76 paths / 115 schemas** (additive DTO fields only); frontend delivery types regenerated.
- Env: `DELIVERY_JOB_OTP_SECRET`, `DELIVERY_JOB_OTP_TTL_SEC`, `DELIVERY_JOB_OTP_MAX_ATTEMPTS`, `DELIVERY_DEV_JOB_OTP_CODE` added to `.env.example` and `ENV-CHECKLIST.md`.
- Docs: new `docs/delivery/RIDER-JOB-FLOW.md`; updated `API-CONTRACTS.md`, `DATA-MIGRATION-PLAN.md`, `ENV-CHECKLIST.md`, `.env.example`.

Verification:
- `npx jest --runInBand rider-job-flow`: **1 suite / 10 tests passed** (OTP rules; schema parity; controller metadata; offer sanitization/expiry; wrong/expired accept/decline; full accept -> arrival -> OTP/photo pickup -> arrival -> OTP/photo/signature delivery with usage/release/proof capture/idempotent replay; expired/revoked/exhausted OTP rejection; fail/RTO hooks).
- Full `npx jest --runInBand delivery`: **37 suites / 394 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 - **88 routes / 76 paths / 115 schemas**, frontend delivery types regenerated; frontend `npx tsc --noEmit` exit 0.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **33 collections / 88 indexes / 121 ops**, rollback OK.
- Frontend `npx vitest run`: **45 files / 207 tests passed** (new `rider-job-flow.test.ts`: 6 tests).
- Playwright `npx playwright test e2e/ui-delivery-rider-flow.spec.ts --project=desktop-chrome`: **1 passed** (expired offer disabled; live offer accepted from upfront card; navigation links; granted geolocation arrival; wrong pickup OTP rejected with error and no state mutation; valid OTP+photos -> `in_transit`; drop arrival + OTP/photo/signature -> completed with proof notice and active job cleared; Idempotency-Key on every rider mutation).
- Static quality gate: **3/3 green**.

Next: **Chunk 5.9** - Rider ledger, payouts, penalties, appeals.

---

## Chunk 5.9 summary

Built:
- New `src/delivery/finance/`: `rider-finance.rules.ts` (pure money/IST windows/payable/reconciliation/CSV/penalty guards), schemas `RiderLedgerEntry` (`riderledgerentries`), `RiderPenalty` (`riderpenalties`), `RiderPayout` (`riderpayouts`) mapped to existing manifest indexes; `riders` additive snapshot fields (`ledgerBalance`, `lifetimeEarnings`, `lifetimePenalties`, `totalPaidOut`, `lastPayoutAt`, `payoutMethod`, `payoutDestinationMasked`).
- `RiderLedgerService` (append-only insert paths only, no update/delete): deterministic idempotent `entryId` + `(riderId, referenceType, referenceId, type)` unique index; `recordJobEarning` computes net payout from `pricingSnapshot.payoutPreview` (commission/job snapshot) and is called inside `DeliveryJobStateMachineService.transitionJob` on `delivered` (same transaction session, duplicate delivered rejected + duplicate entry returns existing, no double credit); `recordIncentive`, `recordPenaltyDebit`, `recordPenaltyReversal` (credit linked via `reversalOfEntryId`), `recordPayoutEntry`; rider snapshot counters updated with compensating rollback on unique-race 11000; `GET /rider/earnings/summary` (IST today, rolling 7-day week, rolling 30-day month, net earning entry types excluding payouts, completed jobs, rating/rates, plan status/next renewal, available balance/lifetime totals) and `GET /rider/ledger` (paged newest-first, rider/tenant scoped).
- `RiderPenaltyService` + `RiderFinanceController`/`RiderPenaltyAdminController`: `GET /rider/penalties`, `POST /rider/penalties/:id/appeal` (200, Idempotency-Key), `GET/POST /admin/riders/:id/penalties` (201, admin `settings.manage`, ledger debit + cooldown/penalty-hold gates + audit), `POST /admin/riders/:id/penalties/:penaltyId/resolve` (200 uphold or waive via reversal credit + release matching gates + activeWarnings decrement), `POST /admin/riders/:id/incentives` (201 append-only credit, duplicate referenceId no-op). Guarded states `applied -> appealed -> upheld|waived`; audits `delivery.rider.penalty.created|appealed|resolved`, `delivery.rider.incentive.created`, `delivery.rider.ledger.entry`.
- `RiderPayoutService` + `RiderPayoutAdminController`: `GET /rider/payouts` (own flattened payout items), `GET/POST /admin/rider-payouts` (201, Idempotency-Key), `GET /admin/rider-payouts/reconciliation`, `GET /admin/rider-payouts/:id/csv`. Batch payable per rider = min(max(0, ledger balance), max(0, period net excluding prior payouts)); skips zero-payable riders; `NO_PAYOUT_DUE` if none; `PAYOUT_PERIOD_INVALID` for bad range. Adapter `resolveRiderPayoutAdapter`: non-production dev deterministic no-op (`dev_payout_<20hex>`, status `pending`, `devMode`, explicit no-transfer disclosure), production always fail-closed 503 `PAYOUT_PROVIDER_UNAVAILABLE` before persistence; env `DELIVERY_PAYOUT_PROVIDER=dev`. Reconciliation validates one payout ledger entry per item, amount/entryId/balanceAfter, rider ledger sum vs balance snapshot, batch total & riderCount; CSV wrapper `RiderPayoutCsvDto` with RFC-4180 quoting + formula-injection neutralisation; audit `delivery.rider.payoutBatch.create|csv`.
- OpenAPI: **94 routes / 82 paths / 120 schemas** (was 88/76/115; +6 routes, +5 paths, +5 schemas: `RiderPenaltyAppealDto`, `RiderPenaltyResolveDto`, `RiderIncentiveCreateDto`, `RiderPayoutCsvDto`, `RiderPayoutReconciliationDto`); lint 84 required routes OK; frontend `delivery-api-types.ts` regenerated. Manifest unchanged **33 collections / 88 indexes / 121 ops** (rollback OK); no migration ops added.
- Env: `DELIVERY_PAYOUT_PROVIDER=dev` added to `.env.example`/`ENV-CHECKLIST.md`; docs: new `docs/delivery/RIDER-LEDGER-PAYOUTS.md`, updated `API-CONTRACTS.md`, `DATA-MIGRATION-PLAN.md`, `ENV-CHECKLIST.md`.

Verification:
- `npx jest --runInBand rider-finance`: **1 suite / 11 tests passed** (rules/IST windows/payable/reconcile/CSV/adapter fail-closed; schema-manifest parity; job earning + duplicate no double credit + incentive idempotency + append-only; earnings summary; delivered hook once; penalty create/appeal/waive reversal + original debit untouched; uphold + incentive; payout batch/reconciliation tamper detection/CSV/rider list/tenant isolation; period/rider validation + production fail-closed; controller metadata/permissions/idempotency + manifest routes).
- Full `npx jest --runInBand delivery`: **38 suites / 405 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 - **94 routes / 82 paths / 120 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `npx tsc --noEmit` exit 0.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **33 collections / 88 indexes / 121 ops**, rollback OK.
- Static quality gate: **3/3 green**; frontend Vitest re-run (no new UI in 5.9).

Next: **Chunk 5.10** - Rider PWA/screens + docs/notification reminders (onboarding, plan store, dashboard, shifts, offers, jobs, earnings, documents, notifications, support; mobile viewport Playwright; document reminder jobs; offline/PWA checks).

---

## Chunk 5.10 summary

Built:
- Rider PWA shell/screens in `car-rental-frontend/src/features/rider/`: `RiderAppShell` (auth gate, rider manifest swap `/manifest-rider.webmanifest`, install prompt, offline banner, scrollable mobile nav) + nested `/rider` routes: `RiderHomePage` (dashboard + existing offers/active-job section so `/rider` keeps Chunk 5.8 selectors), `/rider/jobs`, `RiderEarningsPage` (summary/ledger/payouts/penalties + appeal form), `RiderPlanPage` (plans/current/cancel/invoices; `/rider/subscription` alias), `RiderShiftPage` (availability online/pause/offline, selfie challenge, SOS, device register), `RiderDocumentsPage` (profile/emergency contact, document upload/expiry, vehicles; `/rider/onboarding` alias), `RiderInboxPage` and `RiderSupportPage`.
- `RiderAuthScreen` phone OTP request/verify using rider auth namespace; separate `wh-rider-access-token`/`wh-rider-refresh-token`/`wh-rider-device-id` localStorage keys; `rider-app.api.ts` typed client + idempotency keys; `rider-app-view.ts` formatters/validators/offline snapshot; `rider-geo.ts` real geolocation helper; `public/manifest-rider.webmanifest` (start_url/scope `/rider`, standalone, icons/shortcuts) added to SW precache.
- Offline: service worker caches shell + lazy chunks; dashboard caches non-sensitive snapshot `wh-rider-offline-snapshot-v1` (name/today/week/month/balance/plan/unread); offline banner shown; no fake mutation success. Mobile viewport 390×844 with no page-level horizontal overflow; no native select/date inputs.
- Backend inbox: new `RiderNotification` model (`ridernotifications`) with unique `notificationId` + inbox indexes; `DeliveryNotificationService` persists rider `in_app` notifications with cross-restart dedupe; implemented `GET /rider/notifications`, added `POST /rider/notifications/read-all` + `POST /rider/notifications/{id}/read` (200, Idempotency-Key, `RiderNotificationController`).
- Reminder job: `rider-reminder.rules.ts` + `DeliveryRiderReminderService` scan documents (D-30/D-7/D-1) and subscriptions (D-3/D-1/D0 + recent expired notices), dispatch matrix events with deterministic ids (duplicate re-runs no-op), persist inbox rows, audit `delivery.rider.reminders.run`; maintenance job `delivery-rider-reminders` every 6h in scheduler + BullMQ worker.
- Manifest/contracts: added `ridernotifications` -> **34 collections / 91 indexes / 125 ops** (rollback OK); OpenAPI **96 routes / 84 paths / 120 schemas** (+2 notification routes; lint 84 required routes OK); frontend delivery types regenerated; no new env vars.
- Docs: new `docs/delivery/RIDER-PWA.md`; updated `API-CONTRACTS.md`, `DATA-MIGRATION-PLAN.md`, `TRACK-5-STATUS.md`; mobile E2E script includes rider spec.

Verification:
- `npx jest --runInBand rider-notifications-reminders`: **1 suite / 4 tests passed**.
- Full `npx jest --runInBand delivery`: **39 suites / 409 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 - **96 routes / 84 paths / 120 schemas**, lint 84 required routes OK, frontend types regenerated; frontend `npx tsc --noEmit` exit 0.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **34 collections / 91 indexes / 125 ops**, rollback OK.
- Frontend `npx vitest run`: **46 files / 212 tests passed** (new `rider-app-view.test.ts` 5 tests).
- Playwright mobile viewport (`--project=mobile-chrome`): `e2e/ui-delivery-rider-app.spec.ts` **3 passed** (OTP login + shell manifest/nav; full earnings/appeal/plan/shift/selfie/SOS/documents/inbox/support flow with idempotency keys; rider manifest + offline cached shell). Regression desktop: `e2e/ui-delivery-rider-flow.spec.ts` + `e2e/pwa.spec.ts` **3 passed**.
- Static quality gate: **3/3 green**.

Track 5 complete. Next: **Track 6 Chunk 6.1** (per plan: proof/OTP hardening — live handover OTP delivery, proof upload/image hashing, etc.).
