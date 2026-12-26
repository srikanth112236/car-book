# Manual QA Guide — Admin PWA, Customer App & Captain App (Dev + Live)

Date: 23 Dec 2026
Local running URLs (verified):
- Admin PWA: http://localhost:5173
- Backend API: http://localhost:4100/api/v1 (health: http://localhost:4100/api/v1/health)
- Captain app (Expo web): http://localhost:8082
- Customer app (Expo web): http://localhost:8083
- LAN IP for mobile `.env`: `http://192.168.1.5:4100/api/v1` (verified reachable)

## 1. Test accounts (local seed data, verified)

| App | Login | Credentials | Notes |
| --- | --- | --- | --- |
| Admin PWA | Tenant Admin | `demo@gmail.com` / `VedaOwner#2026!` | `comp_demo_seed01`, role `TENANT_ADMIN`, wildcard permissions; `/api/v1/auth/login` returns 200. |
| Admin PWA | Platform SuperAdmin | `admin@gmail.com` / `Admin@123` | `platform_global`, role `SUPERADMIN`; `/api/v1/auth/login` returns 200. |
| Customer app | Phone OTP (dev) | `9876500888` (Ride Tester) or `9876500123` (Journey Customer) or `9876500555` (Live Showcase Customer) or `9876500099` (Test Rider) | Active `CUSTOMER` users with clean 10-digit phone; `/portal/auth/otp/request` returns `devOtp` in development and the app shows a tappable "DEV OTP" chip. |
| Customer app | Email/password or Create Account | Use `Create Account` in app to register a fresh customer; or existing customer email/password if known | Password login uses `/auth/login`; OTP is the easiest dev path. |
| Captain app | Password login | `tesr@gmail.com` / `Admin@123` | Active approved rider "One" (`CAB_MINI`); `/rider/auth/login` verified 200. |
| Captain app | Phone OTP (dev) | `9888810001` (Suresh Sharma) or `9888810002` … `9888810012`; also `9876543288` (Captain Test) | Use dev OTP `123456` (`DELIVERY_DEV_OTP_CODE=123456`); request OTP via `/rider/auth/otp/request?companyId=comp_demo_seed01`. |

Notes:
- Customer phone OTP only works for users whose stored phone is a clean 10-digit / `+91XXXXXXXXXX` value. The seeded clean test numbers above work; legacy seeded users stored as `+91 98100000` (with spaces) are rejected by the phone lookup, so use the clean list or `Create Account`.
- Captain OTP returns no `devOtp` field; the dev provider uses the deterministic code `123456`. In production this code is ignored and real SMS/WhatsApp is used.
- Staff role accounts (sales/fleet/accountant/dispatcher) exist in the DB but their seed passwords were not matched to the documented defaults; use the tenant admin (wildcard) for full UI coverage.

## 2. Dev vs Live behaviour

| Area | Dev / local (current running) | Live / production |
| --- | --- | --- |
| Backend env | `NODE_ENV=development`, `.env` enables all rides/rewards/engagement flags, dev providers | `NODE_ENV=production`; `.env.example` defaults `ENGAGEMENT_PUSHES_ENABLED=false`, `ENGAGEMENT_SMS_FALLBACK_ENABLED=false`; enable deliberately |
| Customer OTP | `devOtp` returned and shown as tap-to-fill chip | `devOtp` omitted; real SMS provider sends OTP |
| Captain OTP | Deterministic `123456` (`DELIVERY_DEV_OTP_CODE`); shown as dev hint | Real SMS/WhatsApp OTP; dev code ignored |
| Password reset | Dev auto-fill token via `/auth/forgot-password` + dev endpoint | Email link only; no dev token endpoint |
| Payments/SMS/Push | Dev adapters (`DELIVERY_PAYMENT_PROVIDER=dev`, `DELIVERY_OTP_PROVIDER=dev`, `DELIVERY_PUSH_PROVIDER=dev`, dev SMS fallback transport) | Live providers/credentials required; fail-closed if missing |
| Engagement sends | Scheduler/router active locally; admin metrics populated by test actions | Off until flags enabled; follow `docs/rides/ENGAGEMENT-ROLLOUT-AND-QA.md` |
| Admin PWA API | `.env`: `VITE_API_URL=http://localhost:4100/api/v1`, `VITE_SOCKET_URL=http://localhost:4100` | Set `VITE_API_URL`/`VITE_SOCKET_URL` to production HTTPS endpoints and rebuild (`npm run build`) |
| Mobile API | `.env`: `EXPO_PUBLIC_API_URL=http://192.168.1.5:4100/api/v1`, `EXPO_PUBLIC_COMPANY_ID=comp_demo_seed01` | Set production API URL + company ID and rebuild/export store binaries |
| Live build check | `npm run build` (backend/frontend), Expo export/bundle | Staging/device E2E, real providers, store builds, pilot ramp gates |

