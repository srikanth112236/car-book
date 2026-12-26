# WheelHouse Rewards Program — Final Rules + Phase-by-Phase Implementation Plan

Date: 22 Dec 2026
Status: **FINAL PLAN (locked decisions v3)** — v3 implementation complete (Phases 0–7 + v3 update: lower captain volume thresholds, instant customer ride discounts replacing v2 cashback, deduped progress/expiry pushes, Captain Rewards % alerts). See `docs/REWARDS-V3-MIGRATION-RUNBOOK.md` for v3 migration/rollback details.
Surfaces:
- **Captain app:** `car-rental-captain` (Expo) + captain PWA `car-rental-frontend/src/features/rider`
- **Customer mobile app:** `car-rental-mobile` (Expo) + customer portal in `car-rental-frontend`
- **Admin / Superadmin:** `car-rental-frontend`
- **Backend:** `car-rental-backend` (single source of truth)
- **Docs:** this file + existing `docs/delivery/*`

---

## A. Locked business rules (v3 defaults, all admin-configurable)

### A1. Counting definition ("trip")
- A qualifying trip = completed + payment-settled **ride-hailing ride** with fare >= Rs 60 (6,000 paise) OR completed **parcel/delivery job whose booking value >= Rs 100 (10,000 paise)**. Loyalty/milestone, discount, referral and legacy eligibility checks share the same Rs 60 trip floor.
- Exclude cancelled, failed, refunded, test/admin, zero-fare trips.
- Parcel value threshold and service scope are configurable per rule (`parcelMinValuePaise = 10000`).
- Ratings count only from customer-rated completed trips.
- All periods use **IST (Asia/Kolkata)**; money is integer paise; eligibility is server-side only.

### A2. Captain daily commission slabs (per IST day, marginal per trip number)
| Trip # today | Commission |
|---|---|
| 1–10 | 15% (1500 bps) |
| 11–15 | 12% (1200 bps) |
| 16+ | 10% (1000 bps) |

- Marginal per trip: trip #11 pays 12% for that trip; earlier trips keep 15%. (Same model as existing `RIDE_COMMISSION_SLABS`, which currently uses 11–20 / 21+; new config seeds 11–15 / 16+.)
- Rate + config version + free-day override are **snapshotted** on the trip financial record at completion. Config edits are versioned + effective-dated and never rewrite history.
- Slab resets every IST midnight; client snapshot refreshes in realtime and on every app focus.

### A3. Captain rewards
| Rule | Period (IST calendar) | Condition | Reward |
|---|---|---|---|
| Weekly volume | Mon 00:00 – Sun 24:00 | ≥ 100 qualifying trips | ₹200 bonus |
| Weekly quality | Mon 00:00 – Sun 24:00 | avg rating ≥ 4.8 with ≥ 30 rated trips | ₹100 bonus |
| Monthly volume | Calendar month | ≥ 400 qualifying trips | 1 Commission-Free Day credit |
| Quarterly volume | Calendar quarter | ≥ 1,300 qualifying trips | 2 Commission-Free Day credits |
| Half-yearly volume | Calendar half-year | ≥ 2,500 qualifying trips | 5 Commission-Free Day credits |
| Annual volume | Calendar year | ≥ 5,000 qualifying trips | 14 Commission-Free Day credits |
| Monthly consistency (recommended default, toggleable) | Calendar month | ≥ 25 active days (≥1 trip/day) | ₹200 bonus |
| Monthly quality (recommended default, toggleable) | Calendar month | avg rating ≥ 4.9 with ≥ 100 rated trips | ₹200 bonus |
| Weekly streak (recommended default, toggleable) | Per week | 5+ days with ≥ 12 trips/day | ₹100 bonus |

