# Complete end-to-end Playwright test plan

Date: 15 Dec 2026
Application: WheelHouse / VedaSynk car rental platform (`car-rental-frontend` + `car-rental-backend`)
Release baseline: `v2.5.0-rc.1` (plus this test-only work)

## 1. Purpose

Give a browser/Playwright operator one complete plan to exercise every
end-to-end flow and every user-visible action across the whole application:

- Public marketing and guest booking
- Authentication and account recovery
- Customer portal
- Driver portal
- Tenant admin/staff roles (owner, branch, fleet, sales, accountant, booking, dispatcher)
- Finance, fleet, compliance, telematics, privacy, messaging and Meta lead surfaces
- SuperAdmin platform console
- Sales partner console and support console
- API contracts, RBAC, tenant isolation, security and production-readiness gates

The plan is executable in two ways:

1. **Automated**: the Playwright specs in `car-rental-frontend/e2e` (existing
   suites + the new `*-complete-*.spec.ts` suites).
2. **Manual/browser-agent assisted**: the route inventory and action checklist
   below can be handed to a browser agent/profile to walk the same surfaces and
   capture evidence.

## 2. Environments and credentials

- Frontend: Playwright preview build on `http://localhost:5174`
  (`npm run build && npm run preview -- --port 5174 --strictPort`), dev app on
  `http://localhost:5173`.
- API: `http://localhost:4100/api/v1` (health: `/api/v1/health`, ready:
  `/api/v1/health/ready`).
- Database: local seeded demo tenant `comp_demo_seed01` (MongoDB).
- Credentials are defined in `car-rental-frontend/e2e/helpers.ts` (`CREDENTIALS`):
  - Tenant owner: `demo@gmail.com` / `VedaOwner#2026!`
  - Platform SuperAdmin: `rahul.sharma@vedasynk.com` / `VedaPlatform#2026!`
  - Branch manager, fleet manager, sales, accountant, booking agent, dispatcher,
    driver, support, partner, billing, customer accounts.
- Customer credentials: `srikanth@gmail.com` / `VedaCustomer#2026!`.
- Never print or log secrets; browser storage keys are `wh-staff-user`,
  `wh-customer-identity` and `wh-portal`.

## 3. Test strategy and layers

| Layer | What it verifies | Where |
|---|---|---|
| Browser route crawl | Every static route renders for its intended role, no error boundary / chunk failure / access regression | `ui-complete-*.spec.ts` |
| Browser flow tests | Full multi-step user journeys (create, edit, transition, pay, download, approve, notify) | existing `ui-*.spec.ts`, `customer-*.spec.ts`, `driver-*.spec.ts`, `sync.spec.ts`, `push-e2e.spec.ts` |
| API contract/action tests | Auth, CRUD, state transitions, validation, webhooks, isolation, audit | existing `api-*.spec.ts` + `api-complete-inventory.spec.ts` |
| Security/RBAC | Role isolation, branch/tenant isolation, unauthorised access, privileged actions | `api-role-isolation`, `api-tenant-isolation`, `api-isolation`, `api-security-*`, `api-branch-isolation` |
| Responsive/a11y/PWA | Mobile layouts, no horizontal overflow, accessibility, service worker/offline | `a11y-phase10`, `responsive`, `pwa`, `ui-mobile-phase10`, `mobile-hardening` |
| Unit/integration gates | Engine/service logic, feature gates, specs | backend Jest, frontend Vitest |

### Execution order

1. Backend/frontend unit + build/lint gates.
2. API E2E suites (`e2e/api-*.spec.ts`) — ordered by `playwright` default file
   order, 1 worker, retries=1.
3. Browser E2E suites (`e2e/ui-*.spec.ts`, `customer-*`, `driver-*`, `pwa*`,
   `sync`, `push-e2e`, `responsive`, `a11y`, `mobile-*`, `workspace-switch`).
