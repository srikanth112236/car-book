# Rider Job Flow — Offer, Active Job, OTP + Photo Proof, Fail/RTO

Status: Chunk 5.8 implemented and verified (19 Dec 2026).

Covers the rider offer/active-job API and the minimal rider UI consumed by the Chunk 5.10 PWA shell. Scope: offer list/accept/decline/expiry, upfront offer card, full active-job details, navigation URL, arrival handoff, pickup/drop OTP + photo proof capture, failure reporting and RTO hooks.

## 1. API endpoints (riderBearer)

All routes are under `/api/v1`, require the rider access token (`Authorization: Bearer <rider access token>`), and return `X-Delivery-Api-Version`. Mutations require `Idempotency-Key` (8-128 chars) and are idempotent through the Chunk 3.4/3.5 interceptor.

| Method | Path | Status | Request body | Response |
|---|---|---|---|---|
| GET | `/rider/offers` | 200 | — | `RiderOfferDto[]` (safe area/km/fare/earnings only; expired offers omitted) |
| POST | `/rider/offers/:id/accept` | 200 | `{}` | `RiderAssignmentDto` (`assignmentId`, `jobId`, `leaseToken`, `leaseExpiresAt`, `status: 'en_route_pickup'`, `pickupOtpHint`) |
| POST | `/rider/offers/:id/decline` | 200 | `{ reason }` | `DeliveryActionAckDto` |
| GET | `/rider/jobs/active` | 200 | — | `RiderJobDetailDto`; 404 `NO_ACTIVE_JOB` when none |
| GET | `/rider/jobs/:id` | 200 | — | `RiderJobDetailDto` (assigned rider only) |
| POST | `/rider/jobs/:id/pickup-verify` | 200 | `{ otp, photoIds[], sealIntact?, note? }` | `DeliveryActionAckDto` (`status: 'in_transit'`) |
| POST | `/rider/jobs/:id/deliver-verify` | 200 | `{ otp, photoIds[], signatureId?, receiverName?, note? }` | `DeliveryActionAckDto` (`status: 'delivered'`) |
| POST | `/rider/jobs/:id/fail` | 200 | `{ reason, note?, photoIds? }` | `DeliveryActionAckDto` |
| POST | `/rider/jobs/:id/rto` | 200 | `{ action?: 'start' | 'complete', reason?, note?, photoIds? }` | `DeliveryActionAckDto` |

Decline reasons follow `OFFER_DECLINE_REASONS` (`too_far`, `vehicle_issue`, `personal`, `fare_too_low`, `unsafe_item`, `other`). Decline delegates to `WaveDispatchService.declineOffer` so wave/redispatch bookkeeping stays single-sourced.

### Offer payload

`RiderOfferDto` is additive over Chunk 3.2: optional `vehicleClass`, `durationMin`, `roadDistanceApproximate`, `pickupZoneId`, `dropZoneId`. The offer intentionally contains **no full street address and no customer phone** — those unlock only after acceptance in `RiderJobDetailDto` (full pickup/drop address, contacts, coordinates, parcel details, insurance/payment disclosures, lease expiry, OTP hints, proof/photo references). Raw OTP values are never returned in any DTO, response, event, audit row, or log.

## 2. Offer expiry

- `expiresAt` is returned on every offer and evaluated against the server clock.
- On `GET /rider/offers`, offers whose `expiresAt <= now` are atomically marked `expired` (audit `delivery.offer.expired`, realtime `job:offer_closed` to the rider) and omitted from the response.
- On accept/decline, an offer past `expiresAt` is transitioned to `expired`, the job moves back to `searching_rider` where still `rider_assigned`, and the call fails closed with `409 OFFER_EXPIRED` (or `409 OFFER_ALREADY_CLOSED` for an already accepted/declined/expired offer).
- Acceptance is atomic: assignment + lease + job `rider_assigned -> en_route_pickup` transition + offer `accepted` in the same guarded flow. Wrong rider, revoked lease, stale assignment, replayed accept with a different key, or expired offer never mutates another rider's job. A repeat accept with the same `Idempotency-Key` replays the stored response.

## 3. Handover OTP security

Implemented in `src/delivery/jobs/delivery-job-otp.ts`.

