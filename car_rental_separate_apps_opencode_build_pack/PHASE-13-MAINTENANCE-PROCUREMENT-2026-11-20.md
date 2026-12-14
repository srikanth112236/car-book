# Phase 13 — Maintenance, parts and vendor procurement

Date: 20 Nov 2026

## Implemented

### Preventive plans → auto work orders → approval

- Added `POST /maintenance-plans/generate-due`
- Scans active due maintenance plans by km, engine hours or date
- Creates a work order for each due plan
- Skips plans that already have an open/in-progress work order
- Creates a maintenance downtime block and allocation
- Auto work orders start with `approvalStatus: pending`
- Added Work Orders UI action **Generate due plans**
- Added approve/reject actions for pending work orders
- Completed work orders decrement validated part stock and post a linked expense

### Parts and purchase orders

- Retained parts catalogue with stock quantity, reorder level and unit cost
- Retained purchase order lifecycle: draft → submitted → approved → received/cancelled
- Receiving an approved purchase order increments linked part stock
- Added vendor invoice matching:
  - `POST /purchase-orders/:id/invoice`
  - Stores vendor invoice number, date, amount, match status and notes
  - Marks `matched` within 1% or ₹1 tolerance
  - Marks `variance` outside tolerance
  - Audit-logs the PO total, invoice amount, variance and result
- Purchase Order UI now shows invoice match status and supports matching
- Vendor scorecard now includes invoice match rate, invoiced orders and variance count

### Vendor scorecard

Existing scorecard retained:

- Purchase order count
- Received/cancelled/open counts
- Spend
- On-time delivery rate
- Average lead days
- Quality score
- Overall score

Added invoice-match metrics for procurement quality.

### Tyres, fuel and incident downtime

- Existing tyre, fuel and incident flows retained
- Tyre costs post to expense category `tyres`
- Fuel costs post to `fuel_tolls`
- Incident resolution posts breakdown downtime cost
- Incident and work-order downtime blocks now reserve allocation ledger entries
- Removing a block releases the matching allocation

### Traceability

- Work orders carry vehicle, vendor name, parts, cost and linked expense
- Tyre/fuel/incident records carry vehicle, vendor/station and linked expense
- Purchase orders carry vendor ID, vendor invoice details and match result
- Maintenance and procurement actions are audit-logged

## Honest boundaries

These remain external or operational:

- Vendor invoice OCR or GST portal auto-verification
- Three-way match against an external ERP ledger
- Vendor self-service portal
- Physical stock count reconciliation and barcode/QR stock moves
- RTO/insurance claim settlement automation
- Staging UAT with real vendors, parts and workshop staff

## Files

- `src/fleet/fleet-ops.service.ts`
- `src/fleet/fleet-ops.controller.ts`
- `src/fleet/schemas/purchase-order.schema.ts`
- `car-rental-frontend/src/features/fleet/pages/FleetOpsPage.tsx`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **483 paths**, **17 critical routes verified**.

## Phase 13 exit

Code-side complete. Preventive plans can generate blocked, approval-gated work orders; parts stock and expenses are linked; vendor invoices can be matched against POs; vendor scorecards include delivery and invoice quality. Remaining acceptance is vendor/workshop UAT, physical stock verification and external invoice automation.

## Notes

Phase 8 was open when this report was written; its later code-side baseline is `PHASE-8-DRIVER-SAFETY-2026-11-20.md`.
