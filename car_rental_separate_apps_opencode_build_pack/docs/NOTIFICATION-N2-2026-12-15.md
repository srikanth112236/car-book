# Notification module — Phase N2 (template engine + admin UI)

Date: 15 Dec 2026

Implements Phase N2: a versioned notification template engine with SuperAdmin
defaults, tenant overrides, safe variable rendering, preview/test send, reset
and audit history, plus the SuperAdmin and tenant admin UI.

## What changed

### Template model and seeding
- New `NotificationTemplate` schema (`notificationtemplates`):
  - `scope` (`platform` | `tenant`), `companyId` (null for platform defaults),
    `key`, `channel`, `locale`, `title`, `body`, `htmlBody`, `deepLink`,
    `status` (`draft` | `published` | `archived`), `active`, `version`,
    `locked`, created/updated audit identity.
  - Unique active index `uniq_active_notification_template` per
    `(scope, companyId, key, channel, locale)` with `active: true`.
  - Tuple/version index for history.
- `NotificationTemplateService.onModuleInit()` idempotently seeds platform
  defaults for every catalogue key × channel (`in-app` + planned default
  channels): **122 templates** in the current catalogue. Defaults use
  `title = catalogue title` and `body = {{summary}}`; no existing edits are
  overwritten.

### Resolution and rendering engine
- Resolution precedence: **tenant published override → platform published
  default → built-in fallback** (locale-aware, default `en-IN`).
- Safe variable renderer:
  - `{{variable}}` / dotted paths from the event payload + `summary` fallback;
  - rejects malformed/prototype-polluted variables;
  - per-event variable whitelist from rich sample payloads;
  - plain-text rendering for title/body, HTML-escaped variables for email HTML;
  - HTML sanitizer strips script/iframe/object/embed/form, inline `on*`
    handlers and `javascript:` URLs.
- Channel limits: title ≤ 200 chars; body limits in-app/email/whatsapp 2000,
  SMS 1000, push 500; `htmlBody` email-only ≤ 50,000; deep link must start with
  `/` or `http(s)://`.
- `deepLink` supports variables (e.g. `/admin/bookings/{{bookingId}}`) and falls
  back to the catalogue deep-link builder.
- System categories (`security`, `approval`, `platform`, `support`) are marked
  locked for tenants; tenants can preview/test them but cannot override.

### Runtime integration
- `NotificationsService.fromEvent()` now renders the in-app event template for
  the tenant before fan-out (`templateService.renderForEvent`), with a safe
  fallback to the catalogue title/body if rendering fails.
- Rendered deep links are included in notification `data.deepLink`.
- Direct notifiers (tests/support/approvals/manual sends) continue to pass
  their explicit title/body in this phase; channel-template fan-out is N3.

### APIs
**SuperAdmin** (`/superadmin/notification-templates`, SuperAdminGuard):
- `GET /catalog` — event keys, categories, variables, sample data, locked flags.
- `GET /` — latest platform template per key/channel/locale with filters.
- `GET /:id`, `GET /:id/versions`.
- `POST /` — create (published default or draft).
- `PATCH /:id` — edit; published edits create a new version immediately,
  drafts update/publish in place.
- `POST /:id/publish`, `POST /:id/restore-default`.
- `POST /:id/preview`, `POST /:id/test-send`.

**Tenant admin** (`/settings/notification-templates`, `settings.manage`):
- `GET /` — effective list per key/channel with platform, override and
  effective fields, lock and customisable status.
- `PUT /:key` — save override (published by default; `status: 'draft'`
  supported); locked keys return `403`.
- `POST /:key/publish` — publish the latest tenant draft.
- `POST /:key/preview`, `POST /:key/test-send`.
- `GET /:key/versions`.
- `DELETE /:key?channel=&locale=` — archive overrides and revert to platform
  default.

### UI
- SuperAdmin page: `/superadmin/notification-templates` — catalogue filters,
  template list with status/version badges, editor with variable chips,
  preview panel, test send, save/draft, publish draft, version history and
  restore platform default.
- Tenant admin page: `/admin/notification-templates` — effective templates list
  with Platform default / Customised / Draft / System badges, locked-template
  read-only notice, preview/test send, create/update override, save draft,
  publish draft, reset to default and version history.
- Navigation: SuperAdmin “Notification Templates”; Admin Settings →
  “Notification templates”.

### Audit logging
Every template action writes an `AuditLogService` row with entity
`notificationTemplate`: `created`, `updated`, `draft_created`, `published`,
`override_saved`, `reset`, `restored_default`, `test_sent`.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **80 suites / 347 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-notification-templates` | **1/1** |
| `ui-notification-templates` | **2/2** |
| OpenAPI | regenerated, **646 paths** (+14) |
| Full desktop Playwright | **162 executed — 161 passed, 1 known API-key rotation flake (passed on retry)** |

New tests:
- `notification-template.service.spec.ts` — rendering/escaping/missing vars,
  variable syntax/prototype rejection, locked categories, channel limits and
  HTML/deep-link validation, tenant → platform → built-in precedence, tenant
  isolation, email HTML + deep link rendering.
- `notifications-n1.spec.ts` updated — event subscriber uses rendered template
  when available and falls back to catalogue defaults.
- `api-notification-templates.spec.ts` — SuperAdmin list/catalog/preview/edit,
  platform edit affecting demo + second tenant, tenant override isolation,
  preview/test-send, versions, draft + publish, reset, locked 403, audit log
  evidence, restore default, platform preview.
- `ui-notification-templates.spec.ts` — tenant admin preview/override/reset;
  SuperAdmin page preview/restore controls.

## Not in this phase (next phases)

- N3 — multi-channel fan-out from templates, full preferences matrix, Web Push
  for all events, DLT/WhatsApp templates.
- N4 — `notification:*` targeted WebSocket events and upgraded notification
  centre UI.
- N5 — complete domain coverage and scheduled notifications.
- N6 — delivery analytics/admin ops console, hardening and release.
