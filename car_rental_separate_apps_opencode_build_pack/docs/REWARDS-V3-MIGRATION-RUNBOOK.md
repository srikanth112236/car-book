# WheelHouse Rewards v3 — Migration & Rollback Runbook

Status: **Phase 7 complete (local/pilot dry-run)** — v3 seed applied idempotently, OpenAPI/contract regenerated, load soak passed; cutover flags set in local `.env` (`REWARDS_CUSTOMER_DISCOUNT_ENABLED=true`, `REWARDS_LEGACY_CASHBACK_READONLY=true`). Production pilot cutover still requires running the preflight + seed against the pilot DB and restarting workers/API.

## 1. Locked scope

- **Captain rules:** monthly volume `700 → 400` (1 free day), quarterly `1,500 → 1,300` (2 free days); half-year `2,500` (5), annual `5,000` (14) unchanged; weekly volume `100` (₹200), weekly streak `5+ days of 12+ trips` (₹100), weekly quality `4.8★ / 30` (₹100), monthly consistency `25 active days` (₹200), monthly quality `4.9★ / 100` (₹200). Weekly volume/streak gates: acceptance ≥70%, cancel ≤10%.
- **Free-day credits:** uncapped 0% commission for the whole IST day, same-day retro refunds, **90-day expiry** (program default + rule override).
- **Customer discounts (replaces v2 cashback for new rides):**
  - No Pass: 5% off on **1st, 3rd, 5th completed rides** per IST month, cap **₹30/ride**, **₹199/month**.
  - With ₹99 Pass: 10% off **every ride**, cap **₹50/ride**, **₹399/month**.
  - Platform-funded, shown as a separate discount line; discount applies to ride fare before tax/fees; commission is calculated on **original gross fare** (captain payout unaffected).
  - Only completed, payment-settled rides with fare >= Rs 60 (6,000 paise) count in the sequence; cancelled/failed/refunded/zero-fare/test rides excluded.
  - Discount reserved at booking/payment, committed on completion, reversed on cancel/refund.
- **Legacy v2 cashback:** stop new wallets/grants; existing `customer_cashback_wallets` are **read-only history**; no new redemptions.
- **`settleRemainderAtMonthEnd: false`** remains; legacy field only for old cashback wallets.
- **Seed version:** pilot `comp_demo_seed01` program/rules move **v2 → v3** in place (`$set`); historical grants, free-day credits and cashback wallets are never deleted/rewritten.

## 2. Pre-flight snapshot (before any v3 write)

Run from `car-rental-backend`:

```bash
node scripts/rewards-v3-preflight.js --companyId=comp_demo_seed01
```

This is **read-only** and writes `backups/rewards-v3-preflight-<timestamp>.json` containing:
- Git HEAD + dirty working-tree count
- SHA-256/size of `openapi.json` and `docs/delivery/openapi-delivery.json`
- Current seed version markers (expected baseline: `PROGRAM_VERSION=2`, `RULE_VERSION=2`)
- Reward program/rules for the pilot company
- Collection counts and indexes for:
  `reward_programs`, `reward_rules`, `commission_slab_configs`, `reward_grants`,
  `free_day_credits`, `customer_cashback_wallets`, `milestone_progress`, `milestone_outbox`

If MongoDB is unavailable, the script still snapshots OpenAPI + git + seed baseline and records `db.connected=false`. Run it again when MongoDB is reachable before the actual migration.

### Backup before migration

```bash
npm run backup:mongo
```

Keep the preflight JSON and Mongo backup artifact together as the Phase 0 baseline.

## 3. Cutover flags

Defined in `src/delivery/rewards/rewards-feature-flags.ts` and documented in `.env.example`:

| Env var | Default | Meaning |
|---|---|---|
| `REWARDS_CUSTOMER_DISCOUNT_ENABLED` | `false` | When `true`, new customer rides use the instant discount engine. Flip to `true` only at Phase 7 cutover. |
| `REWARDS_LEGACY_CASHBACK_READONLY` | `true` | When `true`, legacy v2 cashback wallets are read-only history (no new grants/redemptions). |

