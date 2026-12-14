# Phase 12 — Allocation, availability and dispatch truth

Date: 20 Nov 2026

## Implemented

### One allocation ledger

- Retained the existing `asset_allocations` ledger as the availability source
- Booking and CaaS reservation/release flows continue to write the ledger
- Added ledger writes for:
  - Maintenance work-order downtime blocks
  - Manual/hold/breakdown vehicle blocks
- Work-order block removal now releases the matching maintenance allocation
- Vehicle retirement releases active allocations
- Vehicle branch transfer moves active allocation branch context
- Added `POST /allocations/reconcile`
- Added `GET /allocations/conflicts`

### Derived vehicle status

- Allocation service now derives vehicle status from active allocations:
  - Active maintenance allocation → `Maintenance`
  - Active booking in ride state → `On Trip`
  - Active booking/CaaS → `Assigned`
  - Other active block/held allocation → `Reserved`
  - Future-only allocation → `Reserved`
  - No active/future allocation → `Available`
- `Retired` and `Inactive` assets are never resurrected by stale allocations
- Booking creation refreshes vehicle status after the transaction commits
- Reservation and release operations refresh status automatically
- Reconcile endpoint re-derives status for every asset with allocation history

### Backfill

`POST /allocations/backfill` now backfills:

- Active bookings
- Active CaaS subscriptions
- Vehicle blocks
- Open/in-progress maintenance orders that do not already have a block

Backfill also runs reconciliation after writing rows.

### Conflict UI

New `/admin/allocations` page shows:

- Total, active, booking, CaaS and maintenance/block counts
- Active allocation table with asset, source, window, status, vehicle status and metadata
- Client-detected overlapping active allocations
- Derived-status mismatch warnings
- Backfill and reconcile actions
- Link to the waitlist workflow

Existing booking forms already surface availability conflicts and allow explicit audited force assignment. Existing branch overbooking caps and waitlist offer/convert flows remain active.

### Waitlist and overbooking

- Existing waitlist add/convert/cancel and freed-window offer flow retained
- Existing forced-conflict assignment and branch overbooking cap retained
- Allocations page links directly to Booking Automation

## Honest boundaries

These are not claimed as complete:

- 10× staging load test and 100-same-slot concurrent booking evidence
- Multi-region failover evidence
- Production backfill window and index-build scheduling
- Physical depot transfer acceptance
- Full cleanup of legacy allocations created before this phase
- Human UAT of the conflict UI with live dispatch teams

## Files

- `src/common/allocation/asset-allocation.service.ts`
- `src/common/allocation/asset-allocation.module.ts`
- `src/common/allocation/asset-allocation.controller.ts`
- `src/fleet/fleet.service.ts`
- `src/bookings/bookings.service.ts`
- `car-rental-frontend/src/features/bookings/pages/AllocationsPage.tsx`
- `car-rental-frontend/src/app/router.tsx`
- `car-rental-frontend/src/app/nav.ts`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **481 paths**, **17 critical routes verified**.

## Phase 12 exit

Code-side allocation truth is complete: bookings, CaaS, maintenance, blocks and transfers write the ledger; vehicle status is derived; backfill and reconcile exist; conflict and mismatch UI exists. The exit load test and concurrency evidence remain external and are not marked fixed.
