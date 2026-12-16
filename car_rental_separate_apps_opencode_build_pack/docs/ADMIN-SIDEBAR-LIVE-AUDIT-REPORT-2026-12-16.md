# Admin Sidebar Live Browser Audit — Every Route, Page, Link & Action (2026-12-16)

Environment: real Chrome browser (Playwright channel chrome, 1440×900 desktop; 390×844 mobile/PWA pass), live frontend `http://localhost:5174`, live API `http://localhost:4100/api/v1`, MongoDB `car-rental` (`comp_demo_seed01`).

## 1. Executive result

| Audit area | Result |
|---|---|
| Sidebar route inventory | **88 rendered sidebar links → 86 unique routes** (8 expandable groups + standalone links; two intentional duplicate routes in Settings: SaaS Billing & Data Export) |
| Direct admin page routes added | **5** (`/admin/bookings/new`, `/admin/quotes/new`, `/admin/driver-console`, `/admin/fleet`, `/admin/payments-ledger`) |
| Total routes/pages tested | **91** |
| Route render failures / fatal boundaries | **0** after fixes |
| Console CSP `frame-ancestors` warnings | **0** after fix (was 91/91) |
| Desktop horizontal page overflow | **0** after fix (was `/admin/leads/pipeline`, 958px) |
| Broken images | **0** |
| Visible controls inventoried (final scan) | **6,890** |
| Distinct field/filter controls tested | **189 groups** (186 clean; 2 dynamic-relabel harness cases, 1 visually hidden file input) |
| Distinct button/tab action groups exercised | **790 groups** (730 clicked, 33 disabled, 27 dynamic-label harness cases) |
| Internal links tested | **562 unique links rendered successfully** |
| External/protocol links validated | **177 unique** — 158 `https:`, 18 `tel:`, 1 `mailto:` (all valid schemes) |
| Global/sidebar/header actions | **11/11 passed** |
| Regression spec for found issues | **4/4 passed** (`admin-sidebar-regressions.spec.ts`) |
| Mobile/PWA project suite | **16/16 passed** (expanded with `/admin/leads/pipeline`) |
| Final full desktop suite | **100 specs / 235 tests — 235 passed, 0 failed, 0 flaky, 20.9 min** |
| Final backend unit | **95 suites / 450 tests passed** |
| Final cleanup dry-run | **0 artifacts in every category** |
| Final demo data | 21 customers, 8 drivers, 4 branches, 34 vehicles, 24 leads, 10 active roles, 0 legacy flags, 0 API keys |

> Important method note: there are 5,120 button elements across the 91 pages, but repeated row controls share the same action. The action pass grouped them by tag/role + normalized label (IDs, phone numbers, counts normalized) into **790 distinct action groups**, clicked one representative of each group, recorded occurrence counts, and captured every resulting navigation/dialog/download/API mutation. Repeated identical row actions are counted but not clicked on every row. The DB was snapshotted before destructive action testing and restored exactly afterward. Native confirm/prompt dialogs were dismissed, custom confirmation modals were opened but not confirmed, and the “Log out”/login path was tested separately at the end.

## 2. Genuine findings and fixes