4. Full desktop run: `npx playwright test --project=desktop-chrome --reporter=line`.
5. Generate the final report from `test-results/results.json`.

## 4. Routes / surfaces inventory

Total router paths in `src/app/router.tsx`: **173** (including dynamic routes).

### 4.1 Public, auth and account recovery

`/`, `/services`, `/fleet`, `/fleet/:id`, `/book`, `/book/recover`,
`/book/track/:id`, `/book/relay/:legId`, `/pricing`, `/about`, `/contact`,
`/faq`, `/saas`, `/caas`, `/subscriptions` (redirect to `/caas`), `/blog`,
`/blog/:slug`, `/privacy-policy`, `/terms-and-conditions`,
`/refund-cancellation-policy`, `/data-protection-policy`, `/cookie-policy`,
`/partner/register`, `/login`, `/register`, `/forgot-password`,
`/reset-password`, `/accept-invite`, `/verify-email`, `/403`,
`/quotes/view/:id`.
Actions: navigate every CTA, locale/currency selectors, lead/contact/newsletter
forms, cookie consent, public fleet filters, guest booking/recovery/tracking
entry points, auth validation and password reset request, verification states.

### 4.2 Customer portal (`/customer/*`)

`/customer/login`, `/customer/quote`, `/customer/book`,
`/customer/dashboard`, `/customer/subscriptions`, `/customer/contracts`,
`/customer/esign/:bookingId`, `/customer/bookings`,
`/customer/bookings/:id`, `/customer/bookings/:id/handover`,
`/customer/handover`, `/customer/payments`, `/customer/invoices`,
`/customer/rewards`, `/customer/referrals`, `/customer/offers`,
`/customer/reviews`, `/customer/profile`, `/customer/support`,
`/customer/privacy`, `/customer/payment-methods`.
Actions: login/logout, dashboard refresh, quote request, create booking,
view my trips/detail, e-sign, handover, payments/invoices, renew/choose CaaS
plan, rewards/referrals, offers, review submission, profile update, support
ticket/reply, privacy export/correction/erasure request, payment method
add/remove.

### 4.3 Driver portal (`/driver/*`)

`/driver/duty`, `/driver/dashboard`, `/driver/bookings`, `/driver/dispatch`,
`/driver/availability`, `/driver/trips`, `/driver/payroll`, `/driver/profile`,
`/driver/notifications`.
Actions: go on/off duty, accept/decline dispatch, start/end trip with OTP and
odo/evidence capture, offline queue merge, SOS, chat, profile/document upload,
payroll/ledger view, notification read.

### 4.4 Tenant admin/staff (`/admin/*`)

Static routes (all must render for tenant owner):
`dashboard`, `command-center`, `control-center`, `entitlements`, `integrations`,
`messaging`, `meta`, `audit-logs`, `owner-dashboard`, `profile`, `team`,
`roles`, `leads`, `leads/pipeline`, `leads/assign`, `followups`, `customers`,
`reviews`, `customers/success`, `bookings`, `bookings/new`,
`bookings/automation`, `handover`, `offline-queue`, `quotes`, `quotes/new`,
`packages`, `calendar`, `availability`, `dispatch`, `relay`, `ai-optimizer`,
`asset-classes`, `telematics`, `allocations`, `vehicles`, `categories`,
`rate-cards`, `project-sites`, `fleet-ops`, `compliance`, `features`,
`documents`, `drivers`, `finance`, `finance/revenue`, `finance/payroll`,
`accounting-export`, `finance/expenses`, `website/blog`, `website/pricing`,
`website/newsletter`, `website/caas`, `finance/reminders`, `payments`,
`reconciliation`, `gst`, `invoices`, `discounts`, `offers`, `rewards`,
`referrals`, `reports`, `reports/360`, `saas-billing`, `settings`, `branches`,
`feature-flags`, `approvals`, `account`, `privacy`, `outbox`, `pilot-uat`,
`notifications`, `notification-templates`, `notification-ops`, `subscriptions`,
`subscriptions/plans`, `subscriptions/assign`, `subscriptions/verify`,
`contract-manager`, `contracts`, `driver-console`, `fleet`, `payments-ledger`,
`tenant-support`, `vendor-payouts`, `platform-offers`, `saas-invoices`,
`promotions`, `data-export`.
Dynamic detail routes: `roles/:id`, `leads/:id`, `customers/:id`,
`bookings/:id`, `handover/:id`, `quotes/:id`, `asset-classes/:code`,
`vehicles/:id`, `drivers/:id`, `payments/:id`, `invoices/:id`, `reports/:key`.
Actions: create/edit/delete/transition for leads, customers, bookings, quotes,
vehicles, drivers, packages, rate cards, geofences, telematics devices,
immobilizer commands (typed confirmation + safety interlock), invoices,
payments, refunds, expenses, discounts/offers/rewards/referrals, contracts,
subscriptions, approvals, privacy DSAR/retention approval/re-run, messaging
credentials/test send/receipt secret, Meta OAuth mapping/lead retry, FX rate
publication, notification templates/ops, role/staff management, branch config,
integrations/API keys/webhooks, audit export/manifests, feature flags.

