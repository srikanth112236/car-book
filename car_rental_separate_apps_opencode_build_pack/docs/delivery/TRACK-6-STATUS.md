# Delivery & Rider Platform - Track 6 Status (Proof, safeguards, COD/RTO, disputes)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 16, Track 6

| Chunk | Deliverable | Status | Evidence |
|---|---|---|---|
| 6.1 | OTP service (pickup/drop/handover) | **DONE** | `docs/delivery/HANDOVER-OTP-SERVICE.md` |
| 6.2 | Proof of delivery pipeline | **DONE** | `docs/delivery/PROOF-OF-DELIVERY-PIPELINE.md` |
| 6.3 | Self-drive 360° inspection + e-sign | **DONE** | `docs/delivery/SELF-DRIVE-INSPECTION-ESIGN.md` |
| 6.4 | Commercial equipment shift proof | **DONE** | `docs/delivery/EQUIPMENT-SHIFT-PROOF.md` |
| 6.5 | COD + UPI QR + remittance | **DONE** | `docs/delivery/COD-UPI-REMITTANCE.md` |
| 6.6 | RTO / no-show / waiting timer workflows | **DONE** | `docs/delivery/RTO-NOSHOW-WAITING-TIMER.md` |
| 6.7 | Disputes/penalties/appeals | **DONE** | `docs/delivery/DISPUTES-PENALTIES-APPEALS.md` |

---

## Chunk 6.1 summary

Built:
- New `src/delivery/otp/handover-otp.service.ts` + `delivery-otp.module.ts`: `HandoverOtpService` with `deliverInitialOtps` (per-channel SMS/WhatsApp via `DeliveryProvidersService.otp`, best-effort at job creation, provider fixtureCode discarded), `verifyAndConsume` (hashed HMAC verify, TTL expiry, attempt increment/lockout 429, atomic single-use consume clearing hash/expires and setting `*OtpConsumedAt`, audit `delivery.proof.otp_failed` / `delivery.proof.otp_verified` with no OTP), and `resendHandoverOtp` (fresh OTP hash/expiry, attempts reset 0, resend cooldown 429 `retryAfterSec`, max-resend cap 429, rider/lease/status/consumed/phone guards, provider call before mutation so outage fails closed without state change, audit `delivery.otp.resent` / `delivery.otp.resend_failed`).
- `delivery-job-otp.ts`: added resend cooldown/max-resend env resolution (defaults 30s clamp 10-300; 5 clamp 1-20), `normalizeDeliveryJobOtpChannel` (sms default / whatsapp).
- `delivery-job.schema.ts`: additive delivery/consume fields (`pickupOtpSentAt/dropOtpSentAt`, `pickupOtpChannel/dropOtpChannel`, `pickupOtpResendCount/dropOtpResendCount`, `pickupOtpConsumedAt/dropOtpConsumedAt`). No manifest change (**34 collections / 91 indexes / 125 ops**).
- `DeliveryJobStateMachineService.createJob` optional 9th provider hook calls `deliverInitialOtps` after persistence (raw OTPs never stored; provider failure never fails job creation); `DeliveryJobsModule` imports `DeliveryOtpModule`.
- `RiderJobFlowService` delegates `verifyHandoverOtp` to `HandoverOtpService.verifyAndConsume` (with internal fallback for direct constructor tests), clears job-detail OTP required flags via consumed timestamps, and exposes `resendHandoverOtp`; `RiderJobFlowController` adds `POST /rider/jobs/:id/otp/resend` (200, `RiderHandoverOtpResendDto`, riderBearer, required Idempotency-Key, throttle 10/min). `DeliveryRiderFlowModule` imports `DeliveryOtpModule`.
- OpenAPI: **97 routes / 85 paths / 121 schemas** (+1 route/path/schema `RiderHandoverOtpResendDto`); lint 84 required routes OK; frontend delivery types regenerated.
- Env/docs: `DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC=30`, `DELIVERY_JOB_OTP_MAX_RESENDS=5` added to `.env.example`/`ENV-CHECKLIST.md`; new `docs/delivery/HANDOVER-OTP-SERVICE.md`; updated `API-CONTRACTS.md`, `DATA-MIGRATION-PLAN.md`, `ENV-CHECKLIST.md`.

