# Comprehensive Delivery Plan — Roles, Fleet, Assets, Maintenance, Telemetry

Date: 20 Nov 2026

Purpose: cover every role and every operational domain in one phased program. This plan is intentionally broader than the P0/P1/P2 queues: it includes UI, server, database, synchronization, security, telemetry and release readiness.

---

## 1. Role coverage and current gaps

| Role | Main UI surface | What is working | Known gap / not fully synced |
|---|---|---|---|
| **SUPERADMIN** | `/superadmin/*` | Tenants, plans, matrix, catalogue, contracts, support, team, commissions, audit, health, DLT, branding | No single platform ops console for release, cost, DSAR, outbox/dead-letter and cross-role impersonation audit. Some pages are read-heavy. |
| **BILLING_MANAGER** | `/superadmin/payouts-settlements`, `/commissions`, `/subscriptions-roster` | Payout/settlement and commission views | Missing SaaS invoices, dunning timeline, proration/change orders, credit notes, reconciliation and subscription lifecycle actions. |
| **SUPPORT_ENGINEER** | `/support/workspace`, `/support/diagnostics`, `/support/analytics` | Ticket queue, diagnostics, SLA analytics | Missing KB lookup from ticket, CSAT view, escalation ladder, tenant health/handover context and support-only redaction policy. |
| **SALES_PARTNER** | `/partner/dashboard`, referrals, tenants, payouts, analytics | Referral and commission views | No partner KYC upload/status, tier/statement UI, clawback statement, payout-method management or partner-facing agreement. |
| **TENANT_ADMIN** | `/admin/*` | CRM, bookings, fleet, finance, CaaS, reports, settings, approvals, outbox, compliance | No API keys/webhooks UI, entitlement usage/upgrade console, inspection-template editor, full audit-log UI, or role-scoped branch policy editor for every module. |
| **STAFF** | `/admin/*` filtered by permissions | Role-gated pages and branch scoping | Some pages gate only by permission, not by plan entitlement; disabled/upgrade states are inconsistent. Branch-role coverage needs E2E verification on every module. |
| **SALES_EXECUTIVE / SALES_REP** | `/sales/*` | Leads, pipeline, quotes, bookings, customers, fleet read/dispatch | Sales nav includes dispatch/availability; permission and role labels need a single canonical mapping. No commission/lead-source 360. |
| **DRIVER** | `/driver/*` | Duty, bookings, dispatch, availability, trips, payroll, profile, alerts | No driver-facing incident report, document expiry/fatigue warning, handover checklist or live-trip guidance in one flow. |
| **CUSTOMER** | `/customer/*` + public `/book` | Dashboard, bookings, invoices, contracts, e-sign, rewards, referrals, offers, profile, reviews, CaaS | No live tracking inside portal, support ticket entry, privacy/DSAR page, saved payment methods or self-service reschedule/cancel policy UI. |
| **PUBLIC / GUEST** | Public site + `/book` | Quote/booking/payment/tracking | No public tracking link from all booking confirmations, no guest support/refund status page. |
| **API / INTEGRATION** | API keys + webhooks | Hashed keys, signed outbox delivery | No tenant API-key/webhook management UI, no API usage dashboard, no integration test console. |

### Role-sync issues to close

1. Canonical role enum shared by backend, JWT payload, nav and route guards.
2. One permission matrix per role per module; no page derives access from a label alone.
3. Platform roles must never inherit tenant business data.
4. Sales role vs staff role vs driver role must not share dispatch endpoints accidentally.
5. Billing/support/partner pages must be usable only by their role scope.
6. Plan entitlement must be evaluated alongside permission, not instead of it.
7. Every API route must return a stable `403` contract with reason code (`ROLE`, `BRANCH`, `ENTITLEMENT`, `LIFECYCLE`).
8. E2E role matrix must run for every UI route.

---

## 2. Issue classes still to close

### Security / access
- Full role matrix E2E (all roles × all routes).
- Branch-scoped role enforcement in every service and socket room.
- Access-token memory lifecycle, session revocation, device/session list.
- CSRF, CSP, HSTS, Referrer-Policy verification in deployed environment.
- API key scope enforcement and key rotation UI.
- Upload MIME/magic-byte/AV/retention.
- Audit-log completeness and immutable security log store.