### 4.5 SuperAdmin (`/superadmin/*`)

`dashboard`, `tenants`, `tenants/:id/360`, `plans`, `cost-governance`,
`subscriptions-roster`, `payouts-settlements`, `broadcast-offers`,
`notification-templates`, `notification-ops`, `fx`, `messaging`, `branding`,
`audit-logs`, `system-health`, `team`, `commissions`, `support-tickets`,
`knowledge-base`, `catalogue`, `governance`, `billing-operations`,
`enterprise-contracts`, `dlt-templates`.
Actions: tenant lifecycle and impersonation, plan/feature management, platform
revenue/cost dashboards, subscriptions and dunning, payouts/settlements,
broadcast offers, notification templates/ops, FX publish/history, VAPID
generate/disable, branding, audit logs, system health/webhooks, team roster,
partner commissions, support tickets/KB, catalogue, governance, billing ops,
enterprise contracts, DLT template hub.

### 4.6 Sales, partner and support consoles

- Sales: `/sales/dashboard`, `leads`, `pipeline`, `bookings`, `quotes`,
  `quotes/new`, `quotes/:id`, `followups`, `customers`, `customers/:id`,
  `packages`, `vehicles`, `drivers`, `availability`, `dispatch`, `profile`.
- Partner: `/partner/dashboard`, `referrals`, `tenants`, `payouts`,
  `statement`, `analytics`, `/partner/register`.
- Support: `/support/workspace`, `diagnostics`, `analytics`.

## 5. Cross-cutting action and security checklist

- **Auth/RBAC**: every role can open allowed pages; forbidden pages show the
  access-denied state; customer cannot enter admin; token refresh keeps session;
  MFA/login error/rate-limit paths; workspace switch isolation.
- **Tenant/branch isolation**: cross-tenant and branch-scoped API calls denied;
  queried data limited to company/branch.
- **Validation/errors**: every form rejects missing/invalid fields cleanly (no
  unhandled error boundary or 500); toasts/error states are user-visible.
- **Webhooks/receipts**: Meta signature verification, messaging receipt secret
  or HMAC, Razorpay/SAAS webhook idempotency, telematics device auth/command ack.
- **Auditability**: sensitive actions write audit records (privacy retention,
  messaging settings, FX publish, Meta mapping, telematics commands, RBAC).
- **Data lifecycle**: privacy DSAR/erasure/retention, notification pruning,
  soft deletes, upload retention.
- **UX states**: loading skeletons, empty states, pagination/filter/search,
  responsive/mobile overflow, accessibility basics, PWA offline/service worker.
- **Localisation/FX**: Hindi/English switch, display-only USD with indicative
  badge, settlement currency unchanged on ledger/invoices/payments.

