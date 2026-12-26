# Push + SMS/WhatsApp DLT Providers (Track 8 / Chunk 8.4)

Date: 20 Dec 2026
Status: **Chunk 8.4 code foundations landed; NOT DONE — blocked on real provider accounts/keys (Web Push VAPID, FCM, APNs, MSG91/Twilio and SMS/WhatsApp DLT gateway), registered DLT/WhatsApp templates + approval (`DELIVERY_DLT_TEMPLATE_APPROVAL_REF`), push provider account reference (`DELIVERY_PUSH_PROVIDER_ACCOUNT_REF`), real-device push/OTP/fallback delivery + receipt evidence, and legal/DPDP/provider terms sign-off.**

Scope: live push transports (Web Push/VAPID, FCM, APNs) behind the existing per-platform push contract, live OTP providers (MSG91 flow API, Twilio Messages API) with DLT/WhatsApp template handling, generic live HTTP SMS/WhatsApp fallback transport, production fail-closed validation, and env-only messaging readiness reporting.

---

## 1. What landed

### Live push provider (`src/delivery/providers/live-push.providers.ts`)

- `DELIVERY_PUSH_PROVIDER` now accepts live `webpush`, `fcm`, `apns` and `multi` (all three transports). Production `dev`/missing/placeholder keys fail closed; `multi` requires the union of all required env keys (`WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `DELIVERY_FCM_SERVER_KEY`, `DELIVERY_APNS_KEY_ID`, `DELIVERY_APNS_TEAM_ID`, `DELIVERY_APNS_PRIVATE_KEY`, `DELIVERY_APNS_BUNDLE_ID`).
- `LivePushProvider` (`name: 'live-push'` for `multi`, `'live-push-<kind>'` for single) routes each notification by `input.transport` / device platform (`pwa -> webpush`, `android -> fcm`, `ios -> apns`); a single-kind selection fails closed for other platforms with 503 `PROVIDER_NOT_CONFIGURED` (`PUSH_TRANSPORT_NOT_CONFIGURED:<kind>`). Provider keys/tokens are never logged.
- **Web Push (`WebPushTransport`, VAPID)**: uses `web-push`; device token must be JSON `{"endpoint":"https://...","keys":{"p256dh":"...","auth":"..."}}` inside the rider device `pushSubscription` field (invalid JSON/missing keys -> `invalidToken:true`). Sends payload with `notificationId`, `event`, `eventSeq`, title/body, deepLink, expiresAt, sound/dataOnly + data; `TTL` from `ttlSec`/`expiresAt` (default 3600), urgency mapped from priority. 404/410 -> invalid token pruning; other failures -> 503 `PUSH_PROVIDER_UNAVAILABLE` (`WEBPUSH_HTTP_<status>` / `WEBPUSH_SEND_FAILED`).
- **FCM (`FcmPushTransport`, legacy HTTP `DELIVERY_FCM_SERVER_KEY`)**: `POST https://fcm.googleapis.com/fcm/send` with `Authorization: key=<serverKey>`, token `to`, priority, notification (unless dataOnly) + flattened string data. `success:1` + `message_id` required; `InvalidRegistration`/`NotRegistered`/`MismatchSenderId`/`InvalidPackageName` -> `invalidToken:true`; non-2xx/timeouts/malformed -> 503 fail closed. (HTTP v1 service-account migration is a later hardening; current env contract uses server key.)
- **APNs (`ApnsPushTransport`, token-based HTTP/2)**: builds ES256 provider JWT from `DELIVERY_APNS_KEY_ID` + `DELIVERY_APNS_TEAM_ID` + `DELIVERY_APNS_PRIVATE_KEY` (supports `\n` escapes), caches token (<55 min), calls `POST /3/device/<token>` with `apns-topic` = `DELIVERY_APNS_BUNDLE_ID`, `apns-push-type` alert/background, priority 10/5, optional `apns-expiration`. Host: `DELIVERY_APNS_BASE_URL` (HTTPS) or `DELIVERY_APNS_ENVIRONMENT` (`production` default in production, `sandbox` allowed only outside production); payload carries `aps.alert` or `content-available:1`, sound/thread-id + data. 200 -> delivered (`apns-id`); `BadDeviceToken`/`Unregistered`/`DeviceTokenNotForTopic`/`ExpiredToken` -> invalid token; other errors/timeouts -> 503 `PUSH_PROVIDER_UNAVAILABLE`.
- `DELIVERY_PUSH_TIMEOUT_MS` (default `15000`, clamp `1000-60000`) bounds FCM/APNs HTTP calls; Web Push uses library defaults + injected timeout semantics in tests.

### Live OTP provider (`src/delivery/providers/live-otp.providers.ts`)

- `DELIVERY_OTP_PROVIDER=msg91|twilio` now resolves a live `OtpProvider`; required env: `DELIVERY_OTP_API_KEY`, `DELIVERY_OTP_SENDER_ID`, `DELIVERY_OTP_DLT_TEMPLATE_ID` (all non-placeholder). `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID` is required at call time for `channel: 'whatsapp'` (adapter fails closed with `WHATSAPP_TEMPLATE_NOT_CONFIGURED` when missing). `DELIVERY_OTP_TIMEOUT_MS` default `15000` (clamp `1000-60000`).
- **MSG91 (`Msg91OtpProvider`)**: `POST https://control.msg91.com/api/v5/flow/` with `authkey` header, JSON `{ template_id, sender, short_url:'0', recipients:[{mobiles:'91<phone>', otp, purpose, channel}] }`; uses DLT template for SMS and WhatsApp template for WhatsApp; validates response object (`type/status` not error, non-empty `request_id`/`message_id`/`id`); invalid/missing fields fail closed 503 `OTP_PROVIDER_UNAVAILABLE`; returns `{ delivered:true, provider:'msg91', channel, messageId, devMode:false }`.
- **Twilio (`TwilioOtpProvider`)**: `DELIVERY_OTP_API_KEY` must be `<AccountSid>:<AuthToken>` (validated format); `POST https://api.twilio.com/2010-04-01/Accounts/<sid>/Messages.json` Basic auth + form body. SMS uses `From` or `MessagingServiceSid` (when sender starts `MG`), `To=+91<phone>`, and `ContentSid`/`ContentVariables` when `DELIVERY_OTP_DLT_TEMPLATE_ID` is a Twilio `HX...` content SID, otherwise plain Body with OTP. WhatsApp requires `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID` and sends `To=whatsapp:+91<phone>`, `From=whatsapp:<sender>`, `ContentSid`, `ContentVariables={"1":"<otp>"}`. Requires response `sid` and rejects failed/undelivered/canceled status; errors/timeouts fail closed 503.
- All live OTP providers validate 10-digit Indian mobile + 4-6 digit code; raw OTP codes are sent only to the provider request and never logged/stored/audited. Existing `dev-otp` fixture remains non-production only and `fixtureCode` is never returned by handover APIs.

### Live HTTP SMS/WhatsApp fallback (`src/delivery/notifications/http-delivery-messaging.transport.ts`)

- New `DELIVERY_MESSAGING_PROVIDER=http|provider` wires `HttpDeliveryMessagingTransport` selected by `createDeliveryMessagingTransport(env)` (default `dev` non-production fixture; production `dev`/invalid/unknown fails closed to `UnavailableDeliveryMessagingTransport`).
- Required env: `DELIVERY_MESSAGING_BASE_URL` (HTTPS in production), `DELIVERY_MESSAGING_API_KEY`, `DELIVERY_MESSAGING_SMS_TEMPLATE_ID`, `DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID` (all non-placeholder); `DELIVERY_MESSAGING_TIMEOUT_MS` default `15000` (clamp `1000-60000`).
- Calls `POST {base}/sms` or `/whatsapp` with Bearer auth, `x-idempotency-key: <notificationId>:<channel>`, JSON `{ to, channel, notificationId, eventSeq, title, body, templateId, data }`. Strict response: `{ delivered: true, messageId, provider? }`; HTTP 400/422 with `invalidToken`/`invalidRecipient` or `INVALID_RECIPIENT`-style code -> `{ delivered:false, invalidToken:true }` (permanent failure, no retries); HTTP/network/timeout/invalid body -> 503 `MESSAGING_PROVIDER_UNAVAILABLE`. Notification dispatcher already prunes invalid recipient results and dead-letters permanent failures without retry.

### Readiness (`src/delivery/providers/messaging-readiness.rules.ts`, `scripts/check-delivery-messaging-readiness.js`)

- `npm run verify:delivery-messaging` (`node scripts/check-delivery-messaging-readiness.js [--json] [--require-live]`) checks: `delivery_enabled`; `otp_provider`, `push_provider` live+ready in production; `messaging_transport` live in production (dev allowed only non-production); `otp_dlt_template`, `otp_whatsapp_template`, `messaging_dlt_templates`; external refs `DELIVERY_DLT_TEMPLATE_APPROVAL_REF` and `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF`.
- Returns `ok`, `liveReady`, `blockers`, `warnings`, `externalEvidence { dltTemplateApproval, pushProviderAccount, otpDltTemplate, otpWhatsappTemplate, messagingTemplates }`. Non-production exits 0 with `ok:true, liveReady:false` warnings; production exits 1 until all live/mock-free checks pass; never calls providers or fabricates approvals/receipts.

## 2. Environment additions

Added to `.env.example` / `docs/delivery/ENV-CHECKLIST.md`:

| Env var | Meaning |
|---|---|
| `DELIVERY_PUSH_PROVIDER` | `dev` (non-production fixture) or live `webpush`/`fcm`/`apns`/`multi` |
| `DELIVERY_PUSH_TIMEOUT_MS` | Timeout for FCM/APNs HTTP calls (default `15000`, clamp 1000-60000) |
| `DELIVERY_APNS_ENVIRONMENT` | `production` (default in production) or `sandbox` (non-production only) |
| `DELIVERY_APNS_BASE_URL` | Optional HTTPS APNs host override (must be HTTPS; production rejects HTTP) |
| `DELIVERY_OTP_DLT_TEMPLATE_ID` | DLT SMS template ID (required for live MSG91/Twilio OTP) |
| `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID` | WhatsApp template ID (required for WhatsApp OTP channel; readiness requires in production) |
| `DELIVERY_OTP_TIMEOUT_MS` | OTP provider HTTP timeout (default `15000`, clamp 1000-60000) |
| `DELIVERY_MESSAGING_PROVIDER` | `dev` (non-production fixture) or `http`/`provider` live HTTP SMS/WhatsApp DLT fallback |
| `DELIVERY_MESSAGING_BASE_URL` / `DELIVERY_MESSAGING_API_KEY` | Live messaging gateway base URL (HTTPS in production) + Bearer key |
| `DELIVERY_MESSAGING_SMS_TEMPLATE_ID` / `DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID` | DLT/WhatsApp template IDs sent with fallback messages |
| `DELIVERY_MESSAGING_TIMEOUT_MS` | Live messaging gateway request timeout (default `15000`, clamp 1000-60000) |
| `DELIVERY_DLT_TEMPLATE_APPROVAL_REF` | Owner-supplied DLT/WhatsApp template approval reference checked by `verify:delivery-messaging` (never fabricated) |
| `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF` | Owner-supplied Web Push/FCM/APNs account + credentials evidence reference checked by `verify:delivery-messaging` |

Existing vars reused: `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_VAPID_SUBJECT`, `DELIVERY_FCM_SERVER_KEY`, `DELIVERY_APNS_KEY_ID`, `DELIVERY_APNS_TEAM_ID`, `DELIVERY_APNS_PRIVATE_KEY`, `DELIVERY_APNS_BUNDLE_ID`, `DELIVERY_OTP_API_KEY`, `DELIVERY_OTP_SENDER_ID`.

## 3. Verification evidence (20 Dec 2026)

- New targeted spec `src/delivery/providers/delivery-live-messaging.spec.ts`: **1 suite / 12 tests passed** (config validation + resolution; FCM/WebPush/APNs incl. ES256 JWT signature/payload/invalid token/timeouts/errors; multi-provider platform routing; MSG91/Twilio SMS+WhatsApp/DLT template handling; HTTP messaging transport invalid recipient/error/timeout; readiness non-prod/prod).
- Targeted `delivery-live-messaging.spec.ts` + `delivery-providers.spec.ts` + `delivery-notifications.spec.ts`: **3 suites / 41 tests passed**.
- Full delivery Jest: `npx jest --runInBand delivery` **58 suites / 592 tests passed** (was 57 / 580).
- Backend `npm run build` / `npx tsc --noEmit`: exit 0; ESLint `--quiet` on changed TS files: 0 errors.
- OpenAPI `npm run openapi:delivery:check`: unchanged **123 routes / 107 paths / 150 schemas**, lint 84 required routes OK, frontend delivery types regenerated (no DTO/route changes).
- Migration `node scripts/delivery-migrations.js plan` / `rollback-check`: unchanged **39 collections / 114 indexes / 153 ops**, rollback OK.
- Static quality gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green** (12/12 checks); backend ESLint 0 errors / 9670 warnings, frontend ESLint 0 errors / 2482 warnings.
- `verify:delivery-messaging` non-production: exit 0 with `ok:true, liveReady:false` warnings (dev providers, missing templates/refs); `NODE_ENV=production`: exit 1 with honest blockers. No real provider network calls were made; FCM/APNs/MSG91/Twilio/fetch are injected in tests only.
- No frontend source/UI changes; existing frontend baseline remains `tsc --noEmit` exit 0, Vitest **49 files / 226 tests**, delivery Playwright **24/24 across 11 specs**.

## 4. External blockers / go-live checklist (Track 8.4 closure)

These cannot be completed by code alone; **do not mark 8.4 DONE or claim real push/SMS/OTP delivery until all are evidenced**:

- [ ] Provision real Web Push VAPID key pair + subject, FCM server key/project (or migrate to HTTP v1 service account), and APNs auth key `.p8`/key id/team id/bundle id in deployment secret store; record `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF`.
- [ ] Register DLT entity/sender/templates for OTP and fallback SMS with the provider(s) (MSG91/Twilio or chosen gateway), register WhatsApp templates/language and provider phone/account details; record `DELIVERY_DLT_TEMPLATE_APPROVAL_REF`; configure `DELIVERY_OTP_DLT_TEMPLATE_ID`, `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID`, `DELIVERY_MESSAGING_*` template IDs and gateway HTTPS endpoint/key.
- [ ] Real device/sandbox delivery evidence: PWA Web Push via installed service worker (real endpoint + VAPID), Android FCM and iOS APNs pushes for offer/state/SOS events, invalid-token pruning with real provider responses, MSG91/Twilio OTP delivery on real Indian numbers for SMS and WhatsApp, fallback SMS/WhatsApp dispatch and delivery receipts/status callbacks.
- [ ] Twilio account/API key format and MSG91 flow mapping validated against real vendor APIs (adapters implement the documented generic/vendor contracts; provider-specific field changes may require mapping); FCM legacy server key migration to HTTP v1 if required by project policy.
- [ ] Real staging/production rate-limit/quota/cost monitoring and fallback-policy drill (OTP/SMS fallback channels active on push outage, DLQ replay after provider recovery), reviewed by Ops/Finance; legal/DPDP/consent/retention approval for SMS/WhatsApp/push metadata remains part of Track 8.6.

---

## 7. Browser Web Push / VAPID local implementation + OTP dev mode (20 Dec 2026)

### 7.1 Browser Web Push implementation (local/dev tested; Firebase/FCM blocked)

- Frontend `src/features/rider/lib/rider-push.ts`: requests Notification permission, registers/uses `/sw.js` service
  worker, ensures a `PushManager` subscription with `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` (converted from base64url to
  `Uint8Array`), returns compact subscription JSON `{ endpoint, expirationTime, keys:{p256dh,auth} }`; honest errors when
  unsupported/denied/unconfigured.
- `RiderShiftPage.tsx`: register-device action enrolls browser push and sends `pushSubscription` with device POST to
  `/rider/devices`; shows `rider-push-disclosure` and `rider-push-status[data-push-status]`; notice when push enabled.
- Backend: `wave-dispatch.service.ts` dispatches `delivery.offer.received` via `DeliveryNotificationService` after
  offers are created (non-fatal if notification dispatch fails); service persists rider inbox notification + sends push
  to active push devices. Fixed Mongo upsert `updatedAt` path conflict in notification inbox persistence (timestamps
  are schema-managed) so durable inbox rows are written.
- Local config: backend `DELIVERY_PUSH_PROVIDER=webpush` + dev VAPID keys in backend `.env` (private key never in
  frontend); frontend public `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` in `.env` (placeholder empty in `.env.example`).
- Real browser E2E `e2e/delivery-realtime-push.spec.ts` passes: real notification permission + SW `showNotification` /
  `getNotifications` pipeline, real `/rider/devices` POST, admin rider detail shows active push device, real offer
  dispatch creates durable inbox row and rider inbox UI shows "New delivery offer". `PushManager.subscribe` is mocked
  in automation because real Chromium in this environment rejects automated `PushManager.subscribe` with
  `AbortError: Registration failed - permission denied` even when notifications are granted. **Firebase/FCM project
  creation is blocked on Google account login/credentials; no real external push delivery is claimed.**

### 7.2 OTP dev mode (existing, verified locally; live OTP blocked)

- Non-production `DELIVERY_OTP_PROVIDER=dev` uses fixed dev codes `DELIVERY_DEV_OTP_CODE=123456` /
  `DELIVERY_DEV_JOB_OTP_CODE=123456` for local/E2E only; production rejects dev OTP and readiness exits non-zero until
  live MSG91/Twilio credentials + registered DLT/WhatsApp templates + approval refs exist.
- Handover OTPs are hashed at rest, single-use, expiry/attempt/lockout/resend-limited and never logged raw; verified by
  `handover-otp.spec.ts` and real browser realtime E2E. No real SMS/WhatsApp delivery or DLT approval is claimed.
