# Complete admin + synced roles E2E report (2026-12-15)

Environment: Windows local, backend `http://localhost:4100/api/v1`, frontend production preview `http://localhost:5174`, MongoDB `car-rental`, Chrome desktop (`desktop-chrome`), 1 worker, retries = 1.

## 1. Executive summary

**Result: GREEN after two real role-sync breaks were found and fixed.**

- **Breaks found in this pass:** **2 genuine defects** (platform staff lock banner; Branch Manager over-privileged via Admin role).
- **Both fixed and retested.**
- Final full desktop Playwright run:
  - **94 spec files, 219 tests executed**
  - **218 passed, 0 failed, 0 skipped**
  - **1 known flaky** (`api-api-key-rotation.spec.ts`) passed on retry
  - Duration: **13.6 minutes**
- Existing complete-admin/role crawls plus new role-matrix checks all passed on the final build.
- Final visible browser page: `/admin/roles` signed in as Demo Owner showing the canonical role catalogue.

## 2. Genuine breaks found in this pass

### R1 — Support, Partner and Billing Manager portals showed "ACCOUNT LOCKED — GRACE PERIOD ELAPSED" (fixed)

- **Observed:** In separate real UI logins, every page in the Support portal, Partner portal and Billing Manager console displayed the red tenant lock banner: “ACCOUNT LOCKED — GRACE PERIOD ELAPSED … subscription expired”. Sidebar/pages still rendered, but the banner was wrong and alarming.
- **Cause:** `SubscriptionExpiringBanner` ran for every non-SuperAdmin user with a `companyId`. These platform staff accounts use `companyId=platform_global`, and `/saas/my-subscription` resolves the seeded partner tenant row under `platform_global` (`Amit Patel (Sales Partner)`, status `frozen`), so tenant billing state leaked into platform staff portals.
- **Fix:** `SubscriptionExpiringBanner.tsx` now skips tenant billing/lock state for `platform_global` (platform staff: Support, Partner, Billing).
- **Retest:** New regression tests for Support/Partner/Billing portals assert no lock/freeze banner; all pass. Live built-in browser logins for `support`, `partner`, `billing` show zero lock banners.

### R2 — Branch Manager seeded with wildcard Admin role; could manage company roles/settings (fixed)

- **Observed:** Logging in as `branch.manager@demo.local` showed the full tenant-admin sidebar and allowed `/admin/settings`, `/admin/roles`, `/admin/team`; API allowed `GET/POST /roles`, `GET /settings`, `/payments`. A probe successfully created and deleted a company role as the Branch Manager. Only data lists were branch-fenced; configuration/role rights were not.
- **Cause:** Demo tenant role catalogue was incomplete (missing canonical Branch Manager/Dispatcher/Billing Manager/Customer roles) and `branch.manager@demo.local` was assigned the system `Admin` role (`permissions: ["*"]`) despite `allBranches: false`.
- **Fix:** Ran canonical role repair for `comp_demo_seed01`: created/reconciled Admin, Branch Manager, Fleet Manager, Booking Agent, Accountant, Driver, Sales Executive, Dispatcher, Billing Manager, Customer roles; assigned canonical roles to seeded staff; synced `workspacememberships` with repaired `roleIds`/branches. Added `npm run repair:role-catalogue` and updated the repair script to sync workspace memberships.
- **Retest:** Branch Manager now has 31 scoped permissions, no `*`. UI allows `/admin/dashboard`, `/admin/bookings`, `/admin/customers`, `/admin/vehicles`, `/admin/drivers`; denies `/admin/settings`, `/admin/roles`, `/admin/team`. API returns 403 for `/roles`, `/settings`, and role creation. New regression test passes; role login displays “Branch Manager” workspace guide.
- Branch Manager retains view-level Finance/Payments access because the canonical Branch Manager role intentionally includes `payments.view` and `reports.view`; it cannot manage company roles, settings or users.

## 3. Role matrix verified separately (UI + API)