Verification:
- `npx jest --runInBand handover-otp`: **1 suite / 7 tests passed** (env/channel/phone rules; initial delivery outcomes/failure/no raw leaks; brute-force lockout including correct OTP blocked; single-use consume + replay + drop independence + expiry/missing/malformed/not-found; resend fresh OTP + whatsapp channel + hash replace + attempts reset; cooldown/max-resend/guards/provider outage no mutation; OTP never logged/audited/persisted/returned).
- `npx jest --runInBand delivery-job-state rider-job-flow`: **2 suites / 26 tests passed** (new `createJob` hook tests incl. provider throw does not fail creation; existing full rider pickup/drop flow + OTP expiry/attempt/lease tests pass through new verifier).
- Full `npx jest --runInBand delivery`: **40 suites / 418 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **97 routes / 85 paths / 121 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `npx tsc --noEmit` exit 0.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **34 collections / 91 indexes / 125 ops**, rollback OK.
- Frontend `npx vitest run`: **46 files / 212 tests passed**; static quality gate: **3/3 green**.

## Chunk 6.2 summary

Built:
- New `src/delivery/proof/`: `ProofMedia` schema (`proofmedia` collection, 4 indexes), `proof-media.rules.ts` (base64/data-URL decode, JPEG/PNG/WebP MIME + extension + magic-byte validation, env clamps, SHA-256 `imageHash`, deterministic GPS/timestamp `watermark`, canonical `proofHash`, stage/status pairing, orphan cutoff), `DeliveryProofService`, `DeliveryProofController` (`RiderProofController` + `DeliveryProofAdminController`), `DeliveryProofModule`.
- Upload: `POST /api/v1/rider/jobs/{id}/proof/media` (201, riderBearer, required Idempotency-Key, throttle 30/min) validates payload before storage, stores photos under private `handover` and signatures under private `signature` via `StorageProvider.savePrivate`, persists only metadata/hashes in `proofmedia`, returns `ProofMediaDto` with short-lived signed private URL (`exp`/`token`/`cid`), watermark metadata, `imageHash`, `proofHash`, audit action. Errors: `PROOF_DATA_INVALID`/`PROOF_FILE_EMPTY`/`PROOF_FILE_TOO_LARGE`/`PROOF_MIME_UNSUPPORTED`/`PROOF_FILE_INVALID`/`PROOF_FILE_NAME_INVALID`/`PROOF_CAPTURED_AT_INVALID`/`PROOF_GEO_INVALID` 400, `PROOF_ACCESS_DENIED` 403, `JOB_NOT_FOUND` 404, `ASSIGNMENT_LEASE_REVOKED`/`ASSIGNMENT_LEASE_EXPIRED`/`PROOF_STAGE_NOT_ALLOWED`/`PROOF_MEDIA_DUPLICATE` 409, `PROOF_STORAGE_UNAVAILABLE` 503.
- Duplicate image hash detection: tenant-wide unique `(companyId, imageHash)` pre-check + unique index race handling (`E11000`); duplicate -> `409 PROOF_MEDIA_DUPLICATE` (`existingMediaId`), no second file stored, job `riskFlags` gets `duplicate_proof_image`, audit `delivery.proof.duplicate_image`; DB failure after storage write deletes the stored object.
- Audit link: upload audit `delivery.proof.media_uploaded` (`entity: 'proof.media'`, `entityId: mediaId`, no raw bytes); media row `auditAction`; `RiderJobFlowService.createProofRecord` now populates `proofofdelivery.imageHash` from referenced uploaded photo media and links `linkedProofId`/`linkedAt` while legacy reference-only flows keep working.
- Role-scoped reads: rider `GET /rider/jobs/{id}/proof/media` + `GET /rider/jobs/{id}/proof/media/{mediaId}` (assigned rider only; other rider `403 PROOF_ACCESS_DENIED`; media id from another job `404 PROOF_MEDIA_NOT_FOUND`); admin `GET /admin/delivery/jobs/{id}/proof/media` + `/{mediaId}` (`settings.manage`, company-scoped; cross-tenant job `404 JOB_NOT_FOUND`).
- Storage cleanup: inline delete on metadata failure; `cleanupOrphanedMedia` purges unlinked non-legal-hold rows/files older than orphan TTL (`DELIVERY_PROOF_ORPHAN_TTL_HOURS`, default 24h), keeps row on failed delete for retry, writes audit `delivery.proof.media_cleanup`; admin `POST /admin/delivery/proof-media/cleanup` (200, `settings.manage`, required Idempotency-Key, tenant-scoped); maintenance job `delivery-proof-cleanup` every 6h wired in scheduler + BullMQ worker.
- Manifest: new collection `proofmedia` with `ux_proofmedia_media_id`, `ix_proofmedia_company_job_stage_uploaded`, `ux_proofmedia_company_image_hash`, `ix_proofmedia_uploaded_at` -> **35 collections / 95 indexes / 130 ops**; OpenAPI **103 routes / 90 paths / 125 schemas** (+6 routes, +5 paths, +4 DTO schemas: `ProofMediaUploadDto`, `ProofMediaCleanupDto`, `ProofMediaDto`, `ProofMediaCleanupResultDto`); frontend `delivery-api-types.ts` regenerated. Env adds `DELIVERY_PROOF_MAX_BYTES=5242880` (clamp 1024-7340032), `DELIVERY_PROOF_ORPHAN_TTL_HOURS=24` (clamp 1-720), `DELIVERY_PROOF_URL_TTL_SEC=900` (clamp 60-86400).