- Anti-gaming gates apply to weekly volume and weekly streak rules: offer acceptance rate ≥ 70% (`minAcceptanceRateBps: 7000`) and captain cancel rate ≤ 10% (`maxCancelRateBps: 1000`), configurable per rule. Acceptance = accepted / (accepted + declined + expired + cancelled) ride offers in the IST period (zero resolved offers pass); cancel rate = cancelled_by_driver / (completed + cancelled_by_driver) rides (zero denominator = 0).
- Bonuses are credited to the append-only captain ledger (`type:'incentive'`) with deterministic idempotent reference (`grantId`).
- Free-day credits are **not date-locked**: captain activates a credit on any IST day they choose, anytime (including later in the day). That entire IST day's qualifying trips become 0% commission; if some trips were already completed before activation, the engine posts idempotent commission refund adjustments so the whole day is commission-free.
- Each rule is independent and stacks (e.g., hitting 1,300/quarter and 2,500/half-year grants 2 + 5 credits).
- Monthly/quarterly/half-yearly/annual use **fixed calendar IST periods** (configurable to rolling windows if desired). Credit expiry defaults to 90 days from grant (`creditExpiryDays: 90`, program default with optional per-rule override; 0 = no expiry).

### A4. Customer instant ride discounts (v3; IST calendar month, per customer)
Customer copy: **"No Pass: 5% off rides 1, 3, 5 · With Pass: 10% off every ride"**.
| Customer | Condition (same month) | Instant discount |
|---|---|---|
| No Pass | Completed rides 1, 3 and 5 | 5% off fare, up to ₹30/ride, ₹199/month |
| WheelHouse Pass (₹99/mo) | Every ride | 10% off fare, up to ₹50/ride, ₹399/month |

- **Replaces v2 cashback for new rides.** Legacy v2 cashback wallets are read-only history (`REWARDS_LEGACY_CASHBACK_READONLY=true`); no new grants/redemptions and no month-end cash payout (`settleRemainderAtMonthEnd: false`).
- Only completed, payment-settled, non-test, non-zero-fare rides with fare >= Rs 60 (6,000 paise) count in the 1st/3rd/5th sequence; cancelled, failed, refunded, zero-fare and test rides are excluded.
- Discounts are **platform-funded**, applied to ride fare before tax/fees, and shown as a separate `RIDE_DISCOUNT` line; captain commission remains calculated on the original gross fare.
- Reserved at booking, committed on completion, reversed on cancel/refund/dispute. Monthly caps include reserved amounts; unused monthly cap expires at month end.
- Discount config lives on the reward program (`customerDiscountNoPassBps`, `customerDiscountPassBps`, `customerDiscountNoPassRideOrdinals`, `customerDiscountPassAllRides`, per-ride/monthly caps, `customerDiscountFunding: 'platform'`, `customerDiscountBase: 'fare_before_tax'`). Stacks with Pass platform-fee waivers (up to 40 rides/month).
- Progress/expiry nudges and free-day expiry reminders are deduped via `reward_notification_logs`; Captain Rewards % alerts fire yellow ≥18% and red ≥22% of gross commission.

---

## B. Phase 0 — Stabilize both apps + prerequisites (must finish before rewards)

### B1. Both apps
- `npx expo install react-native-worklets` in both apps; rebuild dev clients.
- Fix `rideSounds.ts` `Notifications.AndroidImportance` / `AndroidNotificationVisibility` lint errors.
- Fix `react-hooks/refs` lint errors in `ride/chat/[rideId].tsx`, `ride/rental-request.tsx`, `ride/active.tsx`, captain `app/chat/[rideId].tsx`, and `CaptainPaymentPanel.tsx` `setState`-in-effect.
- Initialize Sentry (`Sentry.init` in a shared `src/lib/sentry.ts`, imported from root layout, PII/OTP scrubbing, DSN via env).
- Push foundation (needed for reward unlock notifications):
  - Implement FCM token registration: request permission → get token (`@react-native-firebase/messaging`) → `POST /api/v1/push/devices`, delete on logout.
  - Handle notification open/tap routing (deep links to rewards/active ride/offer).
  - Pick **one** Android push router and document reality: either implement the Kotlin `FirebaseMessagingService` in `plugins/ride-alerts` (data-only FCM, full-screen intent, channel, foreground suppression) or standardize on `expo-notifications`; update `AGENTS.md` to match.
  - Add push event allow-list entries for `milestone.unlocked`, `savings.unlocked`.
- Gates: `tsc --noEmit`, `expo lint` 0 errors, `expo-doctor` clean, tests pass.

