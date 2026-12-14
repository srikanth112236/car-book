# Complete Audit Report — Car Booking App (100% Free / Open-Source Tools)

**Date:** 13 Dec 2026 · **Repo:** `car-booking` (NestJS backend + React/Vite frontend)
**Rule followed:** No paid service used. CodeRabbit cloud review was **cancelled** (login process stopped,
no quota/credits used) per instruction. CodeRabbit CLI 0.9.9 stays installed but was **not** used for this audit.
The earlier `CODERABBIT-E2E-TEST-PLAN.md` is superseded by this report.

## Tools actually used (all free / open-source, already on this machine)

| Tool | Type | Used for |
|---|---|---|
| TypeScript `nest build` / `vite build` | OSS | Compile check both apps |
| Jest | OSS | Backend unit tests (46 suites) |
| Vitest | OSS | Frontend unit tests (8 files) |
| Playwright | OSS | E2E collection (226 tests) + smoke run (desktop) |
| `npm audit` | Free registry advisories | Dependency vulnerabilities |
| ripgrep patterns | OSS | Secret scan (keys, private keys, live payment keys, mongo passwords) |
| ESLint (attempted) | OSS | **Could not run — config missing (Finding F2)** |
| Open-source agent skills (MIT/Apache: mattpocock, obra, addyosmani, anthropics, cloudflare) | OSS | Manual audit method on high-risk slices |

**Not run (honest limits):** Semgrep / Gitleaks / Trivy / CodeQL are **not installed** on this machine —
see §7 for free install commands. Full Playwright suite (226 tests, mobile project) not run — smoke subset only.
Manual review sampled high-risk areas (auth/config/`main.ts`/tenant scope/public endpoints/uploads/promotions/CaaS/allocations),
not line-by-line over all 849 source files or the 684-file dirty diff.

---

## 1. Test & build results (executed, with evidence)

| Check | Command | Result |
|---|---|---|
| Backend build | `npm run build` (nest build) | ✅ PASS (exit 0) |
| Frontend build | `npm run build` (tsc + vite) | ✅ PASS (23.9s) — bundle warnings, see F6 |
| Backend unit tests | `npx jest --forceExit` | ✅ **46 suites / 194 tests passed** (60s). Warning: worker force-exit (open handles) |
| Frontend unit tests | `npm test` (Vitest) | ✅ **8 files / 26 tests passed** (4.6s) |
| Allocation unit spec | `npx jest asset-lock.spec` | ✅ 3 passed |
| Playwright collection | `npx playwright test --list` | **226 tests in 34 files** (desktop + mobile projects) |
| Playwright smoke (run 1) | `api-smoke` + `ui-public`, desktop | ❌ 6 passed / 4 failed — root cause: backend not running on expected port 4100 |
| Playwright smoke (run 2, backend started on 4100) | same subset | ✅ **9 passed / 1 failed** (`GET /allocations/conflicts` → 500) |
| Playwright smoke (run 3, after fix F4) | `api-smoke`, desktop | ✅ **1 passed** — smoke subset now **10/10** |
| API surface | `GET :4100/api/docs-json` | 655 documented paths, 331 GET routes |
| Backend test:e2e script | `npm run test:e2e` (backend) | ❌ **Broken** — points to `./test/jest-e2e.json`, but `test/` folder does not exist (Finding F3) |

E2E environment truth: backend `.env` `PORT=4100`, Mongo `localhost:27017/car-rental` (open ✅),
Redis down (optional by design, API continues with fallback scheduler ✅).

## 2. Dependency vulnerabilities (`npm audit`, executed)

| App | All deps | Prod only (`--omit=dev`) |
|---|---|---|
| Backend | 69 total — 5 critical, 18 high, 43 moderate, 3 low (961 deps) | **29 total — 3 critical, 13 high, 13 moderate** |
| Frontend | 14 total — 2 critical, 7 high, 5 moderate (398 deps) | **6 total — 0 critical, 5 high, 1 moderate** |

Critical/high names (backend): `mongodb` (critical, SRV redirect), `mongoose` (critical),
`proxy-addr` (critical, IP spoofing via trust-proxy), `lodash` (prototype pollution — via `@nestjs/config`),
`multer` (DoS, file uploads), `body-parser` (DoS), `socket.io`/`engine.io`/`ws` (DoS),
`exceljs`→`unzipper` (Zip Slip in exports), `follow-redirects`, `js-yaml`, `handlebars` (dev).
Frontend runtime: `react-router` (open redirect), `dompurify` (transitive), `ws`/`engine.io-client`, `zod` (memory).
Dev-only criticals (frontend `vitest`/`tinypool`) matter only if dev servers are exposed.
**Action:** `npm audit fix` + targeted upgrades (mongoose/mongodb, multer, lodash, socket.io cluster, react-router),
then re-run `npm audit --omit=dev`.

