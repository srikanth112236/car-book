# Notification module — Phase N5 (complete domain coverage & scheduled notifications)

Date: 15 Dec 2026

Implements Phase N5: closed remaining domain notification gaps by moving CaaS
subscription lifecycle notifications onto the event catalogue and adding
scheduled notification jobs for bookings, overdue invoices, CaaS renewals,
enterprise contract renewals, preventive maintenance, incident SLA breaches and
expiring reward points.

## What changed

### Event catalogue coverage (N5)
Added seven event definitions (single catalogue remains source of truth for
whitelist, templates, audiences, default channels and `DOMAIN_EVENTS`):

- `booking.reminder` — company/customer/driver, high priority, in-app/push/
  SMS/email, booking deep link.
- `invoice.overdue` — company/customer, high priority, in-app/email/SMS,
  invoice deep link.
- `subscription.renewal_due` — company/customer, high priority, in-app/email/
  SMS, subscriptions deep link.
- `contract.renewal_due` — company, high priority, in-app/email, billing deep
  link.
- `maintenance.due` — admins, high priority, in-app/push/email, fleet ops deep
  link.
- `incident.sla_breached` — admins, critical priority, in-app/push/SMS/email,
  fleet ops deep link.
- `reward.expiring` — customer, in-app/email, rewards deep link.

Sample payloads in the template engine were extended for these keys
(`currentPeriodEnd`, `daysLeft`, `monthlyFee`, `contractNumber`, `tenantName`,
`daysBefore`, `workOrderId`, `incidentId`, `ticketNumber`, `balance`,
`overdueDays`, `expiresAt`, …) so variable hints/previews work out of the box.
Platform default templates for all catalogue key/channel combinations are
seeded idempotently on startup (existing templates untouched).

### CaaS subscription lifecycle moved to event-driven delivery
- `subscription.created`, `assigned`, `handover_completed`,
  `return_requested` and `return_processed` now have `notifyOnPublish: true`
  and are delivered by the shared `EventsService → NotificationsService`
  subscriber instead of direct `notify()` calls.
- `SubscriptionsService.emitCaas()` now supplies a meaningful `summary`
  (plan/vehicle/QR pass/return pass/handover odometer/damage/net refund/swap
  action) for every lifecycle event and publishes once; direct duplicate
  notification calls were removed.
- Benefit: template overrides, audience routing, preferences, quiet hours and
  multi-channel fan-out now apply consistently to CaaS events. Missing
  `swap_requested`, `swap_processed` and `payment_approved` events now also
  route via the same summary path (already published via `emitCaas`).
- N1's direct-only catalogue test was updated: subscription lifecycle events
  are no longer direct-only; ignored/direct-only tests still cover
  `support.*`, `approval.*`, `manual`, broadcast/marketing.

### Scheduled notification jobs
New `TasksService` jobs (also callable via `POST /tasks/run/:name`):

- `booking-reminders` — bookings scheduled within
  `BOOKING_REMINDER_HOURS` (default 24h), excluding Draft/Cancelled/Completed/
  No Show/Closed; publishes `booking.reminder` with deterministic event id
  `booking-reminder:<bookingId>:<scheduledAt ISO>`. Payload carries booking
  number, customer/driver/vehicle/branch ids, pickup/drop, scheduledAt and
  summary; routes to company feed, customer (in-app/email/SMS/WhatsApp where
  configured), and driver.
- `invoice-overdue` — Issued/Partially Paid invoices with `balance > 0` and
  `issuedAt` past `INVOICE_OVERDUE_DAYS` (default 7); daily idempotent key
  `invoice-overdue:<invoiceId>:<day>`.
- `subscription-renewals` — Active CaaS subscriptions whose
  `currentPeriodEnd` is within `SUBSCRIPTION_RENEWAL_REMINDER_DAYS` (default 7)
  days; deterministic key per subscription + period-end date.
- `rewards-expiring` — positive reward transactions expiring within
  `REWARD_EXPIRY_REMINDER_DAYS` (default 7), grouped per customer; daily
  idempotent key.

Global wrappers (`runGlobalBookingReminders`, `runGlobalInvoicesOverdue`,
`runGlobalSubscriptionRenewals`, `runGlobalRewardsExpiring`) scan all tenant
companyIds via `tenants.distinct('companyId')` for the in-process/BullMQ
scheduler.

Scheduler wiring:
- `MAINTENANCE_JOBS` adds `booking-reminders` (15 min), `invoice-overdue`
  (6h), `subscription-renewals` (6h), `rewards-expiring` (24h).
- `SchedulerService.runJob()` implements all four inside named locks with
  logging; `QueueService` delegates the same four job names to
  `SchedulerService` so BullMQ and in-process paths stay identical.
- `SchedulerService.scanIncidentSla()` now captures breached incidents before
  updating them and publishes `incident.sla_breached` per incident with a
  deterministic id (`incident-sla:<id>`), including ticket/company/vehicle/
  driver/booking/branch details. `SchedulerService` injects `EventsService`
  optionally (global EventsModule).
- `FleetOpsService.generateDueWorkOrders()` publishes `maintenance.due` for
  each auto-generated preventive work order (vehicle registration, plan name,
  work order/plan/vehicle ids, branch, scheduled time) with event id
  `maintenance-due:<workOrderId>`.
- `SuperadminService.runContractRenewalReminders()` publishes
  `contract.renewal_due` for each reminder recorded, keyed
  `contract-renewal:<contractId>:<day>`, carrying contract number, tenant name,
  end date and days remaining; return payload adds `notifications` count.

Existing scheduled coverage retained: document expiry (`document.expiring`),
follow-ups due (`followup.due`), review requests (`review.requested`), approval
overdue/escalated reminders and daily digest (`approval.*`), trial/subscription
expiry (`billing.trial_expiring_soon`).

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **83 suites / 367 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-notification-n5` | **3/3** |
| Existing notification API regressions (`n1`, `templates`, `n3`, `n4`) | **6/6** |
| OpenAPI | regenerated, **648 paths** (no new HTTP routes; schema unchanged) |
| Full desktop Playwright | **171 executed — 170 passed, 1 known API-key rotation flake (passed on retry)** |

New tests:
- `notifications-n5.spec.ts` — N5 catalogue entries and uniqueness; booking
  reminder horizon/filter/payload/deterministic id; overdue invoice daily key;
  subscription renewal payload/due window; reward point grouping per customer;
  global tenant scan wrapper.
- `api-notification-n5.spec.ts` — catalogue + seeded template channels for new
  events; `POST /tasks/run/booking-reminders` notifies staff and customer
  portal with deep link/template metadata; enterprise contract reminder run
  publishes `contract.renewal_due` to tenant staff (contract cleaned up).
- Updated `notification-events.spec.ts` / `notifications-n1.spec.ts` for
  subscription lifecycle events moving from direct-only to event-driven.

## Notes
- Existing direct flows for support/partner/broadcast/marketing/approvals remain
  direct-only (`notifyOnPublish: false`) because they have custom recipient
  selection; they still use the shared preference engine and templates where
  applicable.
- Demo DB active platform template count grows from 122 to 143 after the N5
  catalogue additions (21 new key/channel templates, idempotent seed on
  startup).

## Not in this phase (next phase)

- N6 — delivery analytics/admin ops console, hardening and release.