## 6. New complete-crawl Playwright suites (added in this pass)

| Spec | Scope |
|---|---|
| `ui-complete-public.spec.ts` | Every public/auth/legal route, page-error capture, broken-image/overflow checks |
| `ui-complete-admin.spec.ts` | Every static `/admin/*` route for tenant admin, error/access assertions |
| `ui-complete-superadmin.spec.ts` | Every static `/superadmin/*` route for platform SuperAdmin |
| `ui-complete-portals-roles.spec.ts` | Customer, driver, sales, partner and support routes + role surface checks |
| `api-complete-inventory.spec.ts` | Broad safe GET contract sweep across 80+ API endpoints per role + OpenAPI inventory assertions |

Existing action-level flows remain in the 190+ existing specs listed by
`Get-ChildItem e2e -Filter *.spec.ts`; the plan maps gaps where no action spec
exists (e.g. static-route rendering and broad cross-module inventory).

## 7. Commands

From `car-rental-frontend/`:

```powershell
# Focused new complete suites
npx playwright test e2e/ui-complete-public.spec.ts e2e/ui-complete-admin.spec.ts `
  e2e/ui-complete-superadmin.spec.ts e2e/ui-complete-portals-roles.spec.ts `
  e2e/api-complete-inventory.spec.ts --project=desktop-chrome --reporter=line

# Entire desktop application suite (API + UI + PWA + security + a11y)
npx playwright test --project=desktop-chrome --reporter=line

# JSON report (configured in playwright.config.ts -> test-results/results.json)
node -e "const r=require('./test-results/results.json'); console.log(r.stats)"
```

Backend/frontend gates:

```powershell
cd ../car-rental-backend; npm run build; npm test; npm run lint
cd ../car-rental-frontend; npm test; npx tsc --noEmit; npm run lint; npm run build
```

## 8. Evidence and reporting

- Playwright HTML report: `car-rental-frontend/playwright-report/index.html`.
- Playwright JSON: `car-rental-frontend/test-results/results.json`.
- Screenshots/videos/traces: `car-rental-frontend/test-results/artifacts`.
- Final written report: `docs/E2E-COMPLETE-TEST-REPORT-2026-12-15.md` with:
  - commit/tag and environment
  - commands executed
  - suites/tests counts and pass/fail/flaky totals
  - per-spec result table (parsed from `results.json`)
  - failure/flake RCA with evidence
  - coverage gap and residual-risk notes
  - final sign-off recommendation

## 9. Entry/exit criteria

**Entry:** backend running with seeded demo tenant on `:4100`, frontend
builds, clean `playwright.config.ts` webServer, no stale port conflicts.

**Exit (green):**
- All desktop Playwright specs execute; 0 unexpected failures.
- Known external/credential-gated flake (`api-api-key-rotation`) either passes
  or is documented with retry evidence.
- Route crawls cover all static routes in the inventory with zero uncaught
  page errors / error-boundary screens.
- API inventory sweep has no unexpected 5xx and respects RBAC.
- Backend/frontend unit, build, lint green (lint warnings only).
- Final report written and committed with the plan and new specs.

## 10. Triage rules

- **Product defect**: invariant, data corruption, access leak, missing state
  transition, 5xx, or error boundary on a valid route -> fix before sign-off.
- **Test/data issue**: accumulated demo data breaks assumptions, route missing
  because it is intentionally role-gated -> adjust test expectation or use
  role-appropriate session, never hide a real access regression.
- **External/credential gated**: live KYC/DL/RC, payments/e-sign/GST/IRP,
  provider credentials, Meta Graph, OEM telemetry/MQTT, email/SMS/WhatsApp.
  Verify configuration/gating and failure paths; do not fake live delivery.
- **Flake policy**: Playwright retries=1; a flake must pass on retry and be
  recorded in the report with the spec name. Repeated flake becomes a bug.
