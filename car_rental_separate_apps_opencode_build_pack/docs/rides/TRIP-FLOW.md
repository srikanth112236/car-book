# Local Rides - Trip Flow, OTP, Waiting Timer & Public Tracking (Phase 2.5)

Date: 20 Dec 2026
Status: **Phase 2.5 complete** - geofenced arrival (<=100m), pickup/drop OTP verification with hashed-only storage, trip start/drop handover, waiting timer (grace + per-minute with verified-arrival evidence), share-link tokens and public tracking read model/events/SSE stream.

## 1. Handover OTP rules (`src/rides/trip/ride-otp.rules.ts`)

- Both pickup and drop OTPs are generated at ride creation (`RideCreateService`), stored only as keyed HMAC-SHA256 hashes (`pickupOtpHash` / `dropOtpHash`) with expiry (`pickupOtpExpiresAt` / `dropOtpExpiresAt`) and attempt counters on `rides`. Raw OTPs are never persisted/logged/audited.
- Non-production fixture: `RIDE_DEV_OTP_CODE` (default `1234`) or per-stage `RIDE_DEV_PICKUP_OTP` / `RIDE_DEV_DROP_OTP`; production random 4-digit CSPRNG code and requires `RIDE_OTP_SECRET` (or `RIDE_QUOTE_SECRET`); missing prod secret -> 503 `RIDE_PROVIDER_NOT_CONFIGURED`.
- `RIDE_OTP_TTL_SECONDS` default 86400 (clamp 300-259200); `RIDE_OTP_MAX_ATTEMPTS` default 5 (clamp 3-10).
- Create response includes `pickupOtp` only on the creation response (transient); hashes/expiry are persisted.
- OTP hash binds `companyId|rideId|stage|otp` via HMAC; timing-safe verification; DTO pattern `^[0-9]{4,6}$`.

## 2. Trip endpoints (Phase 2.5)

| Method | Path | Behaviour |
|---|---|---|
| POST | `/api/v1/rider/rides/:id/arrived-pickup` | Geofence <=100m from pickup, GPS accuracy/freshness/spoof checks + optional server-verified rider location cross-check; `en_route_pickup -> arrived_pickup`; stores `arrival.pickup` evidence + starts `waiting` running timer; idempotent ack when already arrived. |
| POST | `/api/v1/rider/rides/:id/pickup-verify` | Verifies pickup OTP (attempts/expiry caps); requires verified pickup arrival evidence; stops waiting meter and finalizes verified waiting + dead-mile pickup compensation into transparent fare line items (Phase 6.4; prepaid-locked fares unchanged); `arrived_pickup -> in_progress` with `pickupOtpVerifiedAt`, `startedAt`; returns `RideDto`. |
| POST | `/api/v1/rider/rides/:id/arrived-drop` | Geofence <=100m from drop; `in_progress -> arrived_drop`; stores `arrival.drop`; idempotent ack. |
| POST | `/api/v1/rider/rides/:id/drop-verify` | Verifies drop OTP; requires verified drop arrival; `arrived_drop -> payment_pending` with `dropOtpVerifiedAt`, `paymentPendingAt`, `trip.endedAt`; returns `RideDto`. |
| POST | `/api/v1/portal/rides/:id/share-link` | Customer-owned ride; issues signed expiring share token (hash-only stored), returns `{url, token, expiresAt}` (201, idempotent). |
| GET | `/api/v1/public/rides/track/:token` | Safe tracking read model (`rideId`, `status`, optional `etaMin`/`approximate`, driver snapshot, pickup/drop, sanitized timeline). |
| GET | `/api/v1/public/rides/track/:token/events?lastSeq=` | Poll/resume ride realtime events after `lastSeq` -> `{events, nextSeq, hasMore}` (max 500/page). |
| GET | `/api/v1/public/rides/track/:token/stream?lastSeq=` | SSE: named `realtime:ready` event, replay of missed `RideRealtimeEnvelopeDto` frames, polling for new frames, 15s heartbeat comments. |

All rider trip mutations require rider bearer + `RIDES_ENABLED` + `Idempotency-Key`. Share-link requires customer bearer + idempotency. Public tracking is guarded by `RIDES_ENABLED` and the signed ride-scoped token only.