### B2. Captain app
- Backend: add missing `GET /api/v1/rider/rides/heatmap` and `GET /api/v1/rider/jobs?page=&limit=` (list history for rides + jobs) with tests + OpenAPI; wire app screens to them.
- `scheduled.tsx`: wire to real scheduled-rides API (or hide behind flag until API exists).
- Background location: add `expo-task-manager` task + `Location.startLocationUpdatesAsync` while online (foreground service notification), stop on offline/logout; 15s foreground ping replaced by task-driven throttled upload.
- Hygiene: add `.gitignore` (`.expo/`, `node_modules/`, `dist/`, `.env*`, `google-services*.json`), `.env.example`, README, remove `google-services (3).json`, add `GestureHandlerRootView` to root layout.
- `app.json`: add `expo-image-picker`/camera permission plugin entries with user-facing strings.

### B3. Customer app
- Remove legacy `/rider-native` route + links from Login/Profile (and `RIDER_WEB_URL` env/docs) before release.
- `npx expo install --fix` for `expo` 58.1.4 / `expo-router` 58.1.1.
- Remove unused deps/assets (`@expo-google-fonts/space-grotesk`, `expo-screen-capture`, unused i18n packages or wire them; move WhatsApp JPEGs/raw asset folders out of `assets/`).
- Add `EXPO_PUBLIC_COMPANY_ID` to `.env.example`.

---

## C. Phase 1 — Backend rewards config + Superadmin UI

### C1. Backend
- Collections + Mongoose schemas + indexes + migration/seed script:
  - `reward_programs` (companyId, code, audience, status, effectiveFrom/To, budget caps incl. `monthlyCashbackBudgetCapPaise`, `settleRemainderAtMonthEnd`, `creditExpiryDays`, version)
  - `reward_rules` (audience, metric, serviceScope, periodType `day|week|month|quarter|half_year|year`, threshold, minSample, rewardType, rewardValue, caps, anti-gaming gates `minAcceptanceRateBps`/`maxCancelRateBps`, `creditExpiryDays`, active, version, display)
  - `commission_slab_configs` (versioned slabs + mode)
  - Customer cashback tiers stay as customer `reward_rules` rows (`requiresPass`, `rewardValuePaise`, `maxRides`, `minRides`, `minRideFarePaise`) plus `DEFAULT_CUSTOMER_CASHBACK_TIERS` in code (no separate collection).
  - `milestone_outbox`, `milestone_progress`, `reward_grants`, `free_day_credits`, `customer_cashback_wallets` (created here, used in later phases)
- Pure rules modules (no I/O, fully unit-tested):
  - `reward-periods.rules.ts` (IST day/week/month/quarter/half/year keys + boundaries)
  - `commission-slabs.rules.ts` (resolve rate by trip number, marginal mode, snapshot, free-day override)
  - `reward-eligibility.rules.ts` (progress, achieved, next target, rating average with min sample, parcel value filter)
  - `customer-cashback.rules.ts` (v2 tier matrix resolution, installment plan, unlock/redemption window, expiry settlement)
  - `reward-budget.rules.ts` (monthly cap checks + auto 35% cashback cap)
- Admin/Superadmin APIs (following `rider-plan-admin.controller.ts` pattern: Idempotency-Key, audit, permissions `rewards.view`, `rewards.manage`, `rewards.grants.adjust`):
  - `GET/POST/PATCH /api/v1/admin/rewards/programs`
  - `GET/POST/PATCH /api/v1/admin/rewards/programs/:id/rules`
  - `GET/POST/PATCH /api/v1/admin/rewards/commission-slabs` (publish new version)
  - `POST /api/v1/admin/rewards/simulate` (sample counters → reward preview)
  - `GET /api/v1/admin/rewards/budget`, `GET /grants`, `POST /grants/:id/revoke`
  - `/api/v1/superadmin/rewards/*` platform defaults + tenant overrides
- Update contracts/DTO registry/OpenAPI/route manifest/security matrix; seed default program for pilot company (`comp_demo_seed01`) with locked rules.

