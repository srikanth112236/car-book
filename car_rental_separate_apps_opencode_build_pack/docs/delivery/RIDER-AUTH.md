# Rider Auth Namespace + Device Sessions (Chunk 5.1)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 11.2 / 13 + Track 5 Chunk 5.1
Status: **DONE**

## Delivered

- Separate `/api/v1/rider/auth/*` namespace with opaque rotating refresh tokens and short-lived rider access JWTs, independent of staff/customer cookies.
- Phone OTP request/verify using the existing delivery OTP provider abstraction:
  - OTP hashed at rest with keyed HMAC-SHA256 (never stored/logged raw; response never returns the code);
  - TTL, resend cooldown, max verification attempts, single-use atomic consume, device binding;
  - dev OTP provider supplies deterministic `DELIVERY_DEV_OTP_CODE` fixture code; production provider unavailability fails closed (503) before persisting OTP state.
- New rider registration on first successful login (`pending_kyc` profile) or login to existing rider; `isNewRider` reported honestly.
- Device sessions stored on existing manifest collection `riderdevices` (unique `(riderId, deviceId)`): refresh token hash/expiry/issued/rotated timestamps, login timestamps, device info, revoked status/reason; push-token fields preserved during login and cleared on logout/revoke.
- Atomic refresh rotation: presented refresh token becomes invalid immediately; concurrent/old/stolen/expired/mismatched-device tokens are rejected 401; blocked rider refresh revokes the device session and returns 403.
- Logout current device (by refresh token and/or access-token device binding) or all devices (`allDevices: true`), clearing refresh token and push subscription fields; idempotent. Audit records for OTP request, login, refresh and logout (masked phone only, never OTP/tokens).
- Namespace isolation:
  - `RiderBearerGuard` only accepts `Authorization: Bearer` rider JWTs (`kind: rider`) and rejects staff bearer tokens (403) and staff `wh_access` cookies (401);
  - staff `JwtAuthGuard` now rejects rider-namespace tokens (403) before user lookup, so rider tokens cannot be used on staff/customer routes.

## Endpoints (manifest routes now implemented)

| Route | Auth | Status | Request -> Response | Notes |
|---|---|---|---|---|
| `POST /api/v1/rider/auth/otp/request` | public, 6/min throttle | 200 | `RiderOtpRequestDto` -> `RiderOtpRequestResultDto` | `{requestId, expiresAt, channel, resendAfterSec}`; no OTP returned. Optional `?companyId=` query disambiguates multi-tenant phone-first login. |
| `POST /api/v1/rider/auth/otp/verify` | public + required `Idempotency-Key`, 10/min throttle | 200 | `RiderOtpVerifyDto` -> `RiderAuthSessionDto` | `{accessToken, refreshToken, expiresIn, riderId, isNewRider, onboardingStatus}`; single-use OTP. |
| `POST /api/v1/rider/auth/refresh` | public + refresh token + deviceId, 30/min throttle | 200 | `RiderRefreshDto` -> `RiderAuthSessionDto` | Rotates refresh token atomically; old/replayed token rejected. |
| `POST /api/v1/rider/auth/logout` | `riderBearer` only, 60/min throttle | 200 | `RiderLogoutDto` -> `DeliveryActionAckDto` | Current device or all devices; idempotent. |

Controller: `src/delivery/auth/delivery-rider-auth.controller.ts`; module `DeliveryRiderAuthModule` registered in `AppModule`.

## Company resolution for phone-first login

1. explicit `?companyId=` query (optional, additive runtime support); else
2. existing rider phone match: exactly one company -> use it; multiple -> `400 RIDER_COMPANY_REQUIRED`; else
3. `tenants` collection: exactly one tenant -> use its `companyId`; multiple -> `RIDER_COMPANY_REQUIRED`; else
4. `DELIVERY_RIDER_DEFAULT_COMPANY_ID` / `SEED_COMPANY_ID`; else `400 RIDER_COMPANY_REQUIRED`.

## Security / error behavior

