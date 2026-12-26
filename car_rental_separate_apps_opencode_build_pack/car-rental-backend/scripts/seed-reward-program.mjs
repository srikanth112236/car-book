import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

/**
 * Idempotent seed/migration for the v3 Kwiqdo rewards program.
 * Updates the pilot program/rules in place (version 3) while preserving
 * existing historical grants/free-day credits/cashback wallets.
 *
 * v3 changes:
 *  - Monthly volume 700 -> 400 trips (1 free day)
 *  - Quarterly volume 1,500 -> 1,300 trips (2 free days)
 *  - Legacy v2 customer cashback rules are kept but deactivated (instant ride
 *    discounts replace new cashback grants; discount config lives on program)
 *  - Legacy rule codes MONTHLY_700_TRIPS / QUARTER_1500_TRIPS are migrated to
 *    MONTHLY_400_TRIPS / QUARTER_1300_TRIPS in place (ruleId preserved).
 *
 * Usage: node scripts/seed-reward-program.mjs [--companyId=comp_demo_seed01]
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    const key = line.slice(0, i).trim();
    if (!process.env[key]) process.env[key] = line.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
  }
}

const argCompany = process.argv.find((arg) => arg.startsWith('--companyId='));
const COMPANY_ID = argCompany ? argCompany.split('=')[1] : process.env.SEED_COMPANY_ID || 'comp_demo_seed01';
const MONGO_URI = process.env.MONGODB_URI || process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/wheelhouse';
const PROGRAM_CODE = 'WHEELHOUSE_REWARDS_V1';
const PROGRAM_ID = `rprog_${COMPANY_ID}_v1`;
const PROGRAM_VERSION = 3;
const RULE_VERSION = 3;
const NOW = new Date();

const CAPTAIN_RULES = [
  {
    code: 'WEEKLY_100_TRIPS',
    title: '100 trips in a week',
    description: 'Complete 100 qualifying trips (rides + ₹100+ parcels) in the IST calendar week.',
    metric: 'completed_trips',
    periodType: 'week',
    threshold: 100,
    rewardType: 'bonus_paise',
    rewardValuePaise: 20000,
    minAcceptanceRateBps: 7000,
    maxCancelRateBps: 1000,
    displayOrder: 1,
  },
  {
    code: 'WEEKLY_RATING_4_8',
    title: '4.8★ with 30 rated trips',
    description: 'Maintain a 4.8+ average rating across at least 30 rated trips this week.',
    metric: 'rating_avg',
    periodType: 'week',
    threshold: 4.8,
    minSample: 30,
    rewardType: 'bonus_paise',
    rewardValuePaise: 10000,
    displayOrder: 2,
  },
  {
    code: 'WEEKLY_STREAK_5',
    title: '5+ days of 12+ trips',
    description: 'Stay consistent: 5+ days with at least 12 qualifying trips in the week.',
    metric: 'streak_days',
    periodType: 'week',
    threshold: 5,
    rewardType: 'bonus_paise',
    rewardValuePaise: 10000,
    minAcceptanceRateBps: 7000,
    maxCancelRateBps: 1000,
    displayOrder: 3,
  },
  {
    code: 'MONTHLY_400_TRIPS',
    legacyCodes: ['MONTHLY_700_TRIPS'],
    title: '400 trips in a month',
    description: 'Complete 400 qualifying trips in the IST calendar month to earn 1 commission-free day.',
    metric: 'completed_trips',
    periodType: 'month',
    threshold: 400,
    rewardType: 'commission_free_day',
    rewardDays: 1,
    creditExpiryDays: 90,
    displayOrder: 4,
  },
  {
    code: 'MONTHLY_ACTIVE_25',
    title: '25 active days in a month',
    description: 'Complete at least one qualifying trip on 25 days this month.',
    metric: 'active_days',
    periodType: 'month',
    threshold: 25,
    rewardType: 'bonus_paise',
    rewardValuePaise: 20000,
    displayOrder: 5,
  },
  {
    code: 'MONTHLY_RATING_4_9',
    title: '4.9★ with 100 rated trips',
    description: 'Maintain a 4.9+ average rating across at least 100 rated trips this month.',
    metric: 'rating_avg',
    periodType: 'month',
    threshold: 4.9,
    minSample: 100,
    rewardType: 'bonus_paise',
    rewardValuePaise: 20000,
    displayOrder: 6,
  },
  {
    code: 'QUARTER_1300_TRIPS',
    legacyCodes: ['QUARTER_1500_TRIPS'],
    title: '1,300 trips in 3 months',
    description: 'Complete 1,300 qualifying trips in the IST calendar quarter to earn 2 free-day credits.',
    metric: 'completed_trips',
    periodType: 'quarter',
    threshold: 1300,
    rewardType: 'commission_free_day',
    rewardDays: 2,
    creditExpiryDays: 90,
    displayOrder: 7,
  },
  {
    code: 'HALF_YEAR_2500_TRIPS',
    title: '2,500 trips in 6 months',
    description: 'Complete 2,500 qualifying trips in the IST calendar half-year to earn 5 free-day credits.',
    metric: 'completed_trips',
    periodType: 'half_year',
    threshold: 2500,
    rewardType: 'commission_free_day',
    rewardDays: 5,
    creditExpiryDays: 90,
    displayOrder: 8,
  },
  {
    code: 'YEAR_5000_TRIPS',
    title: '5,000 trips in a year',
    description: 'Complete 5,000 qualifying trips in the IST calendar year to earn 14 free-day credits.',
    metric: 'completed_trips',
    periodType: 'year',
    threshold: 5000,
    rewardType: 'commission_free_day',
    rewardDays: 14,
    creditExpiryDays: 90,
    displayOrder: 9,
  },
];

// Legacy v2 customer cashback rules remain for audit/history but inactive.
const LEGACY_CUSTOMER_RULES = [
  {
    code: 'CASHBACK_PASS_VALUE',
    title: '₹250 cashback with Pass',
    description: 'Legacy v2 cashback tier (inactive; replaced by instant ride discounts).',
    metric: 'value_rides',
    threshold: 10,
    rewardValuePaise: 25000,
    maxRides: 5,
    requiresPass: true,
    minRideFarePaise: 13000,
    displayOrder: 1,
  },
  {
    code: 'CASHBACK_PASS_ANY',
    title: '₹150 cashback with Pass',
    description: 'Legacy v2 cashback tier (inactive; replaced by instant ride discounts).',
    metric: 'completed_rides',
    threshold: 10,
    rewardValuePaise: 15000,
    maxRides: 5,
    requiresPass: true,
    minRideFarePaise: 0,
    displayOrder: 2,
  },
  {
    code: 'CASHBACK_NOPASS_VALUE',
    title: '₹150 cashback on ₹130+ rides',
    description: 'Legacy v2 cashback tier (inactive; replaced by instant ride discounts).',
    metric: 'value_rides',
    threshold: 10,
    rewardValuePaise: 15000,
    maxRides: 5,
    requiresPass: false,
    minRideFarePaise: 13000,
    displayOrder: 3,
  },
  {
    code: 'CASHBACK_NOPASS_ANY',
    title: '₹100 cashback on any rides',
    description: 'Legacy v2 cashback tier (inactive; replaced by instant ride discounts).',
    metric: 'completed_rides',
    threshold: 10,
    rewardValuePaise: 10000,
    maxRides: 5,
    requiresPass: false,
    minRideFarePaise: 0,
    displayOrder: 4,
  },
];

const SLABS = [
  { fromRide: 1, toRide: 10, rateBps: 1500 },
  { fromRide: 11, toRide: 15, rateBps: 1200 },
  { fromRide: 16, toRide: null, rateBps: 1000 },
];

async function upsertRule(rules, rule, shared) {
  const legacyCodes = Array.isArray(rule.legacyCodes) ? rule.legacyCodes : [];
  const existingNew = await rules.findOne({
    companyId: COMPANY_ID,
    programId: PROGRAM_ID,
    code: rule.code,
  });
  let existing = existingNew;
  if (!existing && legacyCodes.length) {
    existing = await rules.findOne({
      companyId: COMPANY_ID,
      programId: PROGRAM_ID,
      code: { $in: legacyCodes },
    });
  }

  const set = {
    code: rule.code,
    title: rule.title,
    description: rule.description,
    audience: shared.audience,
    metric: rule.metric,
    serviceScope: shared.serviceScope,
    periodType: rule.periodType,
    threshold: rule.threshold,
    ...(rule.minSample !== undefined ? { minSample: rule.minSample } : {}),
    ...(rule.rewardValuePaise !== undefined ? { rewardValuePaise: rule.rewardValuePaise } : {}),
    ...(rule.rewardDays !== undefined ? { rewardDays: rule.rewardDays } : {}),
    ...(rule.creditExpiryDays !== undefined ? { creditExpiryDays: rule.creditExpiryDays } : {}),
    ...(rule.minAcceptanceRateBps !== undefined
      ? { minAcceptanceRateBps: rule.minAcceptanceRateBps }
      : {}),
    ...(rule.maxCancelRateBps !== undefined ? { maxCancelRateBps: rule.maxCancelRateBps } : {}),
    ...(rule.maxRides !== undefined ? { maxRides: rule.maxRides } : {}),
    ...(rule.requiresPass !== undefined ? { requiresPass: rule.requiresPass } : {}),
    ...(rule.minRideFarePaise !== undefined && rule.minRideFarePaise > 0
      ? { minRideFarePaise: rule.minRideFarePaise }
      : {}),
    maxPerPeriod: 1,
    stackable: true,
    active: shared.active !== false,
    displayOrder: rule.displayOrder,
    version: RULE_VERSION,
    updatedBy: 'seed_v3',
    updatedAt: NOW,
  };

  const unset = {};
  if (rule.minSample === undefined) unset.minSample = '';
  if (rule.minRideFarePaise === undefined || rule.minRideFarePaise === 0) unset.minRideFarePaise = '';
  if (rule.rewardValuePaise === undefined) unset.rewardValuePaise = '';
  if (rule.rewardDays === undefined) unset.rewardDays = '';
  if (rule.creditExpiryDays === undefined) unset.creditExpiryDays = '';
  if (rule.minAcceptanceRateBps === undefined) unset.minAcceptanceRateBps = '';
  if (rule.maxCancelRateBps === undefined) unset.maxCancelRateBps = '';
  if (rule.maxRides === undefined) unset.maxRides = '';
  if (rule.requiresPass === undefined) unset.requiresPass = '';

  const update = {
    $setOnInsert: {
      ruleId: existing?.ruleId ?? `${PROGRAM_ID}_${rule.code.toLowerCase()}`,
      companyId: COMPANY_ID,
      programId: PROGRAM_ID,
      createdAt: NOW,
    },
    $set: set,
    ...(Object.keys(unset).length ? { $unset: unset } : {}),
  };

  if (existing) {
    await rules.updateOne(
      { _id: existing._id },
      {
        $set: set,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
    );
    if (legacyCodes.length) {
      await rules.updateMany(
        {
          companyId: COMPANY_ID,
          programId: PROGRAM_ID,
          code: { $in: legacyCodes },
          _id: { $ne: existing._id },
        },
        {
          $set: {
            active: false,
            version: RULE_VERSION,
            updatedBy: 'seed_v3',
            updatedAt: NOW,
            description: 'Legacy duplicate rule (inactive; superseded by v3).',
          },
        },
      );
    }
  } else {
    await rules.updateOne(
      { companyId: COMPANY_ID, programId: PROGRAM_ID, code: rule.code },
      update,
      { upsert: true },
    );
  }
}

async function main() {
  await mongoose.connect(MONGO_URI);
  const db = mongoose.connection.db;
  const programs = db.collection('reward_programs');
  const rules = db.collection('reward_rules');
  const slabs = db.collection('commission_slab_configs');

  await programs.updateOne(
    { companyId: COMPANY_ID, code: PROGRAM_CODE },
    {
      $setOnInsert: {
        programId: PROGRAM_ID,
        companyId: COMPANY_ID,
        code: PROGRAM_CODE,
        createdAt: NOW,
      },
      $set: {
        name: 'Kwiqdo Pilot & Customer Rewards',
        description:
          'Daily marginal commission slabs (15% -> 12% -> 10%), weekly/cumulative pilot bonuses with anti-gaming gates, 90-day free-day credits (monthly 400 / quarterly 1,300 / half-year 2,500 / annual 5,000 trips), and instant customer ride discounts (5% on 1st/3rd/5th rides; 10% every ride with Pass).',
        audience: 'both',
        status: 'active',
        currency: 'INR',
        monthlyBudgetCapPaise: 50000000,
        monthlyCashbackBudgetCapPaise: 0,
        parcelMinValuePaise: 10000,
        settleRemainderAtMonthEnd: false,
        creditExpiryDays: 90,
        customerDiscountNoPassBps: 500,
        customerDiscountPassBps: 1000,
        customerDiscountNoPassRideOrdinals: [1, 3, 5],
        customerDiscountPassAllRides: true,
        customerDiscountNoPassPerRideCapPaise: 3000,
        customerDiscountNoPassMonthlyCapPaise: 19900,
        customerDiscountPassPerRideCapPaise: 5000,
        customerDiscountPassMonthlyCapPaise: 39900,
        customerDiscountFunding: 'platform',
        customerDiscountBase: 'fare_before_tax',
        active: true,
        version: PROGRAM_VERSION,
        updatedBy: 'seed_v3',
        updatedAt: NOW,
      },
    },
    { upsert: true },
  );

  for (const rule of CAPTAIN_RULES) {
    await upsertRule(rules, rule, { audience: 'captain', serviceScope: 'all', active: true });
  }

  for (const rule of LEGACY_CUSTOMER_RULES) {
    await upsertRule(rules, rule, { audience: 'customer', serviceScope: 'rides', active: false });
  }

  const slabCount = await slabs.countDocuments({ companyId: COMPANY_ID });
  if (slabCount === 0) {
    await slabs.insertOne({
      configId: `cslab_${COMPANY_ID}_v1`,
      companyId: COMPANY_ID,
      version: 1,
      mode: 'marginal_per_ride',
      slabs: SLABS,
      effectiveFrom: NOW,
      active: true,
      notes: 'Locked defaults: trips 1-10 = 15%, 11-15 = 12%, 16+ = 10% (marginal per trip, IST day).',
      createdBy: 'seed',
      updatedBy: 'seed',
      createdAt: NOW,
      updatedAt: NOW,
    });
  }

  console.log(
    `Seeded rewards program ${PROGRAM_CODE} v${PROGRAM_VERSION} for ${COMPANY_ID} (rules=${await rules.countDocuments({ companyId: COMPANY_ID, programId: PROGRAM_ID })}, slabs=${await slabs.countDocuments({ companyId: COMPANY_ID })})`,
  );
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
