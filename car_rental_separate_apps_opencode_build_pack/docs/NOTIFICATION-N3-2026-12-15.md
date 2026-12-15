# Notification module — Phase N3 (audience routing, preferences & multi-channel delivery)

Date: 15 Dec 2026

Implements Phase N3: channel-aware audience routing from the event catalogue,
a single user/customer preference engine with category×channel matrix, quiet
hours and digest mode, Web Push delivery for every event with an active
subscription, and DLT/WhatsApp template metadata carried from templates to
providers.

## What changed

### Audience routing and multi-channel fan-out
- `NotificationsService.fromEvent()` now resolves each audience target
  (`company`, `customer`, `assignee`, `driver`, `admins`) once, then routes
  through the event definition's `defaultChannels` (always including `in-app`).
- Destination resolution per target:
  - staff users → `email` from user record, `sms`/`whatsapp` from phone,
    `push` via active Web Push subscription;
  - customers → email/phone from customer record, `push` via the linked portal
    user's Web Push subscription (falling back to customer phone/email where
    appropriate);
  - company broadcast → in-app ops feed only (external channels are skipped
    without a single recipient);
  - admin fan-out (`admins` audience) → per-user targets so each admin receives
    their own preference-aware delivery.
- Channels are only persisted when deliverable: provider must be configured
  (`isConfigured()`: Resend/SendGrid/email webhook, SMS webhook/Twilio,
  WhatsApp webhook/Cloud API) and a destination must exist; `push` requires
  `WebPushService.isEnabled()` plus an active subscription. This keeps the
  outbox free of guaranteed-to-fail rows in deployments without external
  credentials.
- Per-channel template rendering uses the N2 resolver
  (`tenant override → platform default → built-in`) and carries rendered
  `title`, `body`, `htmlBody`, `deepLink` and channel metadata into each row.
- Idempotency keys remain `evt:<eventId>:<targetKey>` for in-app and are now
  channel-qualified (`evt:<eventId>:<targetKey>:<channel>`) for external
  channels so retries never duplicate just one channel.
- `deliver()` routes `push` rows through `WebPushService.sendToUser` when Web
  Push is enabled, passing `title`, `body`, `deepLink`, `event` and `tag`;
  failed helper sends surface for retry. Socket.IO realtime emit is restricted
  to `in-app` rows so multi-channel fan-out cannot duplicate notification-centre
  popups.

### Preference engine
- `notification-preferences.ts` is the single preference evaluator for users
  and customers:
  - protected events (`security` category or `priority: 'critical'`) always
    pass, including quiet hours and opt-outs;
  - channel opt-outs (`inAppNotify`, `emailNotify`, `smsNotify`,
    `whatsappNotify`, `pushNotify`);
  - marketing consent (`marketingNotify`) and transactional opt-out
    (`transactionalNotify`, safety/support exempt);
  - category × channel matrix (`categories[category] = false | { [channel]:
    boolean }`);
  - digest mode (`instant` | `daily` for low/normal priority non-digest events)
    and `dailyDigest` for `approval.digest`;
  - quiet hours with timezone-aware minute comparison (outbound channels only;
    in-app always passes).
- `sanitizeNotificationPreferences()` validates types and drops unknown keys,
  invalid time formats/timezones and prototype-pollution keys while preserving
  unrelated preference fields (used by both staff and portal endpoints).
- New staff endpoints (`GET/PATCH /notification-preferences`, self-scoped) and
  customer portal endpoints (`GET/PATCH /portal/notification-preferences`)
  return `{ preferences, catalog }`. The catalogue exposes channels, categories,
  events, protected flags and defaults for UI rendering.
- `PATCH /users/me` now uses the same sanitizer, supporting the full matrix in
  addition to legacy boolean fields. `POST /public/profile` merges preferences
  through the sanitizer so notification fields no longer overwrite non-
  notification customer preferences.

### Web Push for all events
- `WebPushService.hasActiveSubscription(companyId, userId)` provides a cheap
  routing check before creating a push row.
- Every event with `push` in its default channels now reaches the linked user's
  active Web Push subscriptions (with subscription pruning/retry behaviour
  inherited from `sendToUser`).

### DLT / WhatsApp template metadata
- `NotificationTemplate`, `AppNotification` and `NotifyInput` carry
  `dltTemplateId`, `whatsappTemplateName` and `whatsappLanguage`.
- Template validation accepts a DLT id only on `sms` templates and WhatsApp
  template name/language only on `whatsapp` templates; format limits are
  enforced (letters/numbers/underscore/hyphen for DLT, lowercase snake_case
  for WhatsApp names, `xx_YY` language code with `en_US` default).
- Template preview, test-send, tenant/platform lists and runtime fan-out expose
  the metadata; `SmsProvider`/`WhatsappProvider` receive it in `ChannelMessage`
  and pass `dltTemplateId` / Meta template name+language through webhook and
  Twilio/Meta paths.

### APIs and UI
New/changed endpoints:
- `GET/PATCH /notification-preferences` — staff preference matrix + catalogue.
- `GET/PATCH /portal/notification-preferences` — customer preference matrix +
  catalogue (portal session required, write flagged for CSRF/session checks).
- Template endpoints (`/superadmin/notification-templates/*`,
  `/settings/notification-templates/*`) accept/return the new channel metadata
  fields (OpenAPI regenerated: **648 paths**, +2).

Frontend:
- `NotificationPreferencesMatrix` shared component (channels, consent toggles,
  digest mode, quiet hours, category×channel table, protected-event notes)
  used in the staff Profile → Hub Operations Notifications tab and customer
  portal Profile → Travel Preferences & Notifications tab.
- `NotificationTemplateEditor` exposes DLT template ID (SMS) and WhatsApp
  template name/language fields; template API/types updated.
- Staff/customer pages load the catalog from the new preference endpoints and
  persist through `/users/me` / portal profile payloads (matrix fields merged
  without dropping preferred vehicle class/ac settings).

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **81 suites / 358 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-notification-n3` | **3/3** |
| `ui-notification-preferences` | **1/1** |
| Existing N1/N2/profile API regressions | **3/3** |
| OpenAPI | regenerated, **648 paths** (+2) |
| Full desktop Playwright | **166 executed — 165 passed, 1 known API-key rotation flake (passed on retry)** |

New tests:
- `notifications-n3.spec.ts` — preference catalog, channel/category/marketing/
  transactional/digest/quiet-hours/protected rules, sanitizer, per-audience
  channel fan-out with template metadata and preference suppression, Web Push
  delivery path, external-channel deliver with no socket duplication, DLT/
  WhatsApp provider field propagation and template validation.
- `api-notification-n3.spec.ts` — staff matrix persistence/sanitization +
  `/users/me` compatibility; customer portal matrix persistence, suppression and
  resumed delivery; platform SMS DLT metadata round-trip, wrong-channel
  rejection, restore default; tenant WhatsApp template override/preview/reset.
- `ui-notification-preferences.spec.ts` — staff profile matrix renders and
  persists quiet hours end to end.

## Not in this phase (next phases)

- N4 — `notification:*` targeted WebSocket events and upgraded notification
  centre UI.
- N5 — complete domain coverage and scheduled notifications.
- N6 — delivery analytics/admin ops console, hardening and release.