1. **AI Optimizer tried to dispatch relay parent journeys (confirmed bug, fixed).** Applying batch dispatch or individual Dispatch Trip on a relay parent called `PATCH /bookings/:id/assign` and returned `400 Assign vehicles and drivers per relay leg, not on the parent journey` (multiple failures in the batch). Fix: exclude `isRelay` parents from dispatchable proposals in `AiOptimizerPage.tsx`; relay legs remain in Relay dispatch. Regression asserts no relay parent booking number appears in proposals and non-relay bookings still render.
2. **Offers → Pause always failed (confirmed bug, fixed).** The button sent `status: "paused"` to `PATCH /offers/:id`, while schema/API accept only `active | inactive | expired`, returning `400 Invalid status`. Fix: send `inactive`. Regression pauses and re-activates an offer through the real UI, asserts 200 responses and the Activate/Pause button transitions.
3. **Messaging saves could fail or erase masked credentials and clear sender verification (confirmed bug, fixed).** The UI posted blank secret/URL fields on save; the API treats blank fields as deletes, so “Save SMS / DLT” on the existing webhook-configured SMS channel returned `400` and saving email could clear stored credentials. Unchanged saves also reset `senderVerified` because any present identity field was treated as changed. Fix: omitted blank masked URL/secret inputs in `AdminMessagingPage.tsx`, and `MessagingSettingsService.updateChannel()` now compares actual identity/credential changes before clearing verification. Unit + E2E regression verify 201 saves preserve `enabled`, `webhookConfigured`, `secrets`, `senderVerified`, provider and sender values.
4. **Lead Pipeline caused page-level horizontal scrolling (confirmed bug, fixed).** `documentElement.scrollWidth` was 2,398px on a 1,440px viewport (958px overflow) even though the Kanban board was intended to scroll internally; the whole page could scroll sideways. Fix: applied CSS paint containment (`[contain:paint]`) to the board scroll containers. Desktop regression verifies document width and internal board scroll both work; `/admin/leads/pipeline` was also added to the mobile hardening route set.
5. **CSP `frame-ancestors` warning on every page (confirmed console defect, fixed).** The meta CSP included `frame-ancestors`, which browsers ignore/report as an error when delivered via `<meta>`. Removed it from `index.html`; rescan shows zero CSP warnings across 91 routes. Note: `frame-ancestors` must be set as an HTTP response header if clickjacking framing protection is required at hosting layer.
6. **Dead seeded sample document links returned 404 (confirmed broken links, fixed).** 60 compliance documents and the original 20 vehicle records referenced `/uploads/sample-*.pdf`, but `/uploads` intentionally serves 404. Removed those fake refs from both seeders and live demo records; `/admin/documents` now renders 0 dead sample links and no broken PDF URLs.

### Expected validation / harness observations (not app defects)

- `Approve Expense Claim` first API call returns 400 to detect self-approval; the UI then requests an audited override reason. This is intentional policy, not a failure.
- Referral `→ Rewarded` returned 400 for a seeded `RideCompleted` referral lacking a completed qualifying booking; the backend business gate is intentional.
- 33 controls were legitimately disabled by page state (e.g. no previous page, missing required inputs, unverified provider test buttons, status-dependent delete guard).
- 27 action groups were labeled dynamically after reload (audit timestamps, unread counts), so the exact normalized label changed before targeting; they are recorded in the action appendix, not counted as page failures.
- Fields pass: 186/189 groups clean. 2 dynamic labels (`relay-customer` select, promo HTML-template textarea) changed between inventory and action load; 1 hidden `sr-only` file input cannot be clicked directly (the visible upload trigger is covered in UI controls).
- Rapid hard-reload scanning triggered the public FX rate limiter (`GET /fx/currencies` and `/fx/rates` 60/min/IP) after ~30 reloads; this is synthetic navigation volume, not a normal SPA session. The UI falls back and no route crashed, but shared-NAT deployments should consider a higher limit or caching. All 213 such responses are 429 FX throttles; no other non-2xx route API errors occurred.

## 3. All 91 routes / pages

