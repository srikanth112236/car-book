# Local Rides - Safety, Masked Communication, Ratings & Feedback (Phase 6.5)

Date: 21 Dec 2026
Status: **Phase 6.5 complete** - share-link tracking revalidated, masked in-app chat and masked call sessions, one-tap SOS with honest location snapshot to ops, post-ride rating/review with rider aggregate, minimal stored-for-later preferences profile and inert smooth-driver signal ingestion. No live carrier masked-call provider, no automated SOS dispatch integration and no external telecom/DPDP/legal sign-offs are claimed; provider selections fail closed.

Sources:
- `src/rides/safety/ride-communication.rules.ts` + `ride-masked-call.provider.ts` + `ride-communication.service.ts`
- `src/rides/safety/ride-safety.rules.ts` + `ride-safety.service.ts` + `schemas/ride-safety-event.schema.ts`
- `src/rides/safety/ride-preferences.rules.ts` + `ride-preferences.service.ts` + `schemas/ride-customer-preference.schema.ts`
- `src/rides/safety/ride-feedback.service.ts`
- `src/rides/safety/ride-safety-customer.controller.ts`, `ride-safety-rider.controller.ts`, `ride-sos.admin.controller.ts`, `ride-safety.module.ts`
- Reused existing share-link/tracking: `src/rides/trip/ride-tracking.service.ts` + `ride-tracking.rules.ts`

---

## 1. Share live trip link (no app)

- Reuses the Phase 2.5 `POST /api/v1/portal/rides/{id}/share-link` + public `GET /api/v1/public/rides/track/{token}` / `/events` / `/stream` implementation (no new share route).
- Security revalidation (Phase 6.5 tests): ride-scoped HMAC token, unique token hash stored only on the ride (`tracking.share.tokenHash`), expiry/revocation/tamper checks, public read model omits fare, OTP hashes, chat/call rows, SOS/safety snapshots, ratings/comments and driver phone numbers. Tracking token cannot access customer/rider/admin namespaces.
- Share link creation remains customer-owned, idempotent and audited (`rides.ride.share_link`).

## 2. Masked chat + masked call sessions

- **Routes (customer JWT):** `GET/POST /api/v1/portal/rides/{id}/chat`, `POST /api/v1/portal/rides/{id}/call-session`.
- **Routes (rider JWT):** `GET/POST /api/v1/rider/rides/{id}/chat`, `POST /api/v1/rider/rides/{id}/call-session`.
- **Chat:** embedded capped `ride.chatMessages` (newest 100; atomic `$push` + `$slice`), allowed only for assigned/active statuses (`driver_assigned`, `en_route_pickup`, `arrived_pickup`, `in_progress`, `arrived_drop`, `payment_pending`) and participants (customer owner or assigned rider); sanitized text 1..1000 chars + optional quickReply <=80; control chars stripped; closed status -> `409 RIDE_INVALID_TRANSITION` reason `RIDE_CHAT_CLOSED`. Public projections drop internal sender ids/phone numbers; audit stores message id, sender role, text length and quick-reply flag only (never message content or phones).
- **Call sessions:** embedded capped `ride.callSessions` (newest 20). Provider port `RideMaskedCallProvider` mirrors existing messaging/masked-call conventions and reuses provider selection: `RIDES_MASKED_CALL_PROVIDER` with fallback to `DELIVERY_MASKED_CALL_PROVIDER` when unset. Selection rules: `none` default fails closed `503 RIDE_PROVIDER_NOT_CONFIGURED` (`RIDE_MASKED_CALL_PROVIDER_DISABLED`) before any persistence/audit; `stub` allowed non-production only and returns labelled non-dialable `+910000000000` (`provider:'stub-masked-call'`, `devMode:true`, `live:false`); `stub` in production fails closed (`DEV_ADAPTER_DISABLED_IN_PRODUCTION`); `carrier` fails closed `LIVE_ADAPTER_NOT_IMPLEMENTED`; unknown provider fails closed. Session TTL via `RIDES_MASKED_CALL_SESSION_TTL_SEC` default 900 (clamp 60..3600). Oracle: raw phone numbers are never read/persisted/returned/audited or passed to the provider; only relay `maskedNumber` and provider metadata are exposed. Closed status -> `409` reason `RIDE_CALL_CLOSED`; invalid purpose -> 400.
- **Real-time:** chat send returns the message DTO; clients poll the chat thread (realtime rides gateway integration remains future work).

