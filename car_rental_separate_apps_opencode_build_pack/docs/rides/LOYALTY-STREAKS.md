# Loyalty Streaks, Tiers & Perks (P2.5)

Date: 23 Dec 2026
Status: **IMPLEMENTED + VERIFIED (IST streak/tier evaluation, deterministic lifetime badge grants through the rewards engine, customer/captain loyalty cards; real-time perk enforcement at checkout/support queue integration remains follow-up work).**

## Model

Loyalty profiles live in a new tenant-scoped collection `loyalty_profiles`:

- Identity: deterministic `profileId = loy_<sha256(companyId|audience|subjectId)[0..24]>`; unique `(companyId, audience, subjectId)`; `audience` is `customer` or `captain`.
- Tier snapshot: `tierCode`, `tierRank`, `completedTrips`, `evaluatedAt`.
- Streak snapshot: `weeklyCurrent`/`weeklyBest`, `monthlyCurrent`/`monthlyBest`, `dailyCurrent`/`dailyBest`, plus current IST keys (`currentWeekKey`, `currentMonthKey`, `currentDayKey`) and `version`.
- Earned badges: capped `badges[]` (`code`, `title`, `kind: tier|week_streak|month_streak|day_streak`, `grantedAt`, `grantId`) persist for the lifetime of the profile — a streak reset never deletes earned badges or grants.
- `grantIds[]` lists the deterministic `reward_grants` rows backing loyalty badges.
- 4 indexes in `rides-index-manifest.ts` + schema sync test: unique `profileId`; unique `(companyId, audience, subjectId)`; `(companyId, audience, tierCode)`; `(companyId, audience, evaluatedAt)`.

The service is read-triggered and deterministic: each snapshot recomputes from canonical completed rides (`rides` with `status: 'completed'`, timestamp `completedAt ?? updatedAt ?? createdAt`) and, for captains, delivered delivery jobs (`deliveryjobs` with `status: 'delivered'`, timestamp from last `delivered` timeline event / `deliveredAt`), scoped by the caller's `companyId` and customer/rider subject. No client input can choose tenant, subject, tier, streak or badge.

## IST streak rules

All calendar boundaries use IST (UTC+05:30):