| # | Route | Sidebar label(s) / source | Heading | Controls B/A/I/S/T | Final result |
|---:|---|---|---|---|---|
| 1 | `/admin/dashboard` | Dashboard | Operations overview | 6/15/0/0/0 | OK — CSP warning fixed |
| 2 | `/admin/command-center` | Command Center | Command Center | 491/201/198/0/0 | OK — CSP warning fixed |
| 3 | `/admin/control-center` | Control Center | Control Center | 0/13/0/0/0 | OK — CSP warning fixed |
| 4 | `/admin/owner-dashboard` | Owner Dashboard | Consolidated Owner Dashboard | 0/0/0/0/0 | OK — CSP warning fixed |
| 5 | `/admin/approvals` | Approvals4 | Approvals inbox | 16/0/5/0/0 | OK — CSP warning fixed |
| 6 | `/admin/offline-queue` | Saved on this device | Saved on this device | 3/0/0/0/0 | OK — CSP warning fixed |
| 7 | `/admin/leads` | Leads | Leads | 8/40/1/0/0 | OK — CSP warning fixed |
| 8 | `/admin/leads/assign` | Assign Leads | Assign & Distribute Leads | 38/20/22/0/0 | OK — CSP warning fixed |
| 9 | `/admin/leads/pipeline` | Pipeline | Lead pipeline | 24/48/0/0/0 | OK — overflow fixed, CSP warning fixed |
| 10 | `/admin/customers` | Customers | Customers | 63/40/1/0/0 | OK — CSP warning fixed |
| 11 | `/admin/customers/success` | Customer success | Customer success | 24/0/1/1/0 | OK — CSP warning fixed |
| 12 | `/admin/reviews` | Review moderation | Review moderation | 0/0/0/2/0 | OK — CSP warning fixed |
| 13 | `/admin/followups` | Follow-ups | Follow-ups | 68/48/1/0/0 | OK — CSP warning fixed |
| 14 | `/admin/bookings` | All bookings | Bookings | 5/21/1/0/0 | OK — CSP warning fixed |
| 15 | `/admin/bookings/automation` | Booking automation | Booking Automation | 2/0/7/1/0 | OK — CSP warning fixed |
| 16 | `/admin/contracts` | Digital Rental Contracts | Digital contracts | 32/0/1/0/0 | OK — CSP warning fixed |
| 17 | `/admin/handover` | Handover & Inspection | Handover and inspection | 66/0/1/0/0 | OK — CSP warning fixed |
| 18 | `/admin/ai-optimizer` | AI Route & Shift Dispatcher | 🤖 AI Driver Shift & Route Optimizer | 82/0/2/0/0 | OK — CSP warning fixed, relay parents excluded |
| 19 | `/admin/contract-manager` | Contracts & Inspection | 📋 Vehicle Pre-Trip & Post-Trip Inspection Roster | 54/0/1/0/0 | OK — CSP warning fixed |
| 20 | `/admin/quotes` | Quotes | Quotes | 1/101/0/0/0 | OK — CSP warning fixed |
| 21 | `/admin/packages` | Packages & plans | Packages & plans | 18/0/0/0/0 | OK — CSP warning fixed |
| 22 | `/admin/calendar` | Schedule | Schedule | 8/81/0/0/0 | OK — CSP warning fixed |
| 23 | `/admin/availability` | Availability | Availability | 11/0/1/0/0 | OK — CSP warning fixed |
| 24 | `/admin/allocations` | Allocation Ledger | Allocation Ledger | 2/1/1/1/0 | OK — CSP warning fixed |
| 25 | `/admin/dispatch` | Dispatch | Dispatch | 423/140/1/0/0 | OK — CSP warning fixed |
| 26 | `/admin/relay` | Relay dispatch | Relay Dispatch | 4/25/16/7/0 | OK — CSP warning fixed |
| 27 | `/admin/drivers` | Drivers | Drivers | 35/0/1/8/0 | OK — CSP warning fixed |
| 28 | `/admin/vehicles` | Vehicles | Vehicles | 72/49/1/0/0 | OK — CSP warning fixed |
| 29 | `/admin/asset-classes` | Asset classes | Asset classes | 1/14/0/0/0 | OK — CSP warning fixed |
| 30 | `/admin/categories` | Vehicle categories | Vehicle categories | 25/11/1/0/0 | OK — CSP warning fixed |
| 31 | `/admin/rate-cards` | Rate cards | Rate cards | 48/0/0/0/0 | OK — CSP warning fixed |
| 32 | `/admin/project-sites` | Project sites | Project sites | 2/0/0/0/0 | OK — CSP warning fixed |
| 33 | `/admin/fleet-ops` | Fleet operations | Fleet operations | 10/0/0/0/0 | OK — CSP warning fixed |
| 34 | `/admin/telematics` | Trackers & alerts | Trackers and live operations | 73/0/11/0/0 | OK — CSP warning fixed |
| 35 | `/admin/compliance` | Paperwork & safety | Paperwork and safety | 1077/0/9/0/0 | OK — CSP warning fixed |
| 36 | `/admin/features` | Vehicle features | Vehicle features | 24/0/1/0/0 | OK — CSP warning fixed |
| 37 | `/admin/documents` | Fleet papers | Fleet papers | 66/20/1/0/0 | OK — CSP warning fixed, dead sample links removed |
| 38 | `/admin/subscriptions` | Overview & Roster | Car-as-a-Service (CaaS) & Monthly Leases | 150/0/1/0/0 | OK — CSP warning fixed |
| 39 | `/admin/subscriptions/plans` | Subscription Plans | Car-as-a-Service (CaaS) & Monthly Leases | 6/0/0/0/0 | OK — CSP warning fixed |
| 40 | `/admin/subscriptions/assign` | Assign Subscription | Car-as-a-Service (CaaS) & Monthly Leases | 11/0/2/0/0 | OK — CSP warning fixed |
| 41 | `/admin/subscriptions/verify` | Verify QR & Handover | Car-as-a-Service (CaaS) & Monthly Leases | 5/0/1/0/0 | OK — CSP warning fixed |
| 42 | `/admin/finance` | Finance Hub | 🏦 Antigravity Finance & Revenue Operations Hub | 4/4/0/0/0 | OK — CSP warning fixed |
| 43 | `/admin/vendor-payouts` | Vendor Payouts Ledger | 💸 Vendor Settlement & Bank Payout Ledger | 0/0/0/0/0 | OK — CSP warning fixed |
| 44 | `/admin/finance/revenue` | Revenue Collections | 💳 Real Revenue Collections & Stream Analytics | 1/0/1/1/0 | OK — CSP warning fixed |
| 45 | `/admin/finance/payroll` | Driver & Staff Payroll | Driver payroll ledger | 1/0/1/0/0 | OK — CSP warning fixed |
| 46 | `/admin/finance/expenses` | Operational Expenses | 🏷️ Operational Expense Manager System | 572/0/1/1/0 | OK — CSP warning fixed |
| 47 | `/admin/accounting-export` | Accounting export | Accounting export | 2/0/2/1/0 | OK — CSP warning fixed |
| 48 | `/admin/finance/reminders` | Payment Reminders Engine | 📱 Payment Reminders Engine | 184/0/1/0/0 | OK — CSP warning fixed |
| 49 | `/admin/payments` | Payments Ledger | 💳 Real Payments & Finance Ledger | 14/24/0/0/0 | OK — CSP warning fixed |
| 50 | `/admin/reconciliation` | Payment matching | Payments that do not match | 60/0/1/0/0 | OK — CSP warning fixed |
| 51 | `/admin/gst` | GST & E-Invoice | GST & E-Invoice Reconciliation | 2/0/1/0/0 | OK — CSP warning fixed |
| 52 | `/admin/invoices` | Invoices | Invoices | 2/21/0/0/0 | OK — CSP warning fixed |
| 53 | `/admin/discounts` | Discounts | Discounts & Coupons | 6/0/0/0/0 | OK — CSP warning fixed |
| 54 | `/admin/offers` | Offers | Marketing Offers & Promotional Banners | 45/0/0/0/0 | OK — CSP warning fixed, Pause fixed |
| 55 | `/admin/promotions` | Promotions & Campaigns | Promotions & Marketing Campaigns | 13/0/7/0/0 | OK — CSP warning fixed |
| 56 | `/admin/rewards` | Rewards | Rewards & Loyalty Points Engine | 2/0/5/0/0 | OK — CSP warning fixed |
| 57 | `/admin/referrals` | Referrals | Referrals Program | 10/0/3/0/0 | OK — CSP warning fixed |
| 58 | `/admin/website/blog` | Blog posts | Website · Blog posts | 10/0/1/0/0 | OK — CSP warning fixed |
| 59 | `/admin/website/pricing` | Pricing plans | Website · Pricing plans | 10/0/0/0/0 | OK — CSP warning fixed |
| 60 | `/admin/website/caas` | CaaS plans | Website · CaaS plans | 10/0/0/0/0 | OK — CSP warning fixed |
| 61 | `/admin/website/newsletter` | Newsletter | Website · Newsletter | 1/0/0/0/0 | OK — CSP warning fixed |
| 62 | `/admin/tenant-support` | Support & Help Desk | 🎧 Tenant Support & Help Desk | 94/0/0/0/0 | OK — CSP warning fixed |
| 63 | `/admin/platform-offers` | Platform Offers & Upgrades | Platform offers | 9/0/0/0/0 | OK — CSP warning fixed |
| 64 | `/admin/pilot-uat` | Pilot UAT Sign-off | Pilot UAT & sign-off | 5/0/2/0/0 | OK — CSP warning fixed |
| 65 | `/admin/reports` | Reports | Reports | 0/17/0/0/0 | OK — CSP warning fixed |
| 66 | `/admin/reports/360` | Asset & Operator 360 | Asset & Operator 360 | 3/0/0/0/0 | OK — CSP warning fixed |
| 67 | `/admin/data-export` | Export Database / Export Database Backup | Export Company Database Backup | 8/0/0/0/0 | OK — CSP warning fixed |
| 68 | `/admin/saas-billing` | SaaS Billing & Plan / Subscription and billing | SaaS Plan & Billing Management | 8/0/1/0/0 | OK — CSP warning fixed |
| 69 | `/admin/saas-invoices` | Tax invoices | Subscription invoices | 1/0/0/0/0 | OK — CSP warning fixed |
| 70 | `/admin/account` | Account & billing | Business account | 6/0/6/0/0 | OK — CSP warning fixed |
| 71 | `/admin/entitlements` | Plan and usage | Plan and usage | 3/0/0/0/0 | OK — CSP warning fixed |
| 72 | `/admin/integrations` | Apps and connections | Apps and connections | 2/0/21/0/0 | OK — CSP warning fixed |
| 73 | `/admin/audit-logs` | History of changes | History of changes | 56/0/3/2/0 | OK — CSP warning fixed |
| 74 | `/admin/notification-templates` | Notification templates | Notification Templates | 180/0/2/2/0 | OK — CSP warning fixed |
| 75 | `/admin/messaging` | Messaging and delivery | Messaging and delivery | 16/0/19/3/0 | OK — CSP warning fixed, masked save fixed |
| 76 | `/admin/meta` | Meta lead ads | Meta lead ads | 62/0/7/0/0 | OK — CSP warning fixed |
| 77 | `/admin/notification-ops` | Notification operations | Notification Delivery & Analytics | 14/0/1/3/0 | OK — CSP warning fixed |
| 78 | `/admin/settings` | Company | Company Settings | 17/0/5/0/5 | OK — CSP warning fixed |
| 79 | `/admin/branches` | Branches | Branches Hub Manager | 17/0/0/0/0 | OK — CSP warning fixed |
| 80 | `/admin/feature-flags` | Feature flags | Feature flags & Modular Toggles | 6/0/0/0/0 | OK — CSP warning fixed |
| 81 | `/admin/outbox` | Connected app updates | Connected app updates | 3/0/0/1/0 | OK — CSP warning fixed |
| 82 | `/admin/privacy` | Privacy & data requests | Privacy and data requests | 75/0/4/1/0 | OK — CSP warning fixed |
| 83 | `/admin/team` | Team and access | Team & Staff Accounts | 23/0/0/0/0 | OK — CSP warning fixed |
| 84 | `/admin/roles` | Roles | Roles & Access Control Matrix | 21/10/0/0/0 | OK — CSP warning fixed |
| 85 | `/admin/notifications` | Notifications | Duty Alerts & Notifications | 104/0/1/1/0 | OK — CSP warning fixed |
| 86 | `/admin/profile` | Profile | 🛡️ Staff Profile, Hub & E-Signature Settings | 6/0/6/0/0 | OK — CSP warning fixed |
| 87 | `/admin/bookings/new` | Direct admin page (not in sidebar) | New booking | 5/0/1/1/0 | OK — CSP warning fixed |
| 88 | `/admin/quotes/new` | Direct admin page (not in sidebar) | New quotation | 15/1/10/0/0 | OK — CSP warning fixed |
| 89 | `/admin/driver-console` | Direct admin page (not in sidebar) | Fleet Duty Monitor | 209/346/0/0/0 | OK — CSP warning fixed |
| 90 | `/admin/fleet` | Direct admin page (not in sidebar) | Vehicles | 72/49/1/0/0 | OK — CSP warning fixed |
| 91 | `/admin/payments-ledger` | Direct admin page (not in sidebar) | 💳 Real Payments & Finance Ledger | 14/24/0/0/0 | OK — CSP warning fixed |