## 3. One-tap SOS with location snapshot to ops

- **Routes:** `POST /api/v1/portal/rides/{id}/sos` (customer owner) and `POST /api/v1/rider/rides/{id}/sos` (assigned rider), both idempotent 201 returning `RideSafetyEventDto`; ops `GET /api/v1/admin/rides/sos` + `PATCH /api/v1/admin/rides/sos/{id}` (`rides.ops.manage` + `RIDES_ENABLED`).
- **Active rides only:** statuses `searching_driver`, `driver_assigned`, `en_route_pickup`, `arrived_pickup`, `in_progress`, `arrived_drop`, `payment_pending`; otherwise `409 RIDE_INVALID_TRANSITION` reason `SOS_REQUIRES_ACTIVE_RIDE`. Wrong owner/tenant -> 403/404; SOS row is still raised with `locationSnapshot.available:false` + `reason:'LOCATION_UNAVAILABLE'` when no GPS/availability evidence exists (safety-first, no fabricated location).
- **Honest location snapshot:** `buildRideSosLocationSnapshot` records optional device-reported `lat/lng/accuracyM/capturedAt` (`source:'reported'`) and optional server rider-availability snapshot (`source:'server_availability'`, actor rider availability for rider SOS or assigned-rider availability for customer SOS); staleness (>300s or future >60s), `mockLocationFlagged` and source are labelled. Primary snapshot prefers reported GPS, else server availability, else unavailable. No raw phone numbers or secrets stored/audited.
- **Persistence:** new collection `ride_safety_events` with unique `eventId` (`rsos_<...>`), tenant/type/status/createdAt and tenant/ride/createdAt indexes; stores `actorRole`, `actorId`, ride/customer/rider/zone ids, `rideStatus`, `priority:'critical'`, `locationSnapshot`, optional `note`, bounded `evidence` and timestamps. Latest SOS is mirrored to `ride.safety.latestSos` (best-effort) and included in admin ride detail (`safety`).
- **Ops workflow:** list newest-first, tenant-scoped, filters `status` + `rideId`, paged; `PATCH` transitions `open -> acknowledged|resolved`, `acknowledged -> resolved`; same-state acknowledge is idempotent; resolved is immutable `409 RIDE_INVALID_TRANSITION` reason `SOS_ALREADY_RESOLVED`; optional note <=500; audits `rides.safety.sos_raised`, `rides.safety_event.acknowledged`, `rides.safety_event.resolved`.
- **Location share window:** `RIDES_SOS_LOCATION_SHARE_MINUTES` default 30 (clamp 5..120) recorded in evidence/locationShareUntil; actual continuous live location broadcast/ops paging integration remains external/future.

## 4. Post-ride rating/review

- Implements the previously declared `POST /api/v1/portal/rides/{id}/rate` route (`RideRateRequestDto`: integer rating 1..5, optional comment <=500, tags <=10 normalized lowercase deduped <=40 chars).
- Completed/closed owned rides only (`409 RIDE_INVALID_TRANSITION` reason `RIDE_RATING_REQUIRES_COMPLETED_RIDE` otherwise); one rating per ride via atomic `rating:{$exists:false}` update (`409` reason `RIDE_ALREADY_RATED` on duplicate); input validation errors 400.
- Stores `rating`, `ratedAt`, `ratingComment`, `ratingTags` on the ride (`RideDto` now exposes them additively) and updates the assigned rider's aggregate `rating`/`ratingCount` (half-up 2-decimal weighted average) best-effort. Audit `rides.ride.rated` records rating/hasComment/tag count only (never comment text).

## 5. Minimal passenger preferences profile

