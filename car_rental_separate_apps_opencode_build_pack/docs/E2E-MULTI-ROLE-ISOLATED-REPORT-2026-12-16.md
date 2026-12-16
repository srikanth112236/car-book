# Option A — Isolated simultaneous multi-role E2E test report (2026-12-16)

Environment: local Windows Chrome desktop (1440×900), frontend production preview `http://localhost:5174`, API `http://localhost:4100/api/v1`, MongoDB `car-rental` (`comp_demo_seed01`).

## 1. Executive summary

**Option A was executed as a real multi-session test, not a sequential single-tab smoke check.**

- Each role ran in its **own Playwright `BrowserContext`** with independent cookies, localStorage and sessionStorage. All roles stayed signed in **at the same time** in separate isolated browser sessions.
- **3 genuine application defects were found and fixed** during this pass:
  1. Fleet “Add driver” wizard auto-submitted when clicking **Next: Hub & Payroll**.
  2. Booking Agent/Admin booking wizard could not calculate a server price (missing `branchId`) and picking a vehicle wrote a raw category ID into `vehicleCategory`.
  3. Staff entitlement resolution was inconsistent: the UI feature map omitted legacy feature flags and `/saas/entitlements` was forbidden (403) for non-admin roles, causing Dispatcher and other staff to see “This needs a higher plan” on premium pages.
- After fixes:
  - **New Option A spec (`multi-role-isolated.spec.ts`): 3/3 tests passed (4.2 min)**.
  - **Full desktop Playwright suite: 95 spec files, 222 tests — 220 passed, 0 failed, 2 flaky passed on retry (17.4 min)**.
  - **Backend unit suite: 90 suites / 423 tests passed**.
  - **Frontend build (`tsc --noEmit && vite build`): green**.
- Demo data cleaned after the run: **21 customers, 8 drivers, 4 hubs, 34 seed vehicles, 24 leads, 1 demo tenant, 10 active canonical roles**.
- Final visible built-in browser check:
  - Dispatcher `/admin/dispatch` loads the Dispatch board with the search box; **no “needs a higher plan” gate**.
  - Owner `/admin/roles` shows all 10 canonical roles; browser left on **`/admin/roles` signed in as Demo Owner**.

---

## 2. Option A isolation design

`e2e/multi-role-isolated.spec.ts` creates isolated contexts with:

```ts
browser.newContext({ baseURL, viewport, ignoreHTTPSErrors: true })
```

Every context receives its own cookie jar and storage. Sessions are proven isolated by reading each page’s own localStorage identity before and after traffic:

- Route crawl: **14 contexts** — public guest + 13 authenticated roles (tenant owner, branch manager, fleet manager, sales executive, accountant, booking agent, dispatcher, driver, support, partner, billing, platform SuperAdmin, customer).
- Cross-role chain: **15 contexts** — public guest, 13 authenticated role contexts, plus the newly created driver’s own context after first login.
- Verification: after all route crawls and after the full chain, each context still belonged to its own identity (no cross-role cookie/storage bleed).
- Customer denied `/admin/dashboard` side effect observation: the app redirects the customer to their dashboard and the shared auth store can hydrate the same CUSTOMER principal into `wh-staff-user` (never another role’s identity; `ProtectedRoute` redirects non-staff roles). No privilege bypass.

---

## 3. Genuine breaks found and fixed

### G1 (High) — Fleet Driver wizard submits early on “Next: Hub & Payroll”

**Observed:** In the real 4-step Add Driver UI, clicking **Next: Hub & Payroll** created the driver immediately with default hub/payroll values. The credentials overlay opened before Step 4 could be reviewed. Attempting to save again produced `400 A login already exists for this driver email`.

**Root cause:** In `DriverForm.tsx`, the same React/button DOM node changed during the click:

- Step 1–3 rendered `<Button type="button" onClick={handleNextStep}>Next…</Button>`.
- Step 4 rendered `<Button type="submit">Save New Driver</Button>` in the same position.
- On clicking “Next: Hub & Payroll”, `setActiveTab('payroll')` changed the clicked button’s `type` to `submit`; browser default form submission then fired for the click.

**Fix:** `src/features/drivers/components/DriverForm.tsx`

- Gave Next and Save distinct React keys (`driver-wizard-next`, `driver-wizard-save`) so the clicked `type="button"` node is replaced, not mutated into a submit button mid-click.

**Regression guard:** `multi-role-isolated.spec.ts` records page requests while clicking Next and explicitly asserts no `POST /api/v1/drivers` happens before Save; it then creates the driver only from Step 4 and verifies the created driver credentials/HSR branch.

---

### G2 (High) — Booking wizard quote failed and vehicle pick corrupted category

Two related defects blocked the main **Booking Agent / New booking** wizard:

