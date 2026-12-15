# Notification module — Phase N1 (foundation, catalog & critical fixes)

Date: 15 Dec 2026

Implements Phase N1 from the notification-module design: one event catalogue,
no whitelist drift, the critical pipeline fixes and end-to-end tests.

## What changed

### Single notification event catalogue
- New `src/notifications/notification-events.ts` is the single source of truth
  for notification keys: category, fallback title, audiences, planned channels,
  priority, deep-link builder and body fallback.
- `NotificationsService` derives its template whitelist from the catalogue
  (removed the duplicated `ALLOWED_EVENTS` set).
- `EventsService.DOMAIN_EVENTS` is now derived from the catalogue too.
- Events that are intentionally realtime-only are listed explicitly in
  `IGNORED_NOTIFICATION_EVENTS` with a reason.
- Previously dropped keys are now valid: `driver.accepted`, `driver.arrived`,
  `ride.started`, `review.requested`, `quote.sent`, `quote.accepted`,
  `booking.status_changed`, `booking.no_show`, `booking.rescheduled`,
  `refund.requested`, `refund.approved`, `payment.refunded`,
  `inspection.*`, `booking.damage.*`, `contract.signed`, `support.*`,
  `subscription.*`, `superadmin.broadcast_offer`, partner events and others.

### Event subscriber fan-out and payload normalization
- `fromEvent()` resolves audiences to concrete targets (`company`, `customer`,
  `assignee`, `driver`, `admins`) and creates one notification per target with
  a distinct idempotency key (`evt:<id>:company`, `:customer:<id>`,
  `:user:<id>`).
- The old generic “lookup driver for every event” behaviour is replaced with
  explicit per-event audiences; `driver.sos` fans out to active tenant
  admins/staff as before.
- Every notification `data` is normalized with `templateKey`, `category`,
  `deepLink` (when resolvable) and `summary` fallback.
- `review.requested` now carries the booking's `customerId`/`branchId`, and
  document-expiry alerts carry the branch id.
- Direct-only events (`subscription.*` customer notices, support, approval,
  broadcast, marketing, manual) are marked `notifyOnPublish: false` so the
  event subscriber never duplicates them.

### Critical pipeline fixes
- **Subscriptions / CaaS**: the five `subscriptions.service.ts` notifications
  (`subscription.created/assigned/handover_completed/return_requested/
  return_processed`) no longer throw “not whitelisted”; recipient targeting
  now uses `customerId` instead of putting a customer id in `userId`.
- **Support tickets**: `SuperadminService` no longer writes `AppNotification`
  rows directly. New ticket / tenant reply go to active platform team users via
  `NotificationsService`; support replies and status updates resolve the real
  tenant admin user (or company-wide fallback) so tenant admins can see them.
- **Broadcast offers / partner application / partner payouts**: all direct
  `notifications.create` writes in `superadmin.service.ts` now go through
  `NotificationsService` with `platform_global` or the partner's actual account,
  preserving recipient targeting and realtime delivery.
- **Promotional campaigns**: email notifications now pass the real customer
  `to` email; rich HTML is kept in a new `htmlBody` field and rendered as HTML
  by `EmailProvider` (previously it was escaped), while a plain-text fallback
  is stored in `body`; trusted campaign fan-out bypasses the manual 30/min
  throttle.
- **Idempotency**: `AppNotification` now has a unique partial index on
  `(companyId, idempotencyKey)` where `idempotencyKey` is a string; `notify()`
  catches duplicate-key races and returns the winning row.
- **Realtime targeting**: `deliver()` emits to `user:<id>`, `customer:<id>` OR
  the company room — never all three. User/customer-targeted notifications no
  longer leak to the company-wide socket room.
- **Campaign/email provider**: `ChannelMessage` accepts `html`; default email
  HTML remains escaped unless a trusted template supplies `html`.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **79 suites / 341 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-notification-n1` | **1/1** |
| Full desktop Playwright | **159 executed — 158 passed, 1 known API-key rotation flake (passed on retry)** |

New/updated tests:
- `notification-events.spec.ts` — catalogue uniqueness/metadata, every
  published event resolves to catalogue or ignore list, previously dropped keys
  whitelisted, direct-only events not double-notified, deep-link/body helpers.
- `notifications-n1.spec.ts` — whitelist acceptance/rejection, data
  normalization, duplicate-race idempotency, realtime room targeting, audience
  fan-out (`driver.accepted`, `driver.assigned`, `driver.sos`), ignored/direct
  events skipped by the subscriber.
- `campaigns.service.spec.ts` — campaign email uses real recipient, rich HTML
  and plain-text fallback.
- `channel.providers.spec.ts` — EmailProvider preserves supplied HTML.
- `api-notification-n1.spec.ts` — lead created, booking created (staff +
  customer portal), driver assigned, support ticket new/reply/status,
  CaaS subscription assigned, manual whitelist events and unknown-key rejection.

Migration note: existing demo DB had zero duplicate idempotency keys and the new
unique partial index is named `uniq_company_idempotency_key`; the older
non-unique index remains harmless.

## Not in this phase (next phases)

- N2 — template model, SuperAdmin/Admin template editor, preview/test/version.
- N3 — channel fan-out, preferences matrix, Web Push for all events, DLT.
- N4 — targeted WebSocket `notification:*` event set and upgraded UI.
- N5 — full domain coverage and scheduled notifications.
- N6 — operations console, delivery analytics, hardening/release.
