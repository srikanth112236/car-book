# Phase 16 — Finance, GST and reconciliation

Date: 20 Nov 2026

## Implemented

### Booking / payment / invoice reconciliation

- Retained three-way reconciliation for each date:
  - Booking value
  - Payment ledger value
  - Invoice value
- Every reconciliation run is now persisted in `reconciliationruns`
- Exception types:
  - Missing invoice
  - Invoice/payment mismatch
  - Booking/ledger mismatch
- Reconciliation page shows saved run history
- Added **Repair** action per exception:
  - Recomputes booking payment summary from the payment ledger
  - Creates/refreshes the booking invoice where permitted
  - Reloads the exception queue
- Removed synthetic settlement seeding: the payout ledger now shows real settlement records only

### Deposits, refunds, credit notes and invoices

- Existing deposit hold/release/forfeit transaction ledger retained
- Existing two-person refund approval and gateway execution retained
- Existing credit-note approval path and invoice snapshots retained
- Invoice/payment/refund audit and idempotency retained

### GST summary / GSTR-1

- Added `GET /gst/summary?month=YYYY-MM`
- Summary includes:
  - Taxable value
  - CGST, SGST and IGST
  - Invoice value
  - B2B and B2C invoice split
  - Place-of-supply grouping
  - Credit notes
- Added **GST & E-Invoice** page with monthly summary, place-of-supply table, B2B/B2C lists and JSON download
- GST values come from locally issued invoice snapshots and credit notes

### IRN / e-way adapter boundary

- Invoice now tracks:
  - `eInvoiceStatus`
  - `eWayBillStatus`
  - IRN/e-way references
  - Requested/generated timestamps
  - Last error
- Added:
  - `GET /gst/adapter-status`
  - `POST /invoices/:id/e-invoice/request`
  - `POST /invoices/:id/e-invoice/reference`
  - `POST /invoices/:id/eway/request`
  - `POST /invoices/:id/eway/reference`
- Requests are queued locally and clearly marked provider-pending
- No IRN or e-way bill is claimed until an external GSP/provider reference is recorded

### Settlement / vendor payout reconciliation

- Added `GET /payouts-settlements/reconciliation`
- Exceptions include:
  - Processed settlement without provider reference
  - Pending settlement with provider reference
  - Failed settlement
- Billing Operations page shows settlement totals and exceptions
- Existing partner payout approval/rejection retained

## Honest boundaries

These remain external and are not claimed as fixed:

- GST GSP/IRP credentials and actual IRN/e-way submission
- GSTR filing through the GST portal
- Payment gateway capture/refund execution
- Bank settlement reconciliation import
- e-invoice/e-way legal validation
- Production month-end close and auditor review

## Files

- `src/finance/finance.service.ts`
- `src/finance/finance.controller.ts`
- `src/finance/schemas/invoice.schema.ts`
- `src/superadmin/superadmin.service.ts`
- `src/superadmin/superadmin.controller.ts`
- `car-rental-frontend/src/features/finance/pages/GstReconciliationPage.tsx`
- `car-rental-frontend/src/features/finance/pages/ReconciliationPage.tsx`
- `car-rental-frontend/src/features/superadmin/BillingOperationsPage.tsx`
- `car-rental-frontend/src/app/router.tsx`
- `car-rental-frontend/src/app/nav.ts`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **506 paths**, **17 critical routes verified**.

## Phase 16 exit

Code-side complete. Every booking is reconciled to payment and invoice or appears in the persisted exception queue; GST summaries use place of supply and local invoice/credit-note data; IRN/e-way requests are explicitly queued at the external provider boundary; settlement exceptions are visible. Actual GST provider filing, gateway settlement and bank reconciliation remain external.

## Notes

Phase 8 was open when this report was written; its later code-side baseline is `PHASE-8-DRIVER-SAFETY-2026-11-20.md`.