Verification:
- `npx jest --runInBand src/delivery/proof/delivery-proof.spec.ts`: **1 suite / 10 tests passed** (env/validation/watermark/hash rules, manifest/index + route/controller contract metadata, upload success/watermark/hash/audit/signed URL, duplicate hash across jobs + race cleanup, DB failure storage cleanup, invalid payloads, ownership/lease/stage/storage errors, role-scoped rider/admin access + cross-job/cross-tenant denial, proof link/imageHash, orphan cleanup + retention/legal-hold/failure retry/tenant scope).
- Targeted related suites (`delivery-proof`, `rider-job-flow`, `delivery-contracts`, `delivery-index-manifest`, `maintenance-jobs`): **5 suites / 43 tests passed**.
- Full `npx jest --runInBand delivery`: **41 suites / 428 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 - **103 routes / 90 paths / 125 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `npx tsc --noEmit` exit 0.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **35 collections / 95 indexes / 130 ops**, rollback OK.
- Frontend `npx vitest run`: **46 files / 212 tests passed**; static quality gate: **3/3 green**.

## Chunk 6.3 summary

Built:
- New `src/inspections/self-drive.rules.ts`: pure rules for self-drive asset classes/photo slots (car 8 slots, bike 6 slots), canonical JSON + SHA-256, 360 photo-set validation (`SELF_DRIVE_PHOTO_SET_INCOMPLETE`/`SELF_DRIVE_PHOTO_INVALID`/`SELF_DRIVE_PHOTO_DUPLICATE` with duplicate fileRef/imageHash detection), checklist validation (`documentsOk`/`lightsOk`/`tyresOk`/`exteriorOk` required true, bike `helmetCount`, `odometerKm` >= 0 with post-ride rollback rejection `SELF_DRIVE_ODOMETER_ROLLBACK`, `fuelLevelPct` 0-100 for fuel vehicles or `batteryLevelPct` 0-100 for EV, `exteriorScratches` array with zone/description/severity/photoSlots/charge and per-item `evidenceHash`), damage claim mapping, `computeSelfDriveDocumentHash`, `evaluateSelfDriveHandoverReadiness`, signature summary.
- `InspectionsService` integration: `saveInspection`/`submitStaff` validate + normalize self-drive bookings (`withDriver=false`) for pickup/return, store `selfDrive` (photo set + hash, checks, damage evidence, sign state) and `batteryLevel`, baseline pre-ride scratches never auto-billed (`damageClaim.status none/baseline`), post-ride new scratches propose a damage claim; `booking.damageEvidence` links each damage item (inspectionId/type/phase/bookingId/bookingNumber/photoRefs/photoHashes/evidenceHash) and evidenceChain payload includes self-drive evidence.
- New routes in `InspectionsController` (`/api/v1/inspections`): `POST self-drive/photo` (`inspection.manage`, multipart photo max 8MB, JPEG/PNG/WebP magic-byte validation, private `handover` storage, SHA-256 `imageHash`), `POST self-drive` (`inspection.manage`, phase `pre|post`), `POST :id/self-drive/sign` (`inspection.verify`), `GET :id/self-drive` (`inspection.view`).
- E-sign: `signSelfDriveHandover` validates signature data URL/size, computes canonical `documentHash`, calls `EsignGateway.verify` (local deterministic outside production; production fail-closed until live provider configured), stores only signature hash/envelope/provider/certificate metadata in `inspection.signatures[role]` (raw signature never persisted/audited), audits `inspection.selfdrive.signed`/`inspection.selfdrive.sign_failed`. `requiredSigners: ['customer']`; staff witness signature optional but does not unblock.
- Handover gate: `approve` calls `assertSelfDriveHandoverReady` before approving self-drive pickup/return -> `400 SELF_DRIVE_INSPECTION_REQUIRED`, `400 SELF_DRIVE_ESIGN_REQUIRED`, or `400 SELF_DRIVE_ESIGN_STALE` when evidence changed after signing; approved pickup/return handover includes signed `selfDrive` summary and linked `damageEvidence`.
- Schema: additive `inspections.batteryLevel`, `inspections.selfDrive`, `bookings.damageEvidence`; no manifest/OpenAPI route changes (delivery OpenAPI **103 routes / 90 paths / 125 schemas**, manifest **35 collections / 95 indexes / 130 ops**; no new env vars).