Phase 0 only adds the flags/helpers; existing services are not wired to them yet, so **current v2 behavior is unchanged**.

## 4. Migration order (Phase 1 → Phase 7)

1. **Pre-flight snapshot + Mongo backup** (this document).
2. **Phase 1:** update defaults/seed/DTOs/admin config for v3 thresholds + discount config; keep `REWARDS_CUSTOMER_DISCOUNT_ENABLED=false` until cutover.
3. **Phase 2:** deploy new customer discount engine + ride integration behind the flag; keep legacy cashback service read-only when `REWARDS_LEGACY_CASHBACK_READONLY=true`.
4. **Phase 3:** deploy nudges, 7-day expiry reminders, slab-change events, discount events, Captain Rewards % alert.
5. **Phase 4–6:** admin/superadmin, captain app/PWA, customer app/portal updates.
6. **Phase 7:** run `node scripts/seed-reward-program.mjs --companyId=comp_demo_seed01` (v3), verify, then set:
   ```env
   REWARDS_CUSTOMER_DISCOUNT_ENABLED=true
   REWARDS_LEGACY_CASHBACK_READONLY=true
   ```
   Restart backend workers/API. Regenerate OpenAPI delivery contract + frontend types. Update docs/mockups. Run load soak.
7. **Phase 8:** verification gates + manual E2E checklist.

## 5. Post-migration verification queries (Mongo shell)

Replace `comp_demo_seed01` if another tenant is targeted.

```js
// Program v3 + discount config present
db.reward_programs.findOne(
  { companyId: "comp_demo_seed01", code: "WHEELHOUSE_REWARDS_V1" },
  { version: 1, status: 1, settleRemainderAtMonthEnd: 1, creditExpiryDays: 1, monthlyCashbackBudgetCapPaise: 1 }
);

// Monthly = 400, quarterly = 1300, half-year = 2500, annual = 5000
db.reward_rules.find(
  { companyId: "comp_demo_seed01", audience: "captain", code: { $in: [
    "MONTHLY_700_TRIPS", "MONTHLY_400_TRIPS", "QUARTER_1500_TRIPS", "QUARTER_1300_TRIPS",
    "HALF_YEAR_2500_TRIPS", "YEAR_5000_TRIPS"
  ] } },
  { _id: 0, code: 1, threshold: 1, rewardDays: 1, creditExpiryDays: 1, active: 1, version: 1 }
).sort({ code: 1 });

// Legacy cashback rules must be inactive/legacy
db.reward_rules.find(
  { companyId: "comp_demo_seed01", audience: "customer", code: /^CASHBACK_/ },
  { _id: 0, code: 1, active: 1, version: 1 }
);

// Historical data preserved (compare against Phase 0 preflight snapshot)
db.reward_grants.countDocuments({ companyId: "comp_demo_seed01" });
db.free_day_credits.countDocuments({ companyId: "comp_demo_seed01" });
db.customer_cashback_wallets.countDocuments({ companyId: "comp_demo_seed01" });
```

## 6. Rollback plan

### Before cutover (flags still off)
- Roll back application deploy to previous build.
- If v3 seed was already run, re-run the previous v2 seed (`PROGRAM_VERSION=2`, monthly 700/quarterly 1500, cashback rules active) **or restore the Mongo backup**; historical collections were never deleted, so only program/rules config changes need reversal.

