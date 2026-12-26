# Rewards v3 Rule Alignment — Commission, Milestones, Discounts & Referrals (Phase 4)

Date: 23 Dec 2026
Status: **IMPLEMENTED + VERIFIED (backend rule alignment; mobile/PWA surfaces remain later phases).**

## Locked aligned rules

| Area | v3 aligned rule |
| --- | --- |
| Qualifying trip floor | Completed, payment-settled, non-test, non-refunded/reversed/chargeback ride with fare **>= Rs 60 (6,000 paise)**. Parcel/delivery jobs still qualify at booking value **>= Rs 100 (10,000 paise)**. |
| Captain daily commission slabs | Marginal per completed trip per IST day: **trips 1-10 = 15%**, **11-15 = 12%**, **16+ = 10%**; locked at completion, never recalculated; free-day activation = 0%. |
| Captain milestones | Weekly volume 100 trips (Rs 200), weekly quality 4.8+ / 30 rated (Rs 100), weekly streak 5+ days of 12+ trips (Rs 100), monthly volume 400 trips (1 free day), monthly consistency 25 active days (Rs 200), monthly quality 4.9+ / 100 rated (Rs 200), quarterly 1,300 (2 free days), half-yearly 2,500 (5), annual 5,000 (14). |
| Customer instant discounts | No Pass: 5% on rides 1/3/5 per IST month, cap **Rs 30/ride**, **Rs 199/month**. Pass: 10% on every ride, cap **Rs 50/ride**, **Rs 399/month**. Platform funded, fare before tax/fees, commission on gross fare. |
| Referrals | Captain referee qualifies after 3 distinct-destination trips within 30 days; referrer reward by referee vehicle type: **BIKE/SCOOTY Rs 100**, **AUTO/E_AUTO Rs 150**, **CAB_* Rs 200** (unknown class falls back to `RIDE_REFERRAL_CAPTAIN_REWARD_PAISE`). Customer owner Rs 100, joining bonus Rs 100, 5 referrers/month. Monthly budget = min(10% projected net profit, optional `REFERRAL_MONTHLY_BUDGET_CAP_PAISE` when > 0); crossed events pause until next IST month. |
| Legacy v2 cashback | Untouched read-only history (`REWARDS_LEGACY_CASHBACK_READONLY=true`); not used for new discounts. |

## Implementation

- **`src/delivery/rewards/reward-v3.rules.ts`**: single pure module exporting v3 constants (`REWARDS_V3_MIN_TRIP_FARE_PAISE=6000`, monthly caps `19900`/`39900`, v3 commission slabs, v3 milestone thresholds, referral vehicle tier mapping), `isRewardsV3QualifyingFare`, `isRewardsV3QualifyingRide`, `resolveRewardsV3RideFarePaise`, `referralVehicleTierForClass`, `pickReferralVehicleClass`, `resolveReferralCaptainRewardPaise`. Spec: `reward-v3.rules.spec.ts`.
- **Commission:** `src/rides/contracts/ride-money.rules.ts` `RIDE_COMMISSION_SLABS` / `commissionSlabForRideNumber` aligned to `1-10 / 11-15 / 16+`; `ride-daily-counter.schema.ts` doc + OpenAPI route metadata/description regenerated; `RideFinancialService`/summary fallback tests updated; finance docs (`PHASE0-DECISIONS`, `ADR-0003-commission-base`, `FINANCIAL-CORE`, `FINANCE-SUMMARY-AND-RECONCILIATION`, `CREATE-DISPATCH-ACCEPT`) aligned. Runtime `CommissionSlabService` default config already used v3 slabs.
- **Milestones & all reward counters:** `src/delivery/fraud/ride-milestone-fraud.rules.ts` `minRideFarePaise` default now imports the shared 6,000 constant; default captain rules remain v3 (400/1,300/2,500/5,000 and weekly/monthly gates). The same Rs 60 floor now filters loyalty streak/tier trips (`RideLoyaltyService`), commission-slab daily trip counting (`CommissionSlabService`), and the daily commission slab counter allocation (`RideFinancialService` only advances `completedRides` for qualifying rides at/above the floor; parcel jobs still require >= Rs 100).
- **Discounts:** `src/delivery/rewards/customer-discount.rules.ts` defaults now Rs 199/Rs 399 monthly caps and `minTripFarePaise: 6000`; `normalizeCustomerDiscountConfig` clamps it; `customerDiscountConfigFromProgram` reads optional `customerDiscountMinTripFarePaise`; `resolveCustomerDiscount` requires fare >= floor; `CustomerDiscountService.getQualifyingCompletedRides` filters rides against the configured floor (preview / reserve / commit / snapshot / history); `reward-program.schema.ts` defaults updated and additive field `customerDiscountMinTripFarePaise`; `buildDefaultRewardProgram` snapshots it; rule labels + OpenAPI route notes now show Rs 199 / Rs 399.
- **Referrals:** `src/rides/referrals/referral.rules.ts` config adds `captainBikeRewardPaise` / `captainAutoRewardPaise` / `captainCabRewardPaise` / `monthlyBudgetCapPaise` + env (`RIDE_REFERRAL_BIKE_REWARD_PAISE`, `_AUTO_`, `_CAB_`, `REFERRAL_MONTHLY_BUDGET_CAP_PAISE`); `referral-fraud.rules.ts` shares the Rs 60 floor and accepts optional absolute cap in `computeMonthlyReferralBudgetCapPaise`; `RideReferralService` resolves captain referee vehicle class from apply DTO (`vehicleClass` / `vehicleType` / `vehicleClasses`) or rider profile (`vehicleClasses`) and persists `refereeVehicleClass` on `referral_events` (additive unindexed field); customer referee qualification now requires at least one paid financial ride >= floor; budget evaluation passes absolute cap. DTO `RideReferralApplyRequestDto` gains optional validated `vehicleClass`, `vehicleType`, `vehicleClasses`; `RideReferralsModule` registers/reads `Rider` schema; `.env.example` documents new env defaults.