To test a production-like local build:
```powershell
# backend
cd car-rental-backend; npm run build; npm run start:prod
# admin PWA
cd ../car-rental-frontend; npm run build; npm run preview -- --port 5174
```
Use production env values/flags deliberately; dev OTP shortcuts disappear when `NODE_ENV=production`.

## 3. Admin PWA — screen-by-screen actions

Login at http://localhost:5173/login. After login you land in `/admin/dashboard`; sidebar is generated from `src/app/nav.ts` and permission-gated.

### 3.1 Engagement pushes — `/admin/rides/engagement` (Phase 7)
1. Open Bookings → **Engagement pushes**. Expect 11 templates, policy banner (max 2/user/IST day, quiet hours 22:00–07:00 IST, hard SMS/WhatsApp block), summary cards, template table, **By template** table, **Daily channel series**.
2. On `captain.slab_nudge`: toggle **Enabled**, change **Channel policy** (`in_app_cm` → `fcm_only`), click **Save**. Expect notice "Saved captain.slab_nudge.", only changed keys sent in PATCH, metrics refresh.
3. Confirm SMS fallback cell shows **hard-blocked** disclosure; engagement templates never send SMS even if recorded on.
4. Platform SuperAdmin: enter a tenant `companyId` in **Tenant scope**, click **Apply scope**; expect metrics request with `?companyId=...`.
5. Refresh button reloads templates + metrics; API error shows `CODE: message` alert.

### 3.2 Rides admin / ops screens
| Screen | Route | Actions to test |
| --- | --- | --- |
| Rides live ops | `/admin/rides/ops` | Live counts, SLA badges/breaches, stale GPS flags, map preview (pickup/drop only), ride detail (timeline, offers, assignments, financial, ledger), manual reassign with reason + `Idempotency-Key`, ops cancel with reason + note, rider compliance panel (load rider, set dues caps, ledger adjustment). |
| Rides settlements | `/admin/rides/settlements` | Daily report, variance rows, exception queues, transfer exceptions, provider-report import, bank-credit import, manual payout batch, CSV download. |
| Rides launch gates | `/admin/rides/launch` | Launch readiness blockers, zone/payment/settlement gates, manual payout batches. |
| Rides zones | `/admin/rides/zones` | List/create/edit zone: name, city, tier, pincodes, vehicle classes, payment modes, max road km, launch config JSON, active toggle. |
| Rides rate cards | `/admin/rides/rate-cards` | List/create next version, rupee→paise inputs, lifecycle active/inactive toggle with `Idempotency-Key`. |
| Rides pass config | `/admin/rides/pass` | Read-only env-managed plan values, defaults vs effective, env key mapping, bounds, flags. |
| Rides support queue | `/admin/rides/support` | Filters (status/category/priority/assignee/SLA), metrics cards/by-category/by-tenant, ticket detail, update status/priority/assignee, reply with waiting-on-customer pause, escalate, attachments. |
| Rider directory / plans / payouts | `/admin/riders`, `/admin/rider-plans`, `/admin/rider-payouts` | Search/filter riders, view plans, payout actions. |
| Reward programs / grants | `/admin/reward-programs`, `/admin/reward-programs/grants` | Program list, budget/grants, ledger entries. |

