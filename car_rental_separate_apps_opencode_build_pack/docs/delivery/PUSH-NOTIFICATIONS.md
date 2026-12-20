# Push / Notification Abstraction (Chunk 4.5)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 8.5 + Track 4 Chunk 4.5
Status: **DONE**

## Scope delivered

- Provider interfaces + deterministic dev adapters for **Web Push**, **FCM**, **APNs**, and **SMS/WhatsApp** fallback.
- Rider **device token store** (`riderdevices`) + `POST /api/v1/rider/devices` implementation (route/DTO already in the contract manifest).
- Delivery **notification matrix** for every Plan 8.5 event with per-audience channels, priority, deep links, push data-only/sound flags and offer TTL/`expiresAt`.
- Server-side **dedupe** (`notificationId`), retries with exponential backoff, dead-letter queue + requeue, and **invalid token pruning** (device row kept, token cleared/marked invalid, audit written).
- Client-side **push gate** that drops duplicate `notificationId`s, stale/out-of-order `eventSeq` values, expired notifications/offers, and invalid payloads; service worker suppresses expired alerts.
- Production remains fail-closed for push transports and SMS/WhatsApp: dev adapters are never selected in production; missing/complete live credentials resolve to `DEV_ADAPTER_DISABLED_IN_PRODUCTION` / `MISSING_PROVIDER_CREDENTIALS` / `LIVE_ADAPTER_NOT_IMPLEMENTED` (later Chunk 8.4 wires live push/OTP/messaging adapters, readiness and DLT templates; see `docs/delivery/PUSH-MESSAGING-DLT.md`).

## Backend

### Provider interfaces & adapters

- `src/delivery/providers/provider.interfaces.ts`
  - Existing `PushProvider` (`send(PushMessageInput)`) extended with `transport?: 'webpush' | 'fcm' | 'apns'` and `PushMessageResult.transport`.
  - New per-transport contract `PushTransport { kind, name, live, devMode, send(PushTransportInput): Promise<PushTransportResult> }`.
- `src/delivery/providers/push-transports.provider.ts`
  - `DevPushTransport` implementations: `dev-webpush`, `dev-fcm`, `dev-apns`; deterministic `messageId`, per-transport `recent()` send log, tokens containing `invalid-token` simulate permanent rejection (`invalidToken: true`).
  - `UnavailablePushTransport` / `createUnavailablePushTransports()` throw 503 `PROVIDER_NOT_CONFIGURED` (production fail-closed).
- `src/delivery/providers/dev-push.provider.ts`
  - `DevPushProvider` routes to `webpush`/`fcm`/`apns` via explicit `transport`, endpoint prefix (`fcm:`/`apns:`), or `data.platform` (`android` -> FCM, `ios` -> APNs, otherwise Web Push). `recent()` records the selected transport.
- `src/delivery/providers/delivery-provider-config.ts`
  - Push requirement now supports live values `webpush`, `fcm`, `apns` with required env keys:
    - `webpush`: `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`
    - `fcm`: `DELIVERY_FCM_SERVER_KEY`
    - `apns`: `DELIVERY_APNS_KEY_ID`, `DELIVERY_APNS_TEAM_ID`, `DELIVERY_APNS_PRIVATE_KEY`, `DELIVERY_APNS_BUNDLE_ID`
  - All live values failed closed with `LIVE_ADAPTER_NOT_IMPLEMENTED` until Track 8.4; Chunk 8.4 now wires `webpush`/`fcm`/`apns`/`multi` live transports (see `docs/delivery/PUSH-MESSAGING-DLT.md`), while unconfigured/missing keys still fail closed.
- `src/delivery/notifications/delivery-messaging.transport.ts`
  - SMS/WhatsApp fallback transport contract + `DevDeliveryMessagingTransport` (`invalid-phone` simulates permanent rejection; `recent()` log) + production `UnavailableDeliveryMessagingTransport`.

### Device token store (`riderdevices`)

