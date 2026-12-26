#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Phase 5 rewards load test: 30,000 trips/day simulation.
 *
 * Exercises the pure rewards runtime rules (commission slabs, captain
 * milestones/day counts, customer cashback tier resolution) at 30k trips/day
 * scale and records latency + invariant evidence to
 * `backups/rewards-load-soak-<timestamp>.json`.
 *
 * Usage:
 *   node scripts/rewards-load-soak.js
 *   node scripts/rewards-load-soak.js --trips=30000 --captains=300 --customers=3000 --max-ms=30000
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

const {
  DEFAULT_COMMISSION_SLABS,
  DEFAULT_COMMISSION_SLAB_MODE,
  buildCommissionSnapshot,
  previewCommissionPaise,
} = require('../src/delivery/rewards/commission-slabs.rules.ts');
const {
  DEFAULT_CUSTOMER_DISCOUNT_CONFIG,
  resolveCustomerDiscount,
} = require('../src/delivery/rewards/customer-discount.rules.ts');
const {
  computeActiveDayCounts,
  computeRatingMetrics,
  milestoneIstDayKey,
} = require('../src/delivery/rewards/milestone-engine.rules.ts');
const {
  evaluateRewardRule,
} = require('../src/delivery/rewards/reward-eligibility.rules.ts');

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function intArg(name, fallback, min, max) {
  const raw = Number.parseInt(String(argValue(name, fallback)), 10);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(raw)));
}

const TRIPS = intArg('trips', 30_000, 100, 200_000);
const CAPTAINS = intArg('captains', 300, 1, 10_000);
const CUSTOMERS = intArg('customers', 3_000, 1, 50_000);
const MAX_MS = intArg('max-ms', 30_000, 100, 600_000);
const OUT_DIR = path.resolve(process.cwd(), String(argValue('out-dir', 'backups')));

const NOW = new Date('2026-12-22T06:00:00.000Z'); // 2026-12-22 11:30 IST
const IST_DAY_START = new Date('2026-12-21T18:30:00.000Z');
const DAY_MS = 86_400_000;

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

const started = performance.now();

// ---- Captain day simulation: marginal slabs + day counts + weekly progress ----
let captainTrips = 0;
let slabTransitions = 0;
let commissionPaise = 0;
let weeklyBonuses = 0;
let freeDayCredits = 0;
const perCaptain = Math.ceil(TRIPS / CAPTAINS);

for (let c = 0; c < CAPTAINS; c += 1) {
  const count = Math.min(perCaptain, TRIPS - captainTrips);
  if (count <= 0) break;
  const timestamps = [];
  let lastSlab = 0;
  for (let i = 1; i <= count; i += 1) {
    const at = new Date(IST_DAY_START.getTime() + Math.floor(((i - 0.5) / count) * DAY_MS));
    timestamps.push(at);
    const snapshot = buildCommissionSnapshot({
      slabs: DEFAULT_COMMISSION_SLABS,
      mode: DEFAULT_COMMISSION_SLAB_MODE,
      tripNumber: i,
      freeDayActive: false,
    });
    if (snapshot.slabIndex !== lastSlab) {
      slabTransitions += 1;
      lastSlab = snapshot.slabIndex ?? lastSlab;
    }
    commissionPaise += previewCommissionPaise(15_000, snapshot.rateBps);
    captainTrips += 1;
  }
  const dayCounts = computeActiveDayCounts(timestamps);
  const ratings = computeRatingMetrics(timestamps.map(() => 5));
  const metrics = {
    completedRides: count,
    qualifyingDeliveryJobs: 0,
    completedTrips: count,
    ratedTrips: ratings.ratedTrips,
    ratingSum: ratings.ratingSum,
    ratingAvg: ratings.ratingAvg,
    activeDays: dayCounts.activeDays,
    streakDays: dayCounts.streakDays,
    valueRides: count,
    acceptanceRateBps: 10_000,
    cancelRateBps: 0,
  };
  const weekly = evaluateRewardRule(
    {
      ruleId: 'load_weekly_100',
      code: 'WEEKLY_100_TRIPS',
      title: '100 trips in a week',
      audience: 'captain',
      metric: 'completed_trips',
      serviceScope: 'all',
      periodType: 'week',
      threshold: 100,
      rewardType: 'bonus_paise',
      rewardValuePaise: 20_000,
    },
    metrics,
    { now: NOW },
  );
  if (weekly.achieved) weeklyBonuses += 1;
  const monthly = evaluateRewardRule(
    {
      ruleId: 'load_monthly_400',
      code: 'MONTHLY_400_TRIPS',
      title: '400 trips in a month',
      audience: 'captain',
      metric: 'completed_trips',
      serviceScope: 'all',
      periodType: 'month',
      threshold: 400,
      rewardType: 'commission_free_day',
      rewardDays: 1,
    },
    metrics,
    { now: NOW },
  );
  if (monthly.achieved) freeDayCredits += 1;
}