### 3.3 Core admin modules (smoke each nav group)
- **Dashboard / Command Center / Control Center / Owner Dashboard / Approvals / Offline queue** (`/admin/dashboard`, `/admin/command-center`, `/admin/control-center`, `/admin/owner-dashboard`, `/admin/approvals`, `/admin/offline-queue`): KPI cards load, quick actions navigate, approval actions require reason, offline queue syncs.
- **CRM** (`/admin/leads`, `/admin/leads/assign`, `/admin/leads/pipeline`, `/admin/customers`, `/admin/customers/success`, `/admin/reviews`, `/admin/followups`): create/assign lead, move pipeline stage, open customer 360, moderate review.
- **Bookings** (`/admin/bookings`, `/admin/bookings/new`, `/admin/bookings/automation`, `/admin/staff-routes`, `/admin/handover`, `/admin/contracts`, `/admin/quotes`, `/admin/packages`, `/admin/calendar`, `/admin/availability`, `/admin/dispatch`, `/admin/relay`, `/admin/delivery/ops`): create booking, assign vehicle/driver, handover inspection, contract sign, quote convert, delivery live ops.
- **Fleet** (`/admin/drivers`, `/admin/vehicles`, `/admin/asset-classes`, `/admin/categories`, `/admin/rate-cards`, `/admin/project-sites`, `/admin/fleet-ops`, `/admin/marketplace`, `/admin/telematics`, `/admin/compliance`, `/admin/documents`): add vehicle/driver, upload docs, compliance status, marketplace listing moderation.
- **Subscriptions / Finance** (`/admin/subscriptions`, `/admin/finance`, `/admin/finance/revenue`, `/admin/finance/payroll`, `/admin/finance/expenses`, `/admin/accounting-export`, `/admin/payments`, `/admin/reconciliation`, `/admin/gst`, `/admin/invoices`, `/admin/corporate-billing`, `/admin/discounts`, `/admin/offers`): roster, plan assign, payment match, invoice/GST, discount/offer CRUD.
- **Marketing** (`/admin/promotions`, `/admin/rewards`, `/admin/referrals`): campaign create/send test, reward config, referral events.
- **Support / Settings** (`/admin/tenant-support`, `/admin/pilot-uat`, `/admin/reports`, `/admin/reports/360`, `/admin/audit-logs`, `/admin/notification-templates`, `/admin/messaging`, `/admin/notification-ops`, `/admin/settings`, `/admin/branches`, `/admin/feature-flags`, `/admin/outbox`, `/admin/privacy`, `/admin/team`, `/admin/roles`, `/admin/notifications`, `/admin/profile`): ticket reply, audit log search, template preview/test/publish, notification ops metrics, branch/role/permission edits, profile/password.
- **SuperAdmin** (`admin@gmail.com`): `/superadmin/dashboard`, `/superadmin/tenants`, `/superadmin/plans`, `/superadmin/subscriptions-roster`, `/superadmin/payouts-settlements`, `/superadmin/broadcast-offers`, `/superadmin/notification-templates`, `/superadmin/notification-ops`, `/superadmin/messaging`, `/superadmin/fx`, `/superadmin/catalogue`, `/superadmin/cost-governance`, `/superadmin/enterprise-contracts`, `/superadmin/support-tickets`, `/superadmin/knowledge-base`, `/superadmin/team`, `/superadmin/commissions`, `/superadmin/reward-programs`, `/superadmin/marketplace/*`, `/superadmin/dlt-templates`, `/superadmin/branding`, `/superadmin/audit-logs`, `/superadmin/system-health`, `/superadmin/governance`, `/superadmin/tenant/:id/360`. Check tenant creation, plan/feature matrix, broadcast preview/send, platform health.

