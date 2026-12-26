# Support SLA & Ticketing (P2.4)

Date: 23 Dec 2026
Status: **IMPLEMENTED + VERIFIED (local/SLA engine, audited lifecycle, scanned private attachments; real-device push and external storage scanning provider remain environment work).**

## Model

Local Rides support tickets live in a new tenant-scoped collection `ride_support_tickets`:

- Requester ownership: `requesterType` (`customer | rider`) + `requesterId`, plus optional `customerId`/`riderId`; optional `rideId` must reference a ride owned by that requester in the same tenant.
- Classification/queue: `category` (`ride|payment|refund|safety|driver|customer|parcel|account|other`), `priority` (`low|medium|high|urgent`), `status` (`open|in_progress|waiting_on_customer|escalated|resolved|closed`), `assignee`, `assignedAt`.
- SLA fields: `firstResponseDueAt`, `resolutionDueAt`, `slaDueAt` (next active target), `slaPaused`, `slaPausedAt`, `slaPausedTotalMs`, `firstRespondedAt`, `resolvedAt`, `closedAt`, first-response/resolution breach flags, `slaBreached`.
- Escalation/lifecycle: `escalationLevel` (0..3), `escalatedAt`, `escalatedBy`, `escalationReason`, `autoEscalatedAt`, `reopenedCount`, `version`.
- Capped append-only timeline: `events[]` (created, requester_message, staff_message, first_response, status_changed, assigned, priority_changed, escalated, sla_paused, sla_resumed, sla_breached, resolution, reopened, closed) and message thread `messages[]` with attachment metadata.
- 7 indexes in `rides-index-manifest.ts` + schema sync test: unique ticketId, requester listing, company/status/updated, company/category/status, company/assignee/status, company/ride, company/status/slaDue.

## SLA policy

- Priority multipliers on the configured base targets (`RIDE_SUPPORT_SLA_FIRST_RESPONSE_MIN` default 60, `RIDE_SUPPORT_SLA_RESOLUTION_MIN` default 1440):
  - `urgent`: 0.25x (15 min / 6 h)
  - `high`: 0.5x (30 min / 12 h)
  - `medium`: 1x (60 min / 24 h)
  - `low`: 2x (2 h / 48 h)
- `RIDE_SUPPORT_SLA_PAUSE_POLICY=waiting_on_customer` (default): placing a ticket in `waiting_on_customer` (e.g. staff reply with `requestCustomerInfo: true`) pauses the SLA timer. Any requester response resumes the timer and extends `firstResponseDueAt` (if not yet responded) and `resolutionDueAt`/`slaDueAt` by the paused duration; `slaPausedTotalMs` accumulates total paused time. Leaving `waiting_on_customer` via staff update/escalation/resolution also resumes and extends due dates.
- `RIDE_SUPPORT_SLA_PAUSE_POLICY=none` disables pausing (tickets can still be `waiting_on_customer`; SLA keeps running).
- First support response (staff reply or support-driven `in_progress`/`waiting_on_customer`/`escalated`/`resolved` transition) stamps `firstRespondedAt` and a `first_response` event/audit with breach evaluated against the due date.
- Resolution stamps `resolvedAt`, evaluates resolution breach against the effective due date, appends `resolution` event/audit. Closing a ticket is terminal (`closed` cannot transition); resolved tickets can be reopened (`open`/`in_progress`) with a fresh resolution due date and `reopenedCount++`.
- Locked transition matrix (`canTransitionSupportStatus`): invalid status transitions return `409 RIDE_SUPPORT_INVALID_TRANSITION`.
- Background SLA sweep (`RIDE_SUPPORT_SLA_TICK_INTERVAL_MS` default 60 s, only while flag on): marks newly breached first-response/resolution timers once, appends `sla_breached` event/audit, skips paused tickets, and when `RIDE_SUPPORT_AUTO_ESCALATE_ON_BREACH=true` auto-escalates once (level+1, status `escalated`, `autoEscalatedAt`, audited).
- Escalation endpoint increments `escalationLevel` up to 3 with required reason (3-1000 chars), resumes paused SLA if needed, sets `escalated` status, timeline event + audit; resolved/closed tickets reject escalation with `409 RIDE_SUPPORT_INVALID_TRANSITION` (`TICKET_ALREADY_RESOLVED`).

## Attachments (scanned + size-limited)