### C2. Superadmin / Admin UI pages
- **Rewards Programs** list page (status, audience, effective dates, budget used/cap).
- **Program Editor** page: tabs **Captain Rules**, **Commission Slabs**, **Customer Cashback Tiers**, **Budget & Schedule**.
  - Rules table with inline create/edit: title, metric, service scope, period, threshold, min sample, reward type/value, max per period, active, display order.
  - Slab editor: tier rows (from/to/rate bps), mode toggle, effective date, publish button.
  - Cashback tier editor: pass required, min rides, min fare paise, total cashback, max rides, expiry, stack with pass.
  - Simulator panel: enter sample trips/rating/pass status → shows rewards preview.
- **Grants & Budget** report page with filters, CSV export, revoke action (audited).
- All pages permission-gated + tested.

---

## D. Phase 2 — Backend commission slabs + free-day credits

- `CommissionSlabService`: resolve active slab config version; calculate trip rate using qualifying trip count for IST day; check active free-day activation; return snapshot `{ rateBps, slab, configVersion, override }`.
- Integrate at: ride quote/offer preview, ride completion settlement (`ride-money.rules` / compliance path), delivery job completion (parcel value ≥ ₹100), captain finance summary (`commissionSlabs` from active config).
- Snapshot stored on ride/job financial record; immutable.
- Free-day credits:
  - Issued by monthly (400) and quarterly (1,300) / half-year / annual rules from Phase 3 engine.
  - Wallet: `free_day_credits` (creditId, riderId, sourceRule, sourcePeriodKey, status `available|used|expired`, usedIstDate, commissionSavedPaise).
  - `POST /api/v1/rider/rewards/free-day/activate` (Idempotency-Key): activates one credit for today IST (idempotent if already active today), records `free_day_activations` per rider+date; triggers same-day retro refund adjustments for trips already completed that day; disallows second activation same day.
  - `GET /api/v1/rider/rewards/free-days` (balance, active today, history, saved total).
  - `GET /api/v1/rider/commission/current` (today count, current rate, next threshold, free-day state).
- Reconciler closes day at IST 00:05 (finalize free-day savings, expire activations) and handles retries.

---

## E. Phase 3 — Backend captain reward engine + snapshot APIs

- Outbox events: `trip.completed`, `rating.submitted`, `trip.reversed`; appended in the completion/rating/refund path (same DB session when available).
- `MilestoneOutboxWorker`: claims events, retries with backoff, dead-letter + metrics.
- `MilestoneEngineService`:
  - Atomically updates `milestone_progress` counters for day/week/month/quarter/half/year.
  - Evaluates active rules; grants rewards idempotently (`reward_grants` unique per subject+rule+period).
  - Bonuses → `RiderLedgerService.recordIncentive` with new types (`milestone_weekly`, `milestone_rating`, `milestone_monthly`, `milestone_streak`) and `referenceId = grantId`.
  - Free-day credits → `free_day_credits`.
  - Reversal: decrement counters, revoke unspent grant / append reversal ledger entry.
  - Emits realtime hints (Phase 5) and push events.
- `MilestoneReconcilerService`: cron every 15 min + IST 00:05 daily / Mon 00:10 weekly / 1st 00:15 monthly / quarter/half/year close; recomputes from canonical rides + ratings + ledger; grants missed; closes periods.
- APIs:
  - `GET /api/v1/rider/rewards` — snapshot: today slab progress, weekly/monthly/quarter/half/year rule progress + next targets + countdown, free-day credits + active state, recent grants, total earned, `asOf`, rule version.
  - `GET /api/v1/rider/rewards/history?page&limit`
  - Keep `GET /rider/milestones` compatible (map old fields + new) and `GET /rider/incentives`.
- Tests: idempotent replay, period boundaries, parcel threshold, concurrent completion, reversal, budget cap, reconciler.

---

## F. Phase 4 — Backend customer instant ride-discount engine (v3)