## 4. Customer app — screen-by-screen actions (http://localhost:8083)

### 4.1 Auth & onboarding
| Screen | Route | Actions |
| --- | --- | --- |
| Welcome | `/(auth)/welcome` | Swipe/Continue 3 slides, Skip to sign in. |
| Sign in | `/login` | Email/password login; **Continue with Phone OTP**; Create Account; Forgot password; resend verification in dev. |
| Phone OTP | `/(auth)/phone` | Enter clean test phone (`9876500888`); wait for "Account found"; Send OTP. |
| Verify OTP | `/(auth)/otp` | Tap DEV OTP chip to auto-fill; Verify & Sign in; Resend; Change number. |
| Create account | `/(auth)/register` | Name, phone, email, password strength, terms; register → auto-verified in dev → home. |
| Profile setup | `/(auth)/profile-setup` | Name + optional emergency contact → permissions. |
| Permissions | `/(auth)/permissions` | Grant/skip location + notifications → bookings. |
| Forgot password | `/(auth)/forgot-password` | Request reset; dev auto-fills token; set new password. |

### 4.2 Main tabs & engagement
| Screen | Route | Actions |
| --- | --- | --- |
| Home | `/(tabs)/home` | Pickup/drop selection, saved places, vehicle category → confirm; Rebook last ride; Return trip; In-15-mins schedule; 5-dot discount stamp card; Pass card; Rewards; Inbox bell with unread badge; active ride banner. |
| Services | `/(tabs)/services` | Category tabs; service cards (Send Parcel, Schedule, Multi-Stop, Hourly Rentals, Pass, Pin on Map, Comfort Sedan, Rapid Fleet, City Van) navigate correctly. |
| Parcel | `/(tabs)/parcel` | Enter/track parcel ID, Scan, Send parcel, My bookings link. |
| My Rides | `/(tabs)/bookings` | Pull-to-refresh history; open active/payment/receipt; Rebook button per completed ride. |
| Profile | `/(tabs)/profile` | Stats strip; Savings & Discounts, My Rides, Rebook a Ride, Pass, Scheduled & Multi-Stop; Inbox, Saved Places, Notifications, Help & Support, Safety & Support; Sign out. |
| Rebook | `/book` | Same route / Return trip toggle; Continue to fare; Schedule pickup in 15 mins; View scheduled ride; Open multi-stop & schedule. |
| Inbox | `/inbox` | Unread count; load older; Mark all read; tap item marks read + records `opened` feedback + routes; inline actions (Book / In 15 mins / Skip Today / Later) post feedback; realtime invalidation. |
| Rewards | `/rewards` | Savings/discount progress, 5-dot stamps, tier, pass status, referrals copy/share/apply code, open Pass; pull-to-refresh. |
| Pass | `/pass` | Start trial; subscribe; cancel; UPI autopay start/cancel; savings summary; go to Rewards. |
| Support | `/support` | Create ticket (category/priority/photo), view tickets/SLA/timeline, reply + attachment, quick help links. |
| Notifications | `/settings/notifications` | OS permission status, savings switch, categories, topic switches (Commute reminders / Offers & savings / Milestone alerts), quiet hours save, test alert, open OS settings. |
| Safety | `/settings/safety` | Emergency 112, call support, open support, add/remove trusted contacts. |
| Saved places | `/places/saved` | Add/edit/delete Home/Work/favourite places. |
| Invite | `/invite` | Referral invite/share. |