Verification:
- `npx jest --runInBand src/inspections`: **4 suites / 18 tests passed** (existing 3 suites / 10 tests + new `self-drive-inspection.spec.ts` 8 tests covering rules/validation, photo upload, pre-ride baseline + linked damage + blocked approval/e-sign/unlock/stale, post-ride new damage + completion, non-self-drive/invalid phase).
- Regression `npx jest --runInBand src/inspections src/bookings src/portal`: **24 suites / 109 tests passed**.
- Full delivery platform regression `npx jest --runInBand delivery`: **41 suites / 428 tests passed**.
- `npm run build`: exit 0; `npx eslint --quiet` clean on new/modified files.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **35 collections / 95 indexes / 130 ops**, rollback OK.
- `npm run openapi:delivery:check`: exit 0 - **103 routes / 90 paths / 125 schemas**, lint 84 required routes OK, frontend types regenerated.
- Frontend `npx tsc --noEmit`: exit 0; static quality gate: **3/3 green** (no frontend edits in this chunk).

## Chunk 6.4 summary

Built:
- New `src/fleet/equipment-shifts/` module: `equipment-shift.rules.ts` (commercial equipment class gate for `jcb|crane|equipment`, env clamps, operator/attachment checks, hour-meter photo/reading normalization, circle/polygon geofence snapshot + containment, ping normalization, geofence-backed idle/waiting/window timer computation with threshold episodes, hour-meter rollback/mismatch summary, shift log normalization, deterministic evidence bundle builder), `EquipmentShift` schema (`equipmentshifts` collection + 4 indexes), `EquipmentShiftsService`, `EquipmentShiftsController`, `EquipmentShiftsModule` (registered in `AppModule`).
- Routes under `/api/v1/equipment-shifts` (feature `assetClasses10`): `POST /photo` (`inspection.manage`, multipart max 8MB, JPEG/PNG/WebP magic-byte check, private `handover` storage, SHA-256 `imageHash`), `POST /` start (`inspection.manage`: hour-meter start reading/photo, operator/attachment `verified:true` checks, optional `geofenceId` snapshot + `location` start ping, notes), `GET /` list, `GET /:id`, `POST /:id/pings` (location/activity pings update timers), `POST /:id/log` (operator shift log entry), `POST /:id/end` (hour-meter end reading/photo, optional end location + log entries, computes timers/mismatch, stores bundle hash), `GET /:id/evidence-bundle` (`inspection.view`).
- Hour-meter checks: start reading >= vehicle `engineHours` (`EQUIPMENT_HOUR_METER_ROLLBACK`); end reading >= start (`EQUIPMENT_HOUR_METER_ROLLBACK`); hour delta over elapsed shift hours + `EQUIPMENT_HOUR_MISMATCH_TOLERANCE_H` rejected `EQUIPMENT_HOUR_MISMATCH` without mutating open shift/vehicle hours; success advances vehicle `engineHours`; audit `equipment.shift.started`, `equipment.shift.log_appended`, `equipment.shift.ended` (no raw photo bytes).
- Geofence-backed timers: consecutive pings classified by previous ping state against shift geofence snapshot -> moving (`movingSeconds`), stationary inside/on-site (`idleSeconds`, episodes threshold `EQUIPMENT_IDLE_THRESHOLD_MIN`), stationary outside (`waitingSeconds`, `outsideGeofenceSeconds`, waiting episodes); no-geofence fallback idle only; `lastActivity`, `lastInsideGeofence`, `idleTimerStartedAt`, `waitingTimerStartedAt`, `idleThresholdExceeded`, `waitingThresholdExceeded`.
- Shift log: system `shift_started`/`shift_ended` entries plus operator entries (`work|idle|waiting|break|breakdown|maintenance|note|operator_check|attachment_check`, note <=1000, hours 0-24, timestamp inside shift window).
- Dispute evidence bundle: deterministic canonical JSON + SHA-256 contentHash; includes bundleId, shift/booking/vehicle/asset/operator/attachment/geofence snapshot, hourMeter readings/hours/tolerance/photos, activity timers/episodes, shiftLog, normalized pings, locations, notes, and `integrity { algorithm, canonical, contentHash, storedHash, matchesStored }`; stored `evidenceBundleId/evidenceBundleHash/bundleGeneratedAt` at end; open shifts deterministic with `storedHash:null`.
- Manifest: new collection `equipmentshifts` with `ux_equipmentshifts_shift_id` (unique), `ix_equipmentshifts_company_booking`, `ix_equipmentshifts_company_vehicle_status`, `ix_equipmentshifts_company_site_status` -> **36 collections / 99 indexes / 135 ops**; OpenAPI delivery unchanged **103 routes / 90 paths / 125 schemas**; env adds `EQUIPMENT_IDLE_THRESHOLD_MIN=5` (clamp 1-120), `EQUIPMENT_HOUR_MISMATCH_TOLERANCE_H=0.25` (clamp 0-2).

