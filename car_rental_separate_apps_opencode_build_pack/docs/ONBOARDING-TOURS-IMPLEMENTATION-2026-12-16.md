# First-Run Tenant Onboarding, Setup Splash & Guided Tours (2026-12-16)

## What was built

### 1. Full-screen first-run onboarding (`/admin/get-started`)
- Tenant owners (TENANT_ADMIN, non-platform) are routed to a full-screen onboarding wizard on first login while `onboardingCompleted !== true` and they have not skipped setup. SuperAdmin, restricted staff, drivers and customers are excluded.
- 7-step wizard with a desktop step rail, mobile progress bar, animated step transitions, validation, draft autosave and skip:
  1. **Your business** — company profile, contact, website, GSTIN/PAN, address/city/state/PIN, ledger currency, timezone and primary hub/branch details.
  2. **Your fleet** — asset classes owned (10 supported types) and quick-add vehicles (registration number, type, model, fuel, seats, price/day). Full specs/photos/docs remain editable later in Fleet.
  3. **What you rent** — rental models offered (self-drive, chauffeur, outstation, airport transfer, monthly CaaS, corporate, wedding, tour packages, staff transport, other).
  4. **Rental packages** — starter packages auto-suggested from selected vehicle types with editable hours, KM, base price, extra KM/hour rates and driver charges.
  5. **Timings & costs** — minimum hours, maximum days, security deposit, extra KM rate, late fee, doorstep fee, fuel policy, GST toggle/rate and accepted payment methods.
  6. **Your team (optional)** — invite Branch Manager / Fleet Manager / Booking Agent / Dispatcher / Accountant / Finance Manager / Sales Executive; credentials are shown once after finishing.
  7. **Review & finish** — summary of everything with edit shortcuts and a clear statement that all values remain editable in Settings.
- Skip is allowed at any step: the owner can use the workspace and sees a persistent **“Finish your workspace setup”** banner that returns to the wizard with draft progress intact.
- Draft progress is auto-saved (debounced) through `PATCH /onboarding/draft` and resumed on return.
- Completion is idempotent, validated and audited (`onboarding.completed`). Existing vehicles/packages are skipped on retry, new vehicles enforce the shared quota service, and team invites use the existing staff invite creation service.

### 2. Backend onboarding module (`car-rental-backend/src/onboarding/`)
- New endpoints (auth + `settings.manage`):
  - `GET /onboarding/state` — completion, skip/splash flags, step, draft, prefill data (`business`, `branch`, `counts`) and `nextRoute`.
  - `PATCH /onboarding/draft` — debounced draft save and step persistence.
  - `POST /onboarding/skip` — marks setup skipped while keeping draft.
  - `POST /onboarding/complete` — applies settings, hub, vehicles, packages and team in one flow; returns the refreshed state and created counts/invites.
  - `POST /onboarding/splash-seen` — marks the one-time setup animation as shown.
- Tenant schema additions: `onboardingCompletedAt`, `onboardingDraft`, `onboardingSkipped`, `onboardingStartedAt`, `onboardingVersion`, `setupSplashSeenAt`.
- CompanySettings schema/allowlist additions: `website`, `city`, `state`, `pincode`, `rentalModels`. Existing `bookingRules` and `paymentSettings` store timing/fuel/deposit/payment preferences.
- `TenantLifecycleService` always allows `/onboarding` and `/tours` even while a workspace is in trial-payment pending or frozen mode, so first-run setup and tour preference calls are never locked out. Default whitelists were updated too.
- Existing `/saas/onboarding*` endpoints were kept for backward compatibility.

### 3. One-time 10-second workspace setup splash
- After finishing onboarding, `WorkspaceSetupSplash` renders a full-screen animated setup sequence (~9–10 seconds) while real API work runs in the background: entitlement catalogue load, branches, workspace snapshot (vehicles/bookings/packages), notifications.
- Milestones only complete when their real request settles and their visual pacing is reached; failures settle gracefully so the splash cannot hang.
- Skip becomes available after 2 seconds. Reduced-motion preferences are respected. Completion triggers `POST /onboarding/splash-seen` and opens `state.nextRoute` (`/admin/dashboard` for active workspaces; `/admin/saas-billing` when payment is still pending).
- Shown once per workspace; legacy completed tenants are treated as already having seen it.