- Request bodies are JSON base64 (`attachments: [{ fileName, mimeType, dataBase64 }]`) — no raw bytes are stored in MongoDB.
- Allowed MIME: `application/pdf`, `image/jpeg`, `image/png`, `image/webp`; filename extension must match MIME; magic bytes verified via `assertMagicBytes`.
- Size/count limits: `RIDE_SUPPORT_ATTACHMENT_MAX_BYTES` (default 5 MiB, clamp 64 KiB..7 MiB), `RIDE_SUPPORT_ATTACHMENTS_PER_MESSAGE` (default 3, clamp 1..5), `RIDE_SUPPORT_MAX_TOTAL_ATTACHMENTS` per ticket (default 15, clamp 1..50). Errors: `RIDE_SUPPORT_ATTACHMENT_TOO_LARGE`, `_TYPE_UNSUPPORTED`, `_NAME_INVALID`, `_INVALID`, `_EMPTY`, `_LIMIT`.
- Malware scan (`MalwareScannerService.assertClean`) runs before storage; infected/rejected files fail closed with `400 RIDE_SUPPORT_ATTACHMENT_REJECTED` (EICAR/executables/active PDF content). Storage failures clean up already-written files and return `503 RIDE_SUPPORT_ATTACHMENT_STORAGE_FAILED`.
- Files are stored via `StorageProvider.savePrivate(..., category='support', ttl=RIDE_SUPPORT_ATTACHMENT_URL_TTL_SEC)`; responses return fresh signed expiring URLs (`url`, `urlExpiresAt`), never storage paths to untrusted clients.
- Attachment metadata and audit entries contain only attachmentId/fileName/MIME/size/SHA-256/scanStatus; no base64 or raw binary is audited.

## Ticket lifecycle & audit

- Create: initial requester message + `created` event + `rides.support.ticket_created` audit (plus `rides.support.attachment_added` when attachments exist).
- Requester reply: appends message/event, resumes paused SLA/reopens waiting/resolved tickets per policy, audited `rides.support.requester_message` + `rides.support.sla_resumed` when applicable.
- Staff reply: first response stamps `first_response`; `requestCustomerInfo: true` moves to waiting_on_customer + pauses SLA; otherwise moves open/escalated/waiting/resolved to in_progress; audited `rides.support.staff_message` + first_response/sla_paused/sla_resumed/resolution/reopened events.
- Admin update: assignment (`assignee`, `assignedAt`), priority change (recomputes SLA targets from now, clears resolution breach), status change (locked transitions, events/audits). `rides.support.assigned`, `_priority_changed`, `_status_changed`, `_first_response`, `_sla_paused`, `_sla_resumed`, `_resolution`, `_reopened`, `_closed`.
- Escalation: `rides.support.escalated` (+ `_sla_resumed` if paused); sweep auto-escalation: `rides.support.auto_escalated`.
- All mutations are tenant/requester scoped; cross-customer/cross-rider/cross-tenant reads/mutations return 404. Ticket IDs are randomly generated; clients never choose requester/tenant.

## API surface (14 routes; flag `RIDES_SUPPORT_SLA_ENABLED`)

Customer (`/api/v1/portal/rides/support/tickets`, customer bearer):
- `GET /portal/rides/support/tickets` (`RideSupportListQueryDto`, filters status/category/rideId/page/limit)
- `POST /portal/rides/support/tickets` (201, Idempotency-Key; `RideSupportCreateTicketRequestDto` -> `RideSupportTicketDto`)
- `GET /portal/rides/support/tickets/:id` (`RideSupportTicketDto`)
- `POST /portal/rides/support/tickets/:id/messages` (200, Idempotency-Key; `RideSupportMessageRequestDto` -> `RideSupportTicketDto`)

Captain (`/api/v1/rider/rides/support/tickets`, rider bearer):
- Same 4 endpoints (`GET`, `POST create`, `GET :id`, `POST :id/messages`).

Admin queue (`/api/v1/admin/rides/support`, staff bearer + `rides.support.manage`):
- `GET /admin/rides/support/tickets` (`RideSupportAdminQueueQueryDto`: status/category/priority/assignee incl. `unassigned`/requesterType/requesterId/rideId/breached/page/limit -> `RideSupportTicketSummaryDto[]`)
- `GET /admin/rides/support/metrics` (`RideSupportMetricsDto`: totals + byCategory + byTenant; tenant staff scoped to own company; platform superadmin can view all or filter `companyId`)
- `GET /admin/rides/support/tickets/:id` (`RideSupportTicketDto`)
- `PATCH /admin/rides/support/tickets/:id` (200, Idempotency-Key; `RideSupportUpdateTicketRequestDto` status/priority/assignee nullable -> `RideSupportTicketDto`)
- `POST /admin/rides/support/tickets/:id/messages` (200, Idempotency-Key; `RideSupportMessageRequestDto` incl. `requestCustomerInfo` -> `RideSupportTicketDto`)
- `POST /admin/rides/support/tickets/:id/escalate` (200, Idempotency-Key; `RideSupportEscalateRequestDto` -> `RideSupportTicketDto`)