### Data / synchronization
- Allocation ledger is implemented but must be verified against every historical CaaS/booking path.
- Cross-product catalogue projection must be rebuilt on every source mutation, not only startup/manual.
- Outbox worker needs dead-letter operations dashboard and replay audit.
- Booking/payment/invoice/deposit reconciliation needs exception ownership and resolution.
- Role/tenant cache invalidation across pods.
- Vehicle status still written by several modules; should derive from allocation ledger.
- Telematics last-position/odometer/fuel consistency.
- Compliance document ledger vs embedded vehicle/driver compliance.

### UI / UX
- Missing role-specific dashboards: billing ops, support 360, partner compliance, driver safety, customer privacy.
- Inconsistent loading/empty/error/403 states.
- Plan-gated features not disabled everywhere with upgrade CTA.
- No global command/search across role scope.
- No responsive/mobile drill-down for driver and handover.
- No admin UI for API keys, webhooks, entitlements, inspection templates, audit logs, dead-letter outbox.
- No accessible form validation summary on large forms.
- Currency/locale still INR-first.

### Fleet / assets / maintenance / telemetry
- Asset class attrs vs class-specific UI depth.
- Allocation ledger not yet sole status authority.
- Preventive maintenance auto work-order and parts stock movements.
- Vendor scorecards, POs and three-way invoice matching.
- Tyre/fuel/incident lifecycle analytics.
- Telematics device registry, OEM adapters, geofence, alerts, immobilizer.
- Driver duty/fatigue limits and qualification matrix.
- Asset P&L, utilisation, downtime and replacement decisions.

---

## 3. 18-phase program

### Phase 0 — Program governance and truth baseline
**Goal:** one backlog, one evidence standard, no false closure.
- Freeze status taxonomy: Fixed / Partial / Pending external.
- Reconcile all audit registers (S/M/B/C/SUB/P0–P2).
- Define release gates and role owners.
- Inventory every route, page, collection, provider and job.
**Output:** single source backlog + owner matrix.
**Exit:** no duplicate unresolved IDs.

**Phase 0 completed baseline:** `PROGRAM-GOVERNANCE-PHASE-0-2026-11-20.md` and `TRUTH-BASELINE-2026-11-20.json`.
Inventory: 37 modules, 38 controllers, 542 routes, 101 schemas, 118 pages, 178 components, 9 scheduled jobs, 7 role navs.

### Phase 1 — Canonical identity and role model
**Goal:** every role has one enum, one permission contract and one scoping model.
- Shared role enum: platform, tenant, partner, support, billing, sales, driver, customer.
- Branch-role and workspace-membership resolution in one service.
- JWT contains canonical role + permission version.
- Role → route → API → data-scope matrix.
**Roles:** all.
**Exit:** login/nav/route/API agree for every role.

**Phase 1 completed baseline:** `PHASE-1-CANONICAL-ROLES-2026-11-20.md`. Canonical backend/frontend role enums, alias normalisation, JWT canonical role, guard predicates, nav selection and role landing paths are in place. Backend **22 suites / 94 tests** pass.

### Phase 2 — Role-based UI and route hardening
**Goal:** no page is reachable without permission + entitlement + branch scope.
- Central `RequireAccess` combining permission, feature and branch.
- Disabled/upgrade/403 states standardized.
- Role-specific nav snapshots tested.
- Remove label-only checks.
**Roles:** all.
**Exit:** role × route E2E matrix passes.

**Phase 2 completed code baseline:** `PHASE-2-ROLE-UI-HARDENING-2026-11-20.md`. `RequireAccess` now centralises role + permission + entitlement + branch checks; `RequirePermission`/`RequireRole` delegate to it; nav filters by plan feature; denied/upgrade states are standard. Full browser E2E remains a staging gate.

### Phase 3 — Tenant admin control center
**Goal:** tenant admin can operate every module without hidden server-only actions.
- API keys/webhooks UI, entitlement usage/upgrade page.
- Audit log UI, inspection-template editor, outbox/dead-letter UI.
- Account/billing/workspace switcher consolidated.
**Exit:** every tenant-admin action has a UI and audit trail.

**Phase 3 completed baseline:** `PHASE-3-TENANT-CONTROL-CENTER-2026-11-20.md`. Added the tenant control center, plan/usage/entitlements page, API key/webhook UI, audit-log UI and inspection-template editor. Backend **22 suites / 94 tests** and frontend **11 tests** pass.

