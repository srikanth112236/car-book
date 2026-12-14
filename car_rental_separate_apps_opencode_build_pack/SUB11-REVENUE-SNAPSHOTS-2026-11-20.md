# SUB11 — Revenue Snapshots and Period Churn

Date: 20 Nov 2026

Status: **code-side complete.**

## Implemented

### Snapshot ledger

- Added `revenuesnapshots` collection with one document per `YYYY-MM` period.
- Snapshot fields:
  - MRR, ARR, ARPU
  - active, active-paid, trial and suspended tenant counts
  - new and churned tenant counts
  - period churn rate
  - trial conversion rate
  - total GMV
  - generated date and actor
- Real active tenant IDs are stored with `select: false` and are never returned by the list API.
- Unique period index prevents duplicate monthly rows.

### True period churn

- Churn is calculated against the previous snapshot's active tenant IDs.
- `churnedTenants` = tenants active in the previous snapshot but not active now.
- `newTenants` = tenants active now but not active in the previous snapshot.
- Churn rate is based on the previous snapshot's active base, not lifetime suspended counts.

### Generation paths

- Manual: `POST /api/v1/superadmin/revenue-snapshots`.
- Scheduled:
  - in-process scheduler runs daily and upserts the current month
  - BullMQ repeatable job `revenue-snapshot` runs daily when Redis is enabled
- Both paths are idempotent because generation is an upsert by period.

### SuperAdmin UI

- Dashboard now fetches the snapshot ledger.
- Added current-period MRR/ARR, new tenants, churned tenants, churn rate and active-paid counts.
- Added a six-period ledger table.
- Added a “Generate current snapshot” action.
- Replaced stale hard-coded ₹11 trial copy on the dashboard with configuration-neutral copy.

## API additions

- `GET /api/v1/superadmin/revenue-snapshots?limit=24`
- `POST /api/v1/superadmin/revenue-snapshots`

## Verification

- Backend build: green.
- Backend tests: **23 suites / 96 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI: **519 paths**, **17 critical routes verified**.

## Not claimed

- Historical snapshots before this feature existed.
- External billing-provider reconciliation.
- Human UAT of the trend dashboard.
- Clean tree, commit, tag, deploy and rollback evidence.
