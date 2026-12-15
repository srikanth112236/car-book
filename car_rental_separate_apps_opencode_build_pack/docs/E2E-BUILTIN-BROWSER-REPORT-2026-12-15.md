# Built-in browser E2E verification report (genuine session log)

Date: 15 Dec 2026
Method: OpenCode in-app browser (Chromium) driving the real UI — not the Playwright runner.
Plan followed: `docs/E2E-COMPLETE-TEST-PLAN-2026-12-15.md`
Commit baseline: `8eb5fc3` (`v2.5.0-rc.2`, clean tree)

## 1. Environment findings

- `http://localhost:4100/api/v1/health` returned **200** (seeded demo tenant `comp_demo_seed01`).
- `http://localhost:5173/` was **not this application**: it served a different app
  ("Kestrel Works" — `404 That page does not exist`). The plan's dev URL was
  therefore unusable for this check.
- Started the current production preview with
  `npm run preview -- --port 5174 --strictPort` and verified
  `http://localhost:5174/` shows **WheelHouse Mobility**.
- All browser tests below were run against `http://localhost:5174` with the
  built-in browser tab (viewport 1000x700 CSS px, DPR 1.25), using real UI
  logins and real rendered pages.

## 2. Result summary

| Surface | Routes/checks executed | Passed | Failed |
|---|---:|---:|---:|
| Public, auth, legal (including `/subscriptions` → `/caas` redirect) | 26 | 26 | 0 |
| Tenant admin static routes (`/admin/*`) | 91 | 91 | 0 |
| SuperAdmin static routes (`/superadmin/*`) | 23 | 23 | 0 |
| Customer portal routes (`/customer/*`) | 17 | 17 | 0 |
| Driver portal routes (`/driver/*`) | 9 | 9 | 0 |
| Sales console routes (`/sales/*`) | 14 | 14 | 0 |
| Partner console routes (`/partner/*`) | 6 | 6 | 0 |
| Support console routes (`/support/*`) | 3 | 3 | 0 |
| **Total route checks** | **189** | **189** | **0** |

All route checks asserted: expected pathname reached, page main/body rendered,
and body did not contain `Something went wrong`, `You do not have access to this
page`, `Failed to fetch dynamically imported module` or `ChunkLoadError`.

**Overall status: 189/189 route checks passed, but 1 genuine product defect was
found in the customer sign-out/auth-session flow and remains open (see §5).**
This is not an unconditional green sign-off for auth/shared-browser flows.

## 3. Genuine built-in browser actions verified

These were performed with UI interaction, not only page loads:

- **Staff login/logout**: tenant owner logged in via `/login` and reached
  `/admin/dashboard`; staff logout redirected to `/login`; role switches to
  driver, sales, partner, support and fleet manager worked through the login
  form and staff logout.
- **Customer portal login**: selected "Email Address" tab on `/customer/login`,
  signed in as `srikanth@gmail.com`, reached `/customer/dashboard`; all 17
  customer routes rendered.
- **SuperAdmin login**: signed in as `rahul.sharma@vedasynk.com` and reached
  `/superadmin/dashboard`; all 23 platform routes rendered.
- **Locale + display currency (admin dashboard)**:
  - Changed language selector to `hi-IN` → reloaded dashboard showed
    `डैशबोर्ड` and `बुकिंग्स`; selector value `hi-IN`.
  - Changed display currency to `USD` → selector value `USD`, body contained
    `$`, FX indicative badge visible with tooltip
    `Indicative FX only. 1 INR ≈ 0.0123 USD · 15/12/2026`.
  - Restored `en-IN` and `INR` → dashboard English, currency `INR`, FX badge
    no longer visible.
- **Privacy dry-run** (`/admin/privacy`): clicked "Run retention dry-run";
  toast `Retention dry-run recorded` appeared, recent runs section present,
  sign-off heading present, no error boundary.
- **Meta lead ads** (`/admin/meta`): clicked "Connect with Facebook"; in this
  credential-gated environment the page stayed on `/admin/meta` and showed the
  missing-credentials toast; manual mapping section present, no error.
- **Telematics** (`/admin/telematics`): clicked "Refresh"; live positions,
  remote engine control history and page content remained rendered, no error.
- **Messaging** (`/admin/messaging`): verified all five cards rendered
  (`messaging-email`, `messaging-sms`, `messaging-whatsapp`,
  `messaging-receipts`, `messaging-push`), push status "Server ready", receipt
  webhook path shown, no error.
- **Branches** (`/admin/branches`): clicked "Config"; drawer opened with
  "Branch configuration" and "Identity & Tax".
- **Customer book page** (`/customer/book`): rendered 28 vehicle options and 2
  package options; clicked dashboard "Refresh" and returned to a healthy
  dashboard (`Overview` present, no error).
