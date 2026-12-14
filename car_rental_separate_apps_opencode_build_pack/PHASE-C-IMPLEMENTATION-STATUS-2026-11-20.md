# Phase C implementation status — 20 Nov 2026

Scope: customer self-service, manifest/handover operations, no-show automation, tenant audit/API/webhooks, maintenance approvals and stock.

## Completed in this pass

| # | Item | Change | Files |
|---|---|---|---|
| C1 | Public availability | Public, throttled endpoint returns branches, available vehicles, packages and safe company/branch data. | `portal/public-booking.controller.ts`, `public-booking.service.ts` |
| C2 | Guest booking | Guest booking creates/finds a customer, creates a `Pending` booking, holds the asset, creates a Razorpay order and returns a signed 30-minute guest token. | `public-booking.service.ts`, `bookings.service.ts`, `booking.dto.ts` |
| C3 | Guest payment verification | Payment verification uses the existing Finance ledger, then transitions the booking to `Confirmed`. Token is HMAC-signed and bound to booking + company + expiry. | `public-booking.service.ts` |
| C4 | Public booking page | Added `/book` page: class/date/hours → availability → vehicle/package → customer → Razorpay checkout → confirmed state. | `features/public/pages/PublicBookingPage.tsx`, `app/router.tsx` |
| C5 | Manifest edit/history | Added `PATCH /bookings/:id/manifest`, stores last 50 manifest versions, blocks edits after closure and audits each change. | `bookings.service.ts`, `bookings.controller.ts`, `booking.schema.ts` |
| C6 | No-show automation | Scheduler marks overdue `Confirmed`/`Driver Assigned` bookings as `No Show` after the configurable grace window and releases assets. | `bookings.service.ts`, `scheduler.service.ts` |
| C7 | Tenant audit API | Added paginated/filterable `GET /settings/audit-logs` scoped by company and branch. | `audit-log.service.ts`, `settings.controller.ts` |
| C8 | Tenant API keys | Added create/list/revoke for hashed tenant API keys; raw key is returned once. | `tenant-api-key.schema.ts`, `integrations.service.ts`, `settings.controller.ts` |
| C9 | Tenant webhooks | Added create/list/delete/test webhooks with HMAC signing, 5s timeout, event filtering and delivery status. | `tenant-webhook.schema.ts`, `integrations.service.ts`, `settings.controller.ts` |
| C10 | Maintenance approvals | Work orders above ₹10,000 or explicitly flagged become `pending`; approve/reject endpoints gate completion. | `maintenance-order.schema.ts`, `fleet.service.ts`, `fleet.controller.ts` |
| C11 | Parts stock | Completing a work order validates and decrements part stock; insufficient stock blocks completion. | `fleet.service.ts` |

## Verification

- Backend build: green.
- Backend tests: **20 suites, 90 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files, 11 tests passed**.
- New tests: public guest token round-trip, tamper rejection, expiry rejection.

## Still open for a full Phase C close

1. Waitlist and automatic slot offer on cancellation.
2. Multi-leg/relay and live customer tracking link.
3. Deposit/pre-auth and deposit invoice line in the public flow.
4. Legal e-sign/PDF contract archive and receipt PDF.
5. Public availability must check actual slot conflicts, not only vehicle status.
6. Guest booking expiry cleanup for unpaid holds.
7. API-key authentication guard for external tenant APIs (keys are issued; the external API surface is not wired yet).
8. Webhook retry queue/backoff and delivery history (currently best-effort with last status).
9. Data import/onboarding wizard and tenant audit UI.
10. Incident SLA/tow dispatch.

## Notes

- Guest bookings are held `Pending` until payment and then transitioned to `Confirmed`; an unpaid hold currently needs a cleanup job.
- The public booking page uses `VITE_LEAD_COMPANY_ID` (or `VITE_PUBLIC_COMPANY_ID`) to identify the tenant.
- The repository still has 300+ unrelated modified/untracked files; changes were not committed.