## 3. Findings

### 🔴 P1 — High

- **F1 · Vulnerable production dependencies** — see §2. Backend prod has 3 critical + 13 high.
- **F2 · Lint is broken in both apps**
  - Frontend: no ESLint in `package.json` at all, yet script `lint: eslint src` exists → npx pulls ESLint 10 → “couldn't find an eslint.config.* file”.
  - Backend: `eslint ^9.12.0` in devDeps but **no `eslint.config.*` file and no `eslintConfig` key** → same failure. Its lint script also has `--fix` (would silently modify files).
  - Fix: add flat `eslint.config.js` per app, pin eslint in frontend devDeps, remove `--fix` from CI lint.
- **F3 · Backend e2e script broken** — `test:e2e` references missing `./test/jest-e2e.json` (`test/` folder absent).
- **F4 · `GET /allocations/conflicts` returned 500** on missing/invalid dates — **FIXED in this audit** (see §5).
- **F5 · Git state risk** — only 9 commits on `main`; 684 dirty/untracked files (backend 318, frontend 266, docs 94, root 7);
  tracked diff alone is 273 files, +40,554/−10,229. Nothing here is PR-reviewable as-is — commit in slices (auth → bookings → fleet → finance → CRM → frontend features).

### 🟠 P2 — Medium

- **F6 · Frontend bundle size** — `index` chunk 2.52 MB (581 kB gzip), `pdf` 982 kB, `vendor` 508 kB; Vite warns >800 kB.
  Also dynamic+static import mixing warnings (`session-end.ts`). Fix: lazy-load pdf/export code, route-level splitting already partial — extend it.
- **F7 · Unsanitized HTML preview** — `PromotionsPage.tsx:192-197,421` renders staff HTML via `dangerouslySetInnerHTML`
  with unescaped interpolations (e.g. `discountCode`), gated only by `offers.manage`. Self-XSS/stored-XSS risk if templates are shared/previewed by others.
  Fix: sanitize with DOMPurify (add as direct dep) or sandboxed `iframe srcdoc`.
- **F8 · CaaS page silent failure** — `CaasPage.tsx:31-40,80-99`: if plans API fails, tab list is empty and price shows “—” with no error/empty state.
- **F9 · Duplicate Mongoose indexes** — runtime warnings for duplicate `{companyId:1}` (many schemas), `{period:1}`, `{expiresAt:1}`.
  Remove either `index:true` in schema or explicit `schema.index()` per model.
- **F10 · Jest open handles** — suites pass but worker force-exits; run `--detectOpenHandles` and fix leaked timers/connections.
- **F11 · Untyped public endpoint bodies** — e.g. `public-booking.controller.ts:32` `create(@Body() body: any)` on a **public** route.
  Rate-limiting is present on all public endpoints ✅, but add DTO validation and stop using `any`.