- **Routes:** `GET /api/v1/portal/rides/preferences` + `PATCH /api/v1/portal/rides/preferences` (customer JWT, PATCH idempotent 200).
- New collection `ride_customer_preferences` (unique `(companyId, customerId)`) stores optional `quietRide`, `acPreferred`, `extraLuggage` booleans + canonical `tags` subset `quiet|ac|extra_luggage`. PATCH accepts flags and/or tags (booleans override tag-derived flags; at least one field required; unknown tags rejected 400).
- Always returns `disclosure: 'Preferences are stored for later; they are not applied to ride matching, pricing or dispatch yet.'` and records `appliedToMatching:false` in audit `rides.preferences.updated`. Quote/create/dispatch code is intentionally unchanged.

## 6. Smooth-driver signal ingestion point (no enforcement)

- **Route:** `POST /api/v1/rider/rides/{id}/smooth-driver-signals` (assigned rider, idempotent 201, `RideSmoothDriverSignalRequestDto` 1..50 signals).
- Signal types: `harsh_brake`, `harsh_acceleration`, `sharp_turn`, `speeding`, `smooth`; fields `occurredAt` (not future >60s), optional `speedKmh` 0..300, optional `magnitude` 0..100. Deterministic `signalId` (`rsig_<20hex>`) from ride/type/occurredAt/speed/magnitude dedupes replays/duplicates.
- Accepted for assigned-rider statuses `driver_assigned..payment_pending` and `completed`; otherwise `409 RIDE_INVALID_TRANSITION` reason `RIDE_SIGNAL_NOT_ACCEPTED`. Signals are embedded capped at 100 (`smoothDriverSignals`) with `smoothDriverSummary` (`enforcement:'none'`, disclosure, last signal metadata). Admin ride detail exposes stored signals/summary.
- **No enforcement:** no ledger, penalty, rating, dispatch, compliance or cooldown effect is applied; response/audit explicitly report `enforcement:'none'` and `rides.smooth_driver_signals.ingested` logs counts/types only.

## 7. Contract / manifest / tests

- Routes grow from 70 to **83 operations / 72 paths** (13 new: 6 customer safety/preferences, 5 rider safety/signals, 2 admin SOS); DTO schemas grow from 89 to **103** (14 new safety DTO classes + additive `RideDto.rating/ratedAt/ratingComment/ratingTags` and `RideDetailDto` safety/smooth fields). Global error codes stay **33** (no new global code; local reason codes use existing `RIDE_INVALID_TRANSITION`/`RIDE_FORBIDDEN`/`RIDE_NOT_FOUND`/`BadRequestException` and existing 503 `RIDE_PROVIDER_NOT_CONFIGURED`).
- Manifest grows from 22 collections / 94 indexes / 116 ops to **24 collections / 98 indexes / 122 migration ops**: `ride_safety_events` (unique `eventId`, `(companyId,type,status,createdAt)`, `(companyId,rideId,createdAt)`) and `ride_customer_preferences` (unique `(companyId,customerId)`). Ride document adds unindexed `chatMessages`, `callSessions`, `safety`, `smoothDriverSignals`, `smoothDriverSummary`; no index changes on `rides`.
- `RideSafetyModule` is registered before `RideLifecycleModule` so `/portal/rides/preferences`, `/admin/rides/sos` and literal safety routes resolve before `{id}` routes; RBAC maps `/sos` to `rides.ops.manage`.
- Tests: new `ride-communication.rules.spec.ts` (5), `ride-safety.rules.spec.ts` (5), `ride-communication.service.spec.ts` (3), `ride-safety.service.spec.ts` (4), `ride-feedback.service.spec.ts` (2), `ride-preferences.service.spec.ts` (2); extended tracking privacy test, DTO validation/OpenAPI checks, contracts route/idempotency locks, controller wiring and schema/manifest sync. Backend rides **99 suites / 576 tests** + `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` green.
- **OPEN:** live carrier masked-call integration + real-number/telecom/DPDP approval, real-time chat push/WS fanout on rides, automated ops paging/on-call runbook for SOS, preference application to matching/pricing (future phase), smooth-signal analytics/enforcement policy, and external legal/privacy sign-offs.