## 4. Button/tab action summary by page

Full 790-row action list with outcomes is in **`ADMIN-SIDEBAR-LIVE-AUDIT-ACTIONS-APPENDIX-2026-12-16.md`** and raw JSON **`ADMIN-SIDEBAR-LIVE-AUDIT-ACTIONS-2026-12-16.json`**.

| Route | Action groups | Clicked | Disabled | Dynamic label | Notable results |
|---|---:|---:|---:|---:|---|
| `/admin/dashboard` | 6 | 6 | 0 | 0 | nav:/admin/saas-billing; nav:/admin/bookings/new; nav:/admin/leads; nav:/admin/contracts |
| `/admin/command-center` | 21 | 21 | 0 | 0 | modal opened; nav:/admin/dispatch?bookingId=6b20fabda4d7c59cb064a92b; nav:/admin/handover?bookingId=6aff23a6fd2eb1e7b6abad57; nav:/admin/bookings/6b221f7f8977d1e1dc9f85d5 |
| `/admin/control-center` | 0 | 0 | 0 | 0 |  |
| `/admin/owner-dashboard` | 0 | 0 | 0 | 0 |  |
| `/admin/approvals` | 13 | 13 | 0 | 0 | modal opened; nav:/admin/approvals?page=1; nav:/admin/approvals?status=decided&page=1; nav:/admin/approvals?status=all&page=1 |
| `/admin/offline-queue` | 3 | 2 | 1 | 0 | modal opened |
| `/admin/leads` | 8 | 7 | 1 | 0 | modal opened |
| `/admin/leads/assign` | 20 | 18 | 2 | 0 | modal opened |
| `/admin/leads/pipeline` | 1 | 1 | 0 | 0 |  |
| `/admin/customers` | 6 | 5 | 1 | 0 | modal opened; nav:/admin/customers/6aff266fc5c109909a394e1c |
| `/admin/customers/success` | 5 | 4 | 1 | 0 | modal opened |
| `/admin/reviews` | 0 | 0 | 0 | 0 |  |
| `/admin/followups` | 8 | 8 | 0 | 0 | dialog:confirm; nav:/admin/leads/6aff23a6fd2eb1e7b6abacea |
| `/admin/bookings` | 5 | 3 | 2 | 0 | nav:/admin/bookings/new |
| `/admin/bookings/automation` | 2 | 2 | 0 | 0 |  |
| `/admin/contracts` | 10 | 9 | 1 | 0 | modal opened; nav:/admin/contracts?page=1; nav:/admin/contracts?status=signed&page=1; nav:/admin/contracts?status=pending&page=1 |
| `/admin/handover` | 8 | 8 | 0 | 0 | modal opened; nav:/admin/handover/6b22600764be721ad38eed23; nav:/admin/handover/6b225c5764be721ad38edfbb; nav:/admin/handover/6b22057c3f6e386932af29c4 |
| `/admin/ai-optimizer` | 10 | 9 | 0 | 1 | FIXED — relay parents excluded from proposals; regression spec passes |
| `/admin/contract-manager` | 5 | 5 | 0 | 0 |  |
| `/admin/quotes` | 1 | 1 | 0 | 0 | nav:/admin/quotes/new |
| `/admin/packages` | 4 | 4 | 0 | 0 | modal opened |
| `/admin/calendar` | 8 | 8 | 0 | 0 |  |
| `/admin/availability` | 11 | 10 | 0 | 1 | modal opened |
| `/admin/allocations` | 2 | 2 | 0 | 0 |  |
| `/admin/dispatch` | 6 | 6 | 0 | 0 | modal opened |
| `/admin/relay` | 4 | 3 | 1 | 0 |  |
| `/admin/drivers` | 35 | 35 | 0 | 0 | modal opened; dialog:confirm |
| `/admin/vehicles` | 15 | 14 | 1 | 0 | modal opened; nav:/admin/vehicles/6aff401947592b04977cadf8 |
| `/admin/asset-classes` | 1 | 1 | 0 | 0 | modal opened |
| `/admin/categories` | 5 | 5 | 0 | 0 | modal opened |
| `/admin/rate-cards` | 4 | 4 | 0 | 0 | modal opened; dialog:confirm |
| `/admin/project-sites` | 2 | 2 | 0 | 0 | modal opened |
| `/admin/fleet-ops` | 10 | 10 | 0 | 0 | modal opened |
| `/admin/telematics` | 10 | 9 | 0 | 1 | modal opened |
| `/admin/compliance` | 16 | 16 | 0 | 0 | modal opened; dialog:prompt |
| `/admin/features` | 24 | 24 | 0 | 0 | modal opened |
| `/admin/documents` | 9 | 8 | 1 | 0 | modal opened |
| `/admin/subscriptions` | 18 | 18 | 0 | 0 | nav:/admin/subscriptions/plans; nav:/admin/subscriptions/assign; nav:/admin/subscriptions/verify |
| `/admin/subscriptions/plans` | 5 | 5 | 0 | 0 | nav:/admin/subscriptions; nav:/admin/subscriptions/assign; nav:/admin/subscriptions/verify |
| `/admin/subscriptions/assign` | 11 | 11 | 0 | 0 | nav:/admin/subscriptions; nav:/admin/subscriptions/plans; nav:/admin/subscriptions/verify; modal opened |
| `/admin/subscriptions/verify` | 5 | 5 | 0 | 0 | nav:/admin/subscriptions; nav:/admin/subscriptions/plans; nav:/admin/subscriptions/assign |
| `/admin/finance` | 4 | 4 | 0 | 0 | nav:/admin/finance/revenue; nav:/admin/finance/payroll; nav:/admin/finance/expenses; nav:/admin/finance/reminders |
| `/admin/vendor-payouts` | 0 | 0 | 0 | 0 |  |
| `/admin/finance/revenue` | 1 | 1 | 0 | 0 |  |
| `/admin/finance/payroll` | 1 | 1 | 0 | 0 |  |
| `/admin/finance/expenses` | 5 | 5 | 0 | 0 | dialog:confirm; EXPECTED validation — self-approval requires override reason (API 400); dialog:prompt |
| `/admin/accounting-export` | 2 | 1 | 1 | 0 |  |
| `/admin/finance/reminders` | 6 | 6 | 0 | 0 |  |
| `/admin/payments` | 5 | 4 | 1 | 0 | modal opened |
| `/admin/reconciliation` | 2 | 2 | 0 | 0 |  |
| `/admin/gst` | 2 | 2 | 0 | 0 | download:gstr1-summary-2026-12.json |
| `/admin/invoices` | 2 | 1 | 1 | 0 |  |
| `/admin/discounts` | 2 | 2 | 0 | 0 | modal opened |
| `/admin/offers` | 3 | 3 | 0 | 0 | modal opened; FIXED — sends inactive; Pause/Activate regression passes |
| `/admin/promotions` | 13 | 13 | 0 | 0 |  |
| `/admin/rewards` | 2 | 2 | 0 | 0 |  |
| `/admin/referrals` | 6 | 6 | 0 | 0 | EXPECTED business gate — reward needs completed qualifying booking (API 400) |
| `/admin/website/blog` | 6 | 6 | 0 | 0 | dialog:confirm |
| `/admin/website/pricing` | 4 | 4 | 0 | 0 | dialog:confirm |
| `/admin/website/caas` | 4 | 4 | 0 | 0 | dialog:confirm |
| `/admin/website/newsletter` | 1 | 0 | 1 | 0 |  |
| `/admin/tenant-support` | 7 | 6 | 1 | 0 | dialog:confirm |
| `/admin/platform-offers` | 3 | 3 | 0 | 0 | nav:/admin/saas-billing |
| `/admin/pilot-uat` | 5 | 5 | 0 | 0 |  |
| `/admin/reports` | 0 | 0 | 0 | 0 |  |
| `/admin/reports/360` | 3 | 3 | 0 | 0 |  |
| `/admin/data-export` | 8 | 8 | 0 | 0 |  |
| `/admin/saas-billing` | 6 | 5 | 1 | 0 |  |
| `/admin/saas-invoices` | 1 | 1 | 0 | 0 |  |
| `/admin/account` | 6 | 6 | 0 | 0 |  |
| `/admin/entitlements` | 3 | 3 | 0 | 0 | nav:/admin/saas-billing |
| `/admin/integrations` | 2 | 2 | 0 | 0 |  |
| `/admin/audit-logs` | 33 | 10 | 1 | 22 | modal opened; download:audit-log.csv; nav:/admin/audit-logs?entry=6b22600764be721ad38eed28; nav:/admin/audit-logs?entry=6b22600664be721ad38eed21 |
| `/admin/notification-templates` | 181 | 181 | 0 | 0 |  |
| `/admin/messaging` | 9 | 6 | 3 | 0 | FIXED — masked fields preserved; save regression returns 201; dialog:confirm |
| `/admin/meta` | 6 | 3 | 3 | 0 | dialog:confirm |
| `/admin/notification-ops` | 7 | 6 | 1 | 0 | dialog:confirm |
| `/admin/settings` | 17 | 17 | 0 | 0 |  |
| `/admin/branches` | 6 | 6 | 0 | 0 | nav:/admin/saas-billing; modal opened; dialog:confirm |
| `/admin/feature-flags` | 6 | 6 | 0 | 0 |  |
| `/admin/outbox` | 3 | 3 | 0 | 0 |  |
| `/admin/privacy` | 5 | 3 | 2 | 0 | dialog:prompt |
| `/admin/team` | 4 | 3 | 1 | 0 | modal opened |
| `/admin/roles` | 3 | 3 | 0 | 0 | modal opened; nav:/admin/roles/6aff23a6fd2eb1e7b6abaca5 |
| `/admin/notifications` | 6 | 4 | 0 | 2 |  |
| `/admin/profile` | 6 | 6 | 0 | 0 |  |
| `/admin/bookings/new` | 5 | 3 | 2 | 0 |  |
| `/admin/quotes/new` | 12 | 12 | 0 | 0 | nav:/admin/quotes; modal opened |
| `/admin/driver-console` | 9 | 9 | 0 | 0 | modal opened |
| `/admin/fleet` | 15 | 14 | 1 | 0 |  |
| `/admin/payments-ledger` | 5 | 4 | 1 | 0 |  |