- **F12 · CORS localhost wildcard in production** — `main.ts:34-35` allows any `http://localhost:<any-port>` origin even when `NODE_ENV=production`.
  Low real-world risk (victim's own localhost), but tighten by environment.

### 🟡 P3 — Low / hygiene

- `backups/` folder (credential-check reports) was untracked **and not gitignored** — **FIXED in this audit** (§5). Verify no real secrets ever sat there before this fix (pattern scan found only `rzp_live_` prefix checks/placeholders, no live keys).
- `.env` files are correctly gitignored in both apps ✅; only `.env.example` tracked ✅.
- Redis-off fallback (in-process scheduler) is by design — production must run Redis or accept degraded queues (`RedisService` warns, `production-readiness` reports it).

## 4. Security positives (verified in code — keep these)

- **No real secrets found** by pattern scan (AWS keys, private keys, `sk_live_`, `rzp_live_` values, mongo URIs with passwords): only prefix-check code and `rzp_live_...` placeholders in docs.
- **Fail-fast production secrets** — `configuration.ts:8-17`: JWT access/refresh + `FIELD_ENCRYPTION_KEY` throw at startup in production if missing/`change-me`.
- **Token storage done right** — access tokens in memory only (`session-memory.ts`), HttpOnly refresh cookie restores session; localStorage holds only UI permission cache (`api-client.ts:107`).
- **`main.ts` hardening** — explicit CORS allow-list (never reflects arbitrary origins), `credentials:true` with allow-list, Helmet, opt-in single-hop `trust proxy`, 10 MB body limit, raw-body preservation for Razorpay/Meta webhook HMAC, global `ValidationPipe{whitelist,forbidNonWhitelisted}`, Swagger only when not production, `/uploads` returns 404 (no static file mount).
- **Tenant isolation fail-closed** — `scope.util.ts`: `assertSameCompany` denies missing/cross-company IDs; `assertResourceBranch` denies branchless records for restricted staff.
- **Media signing** — required in production, throws if missing (`storage.provider.ts:173`); upload endpoints have size limits (8–10 MB).
- **Razorpay safety** — production refuses simulated orders / unverifiable signatures (covered by passing `razorpay.spec.ts`); public booking endpoints are all `@Throttle`-limited.
- **Public lead key wiring correct** — backend `PUBLIC_LEAD_API_KEY` equals frontend `VITE_PUBLIC_API_KEY` (boolean-verified, values never printed), `VITE_LEAD_COMPANY_ID` set.

## 5. Fixes applied during this audit (2 small, safe changes)

1. **`src/common/allocation/asset-allocation.controller.ts` (currently untracked WIP file)** — `GET /allocations/conflicts` now validates
   `assetId` + valid `startAt`/`endAt` (end after start) and returns **400** instead of feeding `Invalid Date` into Mongo (`$lt/$gt` in `asset-allocation.service.ts:170-171`) → **500**.
   Verified: backend rebuild ✅, `api-smoke` e2e ✅ pass.
2. **`car-rental-backend/.gitignore`** — added `backups/` so credential-check reports can never be committed accidentally.

No other files were changed by this audit. (Build outputs `dist/` and Playwright `test-results/` are gitignored/generated.)

## 6. What was NOT done (no false claims)

- ❌ Full Playwright suite (226 tests × desktop+mobile) — only smoke subset (10 tests, desktop) executed: **10/10 pass after fixes/env correction**.
- ❌ Line-by-line manual review of all 849 source files / 684-file diff — sampled high-risk slices listed above + automated evidence (builds, tests, audit, scans). The remaining slices should follow the same loop: build → unit test → playwright slice → fix → commit slice.
- ❌ Semgrep/Gitleaks/Trivy/CodeQL — not installed here. Free install options in §7.
- ❌ CodeRabbit cloud audit — excluded per “free/open-source only” instruction (its CLI is free-tier/proprietary, not OSS).

## 7. Recommended next steps (in order, all free)

```powershell
# 1) Dependency fixes (biggest security win)
cd car_rental_separate_apps_opencode_build_pack\car-rental-backend; npm audit fix; npm audit --omit=dev
cd ..\car-rental-frontend; npm audit fix; npm audit --omit=dev

# 2) Optional free scanners (one-time installs, no account needed)
pip install semgrep          # then: semgrep scan --config auto <apps-dir>
winget install Gitleaks.Gitleaks   # then: gitleaks detect --source . (run BEFORE committing the 684 files)

# 3) E2E correctly (backend MUST be on 4100 first)
cd car-rental-backend; npm run start:dev    # .env PORT=4100, Mongo localhost:27017
cd ..\car-rental-frontend; npm run test:e2e # full 226, or subset per folder

# 4) Fix lint configs (F2), duplicate indexes (F9), bundle (F6), promotions sanitize (F7)
# 5) Commit the 684 files in slices per module (plan in CODERABBIT-E2E-TEST-PLAN.md §Phase 0.3)
```

**Bottom line:** The app **builds, unit-tests (194+26), and smoke-e2e (10/10) pass** today; security foundations
(secrets handling, tenant isolation, token storage, webhook signing, rate limits) are genuinely good.
Main risks are **dependency vulnerabilities, broken lint/e2e scripts, bundle size, and the huge uncommitted diff** —
in that order.

---

## 8. Addendum (later same day) — dependency fixes executed + verified

Safe fixes applied (`npm audit fix`, no `--force`), then two **tested major upgrades** (backups taken first, kept only because build + all unit tests passed):

| App | Before | After safe fix | After tested majors |
|---|---|---|---|
| Backend (all deps) | 69 vuln (5C/18H/43M/3L) | 55 vuln (3C/13H/36M/3L) | **53 vuln (0C/13H/37M/3L)** |
| Backend (prod only) | 29 (3C/13H/13M) | 24 (3C/9H/12M) | **22 (0C/9H/13M)** |
| Frontend (all deps) | 14 (2C/7H/5M) | 9 (2C/3H/4M) | **6 (2C/1H/3M)** — remaining are dev-only (vitest/tinypool) |
| Frontend (prod only) | 6 (0C/5H/1M) | 3 (0C/2H/1M) | **0 vulnerabilities** ✅ |

Majors kept (each verified: TS build ✅ + full unit tests ✅):
- Frontend: `react-router-dom` 6→7.18.7, `zod` 3→4.6.7 (backups: `%TEMP%\fe-backup-pre-router`, `%TEMP%\fe-backup-pre-zod`)
- Backend: `mongoose` 8→9.13.4 (+ mongodb 7.9.1/bson 7) — required 5 TS fixes in 3 files:
  `field-encryption.ts` (Mongoose 9 removed hook `next()` → sync hooks), `fleet.service.ts` (`model` field vs create() typing, cast only),
  `saas-tenant-billing.service.ts` (`Number(order.amount)` ×2). Backup: `%TEMP%\be-backup-pre-mongoose9`.

**Deliberately NOT forced** (`npm audit fix --force` would do these): NestJS 10→12 (`@nestjs/core/config/platform-express/swagger/mongoose` —
all remaining backend highs: multer, body-parser, lodash, js-yaml ride on this), `exceljs` 4→3.4 downgrade-suggested fix (unzipper).
These need a planned Nest major-migration task with full regression, not a one-click force on a dirty tree.
Dev-only frontend criticals (`vitest`/`tinypool`) fix via vitest major at next devDeps bump; never expose dev servers.

**Full e2e (after dependency fixes): ✅ executed — 194 passed / 32 failed / 226 total (85.8%), 35.9 min, 0 skipped/flaky.**
Backend ran on :4100 with the Mongoose 9 build; **zero 500s** in the backend log during the run (upgrades did not break runtime).
HTML report: `car-rental-frontend/application-e2e-report.html` (generated from `test-results/results.json`).

Failure clusters (17 unique tests × desktop+mobile; root-cause evidence from results.json):
1. **Seed/workspace-link (8 instances):** sales login → 400 *"mobile/email linked to more than one workspace… add company ID"*
   (`api-auth` all-seeded-roles, `api-isolation` sales, `api-role-isolation` sales, `ui-roles` sales). Local seed has the sales identity in multiple workspaces; helpers don't pass companyId. **Seed/test-helper fix, not an upgrade regression.**
2. **Support/customer flows (6 instances):** support tenant-session button never appears (`ui-roles` support), support API expected 200/201 got 400
   (`api-role-isolation`), customer sign-in test waits for an “email address” button the current UI doesn't show, and customer track expected 201 got 401/403 (`api-isolation`). **Auth-flow/UI drift — needs product decision on intended flow.**
3. **Feature logic (8 instances):** expense create/approve/delete 200→400 (`api-core`), rate-card/availability boolean false (`api-fleet-booking-phase3`),
   fleet-ops P&L boolean false (`api-fleet-ops-phase4`), audit integrity check false + “Integrity verified” missing (`api-phase9` + `ui-phase9`).
   **Real app/seed-data bugs to work through with `diagnosing-bugs` + `tdd` skills, one spec at a time.**
4. **UI expectation drift (10 instances):** fleet-manager/accountant denial pages don't show “Access denied” text (`ui-admin` ×2),
   mobile approval dialog not found (`ui-mobile-phase10`, desktop project), “Coverage” label hidden on mobile (`ui-fleet-phase11`, mobile only).
   **Guard/UX changed or responsive hiding — verify intended behavior, then fix app or test.**

Next e2e step: fix cluster 1 seed (unique sales identity per workspace or pass companyId in helpers), re-run the 17 failed specs only
(`npx playwright test e2e/api-auth.spec.ts e2e/api-isolation.spec.ts …`), then clusters 3→4→2.

**Cluster 1 — RESOLVED (same day, proper app fix, not a seed hack):**
Root cause was deeper than seed data: the sales email exists as *separate user records* in 2 tenants, and `AuthService.login`
dead-ended with HTTP 400 before password check, so the frontend workspace picker could never appear (contract mismatch with
`store.ts`/`LoginForm.tsx`, which expect a 200 `requiresWorkspaceSelection` response). Fix in `auth.service.ts`: for non-CUSTOMER
logins with candidates in >1 tenant and no `companyId`, verify the password against each tenant's account first — exactly one match
signs in directly, multiple matches return the existing picker shape (workspaces revealed only after a proven password), MFA-gated
matches return `requiresMfa` first; CUSTOMER pinning unchanged. Helpers updated to continue into `comp_demo_seed01` on picker.
New unit spec `auth-login-workspace.spec.ts` (2 tests: picker on dual match, wrong password reveals nothing).
Verified: backend build ✅, **47 suites / 196 unit tests ✅**, live sales login 400→200 into demo tenant ✅,
re-run of `api-auth`+`api-isolation`+`api-role-isolation`+`ui-roles` (desktop): **34 passed / 2 failed** — all sales tests pass,
customer-track also passes this run; only the Cluster-2 support pair remains (`api-role-isolation:94` expected 200/201 got 400;
`ui-roles:44` “Open tenant session” button missing). Residual edge (pre-existing): MFA + multi-workspace picker loop in `LoginForm`.

**Cluster 2 (support pair) — RESOLVED (test-only fixes; app behavior was correct/intended):**
Audited impersonation requires `reason` (min 5 chars, `superadmin.service.ts:1194`, recorded in audit log) and the UI prompts for
reason+minutes (`SupportWorkspacePage.tsx:183-192`). The API test posted `{}` → 400; the UI test never opened a ticket's 360 detail
(the button lives there, `SupportWorkspacePage.tsx:301-303`) and didn't answer the prompts. Fixes: API test sends
`{reason:'Ticket investigation', minutes:10}`; UI test clicks “Open 360”, then accepts both dialogs. Verified **desktop ✅ and
mobile ✅** (both support tests, plus support analytics). Customer-track API test also passed in the Cluster-1 rerun;
`ui-customer.spec` itself not yet re-run (its “email address” button expectation is UI drift — next cluster).
Remaining known failures ≈10 unique tests: Phase 3 fleet-booking, Phase 4 fleet-ops, Phase 9 audit (api+ui),
`ui-admin` ×2 denial-text, `ui-mobile-phase10` approval dialog, `ui-fleet-phase11` Coverage (mobile), `ui-customer` sign-in button.

**Cluster 3a (expense) — RESOLVED (app UI bug + test fix):**
Live repro: create 201 → approve `{}` **400 “Enter a reason for approving your own expense”** → approve with `overrideReason` 200 Approved → delete 200.
Self-approval control (`expenses.service.ts:145-153`) requires an audited reason when creator==approver; the e2e test sent `{}`.
Deeper bug: the finance UI (`OperationalExpensesPage.tsx` approve handler) also sent no reason and offered no way to enter one, so a
solo owner could never approve their own expense in the UI. Fixed UI to prompt once on that specific 400 and retry with
`overrideReason`; test now sends `{overrideReason:'E2E owner approval'}`. Verified: frontend build ✅, `api-core` expense test ✅ (desktop;
API-identical on mobile). **Cluster 3b (Phase 3 fleet-booking) — RESOLVED (app bug + test data fix):**
Two chained defects. (1) Block-specific conflict ("Vehicle blocked (maintenance)…") was unreachable when vehicle status was
`Reserved` — which block creation itself sets — because it lived in the `else` branch of `checkAvailability`
(`bookings.service.ts`); users only saw generic "Vehicle Reserved". Moved the block check outside the status branch so type/reason/window
always surface. (2) After block deletion the bare test vehicle was still compliance-blocked (`missing rc, insurance, puc`, enforced for cars) —
correct product behavior; test now uploads those three documents via `/vehicles/:id/compliance` (valid +365d) before blocking.
Verified live payload before/after, backend build ✅, **47 suites/196 tests ✅**, `api-fleet-booking-phase3` ✅ (desktop).
**Cluster 3c (Phase 4 fleet-ops P&L) — RESOLVED (test-data fixes only; app logic verified correct):**
Live repro chain: work-order block → complete releases it (status Available) but availability stayed false solely on compliance
(`missing rc, insurance, puc`) — same bare-vehicle test-data issue as Phase 3; test now uploads rc/insurance/puc (+365d) after vehicle creation.
Then P&L row missing at `limit=50`: demo branch has 85 qualifying vehicles, report sorts by revenue desc and slices
(`reports.service.ts:1032-1034`), so the expense-only vehicle fell outside top 50 (verified live: limit=50 → absent, limit=500 → present with
operatingExpenses/assetCost/breakdown correct). Test now requests `limit=500` (API max). Verified: `api-fleet-ops-phase4` ✅ (desktop, whole flow incl.
due-plan refresh, fuel efficiency 20 km/l, expense total ≥9000, breakdown maintenance/fuel/tyres/breakdown, assetCost>0).
**Cluster 3d (Phase 9 audit integrity, api+ui) — RESOLVED (app write-path bug + local data repair):**
Verify failed at entry #1568 (`chain-link`, orphan `previousHash` belonging to no row; 2,202 hashed vs 2,561 unhashed legacy rows).
Root causes in `AuditLogService.write()`: previous-hash lookup didn't filter `hash exists` (could link to an unhashed legacy/http row →
null/garbage link), and concurrent writes raced on the same previous hash (forks). Fixes: previous = latest **hashed** row + per-company
in-process write queue serializing appends; `verifyAndStore` now `$unset`s stale `brokenAt/reason` on a valid check.
Historical local chain repaired with the project's own `scripts/repair-audit-chain.js --apply` on the **local DB only**
(693 rows relinked, originals preserved as `legacyHash/legacyPreviousHash`, `audit.chain.repaired` entry appended;
demo chain now valid at 2,203 entries). ⚠️ A production chain must not be blindly repaired — investigate tampering first; the script's
preserved legacy fields + repair entry are the evidence trail. Verified: build ✅, audit spec ✅, **47 suites/196 tests ✅**,
`api-phase9` audit test ✅ and `ui-phase9` audit test ✅ (desktop, incl. CSV header, manifest digest+signature, “Integrity verified”).
**Cluster 4a (admin denial text) — RESOLVED (test expectation update):**
Denial always worked; copy changed in `AccessDenied.tsx:19` to “You do not have access to this page” (+ missing permission named,
e.g. fleet manager on Finance Hub: “Your role does not include payments.view…”). Updated all 9 stale `'Access denied'` expectations
across `ui-admin` (positive ×2 + negative ×3), `ui-roles` (×2), `ui-superadmin` (×1), `ui-customer` (×1) — negatives are meaningful again.
Verified: denial pair ✅ desktop, plus `ui-roles`+`ui-superadmin` ✅ 9/9 desktop with new assertions.
**Cluster 4b (approval dialog) — RESOLVED (test viewport-awareness):**
Intentional responsive divergence in `ApprovalsPage.tsx`: row click opens the Drawer dialog only below 1024px
(`matchMedia('(max-width: 1023px)')` → `mobileOpen`), while desktop shows the detail in an inline sticky pane.
The test asserted the mobile dialog under both Playwright projects, so desktop failed (detail did open — inline, with
“Request details”/Decision/Approve). Test now branches on viewport width (<1024 → dialog + Close panel; ≥1024 → inline detail).
Verified: `ui-mobile-phase10` ✅ **6/6 (3 tests × desktop+mobile)**.
**Cluster 4c (fleet Coverage label) — RESOLVED (test viewport-awareness):**
Column-header row in `FeaturesPage.tsx:314` is desktop-only (`hidden md:grid`); mobile rows still show coverage counts/%/bar inline
(lines 350-360) without the header label. Test now asserts the “Coverage” header only at ≥768px (same breakpoint).
Verified: `ui-fleet-phase11` ✅ **4/4 (2 tests × desktop+mobile)**.
**Cluster 4d (customer sign-in) — RESOLVED (test storage-contract update):**
Portal login migrated storage: success now persists `wh-customer-identity` + `wh-portal` with volatile access token
(`customer-portal/store.ts:99-116`); `wh-customer-session` is only removed on logout. The helper waited 12s for that dead key,
retried into an already-logged-in redirect (`PortalLoginPage` Navigate when phone restored), and burned the 60s test timeout.
Helper + spec final assertion now use `wh-customer-identity`. Verified: `ui-customer` ✅ **2/2 (desktop+mobile)**.
**FINAL FULL-SUITE CONFIRMATION: ✅ 226 passed / 0 failed / 0 skipped / 0 flaky (10.9 min, desktop+mobile).**
Journey: 194/226 (first full run) → 221/226 (after Clusters 1–4a fixes; exposed the audit stored-form hashing bug) → **226/226**.
Report regenerated at `car-rental-frontend/application-e2e-report.html` from the final `test-results/results.json`.
App bugs fixed across the clusters: multi-workspace login picker dead-end, expense self-approval UI dead-end,
availability block conflicts shadowed by generic status, audit write previous-link + concurrency forks + pre-storage hashing.
Dependency state at completion: backend prod 0 critical / 9 high / 13 moderate (Nest 10→12 migration still planned, not forced);
frontend prod **0 vulnerabilities**; backend unit **47 suites / 196 tests ✅**; frontend unit **26 ✅**; both builds ✅.