- Counters per customer per IST month (completed payment-settled rides, excluding cancelled/failed/refunded/zero-fare/test rides), pass status snapshot per ride.
- Resolve v3 instant discount rules: No Pass 5% on rides 1, 3, 5 (₹30/ride, ₹199/month cap); Pass 10% every ride (₹50/ride, ₹399/month cap); platform-funded, applied to fare before tax/fees; commission on original gross fare.
- Reserve at booking, commit on completion, reverse on cancel/refund/dispute; `customer_discount_usages` tracks entries; monthly caps include reserved amounts atomically.
- Legacy v2 cashback (`customer_cashback_wallets`) becomes read-only history (`REWARDS_LEGACY_CASHBACK_READONLY=true`); `settleRemainderAtMonthEnd` stays false (no payout); legacy rules inactive.
- APIs:
  - `GET /api/v1/portal/rewards` (legacy snapshot + `discount` snapshot block)
  - `GET /api/v1/portal/rewards/discounts` and `/portal/rewards/discounts/history`
  - `GET /api/v1/portal/rewards/cashback` (legacy read-only wallet history)
  - Quote/ride/payment DTOs include `discountAppliedPaise`, `discountRuleLabel`, monthly cap fields and `RIDE_DISCOUNT` savings line.
- Update `/portal/pass` and customer surfaces to describe instant discounts, not legacy cashback tiers.
- Tests: discount rule matrix/caps/ordinals, reserve/commit/reverse, atomic monthly cap, legacy cashback write guard, flag behavior, 90-day free-day expiry, stacking with pass fee waiver.

---

## G. Phase 5 — Realtime sync + push + observability

- Extend `/rides` gateway with authenticated subject rooms `captain:{riderId}` and `customer:{customerId}` (token subject authz; admins separate).
- Events (hints only; REST snapshot authoritative): `milestone.progress`, `milestone.unlocked`, `commission.slab_changed`, `commission.free_day_activated`, `savings.progress`, `savings.unlocked`, `savings.cashback_applied`, `savings.discount_applied`.
- Deduped pushes via `reward_notification_logs`: 80%/last-trip progress nudges, 7-day free-day expiry reminders, unlock/activation pushes.
- Admin alert: Captain Rewards % of gross commission yellow ≥18%, red ≥22%.
- Push T3: unlock notifications + deep links (`wheelhouse://rewards`, `wheelhouse-captain://rewards`, voucher activated confirmation).
- Client sync pattern (both apps): socket event → invalidate TanStack Query keys → refetch snapshot; also refetch on foreground + pull-to-refresh + 60s poll while rewards screen visible; no optimistic money state; show `asOf`; ignore stale responses.
- Metrics/alerts: outbox lag, grant failures, budget cap hits, socket delivery latency; load test 30k trips/day.
- E2E: trip completion → captain slab card updates; unlock appears in captain wallet; customer cashback progress updates; quote shows applied cashback.

---

## H. Phase 6 — Captain app pages (page-by-page)

| Page / file | Changes |
|---|---|
| `(tabs)/home.tsx` | Add **Today's Commission** card: trips today, current slab %, next threshold, progress bar, "Free day" chip/button if credits available; quick link to Rewards. Real-time invalidation after each trip. |
| `app/milestones.tsx` (revamp) | Hero: total earned this month + free-day credit balance. Tabs: **Daily** (slab ladder), **Weekly** (100 trips ₹200, rating 4.8/30 ₹100, streak), **Monthly** (400 trips free day, consistency/quality), **Long-term** (3M 1,300→2 days, 6M 2,500→5 days, Year 5,000→14 days), **Wallet** (free-day credits + activate + history, credited incentives ledger). Progress bars, reset countdown, achieved state, realtime refresh, pull-to-refresh. |
| `app/rewards/free-day.tsx` (new) | Free-day wallet: available/used credits, "Activate today (0% commission)" confirm sheet, active-today banner, history of used days with commission saved, rules explanation. |
| `app/active-ride.tsx` / `offer.tsx` | Show commission preview: "Trip #11 · 12% commission · ₹X" and "Free day active · 0% commission". |
| `(tabs)/earnings.tsx` | Add rewards breakdown section (bonuses, free-day savings, incentives) and link to rewards history. |
| `app/inbox.tsx` | Unlock notifications with deep link to rewards. |
| `(tabs)/profile.tsx` | Entry link to Rewards & Free Days. |
| `src/lib/*view*.ts` | Pure view helpers for progress/rate/currency labels + tests. |

Parity: update captain PWA `RiderMilestonesPage.tsx` + earnings link with same data.