### 4.3 Ride, parcel & payment flows
| Screen | Route | Actions |
| --- | --- | --- |
| Ride confirm | `/ride/confirm` | Compare categories/fare breakdown, select vehicle, apply discount/pass line, confirm booking → searching/active; split fare entry; rebook prefill. |
| Searching | `/ride/searching` | Wave search status, cancel, retry. |
| Active ride | `/ride/active` | Live status, captain/vehicle snapshot, pickup/drop OTP, call/chat, SOS, share live trip, cancel with reason, payment/receipt transitions. |
| Payment | `/ride/payment/[rideId]` | Select Cash / UPI QR / Platform, pay, retry, go to receipt, split fare. |
| Receipt | `/ride/receipt/[rideId]` | Fare breakdown, savings line, GST receipt, rebook shortcut, rate captain. |
| SOS | `/ride/sos/[rideId]` | Trigger SOS alert, call emergency, share live location. |
| Chat | `/ride/chat/[rideId]` | Send/receive messages during active ride. |
| Scheduled | `/ride/scheduled` | Pick date/time presets (Now, +30m, +1h, +3h, Tomorrow 9 AM), multi-stop, repeat days, create schedule. |
| Rentals | `/ride/rentals` | Select vehicle/package/handover mode (Owner Delivers / Customer Pickup), request rental. |
| Rental request | `/ride/rental-request` | Submit rental request details. |
| Combined | `/ride/combined` | Combined ride + parcel flow. |
| Split fare | `/ride/split/[rideId]` | Add co-riders, send invites, track accept/decline; split pay `/split/pay`. |
| Location picker | `/ride/location-picker` | Search/select pickup/drop, recent/saved places. |
| Pin picker | `/ride/pin-picker` | Drop pin on map, confirm exact gate/society. |
| Parcel send | `/parcel/send` | Sender/receiver details, package size, quote, confirm. |
| Parcel scan | `/parcel/scan` | QR/barcode scan lookup. |
| Parcel track | `/parcel/track` | Enter/track parcel, status timeline. |
| Parcel detail/confirmed | `/parcel/[id]`, `/parcel/confirmed` | Track/confirm parcel booking, OTP handover. |

## 5. Captain app — screen-by-screen actions (http://localhost:8082)

### 5.1 Auth & onboarding
| Screen | Route | Actions |
| --- | --- | --- |
| Welcome | `/(auth)/welcome` | 3 onboarding slides → Continue/Get started. |
| Sign in | `/(auth)/login` | Email/phone + password (`tesr@gmail.com` / `Admin@123`); Register & KYC; Phone OTP link; Forgot password. |
| Phone OTP | `/(auth)/phone` | Sign In / Register tab, phone `9888810001`, SMS/WhatsApp channel, company workspace; Send OTP. |
| Verify OTP | `/(auth)/otp` | Enter dev OTP `123456`; Verify & Sign In; Resend. |
| Register | `/(auth)/register` | Full name, phone, email, city, password, terms → profile setup. |
| Profile setup | `/(auth)/profile-setup` | Complete profile → home. |
| Forgot password | `/(auth)/forgot-password` | Request reset; dev auto-fill token; set new password. |

### 5.2 Main tabs & earnings/rewards
| Screen | Route | Actions |
| --- | --- | --- |
| Home | `/(tabs)/home` | Work mode Rides / Parcel / Both; online / break / offline toggle (requests location); active ride banner; delivery offer accept; quick tiles: Ride Offers, Demand Map, Scheduled, Shift Plan, Job History, My Vehicles, KYC & Docs, Rewards, Partner Plan, Inbox (unread badge), Support & SOS; free-day/milestone cards; profile checklist; health shortcut. |
| Earnings | `/(tabs)/earnings` | Today/Week/Month/Statement tabs; commission slab card/progress; rolling online-share card; free-day/milestone/referral links; share statement CSV; withdraw now; payout schedule (manual/daily/weekly + weekday); payout account onboarding; ledger entries. |
| Profile | `/(tabs)/profile` | Language switcher; KYC & Verification, Documents Vault, Vehicles & Switcher, Device & Alert Health, Privacy & Data Controls, Earnings Advance, Rewards & Free Days, Free-day Wallet, Partner Plans, Captain Inbox, Notifications & Voice, Safety & Support, Scheduled Rides, Demand Heatmap, Training Hub; sign out. |
| Inbox | `/inbox` | Unified + legacy list, unread count, Read all, tap row → route + feedback, inline action chips (Go Online / View Progress), load older, pull-to-refresh. |
| Milestones | `/milestones` | Daily/Weekly/Monthly/Long-term/Wallet tabs; progress cards; activate free day; view monthly targets; payout verification badge → KYC. |
| Rewards | `/rewards` | Commission slab progress, milestone/incentive summary, free-day link, statement. |
| Free-day wallet | `/rewards/free-day` | View credits/expiry/used days/savings; Activate today → 0% commission sheet; history. |
| Referrals | `/referrals` | Copy/share referral code, apply code, view events/status/progress. |
| Advances | `/advances` | Eligibility, prepare advance offer, choose repayment rail (payout deduction / UPI mandate), active advance schedule. |
| Partner plan | `/plan` | View plans, activate plan, cancel auto-renewal. |