- `src/delivery/riders/schemas/rider-device.schema.ts`
  - Collection `riderdevices` matches `delivery-index-manifest.ts` exactly:
    - unique `ux_riderdevices_rider_device` on `{ riderId, deviceId }`
    - `ix_riderdevices_rider_status` on `{ riderId, status }`
  - Fields: `companyId`, `riderId`, `deviceId`, `platform` (`pwa|android|ios`), `status` (`active|revoked`), `pushStatus` (`none|active|invalid`), `pushSubscription?`, `appVersion?`, `lastSeenAt?`, `pushInvalidatedAt?`, `invalidReason?`, `revokedAt?`.
- `src/delivery/notifications/delivery-device.service.ts`
  - `register`: idempotent upsert per `(companyId, riderId, deviceId)`; validates device id/platform, stores token `pushStatus=active`, clears invalid/revoked markers, audits `delivery.rider.device_register`.
  - `listActivePushDevices`: only active devices with active non-empty token, optional device filter.
  - `markPushInvalid`: clears token (`$unset pushSubscription`), sets `pushStatus=invalid` + timestamp/reason, preserves row and audits `delivery.rider.push_token_pruned`.
  - `revoke`: clears token and marks device revoked.
- `src/delivery/notifications/delivery-device.controller.ts`
  - `POST /api/v1/rider/devices` -> 201 `DeliveryActionAckDto` (`{ ok, id, status, message }`); riderBearer only (`@Public` + `RiderBearerGuard`), required `Idempotency-Key`, throttled 60/min.

### Notification matrix + dispatcher

- `src/delivery/notifications/delivery-notification-matrix.ts`
  - 19 event definitions in `DELIVERY_NOTIFICATION_EVENTS` covering Plan 8.5:
    - job booked/searching: customer `ws + in_app` (never idle push)
    - offer received: rider `push + ws + in_app`, `priority: critical`, `pushDataOnly`, `sound`, 60s TTL; offer closed: rider `ws + in_app`
    - rider assigned: customer `push + ws` + tracking link; rider `push + ws` + optional `sms`
    - en route pickup / arrived pickup: customer `ws + push`; rider `push + ws`
    - picked up / in transit: customer `push + ws`
    - arrived drop / delivered: customer & rider routes per matrix
    - no rider found: customer + admin `push + ws`
    - subscription expiring/expired: rider `push + ws + in_app` (D-3/D-1/D0)
    - document expiry: rider `push + in_app`
    - OTP/support fallback: customer/rider `sms + whatsapp`
    - payment success/failure: rider `push + ws` + invoice/subscription deep link
    - existing dispatch-ops events `delivery.job.reassigned`, `delivery.job.redispatched`
  - Resolver `resolveDeliveryNotificationRoutes/resolveDeliveryNotificationRoute` expands deep links and optional channels.
- `src/delivery/notifications/delivery-notification.service.ts`
  - `dispatch(input)`: resolves route for audience, builds payload with `notificationId`, `event`, `eventSeq`, priority, deep link, `expiresAt` (explicit input/payload or offer TTL), `pushDataOnly`, `sound`.
  - Dedupe: `(companyId, notificationId)` duplicate returns `{ duplicate: true, channels: [] }` without re-sending.
  - Channels:
    - `ws` / `in_app`: sequenced realtime gateway event `delivery:notification` to rider room / job room / zone room (honest skip when no realtime target or gateway absent).
    - `push`: rider device lookup then provider send with transport chosen by platform (`pwa` -> webpush, `android` -> fcm, `ios` -> apns). Invalid token -> prune token, permanent failure -> DLQ, not retried.
    - `sms` / `whatsapp`: messaging transport fallback with same notification metadata; invalid recipient -> permanent failure (no retries).
  - Retries: transient failures schedule exponential backoff (`maxAttempts` default 3 clamp 1-10, `backoffMs` default 5000 clamp 0-600000); exhausted attempts or permanent failures move to in-memory DLQ with `id`, `notificationId`, `eventSeq`, channel, deviceId, attempts, reason, error.
  - `processDueRetries(now, env)`, `listDeadLetters()`, `requeueDeadLetter(id)`, `getDeliveryState(companyId, notificationId)`, `getPendingRetryCount()`, `clearState()`.
