# P0 QA Matrix — Mobile, Customer App & PWA

Date: 23 Dec 2026
Scope: P0.1–P0.6 (Captain home/offer/onboarding, customer home/quote/saved places, tracking/safety/payment, sync/flags/telemetry/QA).

## Automated gates

| Area | Command | Expected |
| --- | --- | --- |
| Backend typecheck/build | `npx tsc --noEmit` / `npm run build` | Clean |
| Backend rides + rewards + safety + push specs | `npx jest src/rides src/delivery/rewards src/push --runInBand` | All suites pass |
| Backend lint | `npm run lint` | 0 errors |
| Backend OpenAPI | `npm run openapi:rides && npm run openapi:contract && npm run openapi:delivery:check` | Rides 89 routes/78 paths/116 schemas; delivery 153 routes/134 paths/202 schemas; main 1074 paths, 17 critical routes |
| Captain app | `npx tsc --noEmit && npm test && npx expo lint` | Clean + helper tests pass |
| Customer app | `npx tsc --noEmit && npm test && npx expo lint` | Clean + helper tests pass |
| Frontend/PWA | `npx tsc --noEmit && npx vitest run && npm run lint && npm run build` | Clean + tests pass + production build |

## Sync / invalidation map

- `milestone.*`, `commission.*` → captain rewards/commission/finance/milestones/free-day keys.
- `savings.discount_applied`, `savings.*` → customer rewards/discount history/portal pass keys.
- `ride.*`, `payment.*` → audience-specific active ride, ride snapshot/payment/receipt, rewards/pass keys.
- `offer.*` → captain offers/poll/active ride/delivery keys.
- `job.*` → captain active delivery/offers/inbox/finance keys (customer parcel/active ride keys for customer audience).
- Socket hints invalidate keys only; REST snapshots remain authoritative (no optimistic money state).
- Foreground push:
  - Captain/customer native apps: FCM foreground message triggers invalidation via `setupNotificationObservers` callback.
  - PWA: service worker `WH_PUSH_RECEIVED` → `wh:ride-push-received`; `RiderRewardsPanel` and `PortalSavingsPage` refetch on visible foreground push/focus/visibility.
- Push deep links:
  - Captain rewards → `/milestones`; free-day/wallet → `/rewards/free-day`.
  - Customer rewards/discount/savings → `/rewards`; ride status → `/ride/active?rideId=…`; payment → `/ride/payment/:rideId`.
  - Cold/warm start: `getLastNotificationResponseAsync` / `getInitialNotification` and PWA service worker `WH_PUSH_OPEN` safe same-origin routing.

## Offline queue states

- Captain actions: offer accept, arrive pickup/drop, pickup/drop OTP verify (complete) can be saved offline with the original `Idempotency-Key`; banner shows pending/failed, Sync now, Retry failed, Discard.
- Customer actions: ride cancellation can be saved offline with the original `Idempotency-Key`; same visible banner states.
- Saved places remain device-local SecureStore and persist across restart.
- Queued actions never mark rides/offers accepted/arrived/verified locally; replay is server-authoritative and failures remain visible for review/discard.

## Device / environment matrix

| Dimension | Cases | Status |
| --- | --- | --- |
| Devices | Small Android 720p, large Android, iPhone | Automated typecheck/lint/helper tests green; manual device pass tracked in release checklist |
| Theme | Light / dark tokens (`wheelhouse-shared` `getThemeColors` / `isDarkMode`) | Shared semantic/dark tokens present; dark-mode screen migration tracked for P0.6+ polish |
| Network | Slow 3G, offline → online, transient 5xx | Offline queue + reconnect/offline banners implemented; unit tests cover queue rules and network-error detection |
| Push | Foreground refresh, tap cold start, tap warm start, expired critical offer suppression | Observer/service-worker handlers wired; manual device push tap pass tracked in release checklist |
| Multi-tenant | Company-scoped API/RBAC, cross-tenant ride/SOS/share-link denial | Covered by backend rides/delivery RBAC + tenant isolation specs |
| Safety | SOS alert row + audit + staff web-push broadcast; share-link expiring token | Backend specs green; customer SOS screen shows server alert ID/error |
| Payment/receipt | Net payable matches server totals; discount line matches server label; refund/receipt facts | Backend + customer helper tests green |

## Verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend `tsc --noEmit`, `npm run build`, `npm run lint` | Clean; lint 0 errors |
| Backend Jest (`src/rides`, `src/delivery/rewards`, `src/push`) | 161 suites / 892 tests passed |
| Backend OpenAPI rides/main/delivery | Rides 89 routes (78 paths, 116 schemas); main 1,074 paths, 17 critical routes; delivery 153 routes (134 paths, 202 schemas), contract lint 93 required routes |
| Backend load smoke (`npm run load:smoke`) | 468 requests, 46.8 rps, 100% 200s, p95 335.82 ms, 0 errors (threshold p95 ≤ 1500 ms, error rate ≤ 1%) |
| Captain app (`tsc`, `expo lint`, `npm test`) | Clean; 17 helper tests passed |
| Customer app (`tsc`, `expo lint`, `npm test`) | Clean; 18 helper tests passed |
| Frontend/PWA (`tsc`, `vitest`, `lint`, `build`) | Clean; 69 test files / 334 tests passed; lint 0 errors; production build + service worker succeeded |
| Dev servers | Backend `:4100` 200, frontend `:5173` 200, captain `:8082` 200, customer `:8083` 200 |

## Known follow-ups (non-blocking for P0)

- Full dark-mode screen-by-screen palette migration (tokens foundation is in place).
- Real-device push/FCM and slow-3G soak execution with production-like credentials.
- P1 PDF/statement export for receipts and earnings.

## P1.1 + P1.2 verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend \	sc\, \uild\, \lint\ | Clean; lint 0 errors |
| Backend Jest rides+rewards+push | 165 suites / 920 tests passed (incl. payout idempotency/provider-failure/webhook-replay/reconciler, statement reconciliation, referral anti-fraud/qualification/window-expiry, discount-engine referral draw regressions) |
| Backend OpenAPI | Rides 99 routes (88 paths, 129 schemas); main 1,084 paths, 17 critical routes; delivery lint/check pass |
| Backend load smoke | 442 requests, 100% 200s, p95 418.75 ms, 0 errors |
| Captain app | \	sc\ clean, \expo lint\ clean, 22 tests, \expo-doctor\ 20/20, full Android export bundle contains payout/referral code |
| Customer app | \	sc\ clean, \expo lint\ clean, 19 tests, \expo-doctor\ 20/20, full Android export bundle contains referral code |
| Frontend/PWA | \	sc\ clean, 69 files / 338 tests, lint 0 errors, production build + service worker OK |
| Dev servers | Backend \:4100\ 200, frontend \:5173\ 200, captain \:8082\ 200, customer \:8083\ 200 (Expo servers restarted with cleared cache) |