### 5.3 Operations & settings screens
| Screen | Route | Actions |
| --- | --- | --- |
| Ride offers | `/offer` | Incoming offer countdown, accept/decline, earnings preview, voice alert, navigate to active ride. |
| Active ride | `/active-ride` | Navigate/arrive pickup, OTP verify, start trip, waiting timer, arrive drop, end ride, payment collection (cash / company QR / online), voice chime, support link, chat. |
| Delivery job | `/delivery-job` | Parcel pickup/drop steps, OTP handover, proof, payment/cash confirmation. |
| Scheduled | `/scheduled` | Upcoming scheduled rides list; refresh. |
| Job history | `/job-history` | Trips + deliveries history; open detail. |
| Demand heatmap | `/heatmap` | Coarse H3 demand zones; refresh. |
| Shift planner | `/shift-planner` | Best online windows, plan reminders. |
| Vehicles | `/vehicles` | Add/switch active vehicle class (SCOOTY…CAB_SUV, parcel TWO_WHEELER/MINI_TRUCK), registration details. |
| KYC | `/kyc` | Submit DL/RC/Aadhaar/PAN/selfie/insurance/PUC/permit + bank/UPI payout details; status/blockers. |
| Documents | `/documents` | Upload/view Aadhaar, PAN, DL, selfie, RC, insurance, PUC, permit. |
| Health | `/health` | GPS/battery/notification permission checks. |
| Support & SOS | `/support` | SOS alert, call support, raise ticket (category/priority/photo), tickets/SLA/timeline, reply + attachment, quick links. |
| Chat | `/chat/[rideId]` | Message customer during active ride. |
| Notifications | `/settings/notifications` | Categories switches, engagement topics (Commute reminders / Offers & savings / Milestone alerts), quiet hours save, voice alerts toggle + test voice. |
| Privacy | `/settings/privacy` | Consent purposes withdraw, request data deletion. |
| Training | `/training` | Read safety/payments/slabs/parcel SOP cards. |
| Invite | `/invite` | Referral invite share. |

## 6. End-to-end engagement test flows

1. **Daily push → inbox → read → feedback**
   - Backend `.env` has `ENGAGEMENT_PUSHES_ENABLED=true` locally.
   - Trigger a template for a test subject (scheduler tick, event hook, or API/service test) or seed an `in_app_notifications` row; open customer/captain Inbox; confirm unread badge updates via `inbox.updated`, row opens correct deep link, Mark all read clears unread, tapping records `opened` feedback.
   - Verify in admin `/admin/rides/engagement` metrics: `inAppCount` increases, `byTemplate` opened count/rate increases, `daily` series updates.
2. **Interactive actions**
   - Customer push/inbox actions: Book → `/book`/confirm, In 15 mins → quick schedule, Skip Today → `skipped`, Later → `snoozed_15m` (no navigation). Two consecutive IST-day `skipped` taps auto-mute template 7 days.
   - Captain actions: Go Online → `/(tabs)/home?goOnline=1` auto-triggers online shift; View Progress → `/milestones`.
