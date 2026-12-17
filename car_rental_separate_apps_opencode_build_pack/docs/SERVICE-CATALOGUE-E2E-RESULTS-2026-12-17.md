# Service Catalogue Programme — Full-Suite E2E Results

Date: 2026-12-17
Commit under test: `d797d16` (Phase 11 delivered) — see the final section for any spec fixes made during verification.
Environment: Windows, Chrome (channel `chrome`), headed run, API `http://localhost:4100/api/v1`, frontend preview `http://localhost:5174` (production build).
Projects: `desktop-chrome` (1440×900) and `mobile-chrome` (Pixel 7, 390×844).
Command shape: `npx playwright test <specs> --headed --workers=1 --project=desktop-chrome --project=mobile-chrome --reporter=line,html,json`
Artifacts: per-batch logs and JSON under `test-results/batches/`, HTML report in `playwright-report/`, failure screenshots/videos/traces under `test-results/artifacts/`, phase screenshots under `test-results/<phase>/`.

## Baseline before the run

- Tenants: **3** (`comp_demo_seed01`, `comp_srikanth_mtvfvgs8`, `platform_global`).
- Demo baseline: 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages; 20 `serviceofferings` rows.
- `comp_demo_seed01` audit hash chain: **valid (32,441 entries)**.

## Batch results

### Batch 1/7 — Service catalogue P0→P8 (20 runs, 2.1 min)

Specs: `service-catalogue`, `service-catalogue-p0-p4`, `onboarding-offerings`, `catalog-booking-guard`, `dedicated-flows-p4`, `api-catalogue`, `catalogue-admin-ui`, `catalogue-custom-services`.

| Result | Count |
|---|---|
| Passed | **20** |
| Failed | 0 |
| Flaky | 0 |
| Skipped | 0 |

### Batch 2/7 — Customer & contract (28 runs, 7.9 min)

Specs: `customer-booking`, `customer-contract`, `customer-lifecycle-e2e`, `customer-logout`, `customer-portal-login`, `onboarding-compliance`, `api-customer-success`, `ui-customer-success`, `ui-customer`, `api-contract-lifecycle`, `ui-contract-lifecycle`, `core-lifecycle-e2e`.

| Result | Count |
|---|---|
| Passed | **26** |
| Failed | 2 |
| Flaky | 0 |

Failures (both spec-level, triaged):

| Test | Error | Classification |
|---|---|---|
| `onboarding-compliance` (desktop) | Strict-mode violation: `getByRole('heading', { name: 'Your team' })` matched both `<h1>Your team</h1>` and `<h2>Invite your team (optional)</h2>`; the following “Everything look right?” check then missed. | Brittle selector, not a product bug. Fixed with `exact: true` and re-run at the end. |
| `customer-logout` (mobile) | `getByTitle('Sign out')` resolved but was not visible at 390px; the header sign-out is inside the desktop-only sidebar footer. | Spec written for desktop layout. At phone width sign-out is reachable via Profile → “Sign Out of Account Session”. Spec made viewport-aware and re-run at the end. |

### Batch 3/7 — Verticals, staff routes, relay & isolation (70 runs, 11.9 min)

Specs: `vertical-modules`, `staff-route-roster`, `api-relay-b11`, `ui-relay-b11`, `api-branch-isolation`, `api-tenant-isolation`, `api-isolation`, `api-role-isolation`, `multi-role-isolated`, `workspace-switch`.

| Result | Count |
|---|---|
| Passed | **68** |
| Failed | 2 |
| Flaky | 0 |

Failures (same spec on both projects):

| Test | Error | Classification |
|---|---|---|
| `api-branch-isolation` (desktop + mobile) | Iterates demo invoices and fetches each `bookingId`; a historical invoice references a booking deleted by earlier E2E sweeps → `GET /bookings/:id` 404. | Stale demo data, not a regression. Spec now skips invoices whose booking no longer exists; re-run at the end. |

### Batch 4/7 — Mobile/PWA, a11y, responsive (42 runs, 3.8 min)

Specs: `pwa`, `customer-pwa`, `driver-pwa`, `mobile-pwa-hardening`, `mobile-hardening`, `ui-mobile-phase10`, `driver-offline-merge`, `push-e2e`, `a11y-phase10`, `responsive`.

| Result | Count |
|---|---|
| Passed | **42** |
| Failed | 0 |
| Flaky | 0 |

### Batch 5/7 — Core API suites (164 runs, 8.6 min)

Specs: 44 `api-*.spec.ts` files (accounting export, API keys, asset readiness, auth, branch config, branch transfer, class operations, inventory, core, cost governance, documents, entitlements, fleet booking/classes/ops/profile, FX/i18n, inspection template, insurance settlement, media storage, messaging, meta leads, notification N1/N3–N6 + templates, offline, outbox, phase 6 reminders, phase 9, pilot UAT, privacy, production readiness, profile, reconciliation, refund flow, reports, security, security residuals, smoke, superadmin, telematics adapters).

| Result | Count |
|---|---|
| Passed | **162** |
| Failed | 2 |
| Flaky | 0 |

