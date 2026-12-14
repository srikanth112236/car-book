# Phase 10 — Public booking and guest tracking

Date: 20 Nov 2026

## Implemented

### Availability → booking → payment → receipt → tracking

- Existing public availability and package selection flow retained
- Public booking creates a priced booking and a payment order
- Guest tracking token remains short-lived and signed
- Receipt endpoint added:
  - `GET /public/booking/:id/receipt`
  - Returns booking totals, paid, balance, deposit, invoice, payment rows and refund rows
- Tracking endpoint already returns booking state and latest telematics position
- Public tracking page now shows:
  - Booking and payment summary
  - Deposit status
  - Live vehicle position and map link
  - Receipt summary and print action
  - Payment retry when the booking is still pending
  - Guest support tickets
  - Refund requests and status

### Guest recovery without staff

- New `POST /public/booking/recover`
- Guest supplies booking number plus the phone or email used at booking
- A fresh signed tracking token is issued
- No staff interaction is required
- New `/book/recover` page
- Public booking page also exposes inline recovery

### Payment failure and retry

- New `POST /public/booking/payment/retry`
- Reuses the same booking and creates a fresh payment order
- Does not create a duplicate booking
- Returns a fresh guest token
- Public booking and tracking pages both support retry
- If the booking is already paid, the API returns the processed state instead of charging twice

### Guest support

- New:
  - `GET /public/booking/support?token=`
  - `POST /public/booking/support`
- Guest tickets are scoped to the booking’s customer and company
- Tickets appear in the support queue with source `guest_booking`
- Guest tracking page can create tickets and list their status
- SLA timers are set from priority

### Refund status and request

- New `POST /public/booking/refund`
- Finds the latest paid payment for the booking
- Reuses the existing finance refund request workflow with idempotency
- Does not auto-approve or auto-refund
- Receipt response lists refund request status, amount and reason
- Existing internal approval/execution controls remain in place

### Truthfulness fixes

- Public tracking page no longer shows only an opaque status when a receipt, support or refund state exists
- Payment retry is a real backend order, not a simulated success
- Refund requests explicitly remain pending until finance approval
- Guest support and refund data are scoped by the signed booking token

## Honest boundaries

These remain external and are not claimed as fixed:

- Live Razorpay checkout, capture, refund execution and settlement
- SMS/email/WhatsApp delivery of receipts and tracking links
- Telematics feed provisioning for every public vehicle
- Legal review of public terms, privacy notice and refund policy
- Production rate limits/CDN/WAF tuning
- Human guest UAT on staging with production-like payment keys

## Files

- `src/portal/public-booking.service.ts`
- `src/portal/public-booking.controller.ts`
- `src/portal/portal.module.ts`
- `car-rental-frontend/src/features/public/pages/PublicBookingPage.tsx`
- `car-rental-frontend/src/features/public/pages/PublicTrackingPage.tsx`
- `car-rental-frontend/src/features/public/pages/PublicGuestRecoveryPage.tsx`
- `car-rental-frontend/src/app/router.tsx`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **478 paths**, **17 critical routes verified**.

## Phase 10 exit

Code-side complete. A guest can recover a lost link, retry a failed payment without recreating the booking, view a receipt, track the vehicle, raise support and request a refund without staff intervention. Gateway execution and notification delivery remain external.

## Notes

Phase 8 was open when this report was written; its later code-side baseline is `PHASE-8-DRIVER-SAFETY-2026-11-20.md`. Phase 9 is complete.