## 5. Fields, links and global controls

### Field/filter pass

- Tested **189 unique field/filter groups** across 56 routes: {"tested":186,"not_found_after_load":2,"error":1}.
- Exercised text/search inputs, date/datetime/month/number/email/password inputs, checkboxes/radios, selects, textareas; fresh route load per group.

### Links pass

- **562 unique internal links** navigated one by one; **562 rendered successfully** (562 total).
- **177 unique external/protocol links** checked: schemes are {"tel":18,"https":158,"mailto":1}.
- All internal link destinations and external link URLs are listed in **`ADMIN-SIDEBAR-LIVE-AUDIT-LINKS-APPENDIX-2026-12-16.md`** and raw JSON **`ADMIN-SIDEBAR-LIVE-AUDIT-LINKS-2026-12-16.json`**.
- The only dead seeded local document links (`/uploads/sample-*.pdf`) were removed from the UI/data; `/admin/documents` now renders 0 of them.

### Global / sidebar / header actions (11/11 passed)

- PASS — **sidebar accordion opens each top-level group**
- PASS — **sidebar collapse and expand persists state**
- PASS — **header global search accepts and clears input**
- PASS — **header branch selector changes to HSR and back to all**
- PASS — **header language switch to Hindi and back to English**
- PASS — **header display currency switch to USD and back to INR**
- PASS — **header notifications popover opens and Escape closes**
- PASS — **logout exits to login and re-login restores admin**
- PASS — **mobile sidebar drawer opens, navigates and closes**
- PASS — **no dead seeded sample document links remain in Documents UI**
- PASS — **CSP frame-ancestors console warning is gone**