// ---- Customer month simulation: v3 instant ride discounts + monthly caps ----
let customerRides = 0;
let customerDiscountEntries = 0;
let customerDiscountPaise = 0;
let customerCapBreaches = 0;
const perCustomer = Math.max(1, Math.floor(TRIPS / CUSTOMERS));
const customersToRun = Math.min(CUSTOMERS, Math.floor(TRIPS / perCustomer));
for (let c = 0; c < customersToRun; c += 1) {
  const passActive = c % 2 === 0;
  const farePaise = c % 3 !== 0 ? 15_000 : 5_000;
  let monthlyUsedPaise = 0;
  for (let index = 0; index < perCustomer; index += 1) {
    const resolution = resolveCustomerDiscount({
      config: DEFAULT_CUSTOMER_DISCOUNT_CONFIG,
      passActive,
      rideOrdinal: index + 1,
      farePaise,
      monthlyUsedPaise,
      monthlyReservedPaise: 0,
    });
    customerRides += 1;
    if (resolution.appliedPaise > resolution.perRideCapPaise) customerCapBreaches += 1;
    if (resolution.appliedPaise > 0) {
      customerDiscountEntries += 1;
      customerDiscountPaise += resolution.appliedPaise;
      monthlyUsedPaise += resolution.appliedPaise;
    }
    if (monthlyUsedPaise > resolution.monthlyCapPaise) customerCapBreaches += 1;
  }
}

const elapsedMs = round2(performance.now() - started);
const invariants = {
  captainTripsMatch: captainTrips === TRIPS,
  customerRidesPositive: customerRides > 0,
  customerDiscountEntriesPositive: customerDiscountEntries > 0,
  customerDiscountCapsRespected: customerCapBreaches === 0,
  slabTransitionsExpected: slabTransitions === CAPTAINS * 2,
  weeklyBonusRuleEvaluated: weeklyBonuses === (perCaptain >= 100 ? CAPTAINS : 0),
  istDayKeyStable: milestoneIstDayKey(NOW) === '2026-12-22',
  latencyWithinThreshold: elapsedMs <= MAX_MS,
};
const passed = Object.values(invariants).every(Boolean);
const evidence = {
  generatedAt: new Date().toISOString(),
  scenario: 'rewards-v3-30k-trips-per-day',
  tripsPerDay: TRIPS,
  captains: CAPTAINS,
  perCaptain,
  customers: customersToRun,
  perCustomer,
  elapsedMs,
  eventsPerSecond: round2((TRIPS / Math.max(1, elapsedMs)) * 1000),
  outputs: {
    captainTrips,
    slabTransitions,
    commissionPaise,
    weeklyBonuses,
    freeDayCredits,
    customerRides,
    customerDiscountEntries,
    customerDiscountPaise,
    customerCapBreaches,
  },
  invariants,
  thresholds: { maxMs: MAX_MS },
  passed,
};

fs.mkdirSync(OUT_DIR, { recursive: true });
const outFile = path.join(OUT_DIR, `rewards-load-soak-${Date.now()}.json`);
fs.writeFileSync(outFile, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(
  `Rewards load test ${passed ? 'PASS' : 'FAIL'}: ${TRIPS} trips/day simulated in ${elapsedMs}ms (${evidence.eventsPerSecond}/s), pilots=${CAPTAINS}, customers=${customersToRun}, evidence=${outFile}`,
);
process.exit(passed ? 0 : 1);
