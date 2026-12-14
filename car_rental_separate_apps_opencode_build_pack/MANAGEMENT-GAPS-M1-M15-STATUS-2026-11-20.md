# Management gaps M1–M15 — status

| ID | Gap | Status | What is fixed | What remains |
|---|---|---|---|---|
| M1 | No account-level governance | Fixed | Account console with billing profile (GSTIN, contact, cycle, currency), consolidated workspace totals, member/role visibility, backfill for legacy tenants and the existing workspace switcher. | Tenant boundaries remain per workspace by design. |
| M2 | Platform RBAC path-based | Fixed | Explicit controller+handler platform policy, deny-by-default, tests. | Deeper resource-action policy engine later. |
| M3 | Tenant lifecycle inconsistent | Fixed | One `TenantLifecycleService` is now used by HTTP lifecycle guard, public customer portal and realtime socket handshake. Frozen writes, pending-payment blocks and hard locks cannot drift. | Redis-backed tenant cache for 1M-user scale is an optimisation, not a correctness gap. |
| M4 | No approval workflows | Fixed | Refund maker-checker already existed; generic `approvalrequests` now has an approval inbox, self-approval guard and credit-note request/execute flow. | Discount approvals can be added later if a tenant wants them. |
| M5 | Billing operations manual | Partial | Persisted invoices/subscriptions/webhooks, proration preview, dunning attempts. | Mandates/auto-renew, auto-retry worker, settlement reconciliation. |
| M6 | Support lacks SLA/KB | Fixed | Priority-based SLAs with breach flags, KB model + SuperAdmin editor, escalation levels 1–3, tenant CSAT (1–5) and CSAT averages in support analytics. | Attachments can be added as a later enhancement. |
| M7 | Vendor/procurement lifecycle | Fixed | Vendor contract/compliance fields, purchase orders with draft → submitted → approved → received/cancelled workflow, stock receipt into parts, and a vendor scorecard (on-time %, lead days, quality, spend, open POs). | Deeper three-way invoice matching can be added later. |
| M8 | DPDP/retention not operational | Partial | Booking consent ledger, customer DPDP fields, privacy export and erasure/rectification request API. | Retention schedule/job, DSAR SLA/UI, DPO workflow, legal sign-off. |
| M9 | Release management weak | Partial | Release checklist + CI/test discipline documented. | Clean tree, commit, tag, protected main, deploy/rollback evidence. |
| M10 | No incident/on-call | Pending | — | Alert routing, SLOs, on-call rota, incident/postmortem process. |
| M11 | Cost governance absent | Pending | — | Tenant cost tags, metering, budgets, anomaly alerts. |
| M12 | Customer success/churn not instrumented | Partial | Trial conversion, active trials, past-due counts, churn rate and location mix are now on the SuperAdmin dashboard. | Health score, churn reasons, lifecycle campaigns, CSAT. |
| M13 | Partner lifecycle partial | Fixed | Partner KYC review (verify/reject), tier management, clawback recording with ledger and totals, partner statement with gross/clawback/net, payout fields and UI actions. | External KYC document storage remains provider-dependent. |
| M14 | Contract lifecycle missing | Partial | Enterprise contract renewal and termination actions, renewal history and SLA-credit recording are in the SuperAdmin contracts page. | Renewal reminders, linked invoices, automated SLA-credit calculation. |
| M15 | API keys/webhooks | Fixed | Hashed tenant API keys, external API guard, signed webhooks, test/delete, delivery status. | Webhook retry queue/backoff and delivery history UI. |

## Summary

- Fixed: **8** (M1, M2, M3, M4, M6, M7, M13, M15)
- Partial: **5** (M5, M8, M9, M12, M14)
- Pending: **2** (M10, M11)

## Batch A closure

- M3: shared `common/lifecycle/tenant-lifecycle.service.ts`; HTTP guard, customer portal and realtime gateway all call the same policy.
- M4: `/approvals` inbox UI; `/invoices/:id/credit-note-request` creates a maker-checker request; approval executes the credit note; self-approval is blocked.
- M12: SuperAdmin dashboard now shows active trials, trial conversion, past-due accounts, churn and location mix.
- M14: SuperAdmin contracts page now supports renew and terminate, records renewal history and SLA credits.

## Batch B closure

- M1: `/admin/account` account and billing console, consolidated totals, workspace/member role visibility and legacy backfill.
- M6: SuperAdmin KB editor, escalation endpoint/UI and tenant CSAT submission/analytics.
- M7: purchase orders, receive-to-stock workflow and vendor scorecards in Fleet Ops.
- M13: partner KYC review, tier changes, clawback ledger and partner statements in Team Roster.

## Verification

- Backend build green; **20 suites / 90 tests passed**.
- Frontend build green; **3 files / 11 tests passed**.
- Pending items are also listed in `FUTURE-PENDING-FIXES-2026-11-20.md`.