Failures (same spec on both projects):

| Test | Error | Classification |
|---|---|---|
| `api-smoke` (desktop + mobile) | Documented GET `/api/v1/meta/oauth/callback` answered with a redirect to `http://localhost:5173` (backend `WEB_URL`), and following it hit `ECONNREFUSED` because this run serves the SPA on `:5174`. No API returned a 5xx. | Environment/redirect artifact, not a product bug. Spec now sends `maxRedirects: 0` (a 3xx is a valid API answer); re-run at the end. |

### Batch 6/7 — Core UI suites (122 runs, 14.9 min)

Specs: 23 `ui-*.spec.ts` files (admin, asset readiness, class operations, complete admin/portals/public/superadmin crawls, fleet, FX/i18n, messaging, meta, notification centre/ops/preferences/templates, phase F, phase 9, privacy, public, review moderation, roles, superadmin, telematics).

| Result | Count |
|---|---|
| Passed | **119** |
| Failed | 3 |
| Flaky | 0 |

Failures (all `mobile-chrome`):

| Test | Error | Classification |
|---|---|---|
| `ui-complete-public` — “public pages expose language and display-currency controls” | `locale-select` resolved but hidden at phone width. | Controls are intentionally hidden below the `sm` breakpoint. Assertion now skips on small viewports with a stated reason. |
| `ui-fx-i18n` — “staff switches to Hindi and USD…” | `locale-currency-controls` has `hidden sm:flex` in the staff header. | Same intentional responsive hiding. |
| `ui-fx-i18n` — “public navigation translates…” | Public `locale-select` hidden in the mobile navigation. | Same intentional responsive hiding. |

### Batch 7/7 — Remaining specs (66 runs, 8.3 min)

Specs: `admin-sidebar-regressions`, `live-fixes`, `p0-hardening`, `p1-hardening`, `p2-upgrades`, `roles-synced`, `sync`, `tenant-first-run`.

| Result | Count |
|---|---|
| Passed | **62** |
| Failed | 4 |
| Flaky | 0 |

Failures (all `mobile-chrome`):

| Test | Error | Classification |
|---|---|---|
| `live-fixes` — lead form | New lead row not visible at phone width. | Lead list rows are a desktop layout. Test skips below 768px (form covered by the desktop project). |
| `live-fixes` — driver form | New driver row not visible at phone width. | Driver list rows are a desktop layout. Same guard. |
| `p1-hardening` — branch switch | `header select` for HSR Hub hidden at phone width. | Branch switcher is in the desktop header; mobile uses the drawer. Same guard. |
| `p2-upgrades` — live entitlement push | `waitForResponse` timeout because it interacts with the same hidden branch switcher. | Same guard. |

## Re-runs of fixed specs

Nine specs were fixed (selector strictness, mobile viewport guards, stale-invoice tolerance, redirect handling) and re-run on both projects:

`onboarding-compliance`, `customer-logout`, `api-branch-isolation`, `api-smoke`, `ui-fx-i18n`, `ui-complete-public`, `live-fixes`, `p1-hardening`, `p2-upgrades`

| Result | Count |
|---|---|
| Passed | **31** |
| Failed | 0 |
| Flaky | 0 |
| Skipped (mobile-only guards with stated reasons) | 7 |

## Sealed full-suite run (final proof)

After all fixes were committed, the entire suite was executed once more in a single run from the clean baseline:

`npx playwright test --headed --workers=1 --project=desktop-chrome --project=mobile-chrome`

| Metric | Count |
|---|---|
| Passed | **505** |
| Failed | **0** |
| Flaky | **0** |
| Skipped (intentional mobile-viewport guards) | **7** |
| Duration | 46.8 min |

Evidence: `test-results/batches/final-full.log` and `final-full.json`.

Post-run cleanup: 3,243 demo rows created by the suite were swept, ten `e2e:n2` leads that slipped past the timestamp cutoff were removed, and the baseline was verified: 3 tenants, 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, 20 offering rows. `comp_demo_seed01` audit chain remains valid (32,474 entries after the run's own audited activity).

## Aggregate

| Metric | Count |
|---|---|
| Specs covered | **115** (every spec in `e2e/`) |
| Test runs (both projects) | **512** |
| Sealed full-suite run | **505 passed, 0 failed, 0 flaky, 7 skipped** |

## Final verification

- Demo baseline restored after sweeping rows created during the run: 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages; 20 `serviceofferings` rows.
- Two leftover temporary workspaces from a notification isolation spec (`N2 Isolation 691aqe5x`, `N2 Isolation 007cfoqc`) were found after the first pass and purged through the platform API; the spec now purges its tenant in `afterEach` (commit `18f0bc1`), and the sealed run left **exactly the 3 baseline tenants**.
- `catalogtriptypes` and `recurringbookings` have no demo rows.
- `comp_demo_seed01` audit hash chain: **valid**.
- Per-batch evidence: `test-results/batches/batch*.log` and `batch*.json`, `test-results/batches/rerun-fixed.log`, `test-results/batches/final-full.log`, HTML report in `playwright-report/`.