### After cutover (`REWARDS_CUSTOMER_DISCOUNT_ENABLED=true`)
1. Set `REWARDS_CUSTOMER_DISCOUNT_ENABLED=false` and restart API/workers. New rides fall back to legacy path; stop new discount reservations.
2. Legacy cashback remains read-only per policy; if business decides to restore v2 cashback, set `REWARDS_LEGACY_CASHBACK_READONLY=false` only after finance sign-off and restore cashback rules/seed.
3. Do **not** delete `customer_discount_usage` (or equivalent) records; they are needed for audit/reconciliation.
4. Restore `reward_programs` / `reward_rules` from the v2 seed or Mongo backup only if configuration rollback is required; keep `reward_grants`, `free_day_credits`, `customer_cashback_wallets` intact.
5. Regenerate OpenAPI/client types if DTOs are rolled back.

## 7. Legacy cashback policy (locked)

- `customer_cashback_wallets`: read-only history; existing rows retained.
- Stop new wallet creation/unlock grants after cutover.
- Keep `GET /portal/rewards/cashback` history available (read-only) for legacy records; new customer UI shows ride discounts instead.
- Old wallet balances are not paid out at month end (`settleRemainderAtMonthEnd: false`); reconcile/expire them via existing expiry logic only, no new cashback grants.

## 8. Phase 0 exit checklist

- [x] Locked rules + 5 decisions documented
- [x] Seed version target v3 documented; historical data protection documented
- [x] Legacy cashback read-only policy documented
- [x] Feature flags added (`rewards-feature-flags.ts` + `.env.example`)
- [x] Preflight snapshot script added and run
- [x] Rollback steps documented
- [x] No existing reward behavior changed in Phase 0

## 9. Phase 7 execution record (local dry-run)

- **Pre-flight (pre-seed):** `node scripts/rewards-v3-preflight.js --companyId=comp_demo_seed01`
  - `backups/rewards-v3-preflight-1797997650054.json` — `dbConnected=true`, `programs=0`, `rules=0`, all 9 reward collections checked.
- **Seed migration:** `node scripts/seed-reward-program.mjs --companyId=comp_demo_seed01`
  - Result: `Seeded rewards program WHEELHOUSE_REWARDS_V1 v3 for comp_demo_seed01 (rules=13, slabs=1)`.
  - Re-run idempotently: same result (`rules=13, slabs=1`), no duplicate rules/slabs.
- **Pre-flight (post-seed):** `backups/rewards-v3-preflight-1797997672989.json` — `programs=1`, `rules=13`, collections=9.
- **OpenAPI / contracts:**
  - `npm run openapi:delivery:check` — 153 delivery routes / 134 paths / 200 schemas; lint OK; frontend `delivery-api-types.ts` regenerated.
  - `npm run openapi:contract` — 1074 paths; 17 critical routes verified.
  - `npm run openapi:rides` — 89 rides contract routes / 78 paths / 116 schemas written to `docs/rides/openapi-rides.json`; `docs/rides/API-CONTRACTS.md` updated with v3 discount routes/fields and `docs/rides/PASS-PRODUCT.md` with v3 instant-discount rules.
- **Docs / mockups:** `docs/REWARDS-MILESTONES-PROGRAM-PLAN.md` updated to locked v3 rules; `docs/REWARDS-V3-UI-MOCKUPS.md` added with admin, captain app/PWA and customer app/portal wireframes + copy deck.
- **Load soak:** `node scripts/rewards-load-soak.js` — v3 30,000 trips/day simulation PASS (300 captains, 3,000 customers), latest evidence `backups/rewards-load-soak-1797998611656.json`.
- **Local cutover flags:** `car-rental-backend/.env` has `REWARDS_CUSTOMER_DISCOUNT_ENABLED=true` and `REWARDS_LEGACY_CASHBACK_READONLY=true`. `.env.example` keeps safe defaults (`false` / `true`) for fresh deployments.
- **Pilot production cutover checklist:** run preflight + `backup:mongo` + seed against pilot DB, confirm historical grant/credit/wallet counts match preflight, set the two flags on the deployed API/workers, restart, and monitor `rewards_notifications_total`, `rewards_push_total`, discount reversals and Captain Rewards % alert.