### Phase 4 — SuperAdmin governance console
**Goal:** SuperAdmin can govern tenants, plans, support, partners, finance and risk from one surface.
- Unified ops dashboard, release/cost/DSAR/outbox links.
- Tenant 360 with plan, usage, invoices, tickets, contracts, audit.
- Cross-role impersonation with explicit reason and expiry.
**Exit:** no platform decision requires direct DB access.

**Phase 4 completed baseline:** `PHASE-4-SUPERADMIN-GOVERNANCE-2026-11-20.md`. Added `/superadmin/governance`, Tenant 360 endpoint/page, and reason-bound/time-bound audited support impersonation with volatile-memory tokens. Backend **22 suites / 94 tests** and frontend **11 tests** pass.

### Phase 5 — Billing manager and subscription operations
**Goal:** billing manager can run the subscription lifecycle.
- SaaS invoices, credit notes, dunning timeline, change orders, proration, reconciliation.
- Payment failure/retry/receipt actions.
- Plan upgrade/downgrade with audit.
**Exit:** every invoice/payment/subscription state visible and actionable.

**Phase 5 completed baseline:** `PHASE-5-BILLING-MANAGER-2026-11-20.md`. Added the Billing Operations console, invoice receipts, manual reconciliation, dunning retry, proration/change-order preview and application, credit notes, payment history and audit entries. Backend **22 suites / 94 tests** and frontend **11 tests** pass; OpenAPI **456 paths / 17 critical routes**. Live Razorpay capture/refund/retry and GST/e-invoice remain external.

### Phase 6 — Support, CSAT and knowledge operations
**Goal:** support engineer can resolve without leaving the workspace.
- Ticket 360 with tenant plan, SLA, incidents, recent changes.
- KB search/insert into reply, CSAT queue, escalation ladder.
- Support redaction and PII-safe diagnostics.
**Exit:** ticket → KB → reply → CSAT is complete.

**Phase 6 completed baseline:** `PHASE-6-SUPPORT-CSAT-2026-11-20.md`. Added Ticket 360 with plan/SLA/escalation/incidents/recent changes, KB search and insert-into-reply, CSAT queue, tenant CSAT authorization fix, audited PII redaction and PII-safe diagnostics. Backend **22 suites / 94 tests** and frontend **11 tests** pass; OpenAPI **460 paths / 17 critical routes**. Email/WhatsApp CSAT delivery and external KB sync remain external.

### Phase 7 — Partner lifecycle and commission statements
**Goal:** partner self-service is complete.
- KYC upload/status, tiering, statements, clawback statement, payout method.
- Referral → tenant → commission → payout drill-down.
**Exit:** partner can see exactly what they earn and why.

**Phase 7 completed baseline:** `PHASE-7-PARTNER-LIFECYCLE-2026-11-20.md`. Added partner statement/drill-down, KYC upload and status, tier display, persisted bank/UPI payout method, clawback statement, plus commission correctness fixes (plan ID lookup and removal of fabricated all-time multipliers). Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **464 paths / 17 critical routes**. Razorpay Route beneficiary transfer and automated KYC verification remain external.

### Phase 8 — Driver safety and duty console
**Goal:** driver has one safe, mobile-first duty flow.
- Duty status, fatigue/duty remaining, document expiry.
- Incident report, handover checklist, live trip guidance.
- Batta/payroll and alerts.
**Exit:** driver can complete a full trip without admin intervention.

**Phase 8 completed baseline:** `PHASE-8-DRIVER-SAFETY-2026-11-20.md`. Added persisted duty/fatigue, document-expiry alerts, active return checklist and driver-approved return handover, incident reporting, persisted allowance claims with admin approval, and removed synthetic odometer/billing fallbacks from the driver console. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **518 paths / 17 critical routes**. Payroll disbursement, tenant inspection photo/video from the driver console and role-account UAT remain external/partial.

### Phase 9 — Customer portal and privacy
**Goal:** customer self-service is complete.
- Live tracking, support tickets, privacy/DSAR, saved methods, reschedule/cancel.
- Contract/PDF, invoice, deposit status, CaaS swap/return.
**Exit:** customer can complete every allowed action in portal.