- `src/delivery/notifications/delivery-notifications.module.ts`
  - Registers `RiderDevice` schema, device controller/service, notification service, messaging transport factory; imported in `AppModule`.
- `src/delivery/riders/delivery-riders.module.ts` exports `RiderBearerGuard` for reuse by the rider device controller.

## Frontend

- `src/features/public/lib/delivery-notifications.ts`
  - `normalizeDeliveryPushPayload(raw)`: accepts service-worker/bridge payloads, reads top-level or nested `data` fields, requires `notificationId` + `event` + non-negative integer `eventSeq`.
  - `DeliveryNotificationGate`: per-scope sequence cursor, bounded seen-`notificationId` set (default 500), `expiresAt` expiry check; drop reasons `duplicate`, `stale_seq`, `expired`, `invalid`; counters via `snapshot()`.
  - `DeliveryPushClient`: listens on service-worker `message` (`WH_PUSH_RECEIVED`), window `message`, and same-window `wh:push-received` custom events, bridges accepted payloads to UI and dropped reasons to callbacks; supports injected targets/clock for tests.
- `src/features/public/pages/DeliveryTrackingPage.tsx`
  - Starts the push client on mount; renders `delivery-push-status` (`data-accepted`, `data-dropped`) and `delivery-push-latest` (`data-notification-id`, `data-event`, `data-event-seq`) only after push activity. No fabricated notifications when none arrive.
- `public/sw.js`
  - Push handler normalizes notificationId/event/eventSeq/expiresAt/deepLink, forwards `WH_PUSH_RECEIVED` to clients, suppresses OS notification when `expiresAt <= now`, tags by `notificationId`, and includes notification metadata in notification data for click routing.
- Existing staff Web Push pipeline (`src/shared/lib/push-notifications.ts`, `WebPushService`, `pushsubscriptionchange`) is reused as PWA baseline per D12; native FCM/APNs token binding stays behind the provider abstraction until native app work.

## Verification

- Backend: `npx jest --runInBand delivery-notifications delivery-providers` -> **2 suites / 28 tests** (incl. matrix per event, transport routing, device store/prune, dedupe/DLQ/requeue, production APNs fail-closed).
- Full delivery: `npx jest --runInBand delivery` -> **29 suites / 323 tests**.
- Backend build: `npm run build` exit 0.
- Contract: `npm run openapi:delivery:check` exit 0 (counts unchanged: **88 routes / 76 paths / 113 schemas**; manifest unchanged 30 collections / 80 indexes / 110 ops).
- Frontend: `npx vitest run` -> **40 files / 185 tests**; `npx tsc --noEmit` exit 0.
- Playwright desktop-chrome: `ui-delivery-notifications.spec.ts` **1 passed** + `ui-delivery-tracking-fallback.spec.ts` **3 passed** (duplicate/stale/expired/invalid drop and latest accepted notification rendered; existing tracking fallback/map/error green).
- Static quality gate: 3/3 green (run from pack root).

## Honest limits / next chunks

- Dedupe state, retries and DLQ are in-process for Chunk 4.5 (same pattern as existing notifications memory queue); durable/persistent queue wiring and observability dashboards belong to Track 7.5 / Redis+BullMQ production hardening.
- `in_app` delivery is via the authenticated realtime channel; persisted rider notification inbox (`GET /rider/notifications`) is implemented in the Rider workspace chunks (5.x).
- Live Web Push/FCM/APNs credentials, real-device delivery receipts and DLT SMS/WhatsApp templates remain Track 8.4 external work; production fails closed until wired. Chunk 8.4 code foundations (live push/OTP/HTTP messaging adapters, DLT template env and `verify:delivery-messaging`) are documented in `docs/delivery/PUSH-MESSAGING-DLT.md`; real provider accounts/keys, DLT/WhatsApp template approval, real-device delivery/receipt evidence and legal/DPDP approval remain external blockers (8.4 not DONE).
- Customer-side device token store is not present yet because customer auth/device binding lands in later customer app work; customer push attempts honestly skip (`no_active_device`) and still deliver realtime WS where present.
