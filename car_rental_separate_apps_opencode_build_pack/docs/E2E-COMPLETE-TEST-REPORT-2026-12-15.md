# Complete end-to-end Playwright test report

Date: 15 Dec 2026
Release baseline: `v2.5.0-rc.1` (commit `9dc308b`) + test-only additions in this pass
Environment: Windows local, API `http://localhost:4100/api/v1` (seeded demo tenant `comp_demo_seed01`), frontend production preview `http://localhost:5174`, Chrome desktop (`desktop-chrome`), 1 worker, retries = 1.

Related documents:
- Test plan: `docs/E2E-COMPLETE-TEST-PLAN-2026-12-15.md`
- Cleaned per-test run log: `docs/E2E-COMPLETE-TEST-LOG-2026-12-15.txt`

## 1. Executive summary

**Result: GREEN — 203 executed, 202 passed, 1 flaky (passed on retry), 0 failed, 0 skipped.**

- Final full desktop Playwright command:
  `npx playwright test --project=desktop-chrome --reporter=line`
- Duration: **13.9 minutes**
- Spec files executed: **91**
- New complete-crawl suites added in this pass: **5 specs / 13 tests — all passed**
- Flake: `e2e/api-api-key-rotation.spec.ts` failed attempt 1 and passed on retry (known retry-sensitive grace-window test; recorded below).
- No product code changes were required in this pass; two test robustness fixes were applied:
  1. `e2e/customer-booking.spec.ts` now picks a far-future slot and prefers priced vehicles, avoiding accumulated demo/e2e compliance-blocked and unpriced vehicles.
  2. `e2e/api-complete-inventory.spec.ts` uses `process.cwd()` for the OpenAPI path (ESM compatibility).

## 2. Gates executed

| Gate | Command | Result |
|---|---|---|
| Backend build | `npm run build` (backend) | green |
| Backend unit | `npm test` (backend) | **89 suites / 420 tests passed** |
| Backend lint | `npm run lint` | 0 errors (warnings only) |
| Frontend unit | `npm test` | **14 files / 50 tests passed** |
| Frontend typecheck | `npx tsc --noEmit` | green |
| Frontend lint | `npm run lint` | 0 errors (warnings only) |
| Frontend build | `npm run build` | green (preview bundle) |
| OpenAPI | `npm run openapi:client` | **694 paths** |
| New complete suites (focused) | `npx playwright test e2e/ui-complete-*.spec.ts e2e/api-complete-inventory.spec.ts --project=desktop-chrome` | **13/13 passed** |
| Full desktop E2E | `npx playwright test --project=desktop-chrome --reporter=line` | **203 executed — 202 passed, 1 flaky on retry, 0 failed** |

## 3. New complete-crawl coverage added

| Suite | Tests | Routes / endpoints covered |
|---|---:|---|
| `ui-complete-public.spec.ts` | 3 | 25 public/auth/legal routes; fleet detail navigation; language/currency controls; page-error capture |
| `ui-complete-admin.spec.ts` | 1 | 91 static `/admin/*` routes for tenant owner; no access-denied/fatal error boundary; uncaught page errors checked |
| `ui-complete-superadmin.spec.ts` | 1 | 23 static `/superadmin/*` routes for platform SuperAdmin |
| `ui-complete-portals-roles.spec.ts` | 5 | Customer 17 routes; Driver 8; Sales 14; Partner 6; Support 3 routes across role sessions |
| `api-complete-inventory.spec.ts` | 3 | OpenAPI path/module inventory; **100 safe GET endpoints** (78 tenant + 7 public + 15 SuperAdmin); RBAC checks (anonymous/tenant/platform) |
| **Total** | **13** | All green in focused run and in the final full run |

Notes:
- Every static route from the router inventory (public/auth, admin, SuperAdmin, customer, driver, sales, partner, support) was visited with the intended role.
- Dynamic detail routes (`bookings/:id`, `invoices/:id`, `vehicles/:id`, etc.) remain covered through existing action/flow specs (booking lifecycle, relay, fleet, finance, contracts, notifications, etc.) rather than synthetic IDs in the crawler.
- The API sweep asserts HTTP 200 for curated read endpoints and verifies RBAC rejects anonymous tenant endpoints and tenant tokens on platform routes.

## 4. Flake / failure log