### 4. In-house guided tour engine (`car-rental-frontend/src/features/tours/`)
- **Story-style walkthroughs** with a spotlight SVG cutout, soft backdrop, animated spotlight card, progress dots, Back/Next/Finish and Skip; keyboard support (`Esc`, `←`, `→`) and focus handling; mobile bottom-sheet layout.
- **Registry** (`tours.ts`) with 16 tours covering: Dashboard, Booking create, Bookings, Dispatch & Relay, Handover & Contracts, Vehicles & Fleet, Documents & Compliance, Packages & Rate Cards, Payments & Invoices, Leads & Pipeline, Offers & Messaging, Team & Roles, SaaS Billing & Plan Usage, Tenant 360, SuperAdmin Tenants, SuperAdmin Plans.
- **Auto-start once per page per user** after onboarding completion (Dashboard opens its tour right after the setup splash). Skipped/dismissed or completed tours never auto-open again.
- **Help (?) menu** in the header: replay the current page tour, toggle **Auto-start tours on new pages**, reset current tour progress, or reset all tours.
- Progress and the global auto-start switch persist server-side:
  - `GET /tours/progress`
  - `POST /tours/:tourId/complete`
  - `POST /tours/:tourId/dismiss`
  - `POST /tours/:tourId/reset`
  - `POST /tours/reset-all`
  - `PATCH /tours/preferences`
- `tour-progress` collection stores per-user/per-tour status (`completed` / `dismissed`). `User.tourAutoDisabled` stores the global auto-start preference.
- Browser automation guard: auto-start tours stay off under `navigator.webdriver` unless the suite opts in with `sessionStorage.__e2e_tours__ = '1'`; manual Help replay remains available. This keeps the existing E2E suite stable while `tenant-first-run.spec.ts` exercises the tours end to end.

### 5. Editing later in Settings
- Settings → Company Profile now includes website, GSTIN, city/state/PIN and rental-model toggles.
- Settings → Billing Defaults now includes minimum rental hours, max rental days, security deposit, extra KM rate, late return fee and fuel policy.
- All onboarded vehicles, packages, team members and branches appear in their normal admin pages and remain fully editable there.

## Fixes discovered while running the full regression suite
- **No transient empty `<main>` during first load** — `AdminShell` previously mounted a placeholder `<main>` while onboarding state was loading, which let route crawls catch the layout during lazy-route Suspense and caused hangs in `ui-complete-admin`. The shell now renders sidebar/header immediately (preserving i18n translation) and mounts `<main>` only with the real routed page; `ui-complete-admin` passes in ~40s again.
- **Audit log filter selects on mobile** — the “Filter by area” / “Filter by person” selects could grow to their longest option name at 390px and overflow the page by 6px; both now use `max-w-full min-w-0`.
- **UI copy preserved** — the shared feature catalogue labels were aligned with the original user-facing wording (e.g. “Dispatch and driver duty”, “Single sign-on”) so existing messages/tests stay consistent.

## Live browser walkthrough (embedded browser)
- Provisioned a fresh activated tenant and walked through all 7 wizard steps live: business + hub, fleet quick-add, rental models, auto-suggested packages, timings/GST/payment methods, team invite, review.
- Verified the team-invite credentials dialog, the automatic ~10-second setup splash completing without skip, the dashboard tour auto-starting, Next-step spotlight highlighting, the Vehicles page tour auto-starting, and the Help (?) menu replay/reset/auto-start controls.
- Deleted the live demo tenant and cleaned its rows and demo tour-progress rows afterward; demo seed counts returned to baseline.

## Verification
- Backend unit: **98 suites / 469 tests passed** (`ONBOARDING-BACKEND-UNIT-LOG-2026-12-16.txt`).
- Frontend unit: **16 files / 55 tests passed**; production build green.
- New E2E `e2e/tenant-first-run.spec.ts`: **2/2 passed** — full wizard + team invite + splash skip + dashboard tour + per-page tour skip/persistence + Help replay + auto-start toggle + settings editability; and skip-with-banner/resume flow (`ONBOARDING-FIRST-RUN-E2E-LOG-2026-12-16.txt`).
- Mobile/PWA suite: **16/16 passed** (`ONBOARDING-MOBILE-LOG-2026-12-16.txt`).
- Targeted regression after i18n/labels/crawl fixes: **7/7 passed** (`ONBOARDING-RETEST3-LOG-2026-12-16.txt`), plus the earlier combined 14/14 run.
- Final full desktop suite: **101 specs / 241 tests — 241 passed, 0 failed, 0 flaky (21.7 min)** (`ONBOARDING-FULL-REGRESSION-LOG-2026-12-16.txt`).
- Cleanup applied then dry-run: **0 artifacts in every category**; demo state restored to 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 0 legacy flags / 0 API keys / 0 tour-progress rows; audit chain verifier exit 0 (demo, Srikanth, platform, platform_global and private media chains valid).