- OTP hash: `HMAC-SHA256(DELIVERY_RIDER_OTP_SECRET, companyId|phone|requestId|otp)`, compared with `timingSafeEqual`; production requires a configured secret (fails closed 503).
- OTP TTL default **300s** clamp 60-900 (`DELIVERY_RIDER_OTP_TTL_SEC`); resend cooldown default **60s** clamp 15-300 (`DELIVERY_RIDER_OTP_RESEND_SEC`, 429 `RIDER_OTP_COOLDOWN` with `retryAfterSec`); max attempts default **5** clamp 3-10 (`DELIVERY_RIDER_OTP_MAX_ATTEMPTS`, 401 `RIDER_OTP_INVALID` with `remainingAttempts`, then 429 `RIDER_OTP_ATTEMPTS_EXCEEDED` clearing the challenge).
- OTP checks: `RIDER_OTP_EXPIRED`/`RIDER_OTP_USED`/`RIDER_OTP_INVALID` (400/401), `RIDER_OTP_DEVICE_MISMATCH` (401), `RIDER_BLOCKED` (403). Replaying an OTP after success fails; concurrent consume is atomic (`findOneAndUpdate` on requestId+hash) so only one login succeeds.
- Access JWT: payload `{kind:'rider', role:'rider', type:'access', sub:riderId, riderId, companyId, deviceId, onboardingStatus, jti}`, lifetime default **900s** clamp 60-3600 (`DELIVERY_RIDER_ACCESS_TTL_SECONDS`), signed with `JWT_ACCESS_SECRET`/`app.jwtAccessSecret`.
- Refresh token: opaque `rrt_<random>` token (only SHA-256 hash stored in `riderdevices.refreshTokenHash`); lifetime default **30 days** clamp 1-90 (`DELIVERY_RIDER_REFRESH_TTL_DAYS`); rotation updates hash/expiry/timestamps atomically guarded by old hash; old token immediately rejected 401 `RIDER_REFRESH_INVALID`, revoked 401 `RIDER_REFRESH_REVOKED`, expired 401 `RIDER_REFRESH_EXPIRED`.
- Logout clears refresh hash/expiry/issued/rotated + push subscription and marks device `status: revoked`, `revocationReason`, `pushStatus: none`; access JWT remains stateless and expires within its short TTL (honest limit; refresh/device revocation is immediate).

## Schema additions (manifest counts unchanged)

- `riders`: additive OTP state fields (`authOtpRequestId`, `authOtpHash`, `authOtpExpiresAt`, `authOtpAttempts`, `authOtpDeviceId`, `authOtpChannel`, `authOtpSentAt`, `authOtpLastRequestAt`, `authOtpConsumedAt`, `authLastDeviceId`). No new indexes/collections.
- `riderdevices`: additive session fields (`refreshTokenHash`, `refreshTokenExpiresAt`, `refreshTokenIssuedAt`, `refreshTokenRotatedAt`, `lastLoginAt`, `lastRefreshAt`, `deviceInfo`, `revocationReason`). Existing indexes unchanged.
- `DeliveryDeviceService.revoke` also clears refresh session fields.
- OpenAPI contract unchanged: **88 routes / 76 paths / 115 schemas**; manifest **30 collections / 80 indexes / 110 ops**.

## Env additions (`.env.example` + `ENV-CHECKLIST.md`)

`DELIVERY_RIDER_OTP_SECRET`, `DELIVERY_RIDER_OTP_TTL_SEC`, `DELIVERY_RIDER_OTP_RESEND_SEC`, `DELIVERY_RIDER_OTP_MAX_ATTEMPTS`, `DELIVERY_RIDER_REFRESH_TTL_DAYS`, `DELIVERY_RIDER_ACCESS_TTL_SECONDS`, `DELIVERY_RIDER_DEFAULT_COMPANY_ID`.

## Verification

- Backend new `jest delivery-rider-auth`: **8 tests passed** covering OTP hashing/cooldown/no raw OTP response/audit, company resolution/ambiguity, new rider registration + rider JWT claims + single-use OTP + repeat login, expiry/device binding/attempt lockout/provider outage, refresh rotation/old-stolen-expired-mismatched rejection/blocked rider, logout current/all-device + token cleanup + idempotency, guard namespace isolation + staff guard rejection, controller wiring + env clamps/production secret fail-closed.
- Full delivery suite, build, OpenAPI check and static gate results recorded in `TRACK-5-STATUS.md`.

## Honest limits / next chunks

- Access JWT revocation is time-bound (15m default) because API guards are stateless; refresh tokens and device sessions are revoked immediately. A periodic device/session check in `RiderBearerGuard` can be added with Track 7 security hardening if zero-tolerance access revocation is needed.
- Rider login UX screens (OTP entry/device binding UI) land in Chunk 5.10; this chunk delivers the API/service/session foundation.
- Live SMS/WhatsApp OTP delivery depends on Track 8.4 provider credentials/DLT templates; dev uses `DELIVERY_DEV_OTP_CODE` fixture; production fails closed until wired.
- Logout does not call the offline-queue `clear()` yet; rider app shell (Track 5) will call `useDeliveryOfflineQueue().clear()` on logout using the rider scope.