### Flaky (passed on retry, not a failure)
- `api-api-key-rotation.spec.ts` — "keeps the old key valid during the grace window and revokes both on request".
  - Attempt 1 failed; automatic retry passed. This is the same known retry-sensitive API-key rotation test observed in previous release runs. It remains a watch item; no product defect reproduced outside the first attempt.

### Resolved in this pass
- `customer-booking.spec.ts` failed in the earlier full run because accumulated demo data added compliance-blocked vehicles (`missing: rc, insurance, puc`) as the first dropdown options, and all first 8 options were rejected at create time.
  - Fix: test uses a +45-day pickup date/time and filters for priced options first.
  - Verified: focused `1/1 passed`; final full run passed.
- Earlier `ui-messaging` test-id mismatch was fixed by forwarding `data-testid` attributes through the shared `Card` component (already part of `v2.3.0-rc.1` foundation).

## 5. Per-spec final results (91 spec files, 203 tests)

All listed specs passed in the final run; the single flaky test (`api-api-key-rotation.spec.ts`) passed on retry.

| Spec | Tests |
|---|---:|
| `a11y-phase10.spec.ts` | 2 |
| `api-accounting-export.spec.ts` | 1 |
| `api-api-key-rotation.spec.ts` | 1 |
| `api-asset-readiness.spec.ts` | 1 |
| `api-auth.spec.ts` | 7 |
| `api-branch-config-phase1.spec.ts` | 1 |
| `api-branch-isolation.spec.ts` | 2 |
| `api-branch-transfer-approval.spec.ts` | 1 |
| `api-catalogue.spec.ts` | 3 |
| `api-class-operations.spec.ts` | 1 |
| `api-complete-inventory.spec.ts` | 3 |
| `api-contract-lifecycle.spec.ts` | 1 |
| `api-core.spec.ts` | 11 |
| `api-cost-governance.spec.ts` | 1 |
| `api-customer-success.spec.ts` | 1 |
| `api-documents-phase11.spec.ts` | 2 |
| `api-entitlements.spec.ts` | 1 |
| `api-fleet-booking-phase3.spec.ts` | 1 |
| `api-fleet-classes.spec.ts` | 1 |
| `api-fleet-ops-phase4.spec.ts` | 1 |
| `api-fleet-profile.spec.ts` | 1 |
| `api-fx-i18n.spec.ts` | 1 |
| `api-inspection-template.spec.ts` | 1 |
| `api-insurance-settlement.spec.ts` | 1 |
| `api-isolation.spec.ts` | 10 |
| `api-media-storage.spec.ts` | 1 |
| `api-messaging.spec.ts` | 2 |
| `api-meta-leads.spec.ts` | 1 |
| `api-notification-n1.spec.ts` | 1 |
| `api-notification-n3.spec.ts` | 3 |
| `api-notification-n4.spec.ts` | 1 |
| `api-notification-n5.spec.ts` | 3 |
| `api-notification-n6.spec.ts` | 3 |
| `api-notification-templates.spec.ts` | 1 |
| `api-offline-phase11.spec.ts` | 2 |
| `api-outbox.spec.ts` | 2 |
| `api-phase6-reminders.spec.ts` | 2 |
| `api-phase9.spec.ts` | 4 |
| `api-pilot-uat.spec.ts` | 2 |
| `api-privacy.spec.ts` | 1 |
| `api-production-readiness.spec.ts` | 1 |
| `api-profile.spec.ts` | 1 |
| `api-reconciliation.spec.ts` | 1 |
| `api-refund-flow.spec.ts` | 1 |
| `api-relay-b11.spec.ts` | 1 |
| `api-reports-phase5.spec.ts` | 1 |
| `api-role-isolation.spec.ts` | 12 |
| `api-security-phase6.spec.ts` | 2 |
| `api-security-residuals.spec.ts` | 1 |
| `api-smoke.spec.ts` | 1 |
| `api-superadmin.spec.ts` | 3 |
| `api-telematics-adapters.spec.ts` | 1 |
| `api-tenant-isolation.spec.ts` | 1 |
| `customer-booking.spec.ts` | 1 |
| `customer-pwa.spec.ts` | 2 |
| `driver-offline-merge.spec.ts` | 1 |
| `driver-pwa.spec.ts` | 2 |
| `mobile-hardening.spec.ts` | 4 |
| `push-e2e.spec.ts` | 1 |
| `pwa.spec.ts` | 2 |
| `responsive.spec.ts` | 3 |
| `sync.spec.ts` | 4 |
| `ui-admin.spec.ts` | 7 |
| `ui-asset-readiness.spec.ts` | 1 |
| `ui-class-operations.spec.ts` | 1 |
| `ui-complete-admin.spec.ts` | 1 |
| `ui-complete-portals-roles.spec.ts` | 5 |
| `ui-complete-public.spec.ts` | 3 |
| `ui-complete-superadmin.spec.ts` | 1 |
| `ui-contract-lifecycle.spec.ts` | 1 |
| `ui-customer-success.spec.ts` | 1 |
| `ui-customer.spec.ts` | 1 |
| `ui-fleet-phase11.spec.ts` | 2 |
| `ui-fx-i18n.spec.ts` | 3 |
| `ui-messaging.spec.ts` | 2 |
| `ui-meta.spec.ts` | 1 |
| `ui-mobile-phase10.spec.ts` | 3 |
| `ui-notification-centre.spec.ts` | 1 |
| `ui-notification-ops.spec.ts` | 1 |
| `ui-notification-preferences.spec.ts` | 1 |
| `ui-notification-templates.spec.ts` | 2 |
| `ui-phase-f.spec.ts` | 2 |
| `ui-phase9.spec.ts` | 4 |
| `ui-privacy.spec.ts` | 1 |
| `ui-public.spec.ts` | 10 |
| `ui-relay-b11.spec.ts` | 2 |
| `ui-review-moderation.spec.ts` | 1 |
| `ui-roles.spec.ts` | 7 |
| `ui-superadmin.spec.ts` | 2 |
| `ui-telematics.spec.ts` | 1 |
| `workspace-switch.spec.ts` | 2 |
| **Total (91 files)** | **203** |