## 3. Geofenced arrival rules (`src/rides/trip/ride-trip.rules.ts`)

- Assignment ownership required (`ride_assignments` active for rider + ride or matching ride assignment snapshot); revoked/expired assignment leases reject with 409 `RIDE_INVALID_TRANSITION` (`ASSIGNMENT_LEASE_REVOKED` / `ASSIGNMENT_LEASE_EXPIRED`).
- `resolveRideArrivalPolicy`: `RIDE_ARRIVAL_GEOFENCE_M` default 100 (clamp 25-100), `RIDE_ARRIVAL_MAX_ACCURACY_M` default 150 (clamp 10-500), `RIDE_ARRIVAL_STALE_SECONDS` default 60 (clamp 5-300).
- Request lat/lng validity, accuracy <= max, `capturedAt` freshness (max stale / small future skew), Haversine distance to pickup/drop <= radius; when rider availability row provides a server location, it must exist, not be stale/flagged mocked and also fall within the radius.
- Explicit 422 codes: `ARRIVAL_GEOFENCE_UNAVAILABLE`, `ARRIVAL_LOCATION_REQUIRED`, `ARRIVAL_ACCURACY_TOO_LOW`, `ARRIVAL_LOCATION_STALE`, `LOCATION_SPOOFED`, `ARRIVAL_OUTSIDE_GEOFENCE` (with distance/radius detail).
- Evidence persisted as `arrival.pickup` / `arrival.drop`: `{stage, verified, startedAt, distanceM, radiusM, maxAccuracyM, request{lat,lng,accuracyM,capturedAt}, serverDistanceM?, serverLocationAt?, otpVerifiedAt?}`.

## 4. Waiting timer

- Pure `evaluateRideWaitingCharge`: requires `arrivalVerified === true`, otherwise 422 `RIDE_WAITING_NOT_VERIFIED` (locked code). Free grace from rate-card snapshot `waitingFreeMinutes` (default 5); per-minute `waitingPerMinPaise`.
- `waitedSeconds = floor((endedAt|now - arrivedAt)/1000)`, `waitedMinutes = ceil(waitedSeconds/60)`, `billableMinutes = max(0, waitedMinutes - freeMinutes)`, `billablePaise = billableMinutes * perMinutePaise`; capped 1440 min; includes `graceEndsAt`, `running`, `computedAt`.
- Arrival stores a running `waiting` snapshot (`timerStartedAt`, `graceEndsAt`, `status:'running'`, sanitized geofence `evidence`, `source:'geofence_verified_arrival'`); pickup verify freezes it (`status:'stopped'`, `stoppedAt`, `endedAt`, `waitedSeconds`, `billableMinutes`, `billablePaise`). Phase 6.4 finalizes verified waiting + verified dead-mile pickup compensation into `ride.fareSnapshot` line items/`fareFinalization` at pickup verify (`fareSnapshot` preserved for prepaid-locked fares); `RideDto.waiting` exposes the live/stopped/unverified meter. Details: `docs/rides/WAITING-METER-AND-PICKUP-COMPENSATION.md`.

## 5. Share links + public tracking (`src/rides/trip/ride-tracking.rules.ts`, `ride-tracking.service.ts`, `ride-tracking.controller.ts`)

- Tokens: HMAC-SHA256 signed `{v:1, rideId, companyId, iat, exp}`; secret `RIDE_TRACKING_SECRET` (fallback `RIDE_QUOTE_SECRET`), prod missing -> 503 `RIDE_PROVIDER_NOT_CONFIGURED`; TTL `RIDE_SHARE_TTL_SECONDS` default 14400 (clamp 300-604800). URL base `RIDE_TRACKING_BASE_URL || WEB_URL || http://localhost:5174` -> `/rides/track/{token}`.
- Storage: only `ride.tracking.share = { tokenHash, issuedAt, expiresAt, createdBy }`; raw token returned once to customer. `authorize` verifies signature/expiry, matching stored hash (timing-safe), stored expiry and not revoked -> 400 `RIDE_TRACKING_TOKEN_INVALID` / `RIDE_TRACKING_TOKEN_EXPIRED` / `RIDE_TRACKING_TOKEN_REVOKED`; missing ride -> 404 `RIDE_NOT_FOUND`.
- Tracking read model omits fare/PII/OTP hashes; timeline strips actor ids to `{type}`; notes removed from pickup/drop. Poll/SSE return `ride.events` (`rid.created`, `ride.state_changed` with seq/from/to/reason).
- SSE timing: `RIDE_TRACKING_POLL_MS` default 1000 (clamp 250-10000), `RIDE_TRACKING_HEARTBEAT_MS` default 15000 (clamp 5000-60000); single-flight polling, replay `hasMore` pagination, closes on expiry, `unref` timers, cleanup on request abort/response close.

