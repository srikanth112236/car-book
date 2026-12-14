# Phase 11C — Contract lifecycle (M14)

Date: 14 Dec 2026

Closes M14 in `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`.

## What changed

### Renewal reminders

- Contract schema adds `reminders[]`, `linkedInvoiceIds[]`,
  `linkedCreditNoteIds[]`, `slaCreditReason`, `slaCreditIssuedAt` and
  `slaCreditNoteId`; `status + endDate` is indexed.
- Daily `contract-renewals` scheduler job (`runContractRenewalReminders`):
  - records one reminder inside `renewalReminderDays`,
  - dedupes per contract per UTC day via `lastReminderAt`,
  - expires active contracts whose end date has passed.
- Manual `POST /superadmin/enterprise-contracts/run-reminders` for operations.
- Reminder rows appear in the contract timeline. Outbound reminder email is
  still provider-gated; the timeline is the authoritative internal record.

### Linked invoices and timeline

- `POST /superadmin/enterprise-contracts/:id/link-invoice` validates the SaaS
  invoice belongs to the contract tenant, then links it idempotently.
- `GET /superadmin/enterprise-contracts/:id` returns the contract, linked
  invoices, credit notes, days to renewal and a merged timeline
  (renewals + reminders + invoices + SLA credits).
- SuperAdmin contract page adds a **Timeline** drawer with linked invoices and
  the SLA panel.

### SLA credit

- `GET /superadmin/enterprise-contracts/:id/sla-credit/preview`:
  - totals incident downtime inside the contract period,
  - computes the allowance from `slaUptime`,
  - prorates the excess against contract value,
  - caps at contract value and, when an invoice is supplied, the invoice total.
- `POST /superadmin/enterprise-contracts/:id/sla-credit/issue`:
  - refuses zero credit and duplicate credits for the same invoice,
  - issues through `SaasTenantBillingService.issueCreditNote`,
  - stores the note id/amount on the contract and audits the action.
- Pure `computeSlaCredit` / `parseSlaUptime` functions are unit-tested.

### Truth cleanup

- Removed the synthetic “National Mobility Logistics” contract seeding; an
  empty contract ledger is the truthful empty state.
- Added platform-only `DELETE /superadmin/enterprise-contracts/:id` for test and
  archive hygiene.
- `createEnterpriseContract` accepts explicit `startDate`/`endDate`/
  `renewalReminderDays` (validated), so near-expiry contracts can be tested and
  managed without database edits.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **66 suites / 293 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-contract-lifecycle` | **1/1** |
| `ui-contract-lifecycle` | **1/1** |
| Full desktop Playwright | **143/143** |
| OpenAPI | regenerated, **611 paths** |

New tests:
- `enterprise-contract-lifecycle.spec.ts` — uptime parsing, allowance, proration,
  cap, per-day reminder dedupe, expiry, issue-once linkage, duplicate refusal.
- `api-contract-lifecycle.spec.ts` — create near-expiry contract → detail →
  reminder sweep → dedupe → zero-credit refusal.
- `ui-contract-lifecycle.spec.ts` — timeline drawer with linked invoices and
  SLA controls.

## Remaining

Phase D (M8 DPDP + C4 + B12/C6) is next; see
`docs/PHASE-11-INTERNAL-CLOSURE-PLAN.md`.
