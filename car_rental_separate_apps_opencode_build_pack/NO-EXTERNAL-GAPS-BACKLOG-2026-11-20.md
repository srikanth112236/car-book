# Non-external pending backlog — UI, server, database

> Historical snapshot (20 Nov 2026). Current internal status:
> `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`. P0 rows 1–7 below are now
> closed code-side; S14 translation/FX and S16 Azure/WORM remain owner gates.

Date: 20 Nov 2026

This is the remaining work that can be fixed in code without a live provider, cloud account, legal sign-off or human UAT. External blockers are listed at the end and are **not** part of this fix scope.

## P0 — fix first

| # | Area | Gap | UI | Server | DB |
|---|---|---|---|---|---|
| 1 | Allocation truth (S2/S3, B2) | Rentals and CaaS still have no single allocation ledger | Availability/badges should read allocation state | Availability, assign, swap, release and scheduler must use one resolver | `asset_allocations` collection with date ranges, source, status and indexes; backfill script |
| 2 | Entitlements (S6) | **Fixed** | AI/payment UI gates + upgrade CTA | FeatureGuard resolver + premium route gates | Plan feature matrix + tenant overrides |
| 3 | API contract (S12) | **Fixed** | Generated frontend types from OpenAPI | OpenAPI generator + contract gate | No schema change |
| 4 | Token storage (S13) | **Fixed** | No access/refresh token in browser storage | HttpOnly cookies + CSRF + rotation; cookie-based reload/socket | Volatile memory only |
| 5 | Outbox (S15) | Events are persisted but not consumed | Delivery/replay/dead-letter admin screen | Worker claims pending events, retries, dead-letters, replays | Outbox status/attempt/nextAttempt/lastError indexes |
| 6 | Three-way reconciliation (S4/B18) | Recon API exists, but no daily job or finance UI | Finance exception queue and booking drill-down | Daily scheduled job + exception lifecycle | Recon snapshot/exception collection |
| 7 | Cross-product catalogue (S1) | **Fixed** | Unified Catalogue UI | Projection rebuild + startup sync | `catalogueitems` projection across all six sources |

## P1 — complete after P0

| # | Area | Gap | UI | Server | DB |
|---|---|---|---|---|---|
| 8 | Customer success (M12) | No health score, churn reasons or lifecycle campaigns | Health/churn queue, reason capture, campaign builder | Health-score service, churn reason API, campaign scheduler | Churn reason, health snapshots, campaign/audience records |
| 9 | Contract lifecycle (M14) | Renewal reminders, linked invoices, automated SLA credit missing | Reminder timeline, linked invoices, SLA-credit form | Reminder job, invoice links, SLA-credit calculator | Contract reminder/link/credit fields |
| 10 | Webhooks (M15) | No retry/backoff or delivery history UI | Delivery history, retry, dead-letter view | Retry worker with exponential backoff | Attempt count, nextAttemptAt, deadLetterAt, response metadata |
| 11 | Multi-leg/relay (B11) | Tracking is single-leg | Leg/relay timeline and tracking view | Relay model, leg transitions, tracking token per leg | `booking_legs`/relay fields and indexes |
| 12 | Inspection templates (B12/C6) | No template admin UI/defaults; required-item enforcement exists | Template editor, class defaults, preview | Seed defaults per class; publish templates | Inspection template versioning and class binding |
| 13 | No-show penalty (B15) | Auto no-show exists; penalty workflow does not | Penalty policy editor and charge preview | Policy engine, deposit/charge linkage, notifications | No-show policy snapshot and penalty ledger |
| 14 | Waitlist/overbooking (B16) | Waitlist auto-offer exists; no overbooking caps/conversion UI | Waitlist conversion and branch cap editor | Overbooking cap enforcement, convert-to-booking action | Branch cap config, waitlist conversion link |
| 15 | Recurring bookings (B17) | Series API exists; no UI/scheduler future materialisation | Series list/create/pause UI | Scheduler materialisation and conflict handling | Series status, nextRunAt, generated links |
| 16 | Renewal tasks (C4) | Generate API exists; no scheduled generation/owner assignment | Owner assignment and escalation view | Scheduled generator + owner routing | Task owner/escalation fields already present |
| 17 | Incident SLA (C7) | SLA + escalation/tow exist; no automated breach job | Breach queue and notification timeline | Scheduled breach scan, notify, auto-escalate | Incident notification/escalation history |
| 18 | Trial copy (SUB10) | Some legacy marketing copy still says ₹11/7-day | Replace all copy with platform trial config | Trial config endpoint exists | No schema change |
| 19 | Revenue snapshots (SUB11) | **Fixed** | Revenue/churn trend cards and manual snapshot action | Monthly/daily snapshot upsert + period churn | `revenuesnapshots` collection |
| 20 | DPDP operations (M8) | Retention job/DSAR UI/DPO workflow missing | DSAR queue, retention preview, DPO assignment | Retention job, DSAR SLA, erasure/export workflow | Retention policy, DSAR audit, legal-hold records |
| 21 | Multi-currency/locale (S14) | INR-only; timezone partly handled | Currency/locale controls and formatting | Currency conversion/rounding policy | Currency per branch/plan/invoice; FX snapshot if needed |

## P2 — hardening/UI polish

| # | Area | Gap | UI | Server | DB |
|---|---|---|---|---|---|
| 22 | Distributed cache/metrics (S11) | **Fixed** | Admin health shows per-instance identity and SLO/alerts | Redis pub/sub for tenant and role cache invalidation; metrics aggregation | Shared cache channels |
| 23 | Release management (M9) | Clean tree, commit, tag and rollback evidence missing | Release checklist screen optional | Tag/CI evidence | No schema change |

## Excluded: external dependency

These cannot be truthfully closed in this workspace:

- Azure deployment, Front Door, DNS, Container Apps, Blob production account
- Atlas/Cosmos provision, PITR restore, multi-region failover
- Razorpay live checkout/refund, mandates, subscription auto-charge, settlement
- IRP e-invoice/e-way/GSTR-3B, VAHAN/AIS-140
- Meta/WhatsApp, DLT SMS, email/push providers
- Aadhaar/OTP e-sign and legal template approval
- Pen test, DPDP/legal sign-off, human UAT, on-call rota
- 10× load, 24h soak, 100-concurrent same-slot, DR drill

## Suggested execution order

1. Allocation ledger + entitlement guard + reconciliation.
2. OpenAPI client + HttpOnly auth + outbox worker.
3. Cross-product catalogue + revenue snapshots.
4. Management/contract/customer-success/support UI.
5. Booking, compliance and inspection UI/schedulers.
6. DPDP, multi-currency and hardening.
