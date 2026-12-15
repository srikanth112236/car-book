# Notification module — Phase N4 (WebSocket realtime layer & notification centre UI)

Date: 15 Dec 2026

Implements Phase N4: granular targeted Socket.IO notification events for the
delivery and read lifecycle, an upgraded notification centre feed with
server-side search/category filtering and live updates, and realtime read-state
synchronisation for staff and customer portal clients.

## What changed

### Backend realtime events
- `NotificationsService.deliver()` now emits two targeted in-app events to the
  correct principal room (never company-wide for targeted rows):
  - legacy `notification` event retained for older clients;
  - new granular `notification:new` event with `id`, `event`, `title`, `body`,
    `data`, `createdAt`, `status`, `channel: 'in-app'`, `category`,
    `templateKey` and `unreadCount` (counted for that principal's feed).
- Read lifecycle events:
  - `markRead()` emits `notification:read` (`id`, `status`, `readAt`,
    `unreadCount`) to the acting user room;
  - `markAllRead()` emits `notification:read_all` (`success`, `unreadCount: 0`);
  - `clearRead()` emits `notification:cleared` (`success`, `cleared`,
    `unreadCount`).
  - All mark/clear operations are scoped to `channel: 'in-app'` so external
    channel delivery rows are not marked read by the notification centre.
- Customer portal read actions (`POST /portal/notifications/:id/read` and
  `/portal/notifications/read-all`) emit the same `notification:read` /
  `notification:read_all` events to the customer room through the exported
  `RealtimeGateway` (PortalModule imports NotificationsModule; gateway injection
  is optional for unit isolation).
- Realtime emission is wrapped in defensive try/catch so socket failures never
  break persistence or HTTP responses.

### Notification centre feed API
- `GET /notifications` remains the in-app notification centre feed and now
  filters `channel: 'in-app'` by default; `channel=all` (or a specific channel)
  exposes delivery rows for operational inspection.
- Added server-side filters:
  - `category=<catalogue category>` — maps to the catalogue's event keys;
  - `search=<text>` — safe escaped case-insensitive match on title/body
    (max 100 chars);
  - existing `status`, `event`, `branchId`, pagination and branch fencing kept.
- Fixed `unreadCount` to count the base filter independently of the active
  `status` tab (previously `status=read` forced `unreadCount` to 0).
- Visibility and branch fencing rules are shared through a single base-filter
  builder used by list, mark-read unread counts and clear-read events.

### Frontend notification centre UI
- `NotificationsPage` upgraded (`/admin/notifications`, `/driver/notifications`):
  - live Socket.IO connection badge (`Live` / `Reconnecting...`);
  - real-time refresh on `notification:new`, `notification:read`,
    `notification:read_all`, `notification:cleared`;
  - server-backed search input and category filter with reset; all/unread/read
    tabs; unread badge and total count; updating indicator;
  - honest empty/error states (removed fabricated driver demo notifications);
  - category and event badges, unread indicator, relative timestamps, safe
    deep-link navigation (`data.deepLink`) with ID-based fallback;
  - mark-read per row, mark-all-read and clear-read actions.
- `NotificationsPopover`:
  - listens to `notification:new` for toast + refresh, legacy `notification`
    for refresh-only (deduped so dual emission never double-toasts), and
    `notification:read` / `read_all` / `cleared` for read-state sync;
  - shows live status, category chip, and navigates by deep link first.
- Customer portal hook (`useCustomerRealtimeNotifications`) listens to the
  granular events (`notification:new`, `notification:read`,
  `notification:read_all`, `notification:cleared`, plus legacy
  `notification`) so customer popovers update across tabs/devices.
- `notificationsApi.list` and `useNotifications` accept optional
  `{ category, search, channel }` filters with query-key inclusion; 30s polling
  remains as a reconnect/socket fallback.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **82 suites / 361 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-notification-n4` | **1/1** |
| `ui-notification-centre` | **1/1** |
| Existing notification API regressions (`api-notification-n1` / `templates` / `n3`) | **5/5** |
| OpenAPI | regenerated, **648 paths** (no new HTTP routes; schema unchanged) |
| Full desktop Playwright | **168 executed — 167 passed, 1 known API-key rotation flake (passed on retry)** |

New tests:
- `notifications-n4.spec.ts` — targeted `notification:new` with unread counts for
  user/customer/company rooms, legacy dual emission, read/read-all/cleared
  events, in-app channel scoping and category/search filters, status-tab unread
  count independence.
- `api-notification-n4.spec.ts` — notification centre feed search/category
  filters, in-app default channel, mark-read state and unread count parity
  between read and all tabs.
- `ui-notification-centre.spec.ts` — live connection status, real-time arrival
  of a newly sent notification without reload, search and category filtering,
  mark-read interaction reflecting in the row state.

## Not in this phase (next phases)

- N5 — complete domain coverage and scheduled notifications.
- N6 — delivery analytics/admin ops console, hardening and release.