P1.1 acceptance: same-key instant payout returns the same row and calls the provider once; provider failure releases the reservation with no ledger debit; statement closing balance reconciles to the ledger sum. P1.2 acceptance: duplicate device/phone/self referrals blocked; qualified events credit exactly once (captain ledger incentive / customer discount credit); invite deep links (wheelhouse://invite, wheelhouse-captain://invite) land on apply screens in both apps. Flags default OFF: \RIDES_INSTANT_PAYOUT_ENABLED=false\, \RIDES_REFERRALS_ENABLED=false\ in \.env.example\.

## P1.3 verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest rides+rewards+push | 167 suites / 933 tests passed (new: scheduling promotion/reminder-once/shift-reminder, shift suggestions+plan validation, scheduled-cancel fee boundary, scheduled quote flag/lead validation, heatmap k-anonymity/cache/zones) |
| Backend OpenAPI | Rides 103 routes (91 paths, 136 schemas); main 1,087 paths; delivery lint/check pass |
| Backend load smoke | Clean (0 errors, p95 within 1500ms threshold) |
| Captain app | tsc/lint clean, 23 tests, expo-doctor 20/20, Android export contains scheduled + shift-planner code |
| Customer app | tsc/lint clean, 21 tests, expo-doctor 20/20, Android export contains scheduled/stops code |
| Frontend/PWA | tsc clean, 69 files / 339 tests, lint 0 errors, production build OK |
| Dev servers | Backend :4100, frontend :5173, captain :8082, customer :8083 all 200; RIDES_ENABLED + RIDES_SCHEDULED_ENABLED=true in local dev .env |

P1.3 acceptance: scheduled rides stay in scheduled status with no dispatch until promotion lead time, then flow through normal waves; T-30/T-10 reminders fire once; scheduled cancellation is free beyond 15 minutes and charged inside it; heatmap suppresses sub-k cells and never exposes raw GPS/customer ids; shift suggestions rank by expected earnings from real 28-day history.

## P1.4 verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides+rewards+push, push+portal targeted) | Targeted push/portal/rewards-push suites pass (25 tests in final targeted run); full rides+rewards+push rerun in closing verification |
| Captain app | tsc/lint clean, tests pass incl. voice templates + prefs rules, expo-doctor 20/20 (expo-speech installed via expo install) |
| Customer app | tsc/lint clean, tests pass incl. notification-prefs rules |
| Frontend/PWA | No P1.4 UI changes (existing staff preference matrix untouched); tsc rechecked after shared rides constants change |

P1.4 acceptance: muted push category sends no device push but socket/in-app hints still flow; quiet hours (IST, overnight wrap) suppress non-critical pushes while rides/offers bypass; voice speaks once per offer/payout id via dedupe keys; duplicate push allow-list now includes payout./shift. events. Route unification: /portal/notification-preferences is solely owned by PushModule (legacy portal catalog routes removed, no consumers); staff /notification-preferences unchanged.

## P1.5 Pass trial + UPI autopay verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides + delivery/rewards + push + portal) | 174 suites / 957 tests passed (new trial/autopay rules 3, service 6, signed-webhook sandbox 2) |
| Rides OpenAPI | 106 routes / 94 paths / 139 schemas regenerated; contract test green |
| Main OpenAPI contract | 1,090 paths verified (17 critical routes OK) |
| Delivery contract | lint/check green (153 routes / 134 paths / 202 schemas) |
| Customer Expo app | tsc/lint clean, 23 tests pass, expo-doctor 20/20, Android export contains Pass trial/autopay/savings UI + `/portal/pass/autopay/start` |
| Captain Expo app | tsc/lint clean, 25 tests pass, Android export still contains P1.4 settings |
| Frontend | tsc/lint clean, 69 files / 339 tests pass (no P1.5 UI changes) |
| Load smoke + dev servers | load smoke clean; backend 4100, frontend 5173, captain 8082, customer 8083 all HTTP 200 |

P1.5 acceptance: trial can be claimed once (pending retry idempotent, second wire rejected 422, free Rs 0 activates immediately with no receipt); autopay mandate activates only on verified webhook; charges happen only via verified webhook with amount/currency validation + replay dedupe; cancel (pass or autopay) keeps benefits to period end and late charge webhooks are ignored; failed charges enter grace/retry and halt at the retry limit; status returns server-driven trial eligibility, exact discount math, autopay state and disclosures.

## P2.1 Split fare verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides + delivery/rewards + push + portal) | 177 suites / 970 tests passed (new P2.1 tests: split rules 4, service 6, signed-webhook integration 1) |
| Rides OpenAPI | 112 routes / 99 paths / 146 schemas regenerated; contract tests green |
| Main OpenAPI contract | 1,095 paths verified |
| Delivery contract | Unchanged (checked green) |
| Customer Expo app | tsc/lint clean, 23 tests pass, expo-doctor 20/20, Android export contains split entry + invite pay screen code + `/split/invites/` |
| Captain Expo app | tsc/lint clean, 25 tests pass, Android export contains split indicator banner ("Split fare - customers split ... WheelHouse settles your payout") |
| Frontend | tsc/lint clean, 69 files / 339 tests pass (no P2.1 UI changes) |
| Load smoke + dev servers | Load smoke clean; backend 4100, frontend 5173, captain 8082, customer 8083 HTTP 200; `GET /portal/rides/:id/split` returns 401 unauth (route live) |

P2.1 acceptance evidence: total shares = locked payable (validation + finalize check + finalization test); failed/expired invitee share handled by policy `inviter_covers` (share shifted + top-up order, total still equals fare); cancel and ride-level refunds reverse proportionally per paid share (largest-remainder); verified webhook only capture + replay dedupe + tamper rejection; captain payout/settlement untouched.

## P2.2 Ride + Parcel combined verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides + delivery/rewards + push + portal) | **179 suites / 980 tests passed** (new P2.2: combined rules 5, combined service + assignment 4) |
| Rides OpenAPI | **116 routes / 103 paths / 155 schemas** regenerated; contract tests green |
| Main OpenAPI contract | **1,099 paths** verified (17 critical routes OK) |
| Delivery contract | lint OK (93 required routes / 134 paths / 202 schemas) |
| Customer Expo app | tsc/lint clean, 23 tests pass, expo-doctor 20/20, Android export contains combined quote flow (`/portal/rides/combined/quote`, `Combined fare breakdown`, `Sequential stops`, `send parcel` entry) |
| Captain Expo app | tsc/lint clean, 25 tests pass, expo-doctor 20/20, Android export contains combined offer payout preview + `Parcel Job` button + combined job banner |
| Frontend | tsc/lint clean, 69 files / 339 tests pass (no P2.2 UI changes) |
| Load smoke + dev servers | load smoke clean; backend 4100, frontend 5173, captain 8082, customer 8083 all HTTP 200; `GET /portal/rides/:id/combined` live (401 unauth) |

P2.2 acceptance: combined matching/dispatch requires a boot-capacity car class and carries combined offer summary/payout preview; bundle quote totals are exact additive ride payable + parcel total; sequential OTP/proof enforced (parcel pickup after ride pickup, ride drop after parcel pickup, parcel delivery after ride completed); combined completes only when both ride and parcel legs are verified; partial failure/cancellation policy: pre-pickup combined cancel cancels both; started cancels return 409 policy; ride completed+parcel failed or ride cancelled+parcel delivered => `partially_completed`; ride cancelled after parcel pickup => `parcel_only_in_progress`. Captain payout unchanged per leg.

## P2.3 Captain earnings-linked advances verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides + delivery/rewards + push + portal) | **182 suites / 999 tests passed** (new P2.3: advance rules, provider boundary sandbox/HTTP/fail-closed, service lifecycle/consent/repayment/reconciliation/ticker) |
| Rides OpenAPI | **121 routes / 108 paths / 166 schemas** regenerated; contract tests green |
| Main OpenAPI contract | **1,104 paths** verified (17 critical routes OK) |
| Delivery contract | lint OK (93 required routes / 134 paths / 202 schemas) |
| Captain Expo app | tsc/lint clean, **29 tests** pass, expo-doctor 20/20, Android export contains `/rider/rides/advances`, `Earnings advance`, `Prepare advance offer`, `Payout deduction`, `UPI mandate`, `Explicit consent`, `Repayment history` |
| Customer Expo app | Unchanged for P2.3; dev server 8083 HTTP 200, earlier P2.2 checks remain green |
| Frontend | tsc clean, 69 files / 339 tests pass, lint 0 errors, production build + service worker OK (no P2.3 UI changes) |
| Load smoke + dev servers | Load smoke clean (734 requests, 100% 200s, p95 220.43 ms, 0 errors); backend 4100 health 200, `/api/v1/rider/rides/advances` live (401 unauth), frontend 5173, captain 8082, customer 8083 all HTTP 200 |

P2.3 acceptance: no advance without explicit consent (literal `consentGranted === true` + current disclosure version snapshot; missing/false/string rejected 400 before any claim/provider/ledger side effect; accept re-checks KYC/eligibility and releases its claim lock on provider failure); repayment reconciles with the ledger (disbursement net-zero pair; each installment posts an idempotent `advance_repayment` debit keyed per installment, with UPI mandate collections offset by an equal `adjustment` so earnings payable stays neutral; `ledgerReconciled` computes principal/payout/repayment/installment/outstanding/offset reconciliation and is surfaced on every DTO); provider sandbox tests (deterministic dev disbursement/mandate/collection; production dev/missing config fails closed 503; HTTP adapter signs requests and maps provider errors/timeouts/invalid payloads to 503; UPI collection failures bounded by max attempts); eligibility is lookback settled-earnings based with min/max caps; payout deduction blocks insufficient payable with no state change; full repayment marks repaid and reopens eligibility.

## P2.4 Support SLA & ticketing verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides + delivery/rewards + push + portal) | **184 suites / 1,013 tests passed** (new P2.4: rules 6, service 6, DTO validation + schema sync) |
| Rides OpenAPI | **135 routes / 119 paths / 183 schemas** regenerated; contract tests green |
| Main OpenAPI contract | **1,115 paths** verified (17 critical routes OK) |
| Delivery contract | lint OK (93 required routes / 134 paths / 202 schemas) |
| Captain Expo app | tsc/lint clean, **31 tests** pass, expo-doctor 20/20, Android export contains `Support Center`, `Raise a support ticket`, `Ticket timeline`, `/rider/rides/support/tickets`, `Attach photo`, `Send reply`, `SLA paused` |
| Customer Expo app | tsc/lint clean, **25 tests** pass, expo-doctor 20/20, Android export contains `Help & Support`, `Raise a support ticket`, `Ticket timeline`, `/portal/rides/support/tickets`, `Attach photo`, `Send reply`, `Call Support` (expo-image-picker installed) |
| Frontend/PWA | tsc clean, **70 files / 342 tests** pass, lint 0 errors, production build + service worker OK; `/admin/rides/support` queue/metrics page + nav/permission |
| Load smoke + dev servers | Load smoke clean (**756 requests, 100% 200s, p95 205.88 ms, 0 errors**); backend 4100 health 200, `/api/v1/rider/rides/support/tickets` + `/api/v1/admin/rides/support/metrics` live (401 unauth), frontend 5173, captain 8082, customer 8083 all HTTP 200 |

P2.4 acceptance: ticket lifecycle audited (create/requester/staff message, first_response, status/assignment/priority changes, resolution/reopen/close, escalation/auto-escalation, SLA pause/resume/breach all append timeline events + `rides.support.*` audit entries); SLA timers pause on waiting_on_customer per policy and resume on customer response (due dates extended by paused duration, skip breach sweep while paused); attachments scanned (EICAR/executable/active PDF rejection before storage), MIME/ext/magic validated, size/count-limited, stored privately with signed expiring URLs and no base64 persisted; tenant/requester isolation enforced (cross-tenant/customer/rider -> 404); admin queue exposes SLA badges/filters/assignment; metrics computed by tenant/category; flag `RIDES_SUPPORT_SLA_ENABLED` documented in `.env.example`/ADR-0007 and all ticket routes fail closed when off.

## P2.5 Loyalty streaks, tiers & perk badges verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides + delivery/rewards + push + portal) | **186 suites / 1,030 tests passed** (new P2.5: rules 5, service 6, DTO/OpenAPI validation, schema sync) |
| Rides OpenAPI | **137 routes / 121 paths / 193 schemas** regenerated; contract tests green |
| Main OpenAPI contract | **1,119 paths** verified (17 critical routes OK) |
| Delivery contract | lint OK (93 required routes / 134 paths / 202 schemas) |
| Captain Expo app | tsc/lint clean, **33 tests** pass, expo-doctor 20/20; Android export contains `/rider/rides/loyalty`, `Loyalty`, `TIER PERKS`, `STREAK & TIER BADGES`, `-day streak`, `Best ` |
| Customer Expo app | tsc/lint clean, **27 tests** pass, expo-doctor 20/20; Android export contains `/portal/rewards/loyalty`, `Loyalty`, `TIER PERKS`, `MILESTONE BADGES`, `-week streak` |
| Frontend/PWA | tsc clean, **70 files / 342 tests** pass, lint 0 errors (no P2.5 UI changes) |
| Load smoke + dev servers | Load smoke clean (**747 requests, 100% 200s, p95 187.42 ms, 0 errors**); backend 4100 health 200, `/api/v1/portal/rewards/loyalty` + `/api/v1/rider/rides/loyalty` live (401 unauth), frontend 5173, captain 8082, customer 8083 all HTTP 200 |

P2.5 acceptance: deterministic IST Monday-start week/calendar-month customer streaks (daily trips for captains) with current-period grace and reset-to-0 on read after a full missed period while best is retained; tiers/perks match configurable thresholds (customer 10/30/60, captain 100/300/600; priority support, customer Pass discount 10%/15%, free cancellations 1/2/4 per IST month); milestone badges selected as highest currently achieved per axis, first evaluation at a high tier/streak grants only the highest badge per axis and never backfills lower badges; grants issue through `reward_grants` (`rewardType: 'loyalty_badge'`, `periodType: 'lifetime'`, `periodKey: 'lifetime'`, deterministic `grantId`) with unique `(companyId, audience, subjectId, ruleId, periodKey)` and 11000 re-read reuse — repeat reads create 0 duplicate grants/badges/audits; `loyalty_profiles` profile upsert and tenant/subject isolation verified; non-loyalty reward grants excluded from loyalty grants; flag `RIDES_LOYALTY_STREAKS_ENABLED` defaults OFF in `.env.example` and listed in ADR-0007 (local `.env` true); both routes fail closed when disabled.

## Phase 2 Engagement APIs verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides + delivery/rewards + push + portal) | **196 suites / 1,088 tests passed** (full targeted run; new Phase 2: ride-engagement service 7, schedule/last-route 4, DTO validation 3, wiring 3, unified preferences controller 2) |
| Rides OpenAPI | **139 routes / 123 paths / 209 schemas** regenerated; contract tests green |
| Main OpenAPI contract | **1,134 paths** verified (17 critical routes OK), including `/rides/schedule`, `/engagement/feedback`, `/notifications/inbox*`, `/notifications/preferences`, `/admin/engagement/*` |
| Delivery contract | lint OK (93 required routes / 134 paths / 202 schemas) |
| Load smoke + dev servers | Load smoke clean (**644 requests, 100% 200s, p95 235.57 ms, 0 errors**); backend 4100 health 200; `/portal/rides/last-route`, `/portal/rides/schedule`, `/rides/schedule`, `/notifications/inbox`, `/notifications/preferences`, `/engagement/feedback`, `/admin/engagement/templates`, `/admin/engagement/metrics` live (401 unauth) |

Phase 2 acceptance: last-route returns only the authenticated customer's latest completed route with swapped reverseRoute/estimated fare (cross-customer/tenant isolated, 404 when none); schedule creates a future ride via existing signed quote + scheduled-ride pipeline (RIDES_SCHEDULED_ENABLED, 15 min..7 days) with normalized repeatDays and persisted ride_recurring_schedules (nextOccurrenceAt) or one-off ride, canonical route + `/rides/schedule` alias, Idempotency-Key required; unified preferences GET/PATCH for both audiences accepts top-level/topics toggles with strict validation while legacy routes remain; feedback logs/updates idempotently and 2-consecutive-IST-day Skip Today auto-mutes the template for 7 days (same-day duplicate idempotent, non-skip resets streak while preserving active mute); unified inbox list/read/read-all with unreadCount/page/hasMore, expired-row exclusion and tenant/subject isolation; admin template enable/disable/channelPolicy overrides with tenant isolation + validation and channel/metrics/conversion overview.

## Phase 3 Engagement channel router, scheduler & outbox hooks verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides + push + delivery/rewards + delivery/notifications + delivery/providers + portal) | **206 suites / 1,173 tests passed** (full targeted run; new Phase 3: engagement push service 9, scheduler 8, rules extended, rewards push pruning/FCM invalid codes) |
| Rides OpenAPI | **139 routes / 123 paths / 209 schemas** regenerated; contract tests green |
| Main OpenAPI contract | **1,134 paths** verified (17 critical routes OK) |
| Delivery contract | lint OK (93 required routes / 134 paths / 202 schemas) |
| Load smoke + dev servers | Load smoke clean (**574 requests, 100% 200s, p95 265.14 ms, 0 errors**); backend 4100 health 200; `/notifications/inbox`, `/portal/rides/last-route` live (401 unauth); frontend 5173, captain 8082, customer 8083 all HTTP 200 |

Phase 3 acceptance: `EngagementPushService.dispatchEngagement` gated by `ENGAGEMENT_PUSHES_ENABLED`; strict daily cap 2 (env cannot raise), quiet hours 22:00-07:00 IST, topic/template opt-in, active auto-mute, deterministic `{subjectId}:{templateId}:{istDate}` dedupe; inbox row persisted first + realtime `inbox.updated` subject hint; FCM dispatched through shared `RewardsPushService.sendToPrincipal` with invalid-token pruning (`prunedTokens`, FCM `UNREGISTERED`/`InvalidArgument`); SMS fallback hard-blocked for all engagement/promo/discount/milestone templates and only allowed for critical events under strict daily cap (2) and monthly budget (50,000 paise) with phone-hashed `sms_fallback_logs`; scheduler ticker unref'd/no-op when flag off with Mon-Fri IST commute windows, captain kickoff/parcels, 30-min scheduled ride reminders, inactive discount 1/3/5 stamp reminders, 3rd-ride pass upsell, captain slab nudge at trip #8/#9, milestone nudge at 80%/1-away weekly/monthly and free-day expiry within 7 days; existing T-30 reminder, milestone engine and financial completion paths remain backward compatible and dedupe against scheduler sends; `ENGAGEMENT_PUSHES_ENABLED`/`ENGAGEMENT_SMS_FALLBACK_ENABLED` default OFF in `.env.example` and documented in ADR-0007 (local `.env` enables both for dev).

## Phase 4 Rewards v3 rule alignment verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend tsc/build/lint | Clean; lint 0 errors |
| Backend Jest (rides + push + delivery/rewards + delivery/notifications + delivery/providers + delivery/fraud + portal) | **209 suites / 1,202 tests passed** (new Phase 4: reward-v3 rules 3, referral vehicle tiers/absolute budget cap, discount Rs 60 floor / Rs 199-Rs 399 caps, Rs 60 floor across loyalty/commission/milestone/discount/referral counters including low-fare slab progression, v3 commission slabs/golden totals) |
| Rides OpenAPI | **139 routes / 123 paths / 209 schemas** regenerated; contract tests green; v3 slab and discount-cap descriptions updated |
| Main OpenAPI contract | **1,134 paths** verified (17 critical routes OK) |
| Delivery contract | lint OK (93 required routes / 134 paths / 202 schemas) |
| Frontend fixtures | rider/customer pure view tests **30 passed** |
| Load smoke + dev servers | Load smoke clean (**780 requests, 100% 200s, p95 195.09 ms, 0 errors**); backend 4100 health 200; `/portal/rewards/discounts`, `/portal/rewards/referrals` live (401 unauth); frontend 5173, captain 8082, customer 8083 HTTP 200 |

Phase 4 acceptance: shared v3 rules module centralizes Rs 60 trip floor, v3 commission slabs (1-10 15%, 11-15 12%, 16+ 10%), v3 milestone thresholds (100/400/1,300/2,500/5,000), locked discount caps (No Pass Rs 30/ride + Rs 199/month; Pass Rs 50/ride + Rs 399/month; kept at 199/399 per product confirmation) and referral vehicle tiers (BIKE Rs 100, AUTO Rs 150, CAB Rs 200 across all 10 ride vehicle classes; referee joining bonus stays configured flat Rs 100); the Rs 60 floor filters all reward counters (milestones, loyalty streaks/tiers, discounts, referrals, commission-slab counting, and daily commission slab progression in RideFinancialService). Legacy commission fallback + golden reconciliation docs/tests aligned; discount service filters completed paid non-test rides >= Rs 60 and reads optional program min fare; captain referral rewards resolve from referee vehicle class (apply DTO or rider profile) with additive persisted field; customer referral qualification requires paid fare >= Rs 60; referral monthly budget cap supports optional absolute cap min(10% projected net profit, cap) with pause/resume; existing flat fallback and legacy cashback behavior preserved.

## Phase 5 Customer app engagement verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Customer app typecheck/lint | `npm run typecheck` clean; `npm run lint` clean (0 errors/warnings) |
| Customer app unit tests | `npm test` **33 tests passed** (new engagement-view 4; extended pushPolicy, notification-prefs-rules, rewardsSync) |
| Customer app doctor | `npx expo-doctor` **20/20 checks passed** |
| Customer app Android bundle | `npm run bundle:android` exported Hermes bundle; contains Rebook last ride, Monthly discount stamps, Commute reminders, Ride suggestions & engagement, Inbox, engagement/feedback, notifications/inbox |
| Backend live check | `/api/v1/health` 200; customer engagement routes reachable (401 unauthenticated) |

Phase 5 acceptance: customer app adds 1-tap Rebook/Return Trip from last route (`GET /portal/rides/last-route`), `/book` preview with Same route/Return toggle and In-15-mins quick schedule (`POST /portal/rides/schedule`), 5-dot discount stamp card on home/rewards, Rebook shortcuts on completed rides/receipt/profile; unified `/inbox` with pagination, read/read-all, deep-link navigation and inline engagement action chips; interactive push action mapping to `/engagement/feedback` (Book/Skip Today/In 15 mins/Later) with Expo notification categories; canonical `/notifications/preferences` sync with commuteReminders/offersAndSavings/milestoneAlerts topic switches and foreground gating; realtime `inbox.updated` invalidation for inbox/unread/last-route queries. Device/store FCM background action-button E2E remains a staging gate.

## Phase 6 Captain app engagement verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Captain app typecheck/lint | `npm run typecheck` clean; `npm run lint` clean (0 errors/warnings) |
| Captain app unit tests | `npm test` **44 tests passed** (new engagement-view 2; extended pushPolicy, notification-prefs-rules, rewardsSync) |
| Captain app doctor | `npx expo-doctor` **20/20 checks passed** |
| Captain app Android bundle | `npm run bundle:android` exported Hermes bundle; contains Captain Inbox, Ride suggestions & engagement, engagement/feedback, notifications/inbox, goOnline=1, Milestone alerts |
| Backend live check | `/api/v1/health` 200; captain unified inbox/preferences/feedback and legacy rider notifications routes reachable (401 unauth) |

Phase 6 acceptance: captain app now uses canonical unified inbox merged with legacy rider notifications (infinite pagination, read/read-all, unread badge on home tile, deep links, inline Go Online/View Progress action chips) with `inbox.updated` realtime invalidation; push action handling posts `/engagement/feedback`, registers `CAPTAIN_SLAB_NUDGE` Expo category, routes captain engagement templates/deep links (`home`, `jobs`, `rewards`, `rewards/free-day`), and supports Go Online auto-shift handoff (`/(tabs)/home?goOnline=1`); settings expose canonical `/notifications/preferences` commuteReminders/offersAndSavings/milestoneAlerts switches with foreground gating. Existing v3 rewards/slab/milestone/free-day/voice surfaces preserved. Device/store FCM background action-button E2E remains a staging gate.

## Phase 7 Admin PWA engagement console verification evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Admin PWA typecheck/lint | `npx tsc --noEmit` clean; ESLint on all new/modified files 0 errors / 0 warnings |
| Admin PWA unit tests | Targeted rides-admin + app tests **11 files / 34 tests passed** (new rides-engagement API 2 + view helpers 3); full frontend Vitest **72 files / 347 tests passed** |
| Admin PWA production build | `npm run build` green (Vite build + service worker manifest) |
| Admin PWA Playwright | `e2e/ui-rides-engagement.spec.ts` desktop Chrome **1 passed** (mocked admin API: guardrails, metrics, changed-only PATCH, tenant scope query) |
| Backend live check | `/api/v1/health` 200; `/api/v1/admin/engagement/templates` and `/api/v1/admin/engagement/metrics` reachable (401 unauth; auth + `notifications.manage` enforced) |

Phase 7 acceptance: admin PWA adds `/admin/rides/engagement` (nav "Engagement pushes", permission `notifications.manage`) with per-template enable/channel-policy editing via `PATCH /admin/engagement/templates/:templateId`, honest hard-block SMS disclosure, summary guardrail/delivery metric cards, by-template action/conversion table and daily IST channel series from `GET /admin/engagement/metrics`, optional platform-superadmin company scope, error/notice handling and refresh. Frontend-only; no backend contract or schema change. Real-tenant browser walkthrough and device FCM E2E remain staging gates.

## Phase 8 Engagement rollout & verification documentation (23 Dec 2026)

- Added `docs/rides/ENGAGEMENT-PUSHES.md` ?12 rollout/enablement order, verification gates and remaining external/staging gates (feature flags default OFF in `.env.example`/ADR-0007, staged enablement order, SMS critical-only guardrails, monitoring metrics).
- Added `docs/rides/ADMIN-ENGAGEMENT-CONSOLE.md` (Phase 7 implementation + verification) and linked it from `ENGAGEMENT-PUSHES.md` ?11.
- Engagement roadmap Phases 1-8 implementation complete in local/staging scope; device/store FCM background action-button E2E, live SMS/WhatsApp provider credentials, interactive admin browser walkthrough, human UAT sign-off and external legal/finance approvals remain OPEN external gates.

## Phase 8 final engagement docs, contracts, QA & rollout evidence (23 Dec 2026)

| Gate | Result |
| --- | --- |
| Backend typecheck/build/lint | `npx tsc --noEmit` clean; `npm run build` green; targeted ESLint on engagement/push/contract DTO clean |
| Backend targeted Jest | `src/rides/engagement src/rides/contracts src/push src/delivery/rewards src/delivery/notifications` -> **42 suites / 247 tests passed** |
| OpenAPI contracts | `npm run openapi:rides` -> **139 routes / 123 paths / 209 schemas**; `npm run openapi:contract` -> **1,134 paths / 17 critical routes verified** |
| Rides migration plan | `npm run rides:migrate:plan` -> **43 collections / 172 indexes / 215 ops** including all six engagement collections/indexes |
| Load smoke | `npm run load:smoke` -> **659 requests, 100% HTTP 200, p95 238.67 ms, p99 465.4 ms, 0 errors** |
| Live checks | backend 4100 `/api/v1/health` 200; engagement inbox/preferences/admin templates/metrics/portal routes 401 unauthenticated; POST `/engagement/feedback` and `/notifications/inbox/read-all` 401 unauthenticated; frontend 5173, captain Expo 8082, customer Expo 8083 HTTP 200 |
| App verification (Phases 5-7) | Customer app **33 tests**, expo-doctor 20/20, bundle verified; captain app **44 tests**, expo-doctor 20/20, bundle verified; admin PWA **72 files / 347 tests**, Playwright `ui-rides-engagement.spec.ts` **1 passed**, production build green |
| Docs/contracts | `ENGAGEMENT-ROLLOUT-AND-QA.md` (rollout/QA/rollback/monitoring), `API-CONTRACTS.md` ?21, `RBAC-AND-FLAGS.md` (`notifications.manage` + engagement flags), ADR-0007 knobs/rollback, `ENGAGEMENT-PUSHES.md` ?12 pointer, `ADMIN-ENGAGEMENT-CONSOLE.md`, `CAPTAIN-APP-ENGAGEMENT.md`, `CUSTOMER-APP-ENGAGEMENT.md` |

Phase 8 acceptance: docs, contract counts, QA evidence and rollout/rollback/monitoring runbook are consolidated; Phases 1-8 are complete in local/staging scope with no further HTTP contract changes. Remaining OPEN external/staging gates: real-device/store FCM background action-button E2E and OS permission prompts, real-tenant interactive admin browser walkthrough/RBAC sign-off, live SMS/WhatsApp provider credentials/DLT/cost approval, human UAT sign-off, real pilot supply and external legal/DPDP/DPIA/finance/state approvals.