**G2a — Server price calculation failed**
- `quoteInputFromState` never sent the active `branchId`.
- Backend rejects quote creation when branch cannot be resolved: `400 A branch is required to create a quote`.
- Booking wizard therefore showed “No price yet”, kept **Continue** disabled, and could not proceed to confirm.

**G2b — Vehicle pick stored a raw category ObjectId**
- `VehicleSection` set `vehicleCategory` to `picked.categoryId` (e.g. `6aff240b7f3c6c47cd45b67c`) instead of a human category name.
- This broke the displayed category, category matching/filtering, package matching and quote pricing context.
- `PackageSection` also loaded packages with undefined branch instead of the active branch.

**Fixes:**
- `src/features/bookings/components/sections/PricingDiscountSections.tsx`
  - Added active `branchId` (from `useBranchStore`) to quote input for both price calculation and coupon re-pricing.
  - Added `branchId` to `quoteInputFromState(state, branchId)`.
  - `DiscountSection` uses the same active branch for coupon re-quotes.
- `src/features/bookings/components/sections/VehiclePackageSections.tsx`
  - Loads `/vehicle-categories` and resolves category IDs to names.
  - Filters vehicles by resolved category name, shows readable category names in the vehicle picker, resolves selected vehicle family to the wizard category, and preserves category names when picking vehicles.
  - `PackageSection` uses active branch for `usePackages(activeBranchId)` and resolves the selected vehicle’s category name for package relevance.

**Verified:** Booking Agent created **`BK-001057`** in the Booking Agent context via UI with server total **₹2,124**, selected fleet-created vehicle `KA01MR216642`, and continued through confirmation.

---

### G3 (High) — Staff entitlement map inconsistent with backend feature resolver

**Observed:**
- Dispatcher opening `/admin/dispatch` saw **“This needs a higher plan — Dispatch and driver duty is not part of your current plan”**, even though:
  - Dispatcher role has `bookings.view`,
  - backend `/dispatch/board` returned **200** and dispatcher could call dispatch APIs,
  - the demo tenant has all relevant feature flags enabled in `featureflags` (`dispatchDriverDuty`, `apiWebhooks`, `whatsappSms`, etc.).
- A role-route crawl that only checked for `AccessDenied` / fatal errors previously missed this entitlement gate.

**Root causes:**
1. `SaasTenantBillingService.getEntitlements()` built `features` only from `plan.featureMatrix + tenant.featureOverrides`, omitting legacy `featureflags` that `QuotaService.resolveFeature()` honours. Demo tenant has no paid `currentPlanId`, so the UI received `features: {}` while backend resolution returned enabled flags.
2. `GET /saas/entitlements` was decorated with `@RequirePermissions('settings.manage')`. Non-admin staff (Dispatcher, Fleet, Sales, Accountant, etc.) got **403**, and `useEntitlements()` swallowed the error into `null`, making every feature gate evaluate false in their portals.

**Fixes:**
- `src/saas-billing/saas-tenant-billing.service.ts` (`getEntitlements`)
  - Merges legacy `featureflags` (lowest precedence) → plan `featureMatrix` → tenant `featureOverrides`, ignoring `null` override values, matching `resolveFeature` semantics.
- `src/saas-billing/saas-tenant-billing.controller.ts`
  - Removed `settings.manage` permission gate from `GET /saas/entitlements`; any authenticated staff can read their own tenant’s feature map, needed by all role portals for consistent plan gates.

**Verified:**
- Dispatcher `/saas/entitlements` now returns **200** with `dispatchDriverDuty: true`, `crmBookings: true`, etc.
- Visible built-in browser check: Dispatcher `/admin/dispatch` shows the dispatch board and search input, no higher-plan gate.
- New spec asserts `features.dispatchDriverDuty` / `crmBookings` true via API for owner, dispatcher, fleet, sales and accountant, and adds `This needs a higher plan` to allowed-route fatal failures.

---

## 4. Complete route matrix — Option A isolated contexts

New spec test 1: **14 isolated contexts signed in together**, route crawl executed with concurrency 4 while all sessions stayed alive. Every allowed page rendered `main` with no fatal text, no unexpected `You do not have access to this page`, and (for support/partner/billing) no tenant lock banner. Every denied route showed access denied or redirect.

