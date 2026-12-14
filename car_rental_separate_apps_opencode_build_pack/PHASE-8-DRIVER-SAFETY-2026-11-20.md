# Phase 8 — Driver Safety and Duty Console

Date: 20 Nov 2026

Status: **code-side complete for the driver duty flow; production/UAT evidence pending.**

## Implemented

### Duty status and fatigue

- Added persisted `dutyStartedAt`, `dutyEndedAt` and `maxDutyHours` to drivers.
- `PATCH /drivers/me/status` now starts or ends the duty clock with the status change.
- `GET /drivers/me/safety` returns:
  - on-duty state
  - elapsed and remaining duty minutes
  - max duty hours
  - normal/warning/critical fatigue level
  - duty start and end timestamps

### Document expiry and alerts

- Safety response includes licence, badge, medical and police-verification expiry.
- Additional driver document rows are included when present.
- Each document is classified as valid, expiring within 30 days, expired or missing.
- Safety alerts are generated for:
  - fatigue warning/critical
  - expired documents
  - documents expiring within 30 days
  - missing documents

### Return handover and trip completion

- Driver safety response includes the active booking's required return checklist from the tenant's inspection template.
- Added `POST /drivers/me/return-inspection`:
  - only the assigned driver can submit
  - only the assigned booking is accepted
  - return checklist is validated against the required template
  - payment settlement is required before approval
  - inspection is stored with immutable hash and approved audit entry
- Driver completion modal now:
  - shows the required return checklist
  - captures ending odometer, fuel/checklist values, tolls, parking and notes
  - submits the return handover before completing the trip
  - blocks completion when a required checklist item or odometer is missing
- Removed synthetic odometer, toll, parking, trip and vehicle fallbacks from the driver console.
- Removed the demo auto-fill action.
- Status updates no longer show local-only success when the backend rejects the change.

### Batta, allowance and payroll

- Added `DriverAllowance` persistence:
  - driver, booking, type, amount, date, status, notes
  - pending/approved/rejected/paid states
- Driver can submit food, night-halt and overtime claims with duplicate protection per day.
- Driver console shows today's claims, monthly total, recent claims and their statuses.
- Admin payroll view lists pending claims and can approve or reject them.
- Allowance decisions are audited.
- Removed hard-coded ₹300/₹500 batta copy from the payroll view.

### Incidents and live guidance

- Added `POST /drivers/me/incidents`:
  - only the active vehicle can be reported
  - creates a vehicle incident with a ticket number
  - attempts a downtime block and allocation reservation
  - incident is still recorded if the active booking already holds the slot
  - audit entry is written
- Driver console exposes an incident action and shows recent incident context through the safety response.
- Existing pickup/dropoff GPS, call and WhatsApp links remain.

## API additions

- `GET /api/v1/drivers/me/safety`
- `GET /api/v1/drivers/me/allowances`
- `POST /api/v1/drivers/me/allowances`
- `POST /api/v1/drivers/me/return-inspection`
- `POST /api/v1/drivers/me/incidents`
- `GET /api/v1/drivers/allowances`
- `PATCH /api/v1/drivers/allowances/:id`

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI: **518 paths**, **17 critical routes verified**.

## Still external or not claimed

- Live role-account UAT on staging.
- Provider-backed driver document verification.
- Payroll disbursement/bank integration; current payroll page remains a local salary ledger and allowance approvals are persisted, not paid out.
- Tenant-specific inspection media upload from the driver console; checklist and text notes are captured, but photo/video evidence still uses the inspection upload surfaces.
- Full offline/poor-network mobile testing.