---

## I. Phase 7 — Customer mobile app pages (page-by-page)

| Page / file | Changes |
|---|---|
| `(tabs)/home.tsx` | **Your Savings** card: instant discount progress, completed rides, next eligible ride, monthly cap left, link to Rewards. |
| `app/rewards.tsx` (new) | Discount hub: "No Pass: 5% off rides 1, 3, 5 · With Pass: 10% off every ride", No-Pass/Pass rules, monthly cap progress (used/reserved/remaining), recent discount entries, legacy cashback read-only history, pass upsell, how-it-works, realtime + pull refresh. |
| `app/ride/confirm.tsx` + payment | Show server-computed `discountAppliedPaise` line ("Ride discount applied −₹X") and rule label. |
| `app/ride/receipt/[rideId].tsx` | Show discount used on this ride + monthly saved total. |
| `app/pass.tsx` | Update benefits copy: 10% instant discount every ride + existing fee waivers; savings summary. |
| `(tabs)/profile.tsx` | "Savings & Discounts" entry + monthly saved amount. |
| `app/settings/notifications.tsx` | Toggle for savings/unlock notifications. |
| Deep links | `wheelhouse://rewards` route + push tap handling. |
| View helpers | Tier/progress/savings formatting + tests. |

Parity: customer portal savings page in `car-rental-frontend`.

---

## J. Phase 8 — Deployment, rollout & verification

### Deployment order
1. Backend (backward-compatible; new collections/indexes + seed default program with `REWARDS_ENABLED=false`).
2. Admin/Superadmin UI deployed; configure pilot company program; run **shadow mode** (compute/log grants without crediting) for 5–7 days; compare against ledger/rides.
3. Native app builds (Phase 0 added `react-native-worklets`, push native code → requires new EAS build, not OTA).
4. Captain app release with rewards pages; enable pilot company (`REWARDS_ENABLED=true`), verify grants/free-days.
5. Customer app release; enable customer cashback for pilot; monitor budget, redemptions, reversal rate.
6. Expand companies via superadmin.

### Environment / feature flags
- `REWARDS_ENABLED`, `REWARDS_SHADOW_MODE`, per-company program status; Sentry DSN; existing API URLs.
- EAS: bump `runtimeVersion`/version for native rebuild; verify `expo-doctor`; Android/iOS smoke builds.

### Acceptance gates
- Backend unit + integration + contract/OpenAPI lint + load test (30k trips/day).
- Superadmin: create/edit/publish rule; simulator output matches engine; audit trail present.
- Captain E2E: complete trips → slab changes at 11 & 16; weekly 100 bonus appears in ledger; free-day activation → 0% and same-day refund adjustment; credits from cumulative milestones.
- Customer E2E: No Pass 5% on rides 1/3/5 and Pass 10% every ride apply before tax/fees with caps ₹30/₹199 and ₹50/₹399; commission on original gross fare; reserve/commit/reverse on complete/cancel/refund; legacy cashback read-only and no cash payout.
- Realtime: unlock event reaches captain and customer apps in <2s; foreground refresh works; reconnect/focus refetch works; no duplicate grants on replay.
- Security: customer cannot read captain rewards; captain cannot read customer rewards; admin endpoints permission-gated + Idempotency-Key; no PII/OTP in events.
- Rollback: feature flag off stops new grants; already credited ledger entries remain immutable (reverse via reversal entries if needed).

---

## K. Open assumptions (configurable; confirm if different)
1. Slab boundaries seeded 1–10 / 11–15 / 16+ per your message (existing code uses 11–20 / 21+ until migrated).
2. "3 months / 6 months / year" treated as fixed IST calendar quarter / half-year / year.
3. Pass instant discount = 10% off every ride (₹50/ride cap, ₹399/month); no-Pass = 5% on rides 1, 3, 5 (₹30/ride cap, ₹199/month). Legacy v2 cashback is read-only history.
4. Free-day credit activation covers the whole IST day including trips completed earlier that day (refund adjustment), no date pre-locking; credits expire 90 days after grant by default (`creditExpiryDays: 90`, rule override supported).
5. Parcel threshold = parcel booking value ≥ ₹100.