**Phase 9 completed baseline:** `PHASE-9-CUSTOMER-PORTAL-PRIVACY-2026-11-20.md`. Added live telematics tracking, customer support tickets, privacy/DSAR export and request UI, saved payment-method labels, reschedule/cancel with audit, deposit status, and payment-reference submission without falsely marking invoices paid. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **473 paths / 17 critical routes**. Gateway capture/tokenisation, telematics provisioning and legal sign-off remain external.

### Phase 10 — Public booking and guest tracking
**Goal:** public journey is complete and recoverable.
- Availability → booking → payment → receipt → tracking.
- Guest support/refund status and retry.
**Exit:** guest can recover from payment/booking failure without staff.

**Phase 10 completed baseline:** `PHASE-10-PUBLIC-BOOKING-GUEST-2026-11-20.md`. Added guest booking recovery with fresh signed tokens, payment retry without duplicate booking, receipt with invoice/payment/refund rows, guest support tickets, refund requests through the finance approval workflow, and recovery/retry UI on public booking and tracking pages. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **478 paths / 17 critical routes**. Live gateway execution, notification delivery and telematics provisioning remain external.

### Phase 11 — Fleet asset master and class depth
**Goal:** every asset class has correct fields, docs and UI.
- Class registry validation, class detail pages, meter/fuel/site fields.
- Asset photos/documents, lifecycle and transfer.
**Exit:** car/bike/bus/truck/trailer/JCB/crane/equipment have complete forms.

**Phase 11 completed baseline:** `PHASE-11-FLEET-ASSET-CLASS-2026-11-20.md`. Added class detail pages, project-site and class-default meter handling, class-aware form/spec depth, vehicle lifecycle timeline, branch/site transfer with active-booking guards and audit, and retirement lifecycle entries. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **479 paths / 17 critical routes**. RTO/telematics verification and class-by-class staging UAT remain external.

### Phase 12 — Allocation, availability and dispatch truth
**Goal:** one allocation ledger is the only availability truth.
- Derive vehicle status from active allocations.
- Booking, CaaS, maintenance, blocks, transfers all write allocations.
- Backfill, conflict UI, waitlist/overbooking.
**Exit:** no double allocation in staging load test.

**Phase 12 completed baseline:** `PHASE-12-ALLOCATION-DISPATCH-2026-11-20.md`. Bookings, CaaS, maintenance, blocks and transfers now write the allocation ledger; vehicle status is derived from active allocations; backfill covers bookings/CaaS/blocks/maintenance; reconcile and conflict/mismatch UI added. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **481 paths / 17 critical routes**. The 10× staging load test and concurrency evidence remain external and are not marked fixed.

### Phase 13 — Maintenance, parts and vendor procurement
**Goal:** complete maintenance lifecycle.
- Preventive plans → auto work orders → approval → parts stock → expense.
- Vendor scorecard, purchase orders, receive-to-stock, invoice matching.
- Tyres/fuel/incident downtime.
**Exit:** every maintenance cost traces to an asset and vendor.

**Phase 13 completed baseline:** `PHASE-13-MAINTENANCE-PROCUREMENT-2026-11-20.md`. Added due-plan → auto work order generation with approval gating, maintenance block/allocation writes, work-order approval UI, vendor invoice matching on purchase orders, invoice-match metrics in vendor scorecards, and retained parts-stock/expense linkage. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **483 paths / 17 critical routes**. External invoice automation and vendor/workshop UAT remain pending.

### Phase 14 — Telemetry and live operations
**Goal:** telematics is operational, not just storage.
- Device registry, OEM/TLS adapters, position/odometer/fuel ingestion.
- Geofence, idle/overspeed, immobilizer, alert rules.
- Live map, trip replay, asset/driver scoring.
**Exit:** live position and alerts visible to dispatch/customer with retention.

**Phase 14 completed baseline:** `PHASE-14-TELEMETRY-LIVE-2026-11-20.md`. Added device registry and token ingestion, fuel/meter fields, configurable alert rules, geofences, overspeed/idle/fuel-drop/geofence alerts, immobilizer command queue, live map, trip replay, asset/driver scoring and dispatch telemetry UI. Customer tracking already consumes the latest position. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **495 paths / 17 critical routes**. Physical OEM/TLS devices, provider immobilizer acknowledgement and 10× load evidence remain external.

### Phase 15 — Compliance, safety and audit evidence
**Goal:** compliance is enforceable and auditable.
- Templates, document ledger, renewal tasks, qualification matrix.
- Incident SLA, insurance claims, auditor pack.
- WORM/retention/AV evidence.
**Exit:** dispatch blocked on expired documents; audit pack reproducible.

