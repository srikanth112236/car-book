# Phase 9 — Customer portal and privacy

Date: 20 Nov 2026

## Implemented

### Live tracking

- New `GET /portal/bookings/:bookingId/tracking`
- Booking ownership is re-checked before any data is returned
- Returns booking status, scheduled time, payment summary and deposit status
- Returns assigned vehicle and driver contact summary
- Returns the latest telematics position with latitude, longitude, speed, ignition and timestamp
- Returns `live` only for dispatched or in-progress statuses
- Customer booking detail now polls tracking every 60 seconds and links to the latest map position
- When no telematics position exists, the portal says so instead of showing a fake location

### Customer support tickets

- New customer portal endpoints:
  - `GET /portal/support/tickets`
  - `POST /portal/support/tickets`
  - `GET /portal/support/tickets/:id`
  - `POST /portal/support/tickets/:id/messages`
- Tickets are scoped to the authenticated customer and company
- Creates SLA timers based on priority
- Customer messages use the `CUSTOMER` sender role
- Tickets appear in the existing support engineer queue with source `customer_portal`
- New customer Support & Help page supports ticket creation, list, detail and reply

### Privacy and DSAR

- Existing portal privacy export and request endpoints exposed in a dedicated **Privacy & My Data** page
- Customer can download a JSON export
- Customer can submit erasure or rectification requests
- Customer can see request status history
- Export now includes:
  - Profile and saved preferences
  - Saved payment-method labels
  - Bookings and deposit status
  - Invoices and rewards
  - Customer support tickets
  - Previous privacy requests
- Retains the explicit note that tax/legal records may be retained after an erasure request

### Saved payment methods

- New endpoints:
  - `GET /portal/payment-methods`
  - `POST /portal/payment-methods`
  - `DELETE /portal/payment-methods/:id`
- Supports UPI, card and bank labels
- Full card numbers and CVV are never accepted or stored; only label and last 4 digits
- Added **Saved Methods** page and navigation
- Saved methods are selectable in the trip balance flow

### Reschedule and cancel

- New endpoints:
  - `POST /portal/bookings/:bookingId/reschedule`
  - `POST /portal/bookings/:bookingId/cancel`
- Reschedule requires a future date and is limited to Draft/Pending/Confirmed/Driver Assigned bookings
- Cancel is blocked once a ride is started, completed, refunded or already cancelled
- Both actions write audit-log entries with before/after state
- Booking detail now offers reschedule and cancel actions when allowed

### Payment reference submission

- New `POST /portal/bookings/:bookingId/payment`
- Customer selects UPI, saved card, bank or cash-to-driver and submits a reference
- Creates a pending payment order on the booking
- Does **not** mark the invoice paid; finance verification is still required
- Replaced the previous simulated “Payment Successful” flow with an honest submitted-for-verification state

### Existing portal capabilities confirmed

- Contract view, e-sign and archive verification
- Tax invoices and printable PDF receipts
- Deposit amount and deposit status in trip detail
- CaaS plan, subscribe, e-sign, swap and return flows
- Handover/KYC upload and inspection dispute flows

## Honest boundaries

These remain external and are not claimed as fixed:

- Payment gateway capture, refunds, mandates and saved-card tokenisation
- Live telematics feed provisioning for every tenant vehicle
- Government/third-party e-sign integration and legal validity sign-off
- DPDP/legal review of retention and erasure policy
- Email/SMS/WhatsApp delivery of privacy and support notifications
- Human UAT with real customer accounts and production data

## Files

- `src/portal/portal.service.ts`
- `src/portal/portal.controller.ts`
- `src/portal/portal.module.ts`
- `src/crm/schemas/customer.schema.ts`
- `src/superadmin/schemas/support-ticket.schema.ts`
- `car-rental-frontend/src/features/customer-portal/api/portal.api.ts`
- `car-rental-frontend/src/features/customer-portal/pages/PortalSupportPrivacyPages.tsx`
- `car-rental-frontend/src/features/customer-portal/pages/PortalBookingDetailPage.tsx`
- `car-rental-frontend/src/features/customer-portal/pages/PortalMoneyPages.tsx`
- `car-rental-frontend/src/features/customer-portal/types.ts`
- `car-rental-frontend/src/app/router.tsx`
- `car-rental-frontend/src/app/layouts/CustomerLayout.tsx`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **473 paths**, **17 critical routes verified**.

## Phase 9 exit

Code-side complete. A customer can track an active trip, raise and reply to support tickets, export or request privacy actions, save payment labels, reschedule or cancel eligible bookings, and view contracts, invoices and deposit status without staff intervention. Payment capture and telematics provisioning remain external.

## Note

Phase 8 was inspected but not modified when this report was written. Its later code-side baseline is `PHASE-8-DRIVER-SAFETY-2026-11-20.md`.