| Role | Landing / portal | Verified allowed | Verified denied / bounded |
|---|---|---|---|
| Tenant Owner / Admin | `/admin/dashboard` | All **91** static admin routes; CRM/Fleet/Finance/Settings/Privacy actions; canonical `/admin/roles` catalogue | No failed routes in full crawl |
| Branch Manager | `/admin/dashboard` | Dashboard, bookings, customers, vehicles, drivers | Settings, roles, team denied; API `/roles`, `/settings`, role-create 403; branches API returns only HSR |
| Fleet Manager | `/admin/dashboard` | Dashboard, vehicles, drivers, bookings, fleet-ops, compliance | Finance, settings, leads, payments denied |
| Dispatcher | `/admin/dashboard` | Dashboard, dispatch, availability, bookings, drivers, vehicles, fleet-ops | Finance, settings, leads denied |
| Booking Agent | `/admin/dashboard` | Dashboard, bookings, new booking, quotes, new quote, customers, calendar | Finance, settings, leads denied |
| Accountant | `/admin/dashboard` | Dashboard, payments, invoices, finance, expenses, reports, accounting export | Vehicles, settings, leads denied |
| Sales Executive | `/sales/dashboard` | 14 Sales portal routes; creates lead visible to Owner CRM | `/admin/*` redirects to `/sales/dashboard`; finance/payments/invoices/users/roles APIs 403 |
| Driver | `/driver/duty` | 8 Driver portal routes; `/drivers/me`; self-scoped `/drivers` returns only own record | `/users` 403; admin routes redirect to driver duty |
| Support Engineer | `/support/workspace` | Workspace, diagnostics, analytics; assigned tenant ticket diagnostics; impersonation audited | Other tenants 403; platform payouts 403; `/admin` denied; no tenant lock banner |
| Partner | `/partner/dashboard` | 6 Partner portal routes | `/superadmin` tenants page 403/access denied; platform commissions/payout approvals 403; no lock banner |
| Billing Manager | `/superadmin/payouts-settlements` | Billing operations, payouts & settlements, commissions, subscription roster | `/admin` denied; no lock banner |
| Platform SuperAdmin | `/superadmin/dashboard` | All **23** static SuperAdmin routes | Tenant business detail API returns empty/403-404 boundaries (no cross-tenant data leak) |
| Customer | `/customer/dashboard` | 17 Customer portal routes; portal booking; sign-out isolation | Staff admin/API routes denied/redirected; `/login` redirects to portal |

Sidebar/route crawl totals: Admin 91, SuperAdmin 23, Public/Auth 25, Customer 17, Driver 8, Sales 14, Partner 6, Support 3.

## 4. Cross-role synchronization flows verified

- **Sales → Admin CRM:** Sales Executive creates a lead via API; Owner UI `/admin/leads` shows the new lead (new regression test passed).
- **Admin → Public website:** Admin pricing update appears on public `/pricing`; published article appears on `/blog`; sync tests passed.
- **Public website → Customer portal:** Website lead appears in signed-in customer portal track snapshot; passed.
- **Tenant ↔ Platform identity:** Tenant settings company name matches platform tenant roster; passed.
- **Admin booking → Customer portal:** Customer creates booking in portal and sees it in My Trips (`customer-booking.spec.ts` passed on clean data).
- **Admin booking → Driver portal:** Admin-created assigned booking appears in driver dispatch; offline accept queues and merges on reconnect (`driver-offline-merge.spec.ts` passed).
- **Admin notifications → Customer portal:** Staff-sent notification appears in customer feed, can be marked read (`api-role-isolation` passed).
- **Dynamic role/permission sync:** New test creates a custom role, invites/activates a staff user, verifies `bookings.view` allowed / `reports.view` and `customers.view` 403; Owner adds `customers.view` + `reports.view` → same user token immediately gets 200; Owner revokes `bookings.view` → same token immediately gets 403; custom-role user signs in via UI and accesses `/admin/reports`. Cleanup removes test staff/role. **Passed.**
- **SuperAdmin boundary:** Platform token reading tenant bookings/customers returns no tenant data; tenant detail by platform token rejected (403/404). Note: SuperAdmin can still navigate to `/admin/*` shell pages, but they load under `platform_global` with empty tenant data; no cross-tenant leak observed.

## 5. Test gates and final full run

| Gate | Result |
|---|---|
| Backend unit (`npm test -- --runInBand`, prior pass, code unchanged in this pass) | **90 suites / 423 tests passed** |
| Frontend build (`tsc --noEmit && vite build`) after R1 banner fix | green |
| Role-catalogue repair | 10 canonical roles ensured, memberships synced |
| Focused admin/roles/sync crawl suites | **44 passed** (3.7m) |
| New `e2e/roles-synced.spec.ts` | **11 passed** (1.2m) |
| **Final full desktop Playwright suite** | **94 spec files, 219 tests: 218 passed, 0 failed, 0 skipped, 1 flaky passed on retry (13.6m)** |

Final full-run artifacts:
- Log: `docs/E2E-ROLES-SYNC-COMPLETE-LOG-2026-12-15.txt`
- Summary: `docs/E2E-ROLES-SYNC-COMPLETE-SUMMARY-2026-12-15.md`
- Focused role/admin log: `docs/E2E-ROLES-SYNC-FOCUSED-LOG-2026-12-15.txt`
- New role-synced spec log: `docs/E2E-ROLES-SYNCED-NEWSPEC-LOG-2026-12-15.txt`

Known flaky (unchanged, passed retry): `api-api-key-rotation.spec.ts` — old key lookup returned 401 on attempt 1, passed on retry.

## 6. Cleanup state

After the final run and live browser verification, `npm run cleanup:demo-artifacts -- --apply` removed all generated test customers/drivers/branches/vehicles/leads/test tenants/test staff/test roles. Demo tenant is clean (21 seeded customers, 8 seeded drivers, 4 base hubs, preserved seed vehicles/leads; canonical 10-role catalogue intact). Live browser left signed in as Demo Owner on `/admin/roles` showing the canonical role catalogue.