- OTPs for pickup and drop are generated at job creation and stored **hash-only**: `deliveryjobs.pickupOtpHash` / `dropOtpHash`, `pickupOtpExpiresAt` / `dropOtpExpiresAt`, `pickupOtpAttempts` / `dropOtpAttempts`; stop snapshots carry `otpHash`. Raw codes are never persisted.
- Hash: keyed HMAC-SHA256 over `companyId|jobId|stage|otp`, verified with `timingSafeEqual`.
- Non-production fixture code: `DELIVERY_DEV_JOB_OTP_CODE` (default `123456`, validated as 4-6 digits). Production generates a random 4-digit code and ignores the fixture env; production fails closed (`503`) when no secret is configured (`DELIVERY_JOB_OTP_SECRET`, falling back to `DELIVERY_RIDER_OTP_SECRET` / `DELIVERY_QUOTE_SECRET` / `DELIVERY_TRACKING_SECRET` / `JWT_ACCESS_SECRET`).
- TTL: `DELIVERY_JOB_OTP_TTL_SEC` default 86400 s (clamp 300-259200); attempts: `DELIVERY_JOB_OTP_MAX_ATTEMPTS` default 5 (clamp 3-10).
- Verification requires the rider's active assignment and a valid non-revoked, non-expired lease, then compares against the stage hash. Error contract:
  - `400 <STAGE>_OTP_NOT_ISSUED` / `*_OTP_EXPIRED` / `INVALID_JOB_STATUS`
  - `401 PICKUP_OTP_INVALID` / `DROP_OTP_INVALID` (`remainingAttempts` included; wrong attempt increments counter and audits `delivery.proof.otp_failed`)
  - `429 PICKUP_OTP_ATTEMPTS_EXCEEDED` / `DROP_OTP_ATTEMPTS_EXCEEDED` (OTP revoked; contact support/reissue)
  - `409 ASSIGNMENT_NOT_ACTIVE`, `ASSIGNMENT_LEASE_INVALID`, `ASSIGNMENT_LEASE_REVOKED`, `JOB_NOT_FOUND` (cross-rider/tenant attempts hidden as not found/conflict without mutating the job)
- Live SMS/WhatsApp delivery of handover OTPs is a later Track 6.1/6.2/Track 8 item; 5.8 returns only a hint string (`Ask the customer for the 4-digit pickup OTP at handover`) and uses the hashed dev fixture.

## 4. Active job state transitions

| Action | Required state | Result |
|---|---|---|
| Accept offer | offer `offered`, job `rider_assigned` | job `en_route_pickup`; assignment/lease active; availability `BUSY`/`ON_JOB` as used by dispatch |
| `POST /rider/jobs/:id/arrived-pickup` (Chunk 4.4 route) | `en_route_pickup`, GPS within 100 m geofence | `arrived_pickup` |
| `pickup-verify` | `arrived_pickup`, valid pickup OTP, at least one `photoIds` | `arrived_pickup -> picked_up -> in_transit`; pickup proof captured (`stage: 'pickup'`, `otpVerified: true`, photos, seal flag, geo, watermark, SHA-256 payload hash); audit `delivery.job.pickup_verified` |
| `POST /rider/jobs/:id/arrived-drop` | `in_transit`, GPS within 100 m geofence | `arrived_drop` |
| `deliver-verify` | `arrived_drop`, valid drop OTP, at least one `photoIds`; calls `DeliveryUsageService.assertInFlightCompletionAllowed` | `delivered`; drop proof captured (`stage: 'drop'`, OTP verified, photos, optional signature/receiver/note, SHA-256 payload hash); usage recorded once via Chunk 5.7 hook; assignment closed (`delivered`, `isActive: false`); lease revoked; rider availability released to `IDLE` (or `PAUSED`/`OFFLINE` when not accepting); audit `delivery.job.delivered` |

Photo inputs are non-empty image reference strings in 5.8; binary upload, image hashing and duplicate detection are reserved for Chunk 6.2 (`imageHash` field already on the proof schema).

## 5. Fail and RTO hooks

`POST /rider/jobs/:id/fail` requires an active assignment/valid lease and a job status where failure is meaningful (`en_route_pickup`, `arrived_pickup`, `picked_up`, `in_transit`, `arrived_drop`); otherwise `409 FAIL_NOT_ALLOWED`.

- **Pre-pickup failure** (`en_route_pickup`, `arrived_pickup`):
  - parcel issues (`prohibited_item`, `oversized_item`, `unsafe_condition`) require at least one photo (`400 FAIL_PROOF_REQUIRED`), then record the failure and transition `failed`; audit `delivery.policy.parcel_flagged`.
  - other reasons (`customer_unreachable`, `wrong_address`, `accident`, `vehicle_breakdown`, `other`) record the failure, transition the job `cancelled_by_rider` then back to `searching_rider` for redispatch; the rider assignment is released and availability restored.