Verification:
- `npx jest --runInBand src/fleet/equipment-shifts`: **1 suite / 8 tests passed** (rules/geofence/idle timers/hour mismatch/shift log/manifest+controller; photo upload; full start->ping->log->end->evidence-bundle flow; invalid starts/pings/end guards).
- Regression `npx jest --runInBand src/fleet src/inspections src/bookings/booking-state.service.spec.ts`: **14 suites / 90 tests passed**.
- Full delivery platform regression `npx jest --runInBand delivery`: **41 suites / 428 tests passed**.
- `npm run build`: exit 0; `npx eslint --quiet` clean on new/modified files.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **36 collections / 99 indexes / 135 ops**, rollback OK.
- `npm run openapi:delivery:check`: exit 0 - **103 routes / 90 paths / 125 schemas**, lint 84 required routes OK, frontend types regenerated.
- Frontend `npx tsc --noEmit`: exit 0; static quality gate: **3/3 green** (no frontend edits in this chunk).

## Chunk 6.5 summary

Built:
- New `src/delivery/cod/`: `cod.rules.ts` (COD flag/QR TTL resolution, amount/variance/period validation, pure `buildCodVarianceReport`), `upi-qr.adapter.ts` (`UpiQrAdapter`, `DevUpiQrAdapter` deterministic `devqr_*`/`upi://pay...`, `UnavailableUpiQrAdapter` production fail-closed `503 UPI_QR_UNAVAILABLE`, resolver), `CodCollection` schema (`codcollections`: pending -> collected -> remitted), `CodRemittance` schema (`codremittances`, new collection), `DeliveryCodService`, `RiderCodController`/`DeliveryCodPublicController`/`DeliveryCodAdminController`, `DeliveryCodModule` (registered in `AppModule`, imported by booking + rider-flow modules).
- Booking COD flag: `paymentMode: 'cod'` accepted only when `DELIVERY_COD_ENABLED=true` and COD service present; otherwise 400 prepaid guidance; COD bookings skip prepaid payment intent/ledger and create pending `codcollections` row in the transaction with `payment { mode:'cod', status:'cod_pending', provider:'cod', amount, amountPaise, currency, disclosure }`; prepaid path unchanged.
- Routes (+4 routes / +4 paths / +4 schemas; all return `403 COD_DISABLED` when flag false): `POST /rider/jobs/{id}/cod/confirm` (200, riderBearer, Idempotency-Key, `CodCollectDto` -> `CodCollectionDto`), `POST /rider/jobs/{id}/cod/upi-qr` (200, `CodUpiQrDto`), `POST /public/marketplace/delivery/bookings/{id}/cod/upi-confirm?token=<trackingToken>` (200, Idempotency-Key, `CodUpiConfirmDto` -> `DeliveryActionAckDto`), `GET /admin/delivery/cod/collections`, `GET /admin/delivery/cod/variance`, `GET/POST /admin/delivery/cod/remittance` (POST 201, Idempotency-Key, `CodRemittanceCreateDto` -> `CodRemittanceDto`).
- COD collection: drop handover OTP verified **without consuming** (hash/expiry/attempt limits; wrong OTP increments `dropOtpAttempts`, `COD_OTP_INVALID`/`COD_OTP_ATTEMPTS_EXCEEDED` 429, audit `delivery.cod.otp_failed`, no raw OTP stored/audited/returned), duplicate/concurrent collection blocked (`409 COD_ALREADY_COLLECTED`), cash or UPI QR method, `variance = amountCollected - amountDue` + `mismatch` recorded with `riskFlags:['cod_mismatch']` and audit `delivery.cod.collected`; job payment status `cod_collected`, `codOtpConfirmedAt`, `codCollectionStatus/Id`.
- UPI QR fallback: dev deterministic QR (`qrId`, `upiUri`, `qrPayload`, `expiresAt` via `DELIVERY_COD_QR_TTL_SEC`, explicit no-real-payment disclosure), verify via adapter; production/unsupported fails closed `503 UPI_QR_UNAVAILABLE` before mutation; public tracked UPI confirm validates HMAC tracking token/stored hash/revocation, exact amount (`COD_AMOUNT_MISMATCH`), adapter verification, updates collection/job, audit `delivery.cod.upi_confirmed`.
- Delivery gate: `deliverVerify` for COD jobs calls `assertCollectedForDelivery` before drop OTP consumption/completion -> `409 COD_COLLECTION_REQUIRED` while pending/missing; job detail exposes `codCollectionStatus`; offer/detail surface `paymentMode:'cod'`.
- Remittance/reconciliation: admin creates batch for rider/period (`expectedAmount`, `variance`, `status matched|variance`, `collectionCount`, `collectionIds/jobIds`), duplicate `remittanceRef` blocked, collections atomically marked `remitted` with remittance link (conflict rollback), audit `delivery.cod.remittance.recorded`; variance report reconciles totals/riders/collections/remittances against ledger sums.
- Manifest: new collection `codremittances` (4 indexes) + new index `ix_codcollections_company_rider_status` -> **37 collections / 104 indexes / 141 ops**; OpenAPI **107 routes / 94 paths / 129 schemas**; env adds `DELIVERY_UPI_QR_PROVIDER=dev`, `DELIVERY_COD_QR_TTL_SEC=900` (existing `DELIVERY_COD_ENABLED=false` stays default; D7 remittance owner still open for production enablement).

