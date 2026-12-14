# Future pending fixes — complete register

> Historical snapshot (20 Nov 2026). For the current internal code-side register
> as of 14 Dec 2026, see `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`. Several
> rows below have since closed code-side (S1–S16, allocation ledger, outbox,
> reconciliation, entitlements, catalogue).

This is the separate backlog for everything not yet code-complete. Nothing in this file should be presented as fixed.

## A. External / credential / human gates

| Item | Why it is pending | Required to close |
|---|---|---|
| Azure production deployment | No Azure subscription/DNS/credentials in this workspace. | Run `infra/azure/main.bicep`, what-if, deploy, custom domain, smoke. |
| MongoDB Atlas / Cosmos restore | Data platform is external. | Provision, PITR backup, restore drill, RPO/RTO evidence. |
| Razorpay live checkout/refund | Needs live merchant credentials and webhook endpoint. | Configure keys, run sandbox + live smoke, reconcile settlement. |
| IRP e-invoice / e-way / GSTR-3B | Needs GST provider/CA credentials. | Provider adapter, IRN/e-way registration, CA validation. |
| WhatsApp/Meta lead retrieval | Needs Meta app review, page/form mapping and `META_ACCESS_TOKEN`. | Add token, map page/form, test real leadgen, queue retry. |
| Email/SMS/push providers | Needs verified domains/numbers. | Configure provider, delivery receipts, bounce handling. |
| Aadhaar/OTP e-sign | Needs ASP/UIDAI agreement. | Provider integration + legal template approval. |
| Pen test / DPDP legal / UAT | Human/legal work, not code. | External pen test, DPDP notice/DSAR/retention sign-off, UAT signatures. |
| 10× load / 24h soak | Needs staging cluster + k6. | Run k6 at target, record p95/p99/errors, fix bottlenecks. |
| Multi-region DR | Needs paired region + failover drill. | Execute DR runbook, record RTO/RPO. |
| Driver payroll disbursement | Allowance claims are persisted and approved; no bank/payroll provider is connected. | Integrate payroll/bank payout, payslip accounting and reconciliation. |

## B. Product/architecture pending

| Area | Pending work |
|---|---|
| S2/S3 allocation ledger | One `asset_allocations` collection with date ranges for booking, CaaS, maintenance and blocks; derive status from it. |
| S6 entitlements | Runtime feature guard on every premium endpoint; one resolver for plan/branch/workspace flags. |
| S12 API contract | OpenAPI export + generated frontend client + contract tests. |
| S13 token storage | HttpOnly Secure cookies/BFF; remove localStorage refresh tokens. |
| S15 outbox worker | Claim pending `outboxevents`, publish to webhooks/queue, retry/dead-letter. |
| S16 media | Run Blob migration; AV scan, lifecycle, retention, WORM contract archive. |
| Compliance | Template editor UI, WORM document archive, renewal task queue. |
| E-sign/deposit | Legal OTP/Aadhaar e-sign, server PDF archive, true card pre-auth. |
| Proration/dunning | Apply change orders to Razorpay, auto-retry/dunning recovery worker, grace policy. |
| Meta | Queue-based lead retrieval, Graph retry, page/form admin UI. |
| Reviews/campaigns | Verified review flow, moderation, segments, consent-aware campaign delivery. |
| Auto-assignment | Constraint optimizer for driver/vehicle/site/duty. |
| Preventive maintenance | Daily due-plan job → work order with dedupe. |
| Telematics | OEM/TLS adapters, geofence engine, alerts, immobilizer controls. |
| Insurance/claims | Claim workflow, surveyor, settlement, document pack. |
| Regulatory | VAHAN/IRP/e-way/AIS-140 adapters with retries. |
| Accounting | Tally/Zoho/ERP ledger export and reconciliation. |
| Recurring billing | Razorpay mandates/subscriptions, auto-renew, retry, receipts. |
| 1M scale | Sharding/read replicas, query budgets, 10× load evidence, cost model. |

## C. Partial items that still need UI

- Account consolidation dashboard/switcher.
- Per-branch role editor.
- Compliance template editor and document ledger UI.
- Deposit order/verify UI and invoice deposit display.
- E-sign envelope UI and PDF download.
- Proration preview/change-plan UI and dunning timeline.
- DLT template editor and provider status.
- Tenant audit/outbox/API-key/webhook UI.

## D. Management pending

| ID | Pending |
|---|---|
| M5 | Razorpay mandates/auto-renew, auto-retry dunning worker, settlement reconciliation. |
| M8 | Retention schedule/job, DSAR SLA/UI, DPO workflow, legal sign-off. |
| M9 | Clean tree, commit, tag, protected main, deploy/rollback evidence. |
| M10 | Alert routing, SLOs, on-call rota, incident/postmortem process. |
| M11 | Tenant cost tags, metering, budgets, anomaly alerts. |
| M12 | Health score, churn reasons, lifecycle campaigns. |
| M14 | Renewal reminders, linked invoices, automated SLA-credit calculation. |
| M15 | Optional webhook retry queue/backoff and delivery history UI. |

## E. Booking pending

| ID | Pending | Why |
|---|---|---|
| B1 | 100-concurrent same-slot staging test | Needs deployed staging Mongo/Redis. |
| B2 | Unified `asset_allocations` ledger | Architecture change; current status guards cover main paths. |
| B5 | Live LC14/Aadhaar e-sign provider | Credentials/legal agreement. |
| B7 | Live Razorpay refund acceptance | Live gateway account. |
| B9 | IRN/e-invoice and e-way bill | IRP/GSTN credentials and signing. |
| B11 | Multi-leg/relay model | Product and dispatch design. |
| B12 | Inspection-template admin UI and default class templates | UI work. |
| B15 | Configurable no-show penalty workflow | Policy decision and charge flow. |
| B16 | Per-branch overbooking caps and waitlist conversion UI | Policy and UI. |
| B17 | Recurring-series admin UI and scheduler materialisation | UI and background job. |
| B18 | Daily reconciliation job and finance drill-down UI | Scheduler/UI work. |

## F. Compliance & safety pending

| ID | Pending |
|---|---|
| C4 | Scheduled automatic renewal-task generation and owner assignment. |
| C6 | Inspection-template admin UI and seeded class-default checklists. |
| C7 | Automated incident SLA breach notification/escalation job. |
| C9 | VAHAN/IRP/e-way/AIS-140 regulator adapters, credentials and retries. |

## G. Subscription pending

| ID | Pending |
|---|---|
| SUB6 | Razorpay Subscriptions/mandate, auto-renew and live retry/settlement evidence. |
| SUB10 | Replace remaining legacy marketing copy with platform trial config. |
| SUB11 | Revenue snapshot ledger and true period churn calculation. |

## Status rule

A feature moves out of this file only when there is code + build/test evidence and, where relevant, real provider/cloud/load evidence. “Screen exists” is not completion.