| Role / surface | Allowed routes checked | Denied / redirect checks | Result |
|---|---:|---:|---|
| Public / guest (25) | 25 | — | **Pass** |
| Tenant Owner / Admin | 91 (`/admin/*` static catalogue) | — | **Pass** |
| Platform SuperAdmin | 23 (`/superadmin/*`) | — | **Pass** |
| Customer | 17 `/customer/*` | 1 (`/admin/dashboard` → customer) | **Pass** |
| Driver (driver1) | 8 `/driver/*` | 1 (`/admin/dashboard` → driver duty) | **Pass** |
| Sales Executive | 14 `/sales/*` | 1 (`/admin/finance` → `/sales/dashboard`) | **Pass** |
| Support Engineer | 3 `/support/*` | — | **Pass**, no lock banner |
| Partner | 6 `/partner/*` | 1 (`/superadmin/tenants`) | **Pass**, no lock banner |
| Billing Manager | 4 billing platform routes | 1 (`/admin/dashboard`) | **Pass**, no lock banner |
| Branch Manager | 5 admin routes | 3 (`/admin/settings`, `/admin/roles`, `/admin/team`) denied | **Pass** |
| Fleet Manager | 6 admin routes | 4 (`/admin/finance`, `/settings`, `/leads`, `/payments`) denied | **Pass** |
| Accountant | 7 finance/admin routes | 3 (`/admin/vehicles`, `/settings`, `/leads`) denied | **Pass** |
| Booking Agent | 7 booking/CRM routes | 3 (`/admin/finance`, `/settings`, `/leads`) denied | **Pass** |
| Dispatcher | 7 dispatch/fleet routes | 3 (`/admin/finance`, `/settings`, `/leads`) denied | **Pass** |
| **Totals** | **223 allowed route checks** | **21 denied route checks** | **244 checks, 0 failures** |

Route counts per role in final evidence:

- public 25, tenant 91, platform 23, customer 17 + 1 denied, driver 8 + 1 denied
- sales 14 + 1 denied, support 3, partner 6 + 1 denied, billing 4 + 1 denied
- branch 5 + 3 denied, fleet 6 + 4 denied, accountant 7 + 3 denied
- booking 7 + 3 denied, dispatcher 7 + 3 denied

Identity isolation: `identitiesAfterCrawl` read each context’s own identity after all crawls; all matched expected role emails; public guest context remained guest.

---

## 5. Live cross-role chain — Option A evidence

Final full-suite evidence is from the successful chain run (`tag 642px60n`, 13 authenticated sessions open at start + public guest + new driver context = 15 isolated contexts). Every handoff was executed through the real UI unless noted as API verification via the same role session:

| # | Step / actor | UI/API action | Result / evidence |
|---|---|---|---|
| 1 | Public guest | Submits `/contact` form with unique email + date | “Request received” shown; lead exists in Owner CRM API |
| 2 | Owner | `/admin/leads/assign` searches lead, opens row assignment select, assigns **Suresh Sales Executive** | Lead `6b2207873f6e386932af360f` assigned to Suresh |
| 3 | Sales Executive | Opens `/sales/leads` in separate Sales context | Lead `E2E MultiRole Lead 642px60n` visible |
| 4 | Owner | Opens lead detail, **Convert to customer**, confirms dialog | Customer `6b22078a3f6e386932af3615` created; redirects to `/admin/customers` |
| 5 | Fleet Manager | `/admin/vehicles` → Add vehicle (`KA01MR216642`, Maruti Ciaz, category Sedan, price ₹3,500) + compliance `rc/insurance/puc` | Vehicle `6b22078c3f6e386932af3636`, branch HSR; Booking Agent and Dispatcher UI vehicle search both show plate |
| 6 | Fleet Manager | `/admin/drivers` 4-step form: identity → license → govt verification → **Next: Hub & Payroll** (no premature POST) → HSR branch → Save New Driver | Driver `6b2207913f6e386932af363b`, email `e2e.multi.driver.642px60n@example.com`, credentials modal issued temporary password; Dispatcher drivers page shows driver |
| 7 | Booking Agent | `/admin/bookings/new` wizard: select Srikanth, trip Bengaluru → Mysuru (+45 days), choose fleet vehicle, select matching package, server quote, confirm | Booking **`BK-001057`**, total **₹2,124**; success overlay |
| 8 | Dispatcher | `/admin/dispatch` search by booking #, open Assign drawer, pick new driver, Assign | Booking status **Driver Assigned**; assigned driver matches created driver |
| 9 | New driver (own context) | Login with temporary password → forced password change screen → save new password → login again → `/driver/dispatch` → Acknowledge Shift | Forced-change prompt shown; driver `/drivers/me` matches created driver; booking status **Driver Accepted** |
| 10 | Accountant | `/admin/payments` → Record collection for booking ID, ₹500 UPI; `/admin/bookings/:id` → Generate invoice | Payment **`PAY-000211`** (paid 500); invoice **`HSR-INV-bcbe32-000077`** |
| 11 | Customer portal | `/customer/bookings` and `/customer/invoices` refreshed | Booking `BK-001057` visible; invoice `HSR-INV-bcbe32-000077` visible |
| 12 | Boundary checks | Support/Partner/Billing portal routes during active chain; Branch Manager `/admin/roles` | No lock banner; branch manager denied roles page |
| 13 | Identity + catalogue | Re-read all original context identities; Owner `/admin/roles` | All original sessions remained own identities; 10 canonical roles present (Admin, Branch Manager, Fleet Manager, Booking Agent, Accountant, Driver, Sales Executive, Dispatcher, Billing Manager, Customer) |