## 6. Tests (Phase 2.5 additions)

- `src/rides/trip/ride-otp.rules.spec.ts` - dev/prod OTP generation, stage-specific fixtures, secret fail-closed, HMAC hash/verify boundaries, TTL/attempt clamps.
- `src/rides/trip/ride-trip.rules.spec.ts` - arrival policy clamps, Haversine/geo parsing, geofence success + all rejection codes + server location checks, waiting grace/per-minute/verification/custom rates/running, event poll pagination, tracking token sign/verify/expiry/tamper/URL.
- `src/rides/trip/ride-trip.service.spec.ts` - full pickup arrival -> pickup OTP start (waiting frozen at 500 paise for 10min with rate 100) -> drop arrival -> drop OTP payment_pending; geofence/GPS/spoof/ownership/lease errors; OTP wrong/attempts/expiry/missing evidence; idempotent arrivals; drop missing evidence/hash.
- `src/rides/trip/ride-tracking.service.spec.ts` - share-link hash-only storage/audit/ownership, safe tracking read model + sanitized timeline, poll cursor/pagination, tampered/expired/hash-mismatch/revoked/missing share errors.
- `src/rides/rides/ride-controllers.wiring.spec.ts` - new rider/customer methods + public tracking controller path/flag/public metadata + cursor/timing helpers.
- `RideCreateService` now generates pickup/drop OTP hashes and returns `pickupOtp` on creation.

## 7. Verification (Phase 2.5)

- `npx jest --runInBand "src/rides"` -> **41 suites / 216 tests passed**.
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0; `npm run build` -> exit 0.

## 8. Next (Phase 2.6)

Driver/rider app skeleton integration in staging with mocked map or dev providers; admin live rides read model (list/detail/reassign). Payments/settlement remain Phase 3+.

## 9. Phase 6.5 safety addendum

- **Share link (no app):** existing `POST /portal/rides/{id}/share-link` + public `/public/rides/track/{token}` (+ events/stream) revalidated: token-scoped/expiring/hash-only, safe tracking read model omits fare/OTP/chat/call/SOS/rating/phone data.
- **Masked chat/call:** embedded capped `ride.chatMessages` (100) and `ride.callSessions` (20) with customer/rider GET/POST chat and POST call-session on active assigned rides; `RIDE_MASKED_CALL_PROVIDER` (falls back to `DELIVERY_MASKED_CALL_PROVIDER`) uses fail-closed `none` default, non-prod `stub` non-dialable placeholder, and fail-closed `carrier` until live adapter integration. No raw phones/content in responses or audits.
- **SOS:** customer/rider `POST .../sos` creates `ride_safety_events` row with honest `locationSnapshot` (reported GPS / server availability / unavailable, with stale/mock flags), latest mirrored on `ride.safety`; ops `GET /admin/rides/sos` + `PATCH /admin/rides/sos/{id}` acknowledge/resolve (`rides.ops.manage`). `RIDES_SOS_LOCATION_SHARE_MINUTES` default 30 clamp 5..120.
- **Ratings/review:** implements `POST /portal/rides/{id}/rate` (one per completed/closed ride, rider aggregate update, rating fields on `RideDto`).
- **Preferences:** `GET/PATCH /portal/rides/preferences` on `ride_customer_preferences` (quiet/AC/extra luggage flags/tags stored for later only; not applied to matching/pricing/dispatch).
- **Smooth-driver signals:** `POST /rider/rides/{id}/smooth-driver-signals` stores capped signals/summary on the ride with `enforcement:'none'` (no penalty/rating/dispatch effect).
- Full details: `docs/rides/SAFETY-COMMUNICATION-AND-FEEDBACK.md`.
