# Meta Graph lead retrieval, OAuth and page/form mapping

Date: 15 Dec 2026

Closes the Meta lead-ads follow-up: the existing signed webhook receiver and
lead-event store now have server-side Facebook OAuth, encrypted per-Page lead
tokens, verified Page/Form mapping, lead retrieval, retry/backfill and an admin
console.

## OAuth and connection flow

- `GET /api/v1/meta/oauth/start` returns `{ configured, missing, authorizeUrl,
  redirectUri }`. If `META_APP_ID` / `META_APP_SECRET` are absent it reports
  the missing variables instead of returning a broken URL.
- OAuth state is HMAC-SHA256 signed (`META_OAUTH_STATE_SECRET` or
  `FIELD_ENCRYPTION_KEY`) with company, user, nonce and 10-minute expiry;
  tampered or expired state is rejected.
- Callback (`GET /meta/oauth/callback`, public browser redirect) exchanges the
  code for a short-lived token, upgrades it via `fb_exchange_token`, reads
  `/me` and `/me/accounts`, encrypts every Page access token (AES-256-GCM),
  stores a 15-minute single-tenant session in `metaoauthsessions` (TTL index)
  and redirects to `/admin/meta?metaSession=...`.
- The SPA reads the session through
  `GET /meta/oauth/session/:sessionId` (company + user checked). Page tokens
  are never returned.
- Scopes: `pages_show_list`, `pages_read_engagement`,
  `pages_manage_metadata`, `leads_retrieval`, `business_management`.

## Page/form mapping and connections

Controller: `/api/v1/meta` (`settings.manage`).

- `POST /meta/connections` maps a Page and optional Form (page-wide fallback
  when Form is omitted). With a session/token it verifies the Page and Form on
  Graph, encrypts the Page token, and best-effort subscribes the Page to the
  `leadgen` webhook field (`/{pageId}/subscribed_apps`).
- Manual Page/Form mapping remains supported for webhook-only setups and is
  flagged `tokenStatus: missing`; lead fetches then fall back to
  `META_ACCESS_TOKEN`.
- Field mapping (`fieldMap`) maps Meta field names to CRM targets
  (`name`, `phone`, `email`, `city`, `notes`, `campaign`, `source`) and is
  sanitized server-side. Defaults remain `full_name`, `phone_number`, `email`,
  `city_name`, plus campaign metadata.
- `PATCH /meta/connections/:id`, `DELETE /meta/connections/:id` (disable),
  `POST /meta/connections/:id/forms/refresh` (list Page forms), and
  `POST /meta/connections/:id/sync` (pull current leads).
- Responses mask tokens (`tokenConfigured`, `tokenStatus` only). Audit actions:
  `meta.oauth_started`, `meta.oauth_completed`, `meta.connection_saved`,
  `meta.connection_disabled`, `meta.connection_synced`.

## Lead retrieval, mapping and retry

- Webhook `page.leadgen` events still resolve tenant ownership only via trusted
  Page/Form IDs; payload company/branch fields are ignored.
- Lead retrieval uses the connection's decrypted Page token first, falling back
  to `META_ACCESS_TOKEN`; missing tokens record `pending_token` events.
- Manual sync pulls `/{formId}/leads?fields=id,created_time,field_data` for the
  mapped form (or up to 25 Page forms) and imports through the same mapping
  path. Duplicate leadgen IDs are idempotent.
- Field-mapped leads write the CRM lead (source `meta`, city as pickup, campaign
  tags and notes) and emit the normal `lead.created` domain event.
- `GET /meta/lead-events` lists events with status summary; `POST
  /meta/lead-events/:id/retry` reprocesses one. A new `meta-lead-retry` daily
  maintenance job (every 15 minutes) retries failed/pending/unmapped events from
  the last 7 days after mapping or token fixes.

## UI

`/admin/meta` (Settings → Meta lead ads):

- OAuth readiness, callback URL and **Connect with Facebook** button.
- Post-OAuth Page/Form selector session panel.
- Connected Pages/forms list with token status, lead counts, sync-now,
  load-forms, form selection and disable.
- Field mapping editor, manual Page/Form mapping form, and lead-event table
  with statuses/errors and per-event retry.

## Verification

| Check | Result |
|---|---|
| Meta unit (`meta-webhook.spec.ts`) | 12/12 |
| Backend full unit | **88 suites / 411 tests** |
| `api-meta-leads` | OAuth readiness, manual map, sanitized field map, sync gate, webhook queued event, retry, masking, disable |
| `ui-meta` | Meta lead ads console renders |
| Frontend unit / typecheck / build / lint | 14 files / 50 tests, green (lint warnings only) |
| OpenAPI | regenerated, **692 paths** |
| Full desktop Playwright | **186 executed — 185 passed, 1 known `api-api-key-rotation` flake (passed on retry)** before Meta additions; focused `api-meta-leads` + `ui-meta` **2/2** after |

## Caveats

- Live OAuth/Graph calls require owner-supplied Meta app credentials
  (`META_APP_ID`, `META_APP_SECRET`, callback URL) and an approved Meta app
  with `leads_retrieval`; CI exercises the credential-gated paths and manual
  mapping without live Graph credentials.
- Token refresh is not automatic; if Graph returns an auth error the connection
  is flagged `needs_reauth` and the admin reconnects with OAuth.
- Page-level webhook subscription is best-effort; if Meta rejects it, subscribe
  the app in Meta App Dashboard or use manual sync.