- **Customer weekly streak**: consecutive Monday-start IST calendar weeks with at least one completed ride. Distinct rides in the same week count once. Due date shown as `weekResetsAt` (next Monday 00:00 IST).
- **Customer monthly streak**: consecutive IST calendar months with at least one completed ride (distinct months). `monthResetsAt` is the first day of the next IST month 00:00.
- **Captain daily streak**: consecutive IST calendar days with at least `RIDE_LOYALTY_CAPTAIN_DAILY_MIN_TRIPS` completed trips, where trips = completed assigned rides + delivered assigned jobs that day (default 12/day, matching existing captain streak semantics). `dayResetsAt` is next IST midnight.
- **Current-period grace**: while the current week/month/day is still open and not yet qualified, the streak is kept from the immediately preceding consecutive period (e.g. a 2-week streak remains 2 on Wednesday before this week's first ride; `currentWeekQualified: false`). The client shows a grace hint to complete a ride/trip today/this week.
- **Deterministic reset**: once a full IST period is missed (e.g. previous week unqualified and current week unqualified), the current streak resets to `0` on read; `best` remembers the longest run. No write-side cron is required.
- Boundary coverage: Sunday 23:59:59 IST (18:29:59Z) vs Monday 00:00 IST (18:30:00Z Sunday UTC); month end; leap/weekday rollover for Monday-start week keys; duplicate rides in one week count once; captain days below the minimum trip count do not qualify.

## Tiers, perks and thresholds

Configurable via env (clamped, monotonic thresholds; `gold >= silver`, `platinum >= gold`):

| Audience | Silver | Gold | Platinum | Env |
| --- | --- | --- | --- | --- |
| Customer completed rides | 10 | 30 | 60 | `RIDE_LOYALTY_CUSTOMER_SILVER_RIDES`, `_GOLD_RIDES`, `_PLATINUM_RIDES` |
| Captain completed trips | 100 | 300 | 600 | `RIDE_LOYALTY_CAPTAIN_SILVER_TRIPS`, `_GOLD_TRIPS`, `_PLATINUM_TRIPS` |

Bronze is the default tier (rank 1, 0 trips, no perks). Milestone badges are parsed from comma/space lists (deduped, sorted, capped at 10; invalid fallback to defaults):

- `RIDE_LOYALTY_CUSTOMER_WEEK_STREAK_MILESTONES=4,12,26`
- `RIDE_LOYALTY_CUSTOMER_MONTH_STREAK_MILESTONES=3,6,12`
- `RIDE_LOYALTY_CAPTAIN_DAY_STREAK_MILESTONES=7,14,30`
- `RIDE_LOYALTY_CAPTAIN_DAILY_MIN_TRIPS=12`

Perks (`RideLoyaltyPerkDto { code, label, description, value?, valueLabel? }`):

- `priority_support` — Silver and above (customers and captains): faster support queue handling.
- `pass_discount` — customer Gold `10% off` (`1000`) / Platinum `15% off` (`1500`) WheelHouse Pass entitlement.
- `free_cancellations` — customer Silver `1 / month`, Gold `2 / month`, Platinum `4 / month`; captain Silver `1 / month`, Gold `2 / month`, Platinum `4 / month` penalty-free cancellations (value = count per IST month).

Tier progress (`RideLoyaltyTierProgressDto`): `completedTrips`, `currentTierMinTrips`, `nextTierCode`, `nextTierName`, `nextTierMinTrips`, `tripsToNextTier`, `progressPct` (0..100 within the current tier band; 100 at Platinum with no next tier).

## Badge grants (dedupe, no retroactive backfill)

- Badge awards are selected as only the **highest currently achieved** badge per axis: tier badge (`loyalty_customer_<tier>` / `loyalty_captain_<tier>`), highest achieved customer week milestone (`loyalty_customer_week_streak_<n>`), highest customer month milestone (`loyalty_customer_month_streak_<n>`), highest captain day milestone (`loyalty_captain_day_streak_<n>`).
- A first evaluation at a high tier/streak grants only that highest badge per axis; lower badges are never backfilled retroactively. Incremental evaluations as the subject progresses (e.g. Silver then Gold then Platinum) add each newly achieved highest badge and keep prior earned badges in profile history.
- Grants are persisted in the shared `reward_grants` collection (`rewardType: 'loyalty_badge'`, `status: 'issued'`, `periodType: 'lifetime'`, `periodKey: 'lifetime'`, `ruleId: <badge code>`, `ruleCode` uppercased, `monthKey: <IST month>`, `createdBy: 'loyalty_engine'`) with deterministic `grantId` from the rewards engine (`deterministicGrantId`) and the unique index `(companyId, audience, subjectId, ruleId, periodKey)`. Duplicate key races re-read the existing grant; repeat reads create no new grants and no new audits. A pre-existing grant for the same rule is reused and reflected in the snapshot.
- Only `loyalty_badge` grants for the subject are considered in the loyalty snapshot's `grantIds`/`grants` (other rewards-engine grants remain untouched).
- New badge grants emit audit `rides.loyalty.badge_granted` with grant id, audience, subject, rule id, reward type, status, title and kind; non-loyalty grants are ignored. Badge/profile writes are idempotent per tenant/audience/subject.
- Disclosures (`disclosure`) state IST reset behavior, grace-preservation, rewards-engine once-only badge granting and policy checks on perks.

## API surface (2 routes; flag `RIDES_LOYALTY_STREAKS_ENABLED`, default OFF)

Both routes require `RIDES_ENABLED` + `RIDES_LOYALTY_STREAKS_ENABLED` (fallback `503 RIDES_DISABLED` unless both flags are on), return `200 RideLoyaltySnapshotDto`, and are read-only (`GET`):

- `GET /api/v1/portal/rewards/loyalty` — `customerBearer` guard; tenant/customer from the authenticated customer principal; returns `audience: 'customer'` with `streaks.weekly`, `streaks.monthly` and tier/perk/badge/grants data.
- `GET /api/v1/rider/rides/loyalty` — `riderBearer` guard; tenant/rider from the authenticated rider principal; returns `audience: 'captain'` with `streaks.daily` and tier/perk/badge/grants data.

`RideLoyaltySnapshotDto`: `audience`, `companyId`, `subjectId`, `asOf`, `timezone: 'Asia/Kolkata'`, `tier`, `tierProgress`, `perks[]`, `streaks` (`weekly?`, `monthly?`, `daily?`; each with `current`, `best`, current key, `current*Qualified`, `resetsAt`, plus `minTripsPerDay` for daily), `badges[]`, `grants[]`, `disclosure`. DTOs live in `src/rides/contracts/ride-loyalty.dto.ts` and are registered in `dto-registry.ts` / OpenAPI.

## Clients

- **Customer app** `src/app/rewards.tsx` (Rewards/Savings screen): new “Loyalty · <tier>” card from `GET /portal/rewards/loyalty` with tier pill, tier-progress headline/meta/progress bar, weekly/monthly streak tiles with grace hint + IST reset countdown, tier-perk chips and earned milestone badges + disclosure. Pure helpers/tests in `src/lib/loyalty-view.ts` + `.test.mjs`. Query refetches on pull-to-refresh; failure/flag-off hides the card.
- **Captain app** `src/app/milestones.tsx` (Rewards/milestones screen): new “Loyalty · <tier>” card from `GET /rider/rides/loyalty` with tier pill, trip progress bar, daily trip-streak tile (current/best/min trips per day/grace + IST reset countdown), tier-perk chips and tier/streak badge chips + disclosure. Same shared pure helpers in `src/lib/loyalty-view.ts` + `.test.mjs`.
- No PWA UI required by roadmap; API additive only (`rides-loyalty` tag in OpenAPI).

## Verification (23 Dec 2026)

- Backend: `tsc --noEmit`, `build`; full targeted suites (`src/rides`, `src/delivery/rewards`, `src/push`, `src/portal`) **186 suites / 1,030 tests passed** (new P2.5: rules 5 tests, service 6 tests, DTO/OpenAPI validation, schema sync); lint 0 errors. Flag defaults OFF in `.env.example` and documented in ADR-0007 (local `.env` enables it for dev); OpenAPI rides **137 routes / 121 paths / 193 schemas**, main OpenAPI **1,119 paths**; delivery lint OK (93 required / 134 paths / 202 schemas). Load smoke clean (**747 requests, 100% 200s, p95 187.42 ms, 0 errors**).
- Client helper tests: customer app **27 tests**, captain app **33 tests**; tsc/lint clean; expo-doctor 20/20 both apps; Android export bundles contain `/portal/rewards/loyalty`, `/rider/rides/loyalty`, `Loyalty`, `TIER PERKS`, `MILESTONE BADGES`, `-week streak`, `-day streak`, `STREAK & TIER BADGES`.
- Frontend/PWA: tsc clean, 70 files / 342 tests, lint 0 errors (no P2.5 UI changes).

## Manual E2E checklist

- With `RIDES_LOYALTY_STREAKS_ENABLED=false`, both loyalty routes return 503 `RIDES_DISABLED`; with `true`, customer/captain routes return their own snapshots (401 unauth).
- Complete rides across consecutive IST weeks/months (customer) or ≥12 trips/day (captain) and verify current/best streaks, grace hint when current IST period is unqualified but previous period qualified, and deterministic reset to 0 after a full missed period.
- Verify Silver/Gold/Platinum thresholds and progress (`tripsToNextTier`, `progressPct`, top tier 100%) match completed trips/rides per audience; perks match tier (customer Pass discount 10%/15%, free cancellation counts 1/2/4; captain penalty-free counts 1/2/4; priority support Silver+).
- Verify badge grants: first evaluation at high tier grants only the highest badge per axis; repeat refresh creates no duplicate `reward_grants`, badges or audits; later tier/streak upgrades add newly achieved badges; streak reset keeps earned badges/grants; non-loyalty reward grants do not appear in loyalty grants.
- Verify tenant/subject isolation: customer/captain with the same subject id across companies get separate profiles/streaks/grants; cross-audience data is not mixed (customer has weekly/monthly only; captain has daily only).
- Apps: Rewards (customer) and Milestones (captain) show the loyalty card with live values, perk chips, badge chips, reset countdown; pull-to-refresh updates; flag off hides the card gracefully.

## Remaining open items

- Runtime enforcement wiring of perks at checkout/support queue (Pass discount application at pass purchase/auto-renew charge, free-cancellation fee waiver counters per IST month, priority support queue boost) is documented as additive data now; applying these perks to existing billing/support paths requires follow-up integration.
- Push/realtime notifications for tier upgrades, streak milestones and reset warnings (grants are audited and visible on next snapshot read; push fan-out can reuse the existing rewards push/notification preferences pipeline).
- Admin/support visibility of loyalty tier on ticket/customer profiles (snapshot API is customer/captain scoped).