- **RBAC in browser**: logged in as fleet manager; `/admin/vehicles` opened
  without denial; `/admin/finance` and `/admin/settings` both displayed
  `You do not have access to this page`. Passed.
- **SuperAdmin FX desk**: `/superadmin/fx` showed heading `FX & Currency Desk`,
  rate table and INR disclaimer.

## 4. Route lists verified

- Public/auth/legal: `/`, `/services`, `/fleet`, `/book`, `/book/recover`,
  `/pricing`, `/about`, `/contact`, `/faq`, `/saas`, `/caas`, `/blog`,
  `/privacy-policy`, `/terms-and-conditions`, `/refund-cancellation-policy`,
  `/data-protection-policy`, `/cookie-policy`, `/partner/register`, `/login`,
  `/register`, `/forgot-password`, `/reset-password`, `/accept-invite`,
  `/verify-email`, `/403`, `/subscriptions` (redirects to `/caas`). **26/26.**
- Tenant admin: all **91** static `/admin/*` routes in the plan inventory
  (dashboard through data-export). **91/91.**
- SuperAdmin: all **23** static `/superadmin/*` routes in the plan inventory
  (dashboard through dlt-templates). **23/23.**
- Customer: all **17** static portal routes in the plan inventory. **17/17.**
- Driver: all **9** driver routes (duty, dashboard, bookings, dispatch,
  availability, trips, payroll, profile, notifications). **9/9.**
- Sales: all **14** sales routes. **14/14.**
- Partner: all **6** partner portal routes. **6/6.**
- Support: all **3** support routes. **3/3.**

Dynamic detail routes and mutation-heavy flows from the plan were covered by
the existing Playwright suite (`v2.5.0-rc.2`: 203 tests), not duplicated as
synthetic-ID clicks in this manual browser pass.

## 5. Defect found (genuine, must fix)

### F1 — Customer portal sign-out leaves staff auth session stale; `/login` redirects to `/customer/login`

**Severity:** Medium/High for shared-browser/privacy/auth correctness.

**Reproduction steps:**
1. Log in to customer portal (`/customer/login` as `srikanth@gmail.com`).
2. Click the sidebar "Sign out" button (CustomerLayout).
3. Navigate to `/login` (including `/login?fresh=1`) or open a new browser tab
   to `/login`.

**Expected:** customer session is fully signed out and `/login` renders the
staff sign-in page ("Sign in to your account").

**Actual:** navigation lands on `/customer/login` ("Customer Sign In"). After
customer sign-out, `localStorage` still contains `wh-staff-user` with
`role: "CUSTOMER"` (and stale auth-store state), and the backend refresh cookie
remains valid because CustomerLayout logout only calls the portal store
`logout()` and does not revoke the auth session. LoginPage hydrates the stale
CUSTOMER user, redirects toward the customer protected area, and PortalGuard
bounces back to `/customer/login` because portal `phone` was cleared.

**Evidence:**
- After sign-out URL: `/customer/login`.
- Cleared storage + opened new tab to `/login` still redirected to
  `/customer/login` while refresh cookie was still valid.
- Manually calling `POST http://localhost:4100/api/v1/auth/logout` returned
  `200 {"success":true}`; after that, opening `/login` rendered the staff
  sign-in page normally.
- Root cause references in code: `src/app/layouts/CustomerLayout.tsx`
  (sign-out calls `usePortalStore.logout()` only) and
  `src/features/customer-portal/store.ts` `logout()` (does not clear
  `wh-staff-user` or call `useAuthStore.logout()`).

**Why prior Playwright run missed it:** each Playwright test uses a fresh
browser context, so cross-role sign-out in the same browser was not exercised.

## 6. Other observations

- Fresh public home console showed two messages:
  - `The Content Security Policy directive 'frame-ancestors' is ignored when
    delivered via a <meta> element` (benign browser warning; CSP should be in
    headers for frame-ancestors).
  - `POST /api/v1/auth/refresh → 400` while unauthenticated (expected).
- Cookie consent dialog "Cookie preferences" appeared on fresh public home with
  `Accept all`, `Essential only`, `Manage preferences`. Browser automation ref
  clicks on this fixed dialog failed with Chromium `DOM.getNodeForLocation`
  errors while the page was scrolled; the dialog itself rendered and was
  visible. Not counted as a product failure; cookie action remains covered by
  Playwright.

## 7. Recommendation

- Route/UI coverage in the built-in browser: **189/189 passed** across every
  static surface in the plan for public, tenant admin, SuperAdmin, customer,
  driver, sales, partner and support roles.
- Action checks listed in §3 passed.
- **Fix F1 before final auth-flow sign-off:** CustomerLayout sign-out should
  call the shared auth logout/end-session path (revoke refresh cookie, clear
  `wh-staff-user`/perms/portal keys) so `/login` always shows staff login after
  customer sign-out.
- Re-run the same-role browser check after fixing F1; then re-run the
  Playwright suite to confirm no regressions.