Rides contract: **135 routes / 119 paths / 183 schemas**; main OpenAPI **1,115 paths**. New permission `rides.support.manage` registered in `ALL_PERMISSIONS` and granted to Admin + ops roles (Branch Manager/Fleet Manager/Dispatcher); route-permission matrix maps `/admin/rides/support*` to it.

## Clients

- **Captain app** (`src/app/support.tsx`): upgraded Support Center with Emergency SOS, Call Support, ticket creation (category/priority chips, subject/description, optional ride ID, photo attachment), ticket list with live SLA/status pills, ticket timeline/messages with signed attachment links, reply composer with photo attachment, SLA policy note and quick-help shortcuts. Pure helpers/tests in `src/lib/support-view.ts` + `.test.mjs`.
- **Customer app** (`src/app/support.tsx`, linked from Profile → Help & Support and Safety → Open Support Center): same support center UX with Call Support/Emergency 112, create ticket, photo attachments, ticket list, SLA status, timeline chat and reply. Uses `expo-image-picker` (installed compatible with Expo 58). Pure helpers/tests in `src/lib/support-view.ts` + `.test.mjs`.
- **Admin PWA** (`/admin/rides/support`, nav item "Rides support queue" guarded by `rides.support.manage`): SLA/status/priority/assignee/breached filters, metric cards, by-category and by-tenant breakdown tables, SLA-badged queue, ticket detail with SLA/escalation cards, assignment/status/priority update form, staff reply with waiting-on-customer pause toggle, escalation form, message thread with signed attachment links and timeline. API client + pure view helpers/tests in `src/features/rides-admin/`.

## Verification (23 Dec 2026)

- Backend: `tsc --noEmit`, `build`, lint 0 errors; full targeted suites (`src/rides`, `src/delivery/rewards`, `src/push`, `src/portal`) **184 suites / 1,013 tests passed** (new P2.4: rules 6 tests, service 6 tests, DTO validation, schema sync).
- OpenAPI: rides **135 routes / 119 paths / 183 schemas** regenerated; main contract **1,115 paths** verified; delivery contract lint OK (93 required / 134 paths / 202 schemas).
- Captain app: tsc/lint clean, **31 tests**, expo-doctor 20/20, Android export contains `Support Center`, `Raise a support ticket`, `Ticket timeline`, `/rider/rides/support/tickets`, `Attach photo`, `Send reply`, `SLA paused`.
- Customer app: tsc/lint clean, **25 tests**, expo-doctor 20/20, Android export contains `Help & Support`, `Raise a support ticket`, `Ticket timeline`, `/portal/rides/support/tickets`, `Attach photo`, `Send reply`, `Call Support`.
- Frontend/PWA: tsc clean, **70 files / 342 tests**, lint 0 errors, production build + service worker OK.
- Load smoke + dev servers: load smoke clean (**756 requests, 100% 200s, p95 205.88 ms, 0 errors**); backend 4100 health 200, `/api/v1/rider/rides/support/tickets` and `/api/v1/admin/rides/support/metrics` live returning 401 unauthenticated; frontend 5173, captain 8082, customer 8083 all HTTP 200.

## Manual E2E checklist

- Create ticket as customer/captain with category/priority/optional linked ride; verify SLA due dates by priority, timeline `created`, audit.
- Try creating with another customer's rideId -> 404; cross-customer/cross-tenant ticket GET/message -> 404.
- Attach PNG/PDF -> stored privately, signed URL opens; test > max size, unsupported MIME, bogus magic bytes, EICAR PDF -> 400 fail closed with no ticket/attachment row; storage failure -> 503 and cleanup.
- Admin queue filters, assignment (including unassigned), priority change (SLA recalculated), status transitions (invalid -> 409); staff reply stamps first_response.
- Staff reply with waiting-on-customer -> SLA paused; sweep does not breach paused ticket; customer reply -> SLA resumes with due dates shifted by paused duration and status open.
- Resolution sets resolution event; customer reply reopens; closed ticket rejects replies/transitions.
- Escalation increments level up to 3 with reason and resumes paused SLA; resolved/closed escalation -> 409.
- SLA sweep marks breaches once and (with auto-escalate env) escalates once; metrics by category/tenant reflect tickets, breaches, paused and averages.
- PWA `/admin/rides/support`: filters, badge states, assignment/reply/escalate and metric tables render live server data; permission denied without `rides.support.manage`; feature flag off -> 503 `RIDES_DISABLED`.

## Remaining open items

- Real-device push notifications for support replies/SLA alerts (inbox/timeline is live; push matrix extension can reuse existing notification preferences).
- External enterprise AV provider integration behind `MalwareScannerService.scanWithProvider` (local scanner already rejects EICAR/executables/active PDF content); Azure private blob storage is used in production.
- Live call-centre telephony/CRM integration (apps currently use tel: support helpline and in-app ticket chat).
