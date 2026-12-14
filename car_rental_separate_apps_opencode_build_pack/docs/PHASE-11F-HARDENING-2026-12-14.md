# Phase 11F — Hardening and release candidate

Date: 14 Dec 2026

Code-side closes M11 (cost governance), accounting export and the payroll payout
seam. Translation/FX and mobile parity are **owner decisions**, not code gaps;
see `docs/PHASE-F-DECISIONS.md`.

## M11 — tenant cost governance

- `Tenant` adds `costTags`, `costCenter`, `budgetMonthlyINR` and
  `budgetAlertPercent`.
- `tenantusagesnapshots` stores daily bookings/customers/vehicles/staff/storage,
  estimated monthly cost, budget and tags.
- `GET /superadmin/cost-governance` returns per-tenant usage, estimated cost,
  budget and alerts (`over_budget`, `budget_near`, `booking_quota_near`,
  `storage_quota_near`, `usage_spike`).
- `PATCH /superadmin/tenants/:id/cost-governance` persists tags/budget/centre.
- `GET /superadmin/tenants/:id/cost-usage` returns 90 days of snapshots.
- Daily `tenant-usage-snapshot` scheduler job writes one snapshot per tenant.
- Platform page `/superadmin/cost-governance` with totals, usage table, inline
  budget/tag editing and alert badges.

## Accounting export

- `GET /accounting-export?from&to&provider=tally|zoho|generic` (permission
  `reports.export`) returns journal rows + CSV from invoices, payments and
  expenses:
  - invoice → debit Accounts Receivable / credit Service Revenue,
  - payment → debit Bank / credit Accounts Receivable,
  - expense → debit Expense: <category> / credit Bank.
- CSV escaping, stable filename and a 50-row preview.
- Tenant page `/admin/accounting-export` with period/provider controls, preview
  and download.
- Ledger account names are documented for finance mapping.

## Payroll payout seam

- `PayrollPayoutGateway`: `local` deterministic mode (development only),
  `generic-http` production adapter with `PAYROLL_BASE_URL`/`PAYROLL_API_KEY`
  and idempotency key `payroll:<id>`; production refuses unconfigured local
  payouts.
- `DriverPayroll` adds `payoutStatus`, provider/reference, initiated/completed
  timestamps and error.
- `POST /drivers/payroll/:id/payout` requires an approved payroll, is idempotent
  once paid, marks paid/processing/failed and audits the action.
- Admin payroll page adds **Send payout** for approved rows.

## Release

- Code-side internal register is closed except the owner decisions above.
- Release candidate tag: `v1.0.0-rc.1`.
- External gates (Azure/DR, live Razorpay, messaging/e-sign/IRP, pen test,
  DPDP/UAT, staging load/soak) remain in the external registers.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **73 suites / 308 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-accounting-export` | **1/1** |
| `api-cost-governance` | **1/1** |
| `ui-phase-f` | **2/2** |
| Full desktop Playwright | **153 executed — 152 passed, 1 flaky (key-rotation) passed on retry** |
| OpenAPI | regenerated, **628 paths** |

New tests:
- `accounting-export.spec.ts` — row mapping and CSV escaping.
- `payroll-payout.spec.ts` — paid/processing bookkeeping, idempotency, approval gate.
- `api-accounting-export.spec.ts` — period export shape/CSV.
- `api-cost-governance.spec.ts` — usage list and budget/tag persistence.
- `ui-phase-f.spec.ts` — cost page and accounting export preview.

## Remaining (owner/external)

- Translation depth and FX policy (`PHASE-F-DECISIONS.md`).
- Mobile parity scope and store accounts.
- Live payroll/bank provider, accounting ledger mapping.
- All external deployment/provider/legal/load gates.
