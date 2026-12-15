# Notification module — Phase N6 (operations, analytics, hardening & release)

Date: 15 Dec 2026

Final notification-module phase: delivery analytics and operations consoles for
tenants and SuperAdmin, safe failure triage/retry, retention pruning and
hardening, plus release closure for the full N1–N6 notification roadmap.

## What changed

### Delivery analytics and operations APIs
New tenant endpoints (`notifications.manage` required, company-scoped):

- `GET /notifications/ops/analytics?days=14`
  - returns `windowDays` (clamped 1–90), `from`/`to`/`generatedAt`, totals
    (`total`, `sent`, `failed`, `pending`, `read`, `deliveryRate`), status
    breakdown, channel performance (`total`, `sent`, `failed`, `pending`,
    `attempts`, `successRate`), category breakdown, top 10 events, daily
    trend (every calendar day in the window filled, including zero days) and
    the 5 most recent failures.
- `GET /notifications/ops/deliveries`
  - paginated operations delivery log across all channels (max 100/page),
    filters: `status`, `channel`, `event`, `search` (escaped regex over
    title/body/recipient/event/lastError), `from`, `to`.
  - Always pinned to the caller's `companyId` even if a `companyId` query
    parameter is supplied.
- `POST /notifications/ops/prune` (throttled 2/min)
  - deletes old `sent`/`failed`/`read` rows using
    `NOTIFICATION_RETENTION_DAYS` (default 90, clamped 1–365) or explicit
    `days`, never deletes `pending` rows, returns `deleted`, `retentionDays`,
    `cutoff`, and writes audit action `notification.retention_pruned`.
- `POST /notifications/:id/retry` hardening:
  - rejects invalid ObjectId with `404` (via controller) instead of a potential
    CastError 500;
  - rejects `sent`/`read` rows with `400`;
  - resets only failed/pending rows to pending/attempts 0, clears lastError,
    enqueues delivery, and writes audit action `notification.retried` with
    before/after status/attempts/error.

New SuperAdmin endpoints (`SuperAdminGuard`, platform-wide):

- `GET /superadmin/notifications/analytics?days=14` — same analytics shape
  across all tenants plus `topCompanies` (top 10 by volume with sent/failed).
- `GET /superadmin/notifications/deliveries` — cross-tenant delivery log with
  optional `companyId` filter plus the same status/channel/search/date filters.
- `POST /superadmin/notifications/prune` — retention cleanup across tenants.
- `POST /superadmin/notifications/:id/retry` — resolves the row's tenant and
  delegates to the same hardened retry path.

### Retention and scheduled hardening
- New daily maintenance job `notification-retention` (`MAINTENANCE_JOBS`,
  `SchedulerService.runJob` + locked handler, and `QueueService` delegation)
  calls `NotificationsService.pruneOldNotifications()`.
- `AppNotification` collection gains operations indexes:
  - `(companyId, channel, status, createdAt desc)` — `notification_ops_channel_status`
  - `(companyId, event, createdAt desc)` — `notification_ops_event`
  - `(createdAt desc)` — `notification_ops_created`
- Existing unique idempotency partial index and 7-day read-notification TTL
  (readAt sparse) remain.

### Operations consoles (frontend)
- Shared `NotificationOpsConsole` component:
  - window selector (7/14/30/90 days), refresh and prune controls;
  - KPI cards (total, delivered, failed, pending, delivery rate);
  - daily volume chart (delivered vs failed bars), channel performance table,
    top events, category breakdown (tenant) or top tenants (platform);
  - recent failures list with one-click Retry;
  - delivery log with status/channel/search filters, pagination and per-row
    Retry for failed/pending rows;
  - privacy/scope: tenant console only reads `notifications.manage` tenant
    endpoints; platform console only renders SuperAdmin endpoints.
- New pages/routes:
  - Tenant admin `/admin/notification-ops` guarded by
    `ROUTE_PERMISSIONS.notificationOps` (`notifications.manage`), nav under
    Settings → Notification operations.
  - SuperAdmin `/superadmin/notification-ops`, nav “Notification Operations”.
- API client `features/notifications/api/ops.api.ts` with tenant/platform
  variants.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **84 suites / 372 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-notification-n6` | **3/3** |
| `ui-notification-ops` | **1/1** |
| OpenAPI | regenerated, **655 paths** (+7) |
| Full desktop Playwright | **175 executed — 174 passed, 1 known API-key rotation flake (passed on retry)** |

New tests:
- `notifications-n6.spec.ts` — tenant-scoped ops delivery filters/search
  escaping/pagination; tenant analytics totals/channel rates/filled trend and
  day clamping; platform analytics top companies; retry validation/state
  reset/audit/enqueue and delivered rejection; prune non-pending filter,
  clamping and audit.
- `api-notification-n6.spec.ts` — tenant analytics/delivery-log scope,
  permission denial for customer; SuperAdmin platform analytics/deliveries and
  tenant denial; retry invalid id 404, delivered row 400, audit-ready prune
  response.
- `ui-notification-ops.spec.ts` — tenant console renders analytics cards,
  channel table, trend chart and filtered delivery log for a real notification.

## Release summary (N1–N6)
- N1 event catalogue + pipeline fixes (`v1.4.0-rc.1`)
- N2 versioned template engine + admin UI (`v1.5.0-rc.1`)
- N3 audience routing, preferences & multi-channel delivery (`v1.6.0-rc.1`)
- N4 realtime WebSocket events & notification centre UI (`v1.7.0-rc.1`)
- N5 complete domain/scheduled coverage (`v1.8.0-rc.1`)
- N6 operations/analytics/hardening/release (`v1.9.0-rc.1`)

Rollback note: schema changes are additive (new template/channel fields,
optional indexes, enum values unchanged); reverting to the previous tag
requires no destructive migration. External channel delivery remains gated by
configured provider credentials; Web Push by VAPID keys.