Verification:
- `npx jest --runInBand src/delivery/cod/delivery-cod.spec.ts`: **1 suite / 7 tests passed**.
- Regression `delivery-booking`, `rider-job-flow`, `delivery-contracts`, `delivery-index-manifest`: **4 suites / 44 tests passed**.
- Full delivery platform regression `npx jest --runInBand delivery`: **42 suites / 435 tests passed**.
- `npm run build`: exit 0; `npx eslint --quiet` clean on new/modified files.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **37 collections / 104 indexes / 141 ops**, rollback OK.
- `npm run openapi:delivery:check`: exit 0 - **107 routes / 94 paths / 129 schemas**, lint 84 required routes OK, frontend types regenerated.
- Frontend `npx tsc --noEmit`: exit 0; static quality gate: **3/3 green** (no frontend edits in this chunk).

## Chunk 6.6 summary

Built:
- Extended the existing Chunk 2.8 edge-case policy module instead of duplicating it: added waiting-fee / RTO fare-breakdown / refund-quote pure helpers (`calculateWaitingFee`, `calculateRtoFareBreakdown`, `calculateJobRefundQuote`, env resolvers) and service support for all workflows.
- New `DeliveryPolicyController` file (`RiderPolicyController` + `DeliveryPolicyAdminController`), wired in `DeliveryPolicyModule` (now also imports `DeliveryProvidersModule` + `DeliveryIdempotencyModule`, exports Mongoose), and imported by `DeliveryRiderFlowModule`.
- Rider routes: `GET /rider/jobs/{id}/rto` (`RtoCaseDto`), `POST /rider/jobs/{id}/waiting-timer/start`, `POST /rider/jobs/{id}/waiting-timer/attempts`, `POST /rider/jobs/{id}/waiting-timer/expire`, `POST /rider/jobs/{id}/rto/otp/resend` (all POST 200, riderBearer, required Idempotency-Key, throttled, assigned-rider scoped, contract headers). Existing `POST /rider/jobs/{id}/rto` accepts optional `returnOtp` and requires it for RTO completion when a return OTP was issued; `RiderJobFlowService` integrates policy start/verify/finalize adapters (including post-pickup fail/self-fail waiver + OTP).
- Masked unreachable attempt log: append-only attempts on active timer (`call|chat`, outcome, at; raw phone fields dropped; max 10 total) + timeline/audit; timer start/expire preconditions, forced expiry, pickup no-show with D9 fee + waiting fee + refund quote, drop RTO transition with provisional return fare + waiting fee + refund quote + return OTP issuance.
- Return OTP lifecycle: hash-only HMAC on `rtocases` (TTL `DELIVERY_RTO_OTP_TTL_SEC`, attempts/lockout, consumed timestamp, sent/channel), provider delivery (`purpose: rto_return`), resend cooldown/rehash/attempt reset, completion verification before state mutation with proof photos + optional signature; errors `RTO_OTP_REQUIRED|INVALID|EXPIRED|ALREADY_USED|NOT_ISSUED|ATTEMPTS_EXCEEDED|RESEND_COOLDOWN`, `RTO_OTP_DELIVERY_FAILED`. Raw OTP never stored/returned/audited.
- Admin routes: `GET /admin/delivery/rto` (tenant-scoped list with status/q/date/page filters, sanitized no OTP hash), `GET /admin/delivery/rto/{id}` (by rtoId or jobId fallback), `POST /admin/delivery/rto/{id}/override` (200, `settings.manage`, Idempotency-Key required) with `force_rto_in_progress` added to existing audited actions and refund quotes persisted/returned on waive/override/force actions; `AdminRtoOverrideDto` added; timeline/audits updated.
- Schema/manifest: additive `rtocases` fields (return OTP hash/state, `refundQuote`, `waitingFee`) + new index `ix_rtocases_company_status_created` -> **37 collections / 105 indexes / 142 ops** (was 37/104/141; rollback OK). OpenAPI **114 routes / 100 paths / 136 schemas** (was 107/94/129; +7 routes, +6 paths, +7 schemas); lint 84 required routes OK; frontend delivery types regenerated. Env adds `DELIVERY_RTO_OTP_TTL_SEC=3600`, `DELIVERY_WAITING_FREE_MINUTES=10`, `DELIVERY_WAITING_FEE_CAP_MINUTES=10` (existing timer/RTO pct/OTP resend env reused).