## 6. Verification after fixes

- Backend build (`nest build`) green; restart API PID healthy.
- Backend unit: **95 suites / 450 tests passed** (`ADMIN-SIDEBAR-AUDIT-BACKEND-UNIT-LOG-2026-12-16.txt`).
- Frontend build green; Vitest **15 files / 53 tests passed**.
- New `e2e/admin-sidebar-regressions.spec.ts`: **4/4 passed** (`ADMIN-SIDEBAR-AUDIT-FIX-REGRESSION-LOG-2026-12-16.txt`).
- Global/sidebar/header/mobile-drawer audit: **11/11 passed** (`ADMIN-SIDEBAR-LIVE-AUDIT-GLOBAL-LOG-2026-12-16.txt`).
- Route rescan: **91/91 pages rendered**, 0 overflow, 0 broken images, 0 CSP warnings, 0 fatal text; only FX 429 under synthetic rapid reloads (`ADMIN-SIDEBAR-LIVE-AUDIT-SCAN-FINAL-LOG-2026-12-16.txt`).
- Mobile/PWA project: **16/16 passed** including `/admin/leads/pipeline` (`ADMIN-SIDEBAR-LIVE-AUDIT-MOBILE-LOG-2026-12-16.txt`).
- Final full desktop regression: **100 specs / 235 tests — 235 passed, 0 failed, 0 flaky, 20.9 min** (`ADMIN-SIDEBAR-AUDIT-FULL-REGRESSION-SUMMARY-2026-12-16.md`).
- Cleanup: applied after final run; dry-run **all categories 0**. Demo counts 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 0 legacy flags / 0 API keys / 0 dead sample refs. Audit chain verifier **exit 0** (demo valid, platform_global valid).