**Phase 6 (native app) completion note:** `car-rental-mobile` created with Expo SDK 58 (React Native 0.88, React 19, TypeScript 6,
Expo Router navigation per the project's mobile AGENTS.md): sign-in against the same `/auth/login` (multi-workspace company-ID field),
virtualized Trips list (`FlatList`, memoized rows, pull-to-refresh, retry), Profile with API endpoint + sign out; access token in memory only.
Gates executed: `tsc --noEmit` ✅, `expo lint` ✅ (fixed a real react-hooks/set-state-in-effect issue), `expo export --platform android` ✅
(Hermes production bundle `entry-*.hbc` ~2.5 MB), `expo-doctor` ✅ 20/20. Honest limit: running on a device/emulator needs Expo Go or an
Android SDK, which this machine does not have; store release needs EAS + credentials. `car-rental-mobile-FUTURE` now points at the real app.

**Phase 5 (mobile hardening & CI) completion note:** new `mobile-hardening.spec.ts` audits public site, customer portal, admin console
and driver duty at 390px for horizontal overflow and control sizes: WCAG 2.5.8 AA floor (24px) enforced, AAA (44px) count capped ≤60
per page. It found and fixed 3 real accessibility defects: pricing range slider 16px (now h-8 ≈30px), customer onboarding step dots
10px and driver welcome progress segments 6px (both now 24px hit areas with unchanged visuals). Result: **8/8 (4 pages-sets × desktop+mobile)**;
`a11y-phase10` mobile ✅ 2/2. Added `scripts/check-bundle-budget.mjs` (`npm run check:bundle`) enforcing mobile performance budgets
(entry 2650kB, pdf 1050kB, vendor 560kB, total 5200kB; current: 2470/960/484/5167 → pass) and wired CI: bundle budget in the frontend job,
a new PWA/mobile/push gate step, and `push-e2e` self-skips when VAPID keys are absent. Open: main chunk still >800kB ideal (F6).

**Phase 4 (push & background) completion note:** VAPID keys generated locally (gitignored `.env`; server logs "Web Push enabled"),
`api-offline-phase11` push tests ✅, and a new `push-e2e.spec.ts` proves the UI round trip on desktop+mobile: enable via
`/admin/offline-queue` → `POST /push/subscriptions` → database (`/push/config subscribed=true`) → Turn off → DELETE → `subscribed=false`.
Honest limit: actual push delivery into the service worker needs a real Push API subscription, which headless Chrome cannot create
("Registration failed - permission denied"); the PushManager is stubbed in that spec while the app code, API and DB stay real.
Server payload + pruning of gone (410) endpoints are unit-tested in `web-push.service.spec.ts`. Frontend build ✅, Vitest 30 ✅.

**Phase 3 (customer app) completion note:** customer portal is an installable PWA (customer manifest applied, offline shell e2e) and a full
UI-driven booking flow is now proven: availability → form → server-priced booking creation (review-and-pay screen) → booking visible in My trips,
on desktop and mobile (`customer-booking.spec.ts`; screenshot `application-customer-booking-e2e.png`). It surfaced two real data/robustness facts:
the API requires a `drop` location for car bookings ("Self-drive requires: drop"), and stale unpaid holds make individual vehicles unbookable until
cancelled — the spec now cleans stale Pending holds (last 2 h) via the audited transition endpoint before booking. Payment capture itself needs
Razorpay gateway interaction (test key configured locally; modal flow not automated). `customer-pwa.spec.ts` 4/4, `ui-customer` 2/2, `api-isolation`
customer scoping green.

**Phase 2 (driver app) completion note:** the offline→merge path was proven with a seeded-trip e2e
(`driver-offline-merge.spec.ts`: API-seeded assigned booking → driver UI accept while offline → queued in
`wh-driver-trip-queue` with idempotency key → reconnect → queue drained → server reflects the accept).
It exposed and fixed a real bug: `/bookings/:id/transition` rejected `clientActionId` (forbidNonWhitelisted 400),
so ride-less offline driver actions could never merge. `TransitionBookingDto.clientActionId` is now accepted and
`BookingService.transition` implements idempotent replay via `booking.lastClientActionId` (mirrors the ride action endpoint).
Backend: build ✅, **48 suites / 202 tests ✅**; driver PWA/manifest/offline-shell e2e ✅; driver portal pages ✅ (both projects).

---

## 9. Addendum (later) — scoped Cloudflare `security-audit` pass + Turnstile

**Scope note:** guidance-mode scoped review of the public/auth/payment/upload surfaces (not the 50-agent full unit review,
not the six-phase audit). Evidence = source reading + local-only probes.

### Findings from the scoped pass

| Severity | Finding | Evidence |
|---|---|---|
| Medium | Public API key is shipped in the JS bundle (`VITE_PUBLIC_API_KEY`, `publicApi.ts:7`) and is the only gate on public write endpoints (plus throttling) | Anyone can extract it from the browser; server check is fail-closed (`crm.service.ts:1230`, `content.controller.ts:152-157`) |
| ~~Medium~~ → **Fixed** | `POST /public/partner-apply` was unauthenticated, unthrottled, `@Body() any`, sending email + notification per call. Now: `PartnerApplicationDto` (name 2-120, valid email ≤180, phone pattern ≤20, optional companyName ≤160, promoCode `[A-Za-z0-9_-]` ≤40) + `@Throttle 5/min` + service re-caps lengths and only accepts safe promo codes | Verified live: `400` for invalid payloads, then `429` after 5 requests/min (`400,400,400,400,400,429,429`); build ✅ 48 suites/202 tests ✅ |
| Low | CORS allows any `http:\/\/localhost:<port>` origin even in production (`main.ts:34-35`) | Limited impact (victim's own localhost), tighten by env |
| Low | `portal.controller.ts` marks whole flows `@Public()` and relies on per-handler tokens | Every handler checked is throttled; token binding verified in e2e |
| Info | Customer portal still uses its own session until the BFF migration (documented S13) | `api-client.ts:51-56` |

**Verified strong (no findings):** signed private-media URLs (HMAC token + exp + path/category allowlist + nosniff/sandbox CSP + audit
trail, `media.controller.ts`), webhook raw-body HMAC preservation (`main.ts:58-84`), explicit CORS allow-list, tenant scope helpers
fail-closed, Razorpay refuses unverifiable signatures, production secret fail-fast (`configuration.ts:8-17`).

### Turnstile implementation (free, open-source widget)

Wired end-to-end on the two public write surfaces with a single frontend caller each: **lead form** (`action=lead`) and
**newsletter** (`action=newsletter`).

- Backend: `src/common/security/turnstile.{service,module}.ts` — canonical siteverify, fails closed, no-op when unconfigured;
  injected in `crm.controller.ts` + `content.controller.ts`; DTO fields `cf-turnstile-response` (`PublicLeadDto`, `NewsletterSubscribeDto`).
- Frontend: `src/shared/components/security/TurnstileWidget.tsx` (explicit render, token reset after submit,
  hidden when no sitekey) wired in `LeadForm.tsx` + `NewsletterForm.tsx`; `publicApi.subscribeNewsletter` sends the token.
- Env: `TURNSTILE_SECRET` + `TURNSTILE_HOSTNAMES` (backend), `VITE_TURNSTILE_SITEKEY` (frontend) — empty by default, so nothing changes locally.
- Verified: backend build ✅, **48 suites / 202 unit tests ✅** (6 new Turnstile tests: no-op, missing token, no allowlist,
  success, wrong action/hostname/failure, siteverify unreachable), frontend build ✅ + 26 tests ✅,
  e2e smoke of all touched flows ✅ 5/5 (`api-core` lead/newsletter/invalid, `ui-public` lead form/newsletter).

**To activate (you, once):** 1) Cloudflare dashboard → Turnstile → create widget for your domains (localhost + prod) →
2) set `VITE_TURNSTILE_SITEKEY` in the frontend build env, `TURNSTILE_SECRET` + `TURNSTILE_HOSTNAMES` in the backend env →
3) redeploy both, 4) submit the lead form once and confirm a CRM lead appears, and that a replayed token is rejected.
The widget-creation step uses the Cloudflare API with your token, so it is yours to run.