Verification:
- `npx jest --runInBand src/delivery/policy/delivery-rto.spec.ts`: **1 suite / 12 tests passed** (pure waiting/RTO fare/refund rules; timer+masked attempts cap/ownership; waiting fee pickup no-show refund; drop RTO return OTP hash/delivery/lockout/cooldown/resend/proof completion/raw OTP redaction; expired OTP; rider-flow adapters/self-fail waiver; admin list/filter/pagination/detail/tenant+assignment scoping; admin force_rto_in_progress/force_rto_completed/waive/override refund math+audit; manifest routes + controller metadata/scope/idempotency/permission wiring).
- Regression `delivery-policy` + `rider-job-flow`: **3 suites / 38 tests passed**.
- Full `npx jest --runInBand delivery`: **43 suites / 447 tests passed**.
- `npm run build` / `npx tsc --noEmit`: exit 0; `npx eslint --quiet` clean on changed files.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **37 collections / 105 indexes / 142 ops**, rollback OK.
- `npm run openapi:delivery:check`: exit 0 - **114 routes / 100 paths / 136 schemas**, lint 84 required routes OK, frontend types regenerated.
- Frontend `npx tsc --noEmit` exit 0; `npx vitest run`: **46 files / 212 tests passed**; static quality gate: **3/3 green**.

Next: **Chunk 6.7** - Disputes/penalties/appeals.

## Chunk 6.7 summary

