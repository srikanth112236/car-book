# Live messaging: tenant credentials, DLT/sender verification, receipts and VAPID

Date: 15 Dec 2026

Implements the credential-gated last mile for the notification channels built in
N1-N6: tenant-managed email/SMS/WhatsApp credentials, DLT/sender verification,
signed delivery receipts, tenant-scoped provider resolution, and platform-managed
Web Push VAPID keys with real browser subscriptions.

## Tenant messaging settings (`/api/v1/messaging`, `settings.manage`)

- `GET /messaging/settings` - masked channel state. Secrets are never returned;
  the API only reports whether each secret is configured.
- `POST /messaging/settings/:channel` - upsert provider, sender identity, DLT
  fields, WhatsApp IDs and credentials. Enabling a channel validates required
  fields first. Blank secret fields keep the existing encrypted value.
- `POST /messaging/settings/:channel/verify` - sender/DLT verification.
  - Formats (email, sender/DLT IDs, phone number ID) are always validated.
  - With `MESSAGING_LIVE_VERIFY=true`, Resend domains, SendGrid verified senders
    and Meta phone-number IDs are checked against the provider API.
  - Without live mode, verification is recorded as `local_validation` and is
    re-required whenever provider/sender credentials change.
- `POST /messaging/settings/:channel/test` - sends a real test message through
  the resolved provider and records `lastTestAt`/`lastTestOk`/`lastError`.
- `POST /messaging/receipt-secret/rotate` - creates a per-tenant receipt secret,
  shown once. The previous secret remains valid for 24 hours.

### Security properties

- Credentials and URLs are encrypted at rest with AES-256-GCM using
  `FIELD_ENCRYPTION_KEY` (same key management as PII).
- Provider resolution decrypts only inside the server process; admin reads,
  logs and audits never contain secrets.
- Updating a secret/sender resets verification and writes
  `messaging.settings_updated` (metadata only).
- All endpoints require `settings.manage` and are tenant-scoped.

## Provider resolution

`EmailProvider`, `SmsProvider` and `WhatsappProvider` first resolve the tenant's
enabled credentials through `MessagingSettingsService`; environment variables
remain the fallback for platform/global deployments. Notification fan-out only
creates external-channel rows when either the tenant config is complete or the
environment provider is configured. The provider reference (`MessageSid`,
WhatsApp message id, email id) is stored on the notification row.

## Delivery receipts

Public endpoint: `POST /api/v1/messaging/receipts/:companyId`.

- Authentication happens before parsing:
  - `x-wheelhouse-receipt-secret: <tenant secret>`, or
  - `x-wheelhouse-signature: <hex HMAC-SHA256 of the raw body>`, or
  - `?secret=<tenant secret>` for providers that can only configure a URL.
- Invalid authentication returns `{ received: 0 }` without revealing which
  tenant/secret failed.
- Supported payloads:
  - generic `{ reference|notificationId, status|event, reason, eventId }`
  - Twilio `MessageSid` / `MessageStatus`
  - Meta WhatsApp `statuses[]` (`sent`, `delivered`, `read`, `failed`)
  - Resend `email.delivered` / `email.bounced` / `email.opened`
- Status transitions are monotonic (`delivered`/`read` are not downgraded by a
  late `sent`), failures preserve delivered/read history, and receipt events are
  de-duplicated by `eventId`.
- Notifications store `providerReference`, `deliveredAt`, `failedAt` and a capped
  append-only `receipts[]`; the delivery log surfaces these to operators.

Meta WhatsApp webhook challenge is served by
`GET /messaging/receipts/:companyId?hub.mode=subscribe&hub.verify_token=...`.

## Web Push VAPID

- Platform keys are generated and stored in `platformmessagingconfigs`; the
  private key is encrypted at rest. Database keys take precedence over
  `WEB_PUSH_VAPID_*` environment keys.
- SuperAdmin endpoints (`SuperAdminGuard`):
  - `GET /superadmin/push/vapid` - readiness, source, public key, subject.
  - `POST /superadmin/push/vapid` - generate/rotate keys (audited).
  - `DELETE /superadmin/push/vapid` - disable Web Push.
- Rotating keys reloads `WebPushService` immediately. Existing browser
  subscriptions are invalid and must re-subscribe.
- Tenant UI includes "Enable on this device" / "Send test push" using the real
  service worker subscription flow (`PushManager.subscribe` -> `/push/subscriptions`).

## UI

- Tenant: **Settings -> Messaging and delivery** (`/admin/messaging`) with
  per-channel provider/credential forms, DLT entity/sender/template fields,
  sender verification, test send, receipt secret rotation and device push.
- Platform: **Messaging and push** (`/superadmin/messaging`) with VAPID status,
  public key and generate/disable controls.

## Verification

| Check | Result |
|---|---|
| Backend messaging unit | `messaging.spec.ts` 12/12 |
| Backend full unit | **87 suites / 399 tests** |
| `api-messaging` | tenant config, invalid enable, verification, DLT validation, receipt auth/ingest, VAPID readiness |
| `ui-messaging` | tenant console and SuperAdmin VAPID console render |
| Frontend unit / typecheck / build / lint | 14 files / 50 tests, green (lint warnings only) |
| OpenAPI | regenerated, **684 paths** |
| Full desktop Playwright | **186 executed — 185 passed, 1 known `api-api-key-rotation` flake (passed on retry)** |

## Caveats

- Live provider credentials (Resend/SendGrid, Twilio/India DLT gateway, Meta
  WhatsApp, VAPID subject) remain owner-supplied. No provider credentials are
  bundled in this repository.
- Provider-side DLT approval and WhatsApp template approval are external TRAI /
  Meta processes; the console records verified IDs and blocks incomplete config.
- Receipts require the provider or gateway to send the tenant secret/signature.
  Direct Twilio/Meta callbacks must be configured with the tenant secret in the
  callback URL (or fronted by the built-in gateway) because those providers do
  not sign with a tenant-specific secret.
- Live device push delivery requires a real browser subscription and valid
  VAPID keys; CI validates configuration and the subscription API, not APNs/FCM
  delivery.