**Phase 15 completed baseline:** `PHASE-15-COMPLIANCE-AUDIT-2026-11-20.md`. Confirmed dispatch blocking on missing/expired vehicle and driver compliance; added persisted sealed audit packs with SHA-256/HMAC, seven-year retention, legal hold, incident/claims/media/audit-chain evidence, upload SHA/AV/retention metadata and evidence controls. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **499 paths / 17 critical routes**. External WORM storage, AV engine and legal retention sign-off remain pending.

### Phase 16 — Finance, GST and reconciliation
**Goal:** money is ledger-first.
- Deposit/refund/credit note/invoice/recon exception queue.
- GST place of supply, GSTR, IRN/e-way adapter boundary.
- Settlement/vendor payout reconciliation.
**Exit:** every booking ties to payment/invoice or exception.

**Phase 16 completed baseline:** `PHASE-16-FINANCE-GST-RECON-2026-11-20.md`. Persisted reconciliation runs with repair actions, added GSTR-1 local summary with place-of-supply/B2B/B2C/credit notes, IRN/e-way queued adapter boundary, and settlement reconciliation exceptions; removed synthetic payout seeding. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **506 paths / 17 critical routes**. External GSP/IRP filing, gateway settlement and bank reconciliation remain pending.

### Phase 17 — API, outbox, webhooks and integrations
**Goal:** integrations are a product, not a hidden script.
- OpenAPI client/contract tests, API-key scopes, usage.
- Outbox worker/dead-letter/replay, webhook history, retry.
- Meta/WhatsApp/email/SMS adapters with provider gates.
**Exit:** tenant can self-manage integrations safely.

**Phase 17 completed baseline:** `PHASE-17-API-OUTBOX-INTEGRATIONS-2026-11-20.md`. Added explicit API-key scopes with usage telemetry and corrected scope-to-permission mapping; outbox stats, dead-letter bulk replay and webhook delivery history; provider gates for in-app/email/SMS/WhatsApp/push; and tenant integration UI for scopes, usage, gates and history. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **510 paths / 17 critical routes**. Provider credentials/Meta review, live webhook load and SDK publishing remain external.

### Phase 18 — Scale, observability, release and UAT
**Goal:** production readiness with evidence.
- Redis cache invalidation, metrics, traces, SLOs, alerts.
- k6 10×, 24h soak, 100-same-slot, DR failover.
- Pen test, DPDP/legal, UAT signatures, on-call.
- Clean tree, commit, tag, deploy, rollback.
**Exit:** signed launch decision with no P0 open.

**Phase 18 code-side baseline:** `PHASE-18-SCALE-OBSERVABILITY-RELEASE-2026-11-20.md`. Added distributed Redis tenant-cache invalidation, `/health/slo` and `/health/release`, k6 10×/soak/same-slot scripts, and expanded release gates for observability/on-call/legal/capacity/UAT evidence. Backend **22 suites / 95 tests** and frontend **11 tests** pass; OpenAPI **512 paths / 17 critical routes**. **Exit NOT met:** release check is not ready (535 dirty files, no tag, missing production/human gates); load/soak/same-slot/DR/pen-test/DPDP/legal/UAT/on-call evidence remains external.

---

## 4. Phase gates and evidence

| Gate | Required evidence |
|---|---|
| Role gate | Role × route × branch × entitlement E2E pass |
| Data gate | Allocation/recon/invoice invariants pass |
| UI gate | Loading/empty/error/403/upgrade states reviewed |
| Security gate | Pen test, CSP, CSRF, session revocation, upload scan |
| Scale gate | p95/p99, error budget, 10× load, soak |
| Release gate | Clean tree, tag, CI deploy, rollback drill |
| Business gate | UAT signed by owner/branch/fleet/finance/support |

---

## 5. Suggested sequencing

1. Phases 0–2 first: role truth, route truth, UI access truth.
2. Phases 3–8: admin/superadmin/billing/support/partner/driver.
3. Phases 9–10: customer/public.
4. Phases 11–15: fleet/allocation/maintenance/telemetry/compliance.
5. Phases 16–17: finance/API/integrations.
6. Phase 18 last: scale, security, release and UAT.

No phase should be marked complete from UI alone; each needs server + DB + tests + evidence.