Built:
- New `src/delivery/disputes/` module: `dispute.rules.ts` (reason/status/evidence validation, transition matrix, SLA deadline/breach, provisional D8 refund/reserve quote), `DeliveryDispute` schema on existing `deliverydisputes` collection + `ix_deliverydisputes_company_job_created`, `DeliveryDisputeService`, controllers (`DeliveryDisputePublicController`, `RiderDisputeController`, `DeliveryDisputeAdminController`), `DeliveryDisputesModule` registered in `AppModule`.
- Public customer routes (`?token=<trackingToken>`, required Idempotency-Key): `POST /public/marketplace/delivery/bookings/{id}/dispute` (201 `DeliveryActionAckDto` with `id=disputeId`; validates token/hash/expiry/revocation, duplicate active dispute `409 DISPUTE_ALREADY_OPEN`, job status guard, transitions job to `disputed`), `POST /public/marketplace/delivery/disputes/{id}/evidence` (201 `DisputeEvidenceUploadDto` -> `DisputeEvidenceDto`). Rider route: `POST /rider/jobs/{id}/dispute/evidence` (assigned rider only). Admin routes (`settings.manage`, tenant-scoped): `GET /admin/delivery/disputes`, `GET /admin/delivery/disputes/{id}`, `PATCH /admin/delivery/disputes/{id}` (Idempotency-Key required, `ResolveDisputeDto`), `POST /admin/delivery/disputes/{id}/evidence` (201).
- Evidence uploads: JPEG/PNG/WebP magic-byte/mime/size validation (`DELIVERY_DISPUTE_EVIDENCE_MAX_BYTES`), SHA-256 `imageHash`, per-dispute duplicate rejection, max 20 evidence items, private storage category `dispute` (`StorageProvider.savePrivate`), signed URL in DTO, raw bytes never stored/audited/returned, storage outage 503, DB-failure file delete cleanup, role/tenant scoping (wrong rider 403, cross-tenant 404).
- Dispute lifecycle/SLA: `open -> under_review -> resolved_refund|resolved_rejected` (direct resolution allowed; terminal replay 409; invalid transition 409); `DELIVERY_DISPUTE_SLA_HOURS` deadline + computed `slaBreached/slaRemainingMs`; maintenance job `delivery-dispute-sla` every 15m (`sweepBreachedSla`: marks `slaBreached/slaBreachedAt/slaEscalatedAt`, timeline `sla_breached`, audit `delivery.dispute.sla_breached`, admin notification, idempotent).
- Resolution/refund/reserve: `ResolveDisputeDto` adds optional `reserveAmount`, `penaltyType`, `penaltyAmount`, `penaltyCooldownMinutes`; `computeDisputeResolutionQuote` validates refund > 0 and <= paid amount for `resolved_refund`, disallows refunds on rejected/under-review, provisional `reserveAmount = refundAmount * DELIVERY_DISPUTE_RESERVE_PCT%` unless explicit; stores `resolutionQuote`; job transitions `disputed -> refunded` (refund) / `disputed -> closed` (rejected) with `edgeCase.dispute`; audits `delivery.dispute.opened|updated|resolved|evidence_uploaded|sla_breached`.
- Penalty + appeal link: `penalizeRider:true` requires assigned rider (`400 DISPUTE_NO_RIDER_ASSIGNED`) and calls `RiderPenaltyService.createPenalty` (append-only ledger debit, type/amount/cooldown/evidenceRefs, dispute `penaltyId`); penalty failure aborts resolution before mutation; existing `applied -> appealed -> upheld|waived` workflow + reversal credit applies. Notifications: new matrix events `delivery.dispute.opened|updated|resolved|sla_breached` and `delivery.rider.penalty_created|appealed|resolved`; `DeliveryNotificationsModule` marked `@Global()` so `RiderPenaltyService` dispatches penalty notifications without a module cycle (best-effort, no audit/flow break on failure).
- Manifest/schema/env: `deliverydisputes` new index `ix_deliverydisputes_company_job_created` -> **37 collections / 106 indexes / 143 ops** (was 37/105/142; rollback OK); OpenAPI **118 routes / 103 paths / 138 schemas** (was 114/100/136; +4 routes, +3 paths, +2 schemas: `DisputeEvidenceUploadDto`, `DisputeEvidenceDto`; `DeliveryDisputeViewDto` and `ResolveDisputeDto` expanded); lint 84 required routes OK; frontend delivery types regenerated. Env adds `DELIVERY_DISPUTE_SLA_HOURS=48`, `DELIVERY_DISPUTE_RESERVE_PCT=100`, `DELIVERY_DISPUTE_EVIDENCE_MAX_BYTES=5242880`.

Verification:
- `npx jest --runInBand src/delivery/disputes/delivery-disputes.spec.ts`: **1 suite / 10 tests passed**.
- Targeted regressions (`delivery-disputes`, `rider-finance`, `delivery-notifications`, `delivery-contracts`, `delivery-index-manifest`): **5 suites / 53 tests passed**.
- Full `npx jest --runInBand delivery`: **44 suites / 457 tests passed**.
- `npm run build` / `npx tsc --noEmit`: exit 0; `npx eslint --quiet` clean on changed files.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **37 collections / 106 indexes / 143 ops**, rollback OK.
- `npm run openapi:delivery:check`: exit 0 - **118 routes / 103 paths / 138 schemas**, lint 84 required routes OK, frontend types regenerated.
- Frontend `npx tsc --noEmit` exit 0; `npx vitest run`: **46 files / 212 tests passed**; static quality gate: **3/3 green**.

Track 6 complete (Chunks 6.1-6.7 DONE). Next: Track 7 - Admin/support ops, security, observability, quality (Chunk 7.1).

---

## Track 7 handoff

Chunk 7.1 (Admin delivery live ops console) is complete - see `docs/delivery/TRACK-7-STATUS.md` and `docs/delivery/ADMIN-LIVE-OPS.md`. It consumes existing Track 6 admin job/reassign endpoints and adds the read-only `GET /admin/delivery/ops/live` projection plus the `/admin/delivery/ops` console.