- **Post-pickup failure** (`picked_up`, `in_transit`, `arrived_drop`): starts RTO (`rto_in_progress`) with `delivery.job.rto_started` audit and `delivery.job.fail_reported`.
- **`POST /rider/jobs/:id/rto`**:
  - start is allowed from `picked_up`, `in_transit`, `arrived_drop` (optional `action: 'start'`, `reason`, `note`, photos); other states `409 RTO_NOT_ALLOWED`.
  - complete requires `rto_in_progress`, at least one proof photo (`400 RTO_PROOF_REQUIRED`), captures `stage: 'rto'` proof, transitions `rto_completed`, releases assignment/rider, audits `delivery.policy.rto_completed`.
  - wrong rider/lease fails closed without mutating the job.

Every fail/RTO/verify mutation publishes `job:state_changed` realtime events and writes an audit entry (`delivery.job.*`, `delivery.policy.*`) without PII/OTP values.

## 6. Proof of delivery model

New model `ProofOfDelivery` (`proofofdelivery`, tenant-scoped, uses the existing manifest collection/indexes: `ix_proofofdelivery_job_stage`, `ix_proofofdelivery_job_image_hash`, `ix_proofofdelivery_captured_at` — manifest stays **33 collections / 88 indexes / 121 ops**). Fields: `proofId`, `companyId`, `jobId`, `assignmentId`, `riderId`, `stage` (`pickup|drop|rto`), `otpVerified`, `photos`/`photoIds`, `signatureId`, `receiverName`, `note`, `geo`, `accuracyM`, `capturedAt`, `capturedBy`, `watermark`, `hash` (SHA-256 of canonical proof payload); `imageHash` reserved for Chunk 6.2.

## 7. Frontend (minimal mount for E2E; full PWA shell = Chunk 5.10)

- `src/features/rider/lib/rider-job-flow-view.ts` — view types, labels, upfront-card formatting (`formatInr`, `formatKm`), countdown/expiry helpers, status->step mapping, navigation URL (`geo:<lat>,<lng>?q=<lat>,<lng>(<encoded address>)` from real job coordinates), proof-form validation and photo-reference parsing.
- `src/features/rider/api/rider-job-flow.api.ts` — typed client for all nine endpoints plus the existing arrival endpoints; sends rider bearer + `Idempotency-Key`, surfaces `RiderApiError` (`status`, `code`, `message`); maps `404 NO_ACTIVE_JOB` on `GET /rider/jobs/active` to `null`.
- `src/features/rider/components/RiderOfferCard.tsx` — full upfront card (areas, road km, weight, item type, prepaid mode, customer fare, net earnings, decline reasons, live countdown); accept/decline disabled honestly at expiry with an expired status message. No full address/contact before acceptance.
- `src/features/rider/components/RiderActiveJobPanel.tsx` — full pickup/drop address and contact, parcel/insurance/payment disclosures, navigation link, arrival button (uses real device geolocation), pickup form (OTP, photo refs, seal intact, note), delivery form (OTP, photo refs, optional signature/receiver/note), fail form (reason, photos, note), RTO start/complete forms with required proof photo for completion.
- `src/features/rider/pages/RiderJobFlowPage.tsx` mounted at `/rider` and `/rider/jobs` (lazy route in `src/app/router.tsx`). Reads the rider access token from `localStorage['wh-rider-access-token']` (to be owned by the 5.10 auth shell) and shows an honest "sign-in required" message when absent. Never fabricates GPS or proof client-side; the server verifies OTP and persists proof.

## 8. Verification (Chunk 5.8)

- Backend targeted `npx jest --runInBand rider-job-flow`: **1 suite / 10 tests passed** (OTP env/secret/hash/verify rules; schema-manifest parity; controller metadata/idempotency; offer sanitization/expiry; wrong/expired accept/decline rejection; full accept -> arrived pickup -> OTP+photo pickup -> arrived drop -> OTP+photo+signature delivery -> usage/release/proof capture -> idempotent replay; expired/revoked/exhausted OTP rejection; fail/RTO hooks incl. pre-pickup redispatch, parcel-issue proof requirement, post-pickup RTO start/complete).
- Full `npx jest --runInBand delivery`: **37 suites / 394 tests passed**.
- `npm run build`: exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas** (no contract count change; additive DTO fields only), frontend delivery types regenerated.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **33 collections / 88 indexes / 121 ops**, rollback OK.
- Frontend `npx vitest run`: **45 files / 207 tests passed** (includes new `src/features/rider/lib/rider-job-flow.test.ts`, 6 tests).
- Frontend `npx tsc --noEmit`: exit 0.
- Playwright `npx playwright test e2e/ui-delivery-rider-flow.spec.ts --project=desktop-chrome`: **1 passed** — expired offer shown disabled; live offer accepted from upfront card; navigation link; arrived pickup via mocked geolocation; wrong pickup OTP rejected with error and no proof persisted; valid OTP+photos advance to `in_transit`; arrived drop; OTP+photo+signature delivery completes with proof notice and active job cleared; every rider mutation carried an `Idempotency-Key`.
- Static quality gate: **3/3 green**.

