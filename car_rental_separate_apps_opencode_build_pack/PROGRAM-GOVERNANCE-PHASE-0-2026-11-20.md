# Phase 0 — Program governance and truth baseline

Date: 20 Nov 2026

## 1. Baseline inventory (generated)

Source: `scripts/truth-baseline.js` → `TRUTH-BASELINE-2026-11-20.json`

| Area | Count |
|---|---:|
| Backend modules | 37 |
| Backend controllers | 38 |
| HTTP routes | 542 |
| Mongoose schemas | 101 |
| Backend test suites | 21 |
| Frontend pages | 118 |
| Frontend components | 178 |
| Frontend test files | 3 |
| Role-specific navs | 7 |
| Scheduler jobs | 9 |

Scheduled jobs:

1. `recoverNotifications`
2. `processOutbox`
3. `reconcileDaily`
4. `scanRenewalTasks`
5. `materializeRecurring`
6. `scanIncidentSla`
7. `enforceLifecycles`
8. `markNoShows`
9. `scanDocumentExpiries`

Role navs:

- `SUPERADMIN_NAV`
- `ADMIN_NAV`
- `BILLING_NAV`
- `PARTNER_NAV`
- `SUPPORT_NAV`
- `DRIVER_NAV`
- `SALES_NAV`

## 2. Status taxonomy (frozen)

| Status | Meaning | Evidence required |
|---|---|---|
| **Fixed** | Code + DB + UI + tests are present and current | Build + tests + relevant E2E/contract test |
| **Partial** | Some layers exist; acceptance criteria are not met | Linked gap + missing layers listed |
| **Pending external** | Cannot be completed without provider/cloud/legal/human action | Named blocker and owner |
| **Superseded** | Replaced by a newer register or model | Link to replacement |

Rules:

1. A screen alone is **not** fixed.
2. An API alone is **not** fixed if the role UI/acceptance flow is required.
3. A provider simulation is **not** live-provider evidence.
4. A local unit test is **not** load/DR/UAT evidence.
5. No ID may exist in two unresolved registers.
6. No status changes without an evidence link.
7. External blockers stay external; they are never relabelled as fixed.

## 3. Register reconciliation

| Register | Scope | Current truth | Authority |
|---|---|---|---|
| `SYNC-GAPS-S1-S16-STATUS-2026-11-20.md` | DB/server/UI/provider sync | 6 fixed, 10 partial, 0 pending code-only | Sync authority |
| `MANAGEMENT-GAPS-M1-M15-STATUS-2026-11-20.md` | Management | 8 fixed, 5 partial, 2 pending | Management authority |
| `BOOKING-GAPS-B1-B18-STATUS-2026-11-20.md` | Booking | 7 fixed, 2 code-fixed with external evidence, 8 partial, 1 external-boundary | Booking authority |
| `COMPLIANCE-SAFETY-C1-C10-STATUS-2026-11-20.md` | Compliance | 6 fixed, 3 partial, 1 external | Compliance authority |
| `SUBSCRIPTION-DEFECTS-SUB1-SUB12-STATUS-2026-11-20.md` | Subscription | 9 fixed, 2 partial, 1 external | Subscription authority |
| `P0-CLOSURE-STATUS-2026-11-20.md` | P0 | 7 fixed | P0 authority |
| `P1-CLOSURE-STATUS-2026-11-20.md` | P1 | 5 fixed, 3 partial, 6 pending | P1 authority |
| `P2-CLOSURE-STATUS-2026-11-20.md` | P2 | 2 partial | P2 authority |
| `NO-EXTERNAL-GAPS-BACKLOG-2026-11-20.md` | Code-only remaining | Active execution queue | Backlog authority |
| `FUTURE-PENDING-FIXES-2026-11-20.md` | External/human pending | Active external register | External authority |
| `COMPREHENSIVE-18-PHASE-PLAN-2026-11-20.md` | Delivery phases | Program plan | Program authority |

The earlier 100-feature HTML report is **historical scoring**, not a live status register. Domain registers above supersede it when they disagree.

## 4. Role ownership matrix

| Role | Business owner | Primary scope | Escalation |
|---|---|---|---|
| SUPERADMIN | Platform owner | Tenants, plans, catalogue, support, audit | CTO |
| BILLING_MANAGER | Finance ops lead | Payouts, invoices, dunning, reconciliation | CFO |
| SUPPORT_ENGINEER | Support lead | Tickets, SLA, KB, CSAT | Support manager |
| SALES_PARTNER | Partner ops | Referrals, KYC, statements, commissions | Partnerships lead |
| TENANT_ADMIN | Tenant owner | CRM, bookings, fleet, finance, settings | Platform success |
| STAFF | Branch/ops manager | Branch-scoped ops | Tenant admin |
| SALES_EXECUTIVE / SALES_REP | Sales lead | Leads, quotes, bookings, customers | Tenant admin |
| DRIVER | Fleet ops lead | Duty, trips, handover, payroll, safety | Branch manager |
| CUSTOMER | Customer success | Portal, payments, contracts, privacy | Support |
| PUBLIC / GUEST | Growth/content | Public site, booking, tracking | Tenant admin |
| API / INTEGRATION | Integrations owner | API keys, webhooks, outbox | Platform owner |

## 5. Release gates (frozen)

| Gate | Required evidence | Owner |
|---|---|---|
| G0 Role truth | Role × route × branch × entitlement E2E | Platform |
| G1 Data truth | Allocation/recon/invoice invariants | Platform + finance |
| G2 UI truth | Loading/empty/error/403/upgrade states | Product |
| G3 Security | Pen test, CSP, CSRF, session revocation, upload scan | Security |
| G4 Scale | 10× k6, 24h soak, 100 same-slot, p95/p99 | Platform |
| G5 DR | Restore drill + failover RTO/RPO | Platform |
| G6 Release | Clean tree, tag, CI deploy, rollback drill | Release |
| G7 UAT | Owner/branch/fleet/finance/support signatures | Business |

## 6. External blockers (do not schedule as code)

- Azure subscription, DNS, Front Door, Container Apps, Blob production.
- Atlas/Cosmos provisioning, PITR, multi-region DR.
- Razorpay live checkout/refund/mandates/settlement.
- IRP/e-invoice/e-way/VAHAN/AIS-140 credentials.
- Meta/WhatsApp, DLT SMS, email/push providers.
- Aadhaar/OTP e-sign and legal template approval.
- Pen test, DPDP/legal sign-off, human UAT, on-call rota.
- 10× load, 24h soak, DR drill.

## 7. Phase 0 exit checklist

- [x] Inventory generated.
- [x] Status taxonomy frozen.
- [x] Register ownership assigned.
- [x] Role owner matrix defined.
- [x] Release gates defined.
- [x] External blockers separated.
- [ ] All future status updates include an evidence link.
- [ ] All new route/page/schema additions update the baseline and OpenAPI contract.
- [ ] All phase work maps to one phase ID and one owner.

## 8. Immediate governance controls

1. **One ID, one register** — new work must use `S*`, `M*`, `B*`, `C*`, `SUB*`, `P0/P1/P2` or a phase ID.
2. **Evidence before status** — build/test/contract/provider/load/legal as applicable.
3. **UI closure rule** — if the role needs a screen, API-only cannot close it.
4. **External separation** — pending provider/cloud/legal items stay in `FUTURE-PENDING-FIXES`.
5. **Baseline refresh** — rerun `node scripts/truth-baseline.js` after every phase and commit the JSON with the phase report.
6. **Contract refresh** — every new controller route must regenerate `openapi.json` and pass `npm run openapi:contract`.