3. **Topic preferences**
   - Customer/Captain Settings → Notifications: toggle Commute reminders / Offers & savings / Milestone alerts off; confirm `PATCH /notifications/preferences` persists and foreground gating suppresses matching push events; toggle back on.
   - Set quiet hours 22:00–07:00 and confirm non-critical foreground alerts suppressed; critical ride alerts still show.
4. **1-Tap Rebook / Return / Schedule**
   - Customer account needs a completed ride for last-route data. Use an account with completed rides or complete a dev ride first (then home shows Rebook/Return cards).
   - `/book`: switch Same route ↔ Return trip; Continue to fare prefills confirm; Schedule pickup in 15 mins creates scheduled ride and returns scheduled card.
   - Bookings list Rebook button opens confirm with prefilled route; Profile Rebook opens `/book`.
5. **Rewards v3 checks**
   - Captain Earnings: slab 1-10 15%, 11-15 12%, 16+ 10% (server-driven); qualifying floor ₹60; milestone thresholds 100/400/1300/2500/5000; free-day activation; referral vehicle tiers BIKE ₹100 / AUTO ₹150 / CAB ₹200 (all 10 classes; unknown ₹200).
   - Customer Rewards: discount monthly cap ₹199 no-pass / ₹399 Pass; 5-dot stamps eligible 1st/3rd/5th; min trip fare ₹60.
6. **SMS fallback guardrails**
   - Engagement/promo/discount/milestone templates are hard-blocked from SMS/WhatsApp; only critical OTP/safety/active-ride/scheduled ≤15m can fall back when `ENGAGEMENT_SMS_FALLBACK_ENABLED=true` and FCM fails/no token, subject to daily cap 2 and monthly budget 50000 paise; verify `sms_fallback_logs` stores phoneHash only, no raw phone/OTP.

## 7. Quick API / DB verification commands

```powershell
# Health + auth gates
Invoke-WebRequest http://localhost:4100/api/v1/health -UseBasicParsing
# Tenant admin login
$body = @{ email='demo@gmail.com'; password='VedaOwner#2026!' } | ConvertTo-Json
Invoke-RestMethod http://localhost:4100/api/v1/auth/login -Method POST -ContentType 'application/json' -Body $body
# Customer dev OTP request (returns devOtp)
$body = @{ phone='9876500888'; companyId='comp_demo_seed01' } | ConvertTo-Json
Invoke-RestMethod http://localhost:4100/api/v1/portal/auth/otp/request -Method POST -ContentType 'application/json' -Body $body
# Captain password login
$body = @{ emailOrPhone='tesr@gmail.com'; password='Admin@123'; deviceId='captain-device-1'; companyId='comp_demo_seed01' } | ConvertTo-Json
Invoke-RestMethod 'http://localhost:4100/api/v1/rider/auth/login?companyId=comp_demo_seed01' -Method POST -ContentType 'application/json' -Body $body
```

Useful checks in Mongo (`car-rental` DB): `in_app_notifications`, `engagement_push_logs`, `engagement_mute_rules`, `engagement_template_configs`, `sms_fallback_logs`, `ride_recurring_schedules`; plus `rides`, `customers`, `users`, `riders`.

## 8. Live rollout checklist (short)

- Apply migrations: `npm run rides:migrate:plan`, `up`, `verify` (43 collections / 172 indexes / 215 ops).
- Keep `ENGAGEMENT_PUSHES_ENABLED=false` and `ENGAGEMENT_SMS_FALLBACK_ENABLED=false` until staging sign-off; enable pushes first with SMS off, watch `/admin/rides/engagement` metrics.
- Ship customer/captain store builds before enabling sends; verify real OTP/push/payment providers and OS permission prompts.
- Enable critical SMS fallback only after live provider/DLT/budget sign-off; verify caps and hash-only logs.
- Run human UAT and staged pilot ramp per `docs/rides/ENGAGEMENT-ROLLOUT-AND-QA.md`, `PILOT-LAUNCH-AND-STAGED-RAMP.md`, `HUMAN-UAT-SIGNOFF.md`.