## Boundary behavior

- Commission slab boundary tests now assert ride 10 = 15%, 11/15 = 12%, 16/17/21+ = 10%; 21-ride and 30-ride golden reconciliation examples updated (`21 rides @ Rs 100 -> commission Rs 270, platform Rs 333, rider net Rs 1,830`; `30 rides @ Rs 75 -> commission Rs 270, platform Rs 360, rider net Rs 1,980`).
- Discount config tests assert No Pass rides 1/3/5 at 5% with Rs 30 cap and Rs 199 monthly cap; Pass every ride at 10% with Rs 50 cap and Rs 399 monthly cap; fare 5,999 ineligible, fare 6,000 eligible; shared caps include reserved amounts and roll at IST month boundary.
- Referral tests assert BIKE = Rs 100, AUTO = Rs 150, CAB = Rs 200 and env overrides, customer qualification requires fare >= Rs 60, absolute cap pauses events until next IST month, and existing flat fallback tests remain valid when no vehicle class is supplied.
- Milestone engine tests assert fare 5,999 excluded and fare 6,000 included; fraud rules spec unchanged defaults now sourced from the shared constant; loyalty tests seed paid rides >= Rs 60 and qualifying parcel jobs; commission slab tests seed fares >= Rs 60 and low-fare rides no longer advance the daily slab counter.

## Verification (23 Dec 2026)

- Backend `npx tsc --noEmit`, `npm run build`: clean; `npm run lint`: 0 errors (warnings only for `any` style).
- Targeted Jest (`src/rides`, `src/push`, `src/delivery/rewards`, `src/delivery/notifications`, `src/delivery/providers`, `src/portal`, `src/delivery/fraud`): **209 suites / 1,202 tests passed** (includes new `reward-v3.rules.spec.ts` 3 tests, referral vehicle-tier/absolute-cap tests, discount floor/boundary tests, v3 commission slab/golden reconciliation updates, low-fare exclusion in loyalty/commission slab counter and `RideFinancialService` slab progression).
- Contract surfaces: `npm run openapi:rides` -> **139 routes / 123 paths / 209 schemas**; `npm run openapi:contract` -> **1,134 paths** / 17 critical routes OK; `npm run openapi:delivery:lint` -> 93 required routes / 134 paths / 202 schemas. OpenAPI descriptions now show v3 `1-10/11-15/16+` slabs and Rs 199/Rs 399 discount caps; referral apply DTO includes additive `vehicleClass`/`vehicleType`/`vehicleClasses`.
- Frontend pure fixture tests: `rider-rides-view.test.ts` + `rides-customer-view.test.ts` **30 tests passed**.
- Load smoke: **780 requests, 100% HTTP 200, p95 195.09 ms, p99 256.29 ms, 0 errors** (evidence `backups/load-smoke-2026-12-23T12-23-55-123Z.json`); live checks backend 4100 `/health` 200, `/portal/rewards/discounts` + `/portal/rewards/referrals` 401 unauth, frontend 5173 / captain 8082 / customer 8083 HTTP 200.
- Env defaults documented in `.env.example` (`RIDE_REFERRAL_BIKE_REWARD_PAISE=10000`, `RIDE_REFERRAL_AUTO_REWARD_PAISE=15000`, `RIDE_REFERRAL_CAB_REWARD_PAISE=20000`, `REFERRAL_MONTHLY_BUDGET_CAP_PAISE=0`, `REFERRAL_PASSENGER_MIN_FARE_PAISE=6000`, `MILESTONE_MIN_RIDE_FARE_PAISE=6000`).

## Files

- `src/delivery/rewards/reward-v3.rules.ts` + `.spec.ts`
- `src/delivery/rewards/customer-discount.rules.ts` + `.spec.ts`
- `src/delivery/rewards/customer-discount.service.ts` + `.spec.ts`
- `src/delivery/rewards/reward-defaults.ts` + `.spec.ts`
- `src/delivery/rewards/reward-program-admin.service.spec.ts`
- `src/delivery/rewards/schemas/reward-program.schema.ts`
- `src/delivery/fraud/ride-milestone-fraud.rules.ts`
- `src/rides/contracts/ride-money.rules.ts` + `.spec.ts`
- `src/rides/finance/ride-financial.rules.spec.ts`, `ride-financial.service.spec.ts`, `ride-finance-summary.service.spec.ts`, `ride-split.rules.spec.ts`
- `src/rides/referrals/referral.rules.ts` + `.spec.ts`, `referral-fraud.rules.ts` + `.spec.ts`, `referral.service.ts` + `.spec.ts`, `schemas/referral-event.schema.ts`, `ride-referrals.module.ts`
- `src/rides/contracts/rider-ride.dto.ts`
- `src/rides/finance/schemas/ride-daily-counter.schema.ts`
- `src/rides/contracts/ride-route-manifest.ts` + regenerated `docs/rides/openapi-rides.json` / `openapi.json`
- `.env.example`, docs listed above, frontend fixture labels (`rider-rides-view.test.ts`, `ui-rides-rider.spec.ts`, `rides-customer-view.test.ts`).