---

## 6. API permission fence checks (new spec test 3)

All passed while all role sessions existed:

- **Branch Manager:** `/branches` returns exactly own one branch; `/roles` 403; `/settings` 403; `POST /roles` 403.
- **Fleet / Accountant / Booking / Dispatcher:** `/roles`, `/settings`, `/users` 403; Fleet `/payments` + `/leads` 403; Accountant `/vehicles` + `/leads` 403; Booking `/payments` + `/leads` 403; Dispatcher `/payments` + `/leads` 403.
- **Sales:** `/leads`, `/customers`, `/quotes`, `/bookings` 200; `/payments`, `/invoices`, `/users`, `/roles` 403.
- **Driver:** `/drivers/me` 200; `/drivers?limit=100` returns only own record; `/users` 403.
- **Customer:** `/notifications`, `/branches`, `/bookings`, `/customers`, `/vehicles` 403.
- **Support:** assigned tenant support 200; `COMP-101` 403; payouts 403; diagnostics own tenant 200 / other tenant 403.
- **Partner:** dashboard 200; commission analytics 403; payout approve 403.
- **Billing:** partner commission analytics 200.
- **Platform SuperAdmin:** `/bookings?limit=5` returns empty data (no tenant business leak); tenant booking detail 403/404; forced impersonation without reason 403.
- **Entitlements:** `/saas/entitlements` 200 with `dispatchDriverDuty: true` and `crmBookings: true` for owner, dispatcher, fleet, sales and accountant.
- **Canonical roles:** `/roles` returns all 10 expected role names.

---

## 7. Test gates and final results

| Gate | Result |
|---|---|
| Frontend build (`tsc --noEmit && vite build`) after all fixes | **Green** |
| Backend build (`nest build`) after G3 | **Green** |
| Backend unit suite (`npm test -- --runInBand`) | **90 suites passed, 423 tests passed** |
| Focused Option A spec (`multi-role-isolated.spec.ts`, desktop) | **3/3 passed, 4.2 min** |
| Full desktop Playwright suite | **95 spec files, 222 unique tests — 220 passed, 0 failed, 2 flaky passed on retry, 17.4 min** |
| New spec inside full run | Route crawl 2.8m; chain 1.5m; API fences 0.85s — all passed |

Full run files:
- Log: `docs/E2E-MULTI-ROLE-FULL-LOG-2026-12-15.txt`
- Summary table: `docs/E2E-MULTI-ROLE-FULL-SUMMARY-2026-12-15.md`
- Focused new spec log: `docs/E2E-MULTI-ROLE-ISOLATED-LOG-2026-12-15.txt`
- Backend unit log: `docs/E2E-MULTI-ROLE-BACKEND-UNIT-LOG-2026-12-15.txt`

### Flaky tests (passed on retry, not app failures in this pass)

1. `api-api-key-rotation.spec.ts` — known flaky: old key lookup returned 401 on attempt 1, passed on retry; both keys revoked correctly afterward.
2. `ui-public.spec.ts` — `public lead form creates a CRM lead with page source`: lead creation succeeded, but a cached server API session obtained earlier in the 17-minute suite received 401 when querying the lead; the retry re-authenticated and passed. This is test-helper token caching under long-suite duration, not a product defect in the lead form.

---

## 8. Cleanup and workspace state

Cleanup script was extended to also remove automated-test bookings and their dependent payments/invoices/rides/availability slots when they are linked to test customers/drivers/vehicles or have test cleanup cancellation reasons, plus soft-deleted probe roles.

After final cleanup:

- Customers **21**, Drivers **8**, Branches/Hubs **4**, Vehicles **34**, Leads **24**, Tenants **1** (demo only).
- Active canonical roles **10**; no test/probe roles remain.
- `cleanup-demo-test-artifacts.js` dry-run after apply: **0** artifacts in every category.
- Cleanup command: `node scripts/cleanup-demo-test-artifacts.js --apply`.

Remaining known observations (not regressions introduced here):

- Platform SuperAdmin can still directly navigate `/admin/*` shell pages under `platform_global` with empty tenant data; backend tenant isolation blocks cross-tenant records.
- Fresh self-registration still enters pending-payment trial state and can receive 403 on session refresh (`F0` prior observation; unchanged).