## 6. Coverage assessment against the plan

| Area | Assessment |
|---|---|
| Public/auth/legal surfaces | Complete static route crawl (25 routes) + existing action tests (lead form, newsletter, cookie consent, CaaS selector, error state, locale/currency) |
| Customer portal | Complete static route crawl (17 routes) + booking creation, PWA, sync, isolation, existing UI journeys |
| Driver portal | Complete static route crawl (8 routes) + PWA/offline merge/OTP/sync/roles tests |
| Tenant admin | Complete static route crawl (91 routes) + module action suites (CRM, bookings, quotes, fleet, finance, compliance, notifications, privacy, messaging, Meta, telematics, FX, settings, RBAC/branches) |
| SuperAdmin | Complete static route crawl (23 routes) + API tests (tenants, FX, VAPID, templates, cost governance, support, commissions) |
| Sales/partner/support | Complete static route crawl (14 + 6 + 3 routes) + existing role portal tests |
| API | OpenAPI 694-path inventory, 100 safe GET endpoints per role, RBAC checks + 60+ API specs covering create/update/delete/transition/security/isolation |
| Cross-cutting | a11y, responsive, PWA, mobile hardening, push, workspace switching, branch/tenant isolation, audit, security residuals |

## 7. Residual risks / not executable locally without external accounts

- Live provider-gated flows (Razorpay live payments/refunds, e-sign, GST/IRP, email/SMS/WhatsApp delivery, Meta Graph OAuth/lead retrieval, OEM mTLS/MQTT telematics, live Web Push delivery) are validated through configuration gating, signed webhooks and failure paths; real provider credentials remain external.
- The final command ran the `desktop-chrome` project only. Mobile-specific viewport behavior is covered by `mobile-hardening`, `responsive`, `ui-mobile-phase10`, `a11y-phase10` and PWA specs under desktop Chrome; a separate `--project=mobile-chrome` pass can be run with the same suites when a device-form-factor gate is required.
- Dynamic detail routes are covered through flows that create/find entities (booking/invoice/contract/vehicle/etc.) rather than unauthenticated synthetic-ID crawls.
- The known `api-api-key-rotation` retry-sensitive test should be monitored; if it fails twice in a run, treat as regression and investigate token grace-window timing.

## 8. Recommendation

**Green for release-candidate sign-off** at `v2.5.0-rc.1` baseline with this test-only verification commit:

- All 203 Playwright desktop tests pass (one known retry flake passed on retry).
- All new application-wide route/API crawls pass.
- Backend 89 suites / 420 tests and frontend 14 files / 50 tests pass; builds, typecheck and APIs (694 paths) are green.
- No open product defects from this run; only external credential-gated live integrations and the archived retry-sensitive flake remain as watch items.