## 9. Deferred / open items

- Live handover OTP SMS/WhatsApp delivery and customer reveal UI: Track 6.1/6.2 (+ Track 8 provider keys).
- Real image upload/storage, server-side image hashing and duplicate detection: Chunk 6.2.
- Full rider PWA shell, install prompt, offline queue and push wiring: Chunk 5.10.
- D8 insurance/declared-value policy and D3 contractor terms remain external owner decisions; disclosures shown in 5.8 are the same placeholders used by booking.

---

## 8. Rider masked chat & masked call sessions (20 Dec 2026 gap closure)

The three remaining manifest gaps (`GET/POST /api/v1/rider/jobs/:id/chat`, `POST /api/v1/rider/jobs/:id/call-session`) are now
implemented; full detail is in `docs/delivery/RIDER-MASKED-CHAT-CALL.md`.

- Backend: `RiderCommunicationService` + pure rules (`rider-communication.rules.ts`) wired into `RiderJobFlowController`
  (`@Public` + `RiderBearerGuard`, contract headers; POST chat/call require `Idempotency-Key` via `DeliveryIdempotencyInterceptor`).
  Messages/call sessions are embedded and capped on `deliveryjobs` (100 messages/20 sessions, atomic `$push`+`$slice`), no new
  collection/index/migration.
- Access/privacy: only the tenant + currently assigned rider can read/send; wrong rider/tenant/unknown job → 404 `JOB_NOT_FOUND`;
  closed job statuses → 409 `JOB_CHAT_CLOSED`/`JOB_CALL_CLOSED`; blank/oversized messages → 400. No raw customer/rider phone is read,
  stored, audited, published or returned; public message projection strips internal `senderId`; audit rows record metadata only.
- Call sessions: return `callSessionId`, `maskedNumber`, `expiresAt`, `purpose`, `provider`, `devMode`. Phase 4 replaces the static
  relay pool with the explicit `DELIVERY_MASKED_CALL_PROVIDER` port: default `none` fails closed 503; non-production `stub` returns
  a labelled non-dialable placeholder `+910000000000` (`provider:'stub-masked-call', devMode:true`); production `stub` and future
  `carrier` selection fail closed 503 (`LIVE_ADAPTER_NOT_IMPLEMENTED` for carrier); legacy `DELIVERY_MASKED_CALL_RELAY_NUMBERS` is
  ignored. Live carrier bridging remains external telephony-provider/legal work. See `docs/delivery/MASKED-CALL-PROVIDER.md`.
- Frontend: `RiderCommunicationPanel` mounted under the active job panel in `RiderJobFlowPage` (masked disclosure, lazy chat load,
  message list, quick-reply chips, send with idempotency key, masked call button, dev placeholder labelled non-dialable/no tel link,
  dial link only when a provider returns devMode:false; no raw personal numbers from these endpoints).
- Tests: backend `rider-communication.spec.ts` 11 tests; security suite now 123/123 implemented (0 gaps); OpenAPI check **123 routes /
  107 paths / 150 schemas** (optional response metadata documented); frontend `rider-job-flow.test.ts` 7 tests + `tsc`; UI E2E
  `ui-delivery-rider-flow.spec.ts` and real full-stack E2E `delivery-realtime-flow.spec.ts` (Bengaluru + Mumbai) assert masked chat
  persistence/call session/no raw phone leak; `delivery-realtime-actions-negative.spec.ts` asserts 401/404 auth-scoped refusal.
- Honest limits: public customer tracking-link call/chat buttons remain disabled placeholders (no customer contact-session route in
  manifest); incoming `senderRole:'customer'` messages would render if persisted by a future customer endpoint; existing post-accept
  job-detail contact field policy is unchanged; no live phone call is placed locally.
