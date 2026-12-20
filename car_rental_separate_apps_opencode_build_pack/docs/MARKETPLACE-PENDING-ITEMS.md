# Marketplace — pending items register

Date: 18 Dec 2026

Status of the WheelHouse marketplace build after Phases 0–11 and the full quality gate / 34-page headed tour.

**Code-level marketplace work is complete and green.** The items below are the remaining pending/open items. They are external-provider, infrastructure, legal, or release-process dependencies and must not be reported as done until evidence is attached.

## Verified green baseline

- `node scripts/quality-gate.mjs all`: **GREEN 11/11 gates** (713s) — backend Jest 139 suites / 768 tests, frontend Vitest 29 files / 133 tests, Playwright 75/75 across 25 specs, 6/6 runtime probes, build + bundle budget + static contracts passed.
- Headed visual tour `e2e/manual-marketplace-full-tour.spec.ts`: **5/5 passed**, 34 pages at 30–45s each (19.9 min), 34 screenshots in `test-results/tour/`.
- Tenant demo workspace role sync: **12/12 roles in sync** verified live.

## Pending register

| # | Area | Pending item | Why pending / dependency | Owner | Closure evidence required | Status |
|---|---|---|---|---|---|---|
| 1 | Payments | Live marketplace payment/escrow/order creation | No live Razorpay/provider keys or finance sign-off; current flow intentionally says seller arranges payment/handover | Finance / Engineering | Live key config, webhook secret, successful order/payment/refund test, finance reconciliation | OPEN |
| 2 | Payments / FX | Multi-currency settlement, payouts and FX rate governance | Current settlement/ledger/invoices are INR-only; display FX is indicative only | Finance / Product | Provider/payout rail, FX rate SLA, ledger currency handling, tax/accounting sign-off | OPEN |
| 3 | KYC / Trust | Provider-backed seller KYC/KYB, RC, insurance, PUC/permit verification | Requires external verification provider credentials and ops SLA | Ops / Compliance | Provider account, verified end-to-end seller/customer test, manual fallback SLA | OPEN |
| 4 | Identity | Enterprise SSO (SAML/OIDC), SCIM provisioning, org MFA policy | Requires IdP configuration and security design/review; customer login is tenant-workspace scoped | Engineering / Security | IdP metadata, SSO login test, SCIM sync test, security sign-off | OPEN |
| 5 | Identity | Global cross-tenant customer identity / OTP claim | Requires SMS/WhatsApp provider + verified identity design; current cross-seller bookings are linked by portal user within the logged-in workspace | Product / Engineering | Verified OTP/SSO flow across tenants, claim/recovery tests, privacy review | OPEN |
| 6 | White-label | Customer-owned domains + automated TLS, per-tenant email sender domains, tenant PWA branding | Requires DNS/TLS/email infrastructure and domain ownership process | Engineering / DevOps | Custom domain resolved with valid TLS, tenant sender SPF/DKIM verified, tenant PWA assets | OPEN |
| 7 | Operations | Production HA/DR, multi-region deployment, backup/restore rehearsal, capacity/load/soak evidence, SLO/on-call sign-off | Requires production infrastructure and runbook drills | DevOps / Engineering | Restore rehearsal log, failover test, load/soak report, dashboards/alert routing, on-call roster | OPEN |
| 8 | Security / Legal | External pen test closure, legal/DPDP/GST review, DPA/subprocessor pack, UAT sign-off | Human/legal/security exercises outside codebase | Legal / Security / Product | Pen-test report + dispositions, legal approvals, UAT sign-off (`docs/MARKETPLACE-LAUNCH-GATES.md`) | OPEN |
| 9 | Integrations | Warehouse/BI exports, scheduled report delivery, ERP/CRM connectors | Only scoped CSV enterprise export and platform webhooks/API keys exist today | Product / Integrations | Contracted connector specs, scheduled export job tests, API versioning/SLA/rate-tier policy | OPEN |
| 10 | Mobile / Browser | Native mobile app; full mobile-Chrome marketplace regression; Lighthouse/Core Web Vitals budgets | Mobile app is explicitly future; automated gate covers desktop Chrome + selected mobile/PWA specs + local bundle budget | Mobile / QA | Native apps released; mobile browser marketplace suite green; CWV/Lighthouse budgets enforced | OPEN |
| 11 | Quality gate ops | Observe nightly workflow in GitHub Actions, enable branch protection, add coverage threshold, split remaining 1298-line `MarketplaceListingPage` and 2357-line `MarketplacePage`, burn down legacy ESLint warnings (~7.1k) | Workflow wiring is committed in repo but not yet run on GitHub-hosted runner; warning count is baseline | Engineering / QA | Nightly run URL/artifact, branch protection setting, coverage/Lighthouse gate, file-size splits | OPEN |
| 12 | Release process | Commit / PR / release tag and deploy | Working tree changes are currently uncommitted | Engineering | Clean git status, PR merged, tag/deploy evidence | OPEN |

## Notes / honest wording

- Safe external wording: **“Multi-tenant marketplace platform with India-first INR settlement, indicative display FX, tenant storefronts, class-specific checkout and an enterprise reporting/quality-gate foundation.”**
- Do not claim “100% enterprise/global”, “live payments”, “globally localized”, “fully compliant”, or “PCI/SOC 2 certified” until the corresponding evidence above exists.
- Related docs: `docs/QUALITY-GATE.md`, `docs/ENTERPRISE-GLOBAL-BOUNDARIES.md`, `docs/MARKETPLACE-LAUNCH-GATES.md`, `docs/MARKETPLACE-E2E-MATRIX.md`.
