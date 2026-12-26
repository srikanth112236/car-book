import { createHash } from 'crypto';

/**
 * Pure Local Rides loyalty streaks, tiers and perks rules (P2.5).
 *
 * - All streak boundaries use IST (UTC+05:30) calendar weeks (Monday start),
 *   months and days. Current period is grace-preserved until it ends: a
 *   streak does not reset while the current week/month/day is still open; it
 *   resets deterministically once a full IST period is missed.
 * - Customer streaks: consecutive IST weeks and months with >=1 completed
 *   ride. Captain streaks: consecutive IST days with >= N completed trips
 *   (default 12/day, matching existing captain streak semantics).
 * - Tier definitions expose perks (priority support, Pass discount, free
 *   cancellations, milestone badges); badge grants are selected as the single
 *   highest currently achieved milestone so first evaluation never backfills
 *   retroactive lower badges.
 * - Grant ids are deterministic via the shared rewards-engine helper and
 *   persisted in `reward_grants` with unique (company, audience, subject,
 *   ruleId, periodKey='lifetime') so grants can never duplicate.
 */

export const RIDE_LOYALTY_AUDIENCES = ['customer', 'captain'] as const;
export type RideLoyaltyAudience = (typeof RIDE_LOYALTY_AUDIENCES)[number];

export const RIDE_LOYALTY_PERK_CODES = [
  'priority_support',
  'pass_discount',
  'free_cancellations',
] as const;
export type RideLoyaltyPerkCode = (typeof RIDE_LOYALTY_PERK_CODES)[number];

export const RIDE_LOYALTY_BADGE_KINDS = ['tier', 'week_streak', 'month_streak', 'day_streak'] as const;
export type RideLoyaltyBadgeKind = (typeof RIDE_LOYALTY_BADGE_KINDS)[number];

export const RIDE_LOYALTY_DISCLOSURE =
  'Loyalty streaks reset when a full IST calendar week, month or day is missed; the current open period is grace-preserved. Tiers and milestone badges are computed from completed trips and granted once through the Kwiqdo rewards engine. Perks apply per the tier shown in the app and are subject to ride/support policy checks.';

export const RIDE_LOYALTY_ENV = {
  customerSilverRides: 'RIDE_LOYALTY_CUSTOMER_SILVER_RIDES',
  customerGoldRides: 'RIDE_LOYALTY_CUSTOMER_GOLD_RIDES',
  customerPlatinumRides: 'RIDE_LOYALTY_CUSTOMER_PLATINUM_RIDES',
  captainSilverTrips: 'RIDE_LOYALTY_CAPTAIN_SILVER_TRIPS',
  captainGoldTrips: 'RIDE_LOYALTY_CAPTAIN_GOLD_TRIPS',
  captainPlatinumTrips: 'RIDE_LOYALTY_CAPTAIN_PLATINUM_TRIPS',
  customerWeekMilestones: 'RIDE_LOYALTY_CUSTOMER_WEEK_STREAK_MILESTONES',
  customerMonthMilestones: 'RIDE_LOYALTY_CUSTOMER_MONTH_STREAK_MILESTONES',
  captainDayMilestones: 'RIDE_LOYALTY_CAPTAIN_DAY_STREAK_MILESTONES',
  captainDailyMinTrips: 'RIDE_LOYALTY_CAPTAIN_DAILY_MIN_TRIPS',
} as const;

export const RIDE_LOYALTY_DEFAULTS = {
  customerSilverRides: 10,
  customerGoldRides: 30,
  customerPlatinumRides: 60,
  captainSilverTrips: 100,
  captainGoldTrips: 300,
  captainPlatinumTrips: 600,
  customerWeekMilestones: [4, 12, 26],
  customerMonthMilestones: [3, 6, 12],
  captainDayMilestones: [7, 14, 30],
  captainDailyMinTrips: 12,
} as const;

export interface RideLoyaltyConfig {
  customerThresholds: [number, number, number];
  captainThresholds: [number, number, number];
  customerWeekMilestones: number[];
  customerMonthMilestones: number[];
  captainDayMilestones: number[];
  captainDailyMinTrips: number;
}

export interface RideLoyaltyPerk {
  code: RideLoyaltyPerkCode;
  label: string;
  description: string;
  value?: number;
  valueLabel?: string;
}

export interface RideLoyaltyTierDefinition {
  code: string;
  name: string;
  rank: number;
  minCompletedTrips: number;
  badgeCode?: string;
  badgeTitle?: string;
  perks: RideLoyaltyPerk[];
}

const IST_OFFSET_MS = 330 * 60_000;

function parseClampedInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function parseMilestones(raw: unknown, fallback: readonly number[]): number[] {
  if (raw === undefined || raw === null || String(raw).trim() === '') return [...fallback];
  const parsed = String(raw)
    .split(/[,\s]+/)
    .map((part) => Number.parseInt(part, 10))
    .filter((value) => Number.isFinite(value) && value >= 1 && value <= 1000)
    .map((value) => Math.trunc(value));
  const unique = [...new Set(parsed)].sort((a, b) => a - b).slice(0, 10);
  return unique.length ? unique : [...fallback];
}

export function resolveRideLoyaltyConfig(env: NodeJS.ProcessEnv = process.env): RideLoyaltyConfig {
  const cSilver = parseClampedInt(env?.[RIDE_LOYALTY_ENV.customerSilverRides], RIDE_LOYALTY_DEFAULTS.customerSilverRides, 1, 100_000);
  const cGoldRaw = parseClampedInt(env?.[RIDE_LOYALTY_ENV.customerGoldRides], RIDE_LOYALTY_DEFAULTS.customerGoldRides, 1, 100_000);
  const cPlatinumRaw = parseClampedInt(env?.[RIDE_LOYALTY_ENV.customerPlatinumRides], RIDE_LOYALTY_DEFAULTS.customerPlatinumRides, 1, 100_000);
  const cGold = Math.max(cSilver, cGoldRaw);
  const cPlatinum = Math.max(cGold, cPlatinumRaw);

  const capSilver = parseClampedInt(env?.[RIDE_LOYALTY_ENV.captainSilverTrips], RIDE_LOYALTY_DEFAULTS.captainSilverTrips, 1, 100_000);
  const capGoldRaw = parseClampedInt(env?.[RIDE_LOYALTY_ENV.captainGoldTrips], RIDE_LOYALTY_DEFAULTS.captainGoldTrips, 1, 100_000);
  const capPlatinumRaw = parseClampedInt(env?.[RIDE_LOYALTY_ENV.captainPlatinumTrips], RIDE_LOYALTY_DEFAULTS.captainPlatinumTrips, 1, 100_000);
  const capGold = Math.max(capSilver, capGoldRaw);
  const capPlatinum = Math.max(capGold, capPlatinumRaw);

  return {
    customerThresholds: [cSilver, cGold, cPlatinum],
    captainThresholds: [capSilver, capGold, capPlatinum],
    customerWeekMilestones: parseMilestones(env?.[RIDE_LOYALTY_ENV.customerWeekMilestones], RIDE_LOYALTY_DEFAULTS.customerWeekMilestones),
    customerMonthMilestones: parseMilestones(env?.[RIDE_LOYALTY_ENV.customerMonthMilestones], RIDE_LOYALTY_DEFAULTS.customerMonthMilestones),
    captainDayMilestones: parseMilestones(env?.[RIDE_LOYALTY_ENV.captainDayMilestones], RIDE_LOYALTY_DEFAULTS.captainDayMilestones),
    captainDailyMinTrips: parseClampedInt(
      env?.[RIDE_LOYALTY_ENV.captainDailyMinTrips],
      RIDE_LOYALTY_DEFAULTS.captainDailyMinTrips,
      1,
      200,
    ),
  };
}

export function buildRideLoyaltyTiers(
  audience: RideLoyaltyAudience,
  config: RideLoyaltyConfig,
): RideLoyaltyTierDefinition[] {
  const prioritySupport: RideLoyaltyPerk = {
    code: 'priority_support',
    label: 'Priority support',
    description: 'Priority handling in the support queue with faster SLA review.',
  };
  if (audience === 'customer') {
    const [silver, gold, platinum] = config.customerThresholds;
    return [
      { code: 'bronze', name: 'Bronze', rank: 1, minCompletedTrips: 0, perks: [] },
      {
        code: 'silver',
        name: 'Silver',
        rank: 2,
        minCompletedTrips: silver,
        badgeCode: 'loyalty_customer_silver',
        badgeTitle: 'Silver Loyalty Badge',
        perks: [
          prioritySupport,
          {
            code: 'free_cancellations',
            label: '1 free cancellation / month',
            description: 'One eligible customer cancellation fee waiver per IST calendar month.',
            value: 1,
            valueLabel: '1 / month',
          },
        ],
      },
      {
        code: 'gold',
        name: 'Gold',
        rank: 3,
        minCompletedTrips: gold,
        badgeCode: 'loyalty_customer_gold',
        badgeTitle: 'Gold Loyalty Badge',
        perks: [
          prioritySupport,
          {
            code: 'pass_discount',
            label: '10% off Kwiqdo Pass',
            description: '10% loyalty discount on the monthly Kwiqdo Pass entitlement.',
            value: 1000,
            valueLabel: '10% off',
          },
          {
            code: 'free_cancellations',
            label: '2 free cancellations / month',
            description: 'Two eligible customer cancellation fee waivers per IST calendar month.',
            value: 2,
            valueLabel: '2 / month',
          },
        ],
      },
      {
        code: 'platinum',
        name: 'Platinum',
        rank: 4,
        minCompletedTrips: platinum,
        badgeCode: 'loyalty_customer_platinum',
        badgeTitle: 'Platinum Loyalty Badge',
        perks: [
          prioritySupport,
          {
            code: 'pass_discount',
            label: '15% off Kwiqdo Pass',
            description: '15% loyalty discount on the monthly Kwiqdo Pass entitlement.',
            value: 1500,
            valueLabel: '15% off',
          },
          {
            code: 'free_cancellations',
            label: '4 free cancellations / month',
            description: 'Four eligible customer cancellation fee waivers per IST calendar month.',
            value: 4,
            valueLabel: '4 / month',
          },
        ],
      },
    ];
  }
  const [silver, gold, platinum] = config.captainThresholds;
  const cancelPerk = (count: number): RideLoyaltyPerk => ({
    code: 'free_cancellations',
    label: `${count} penalty-free cancellation${count === 1 ? '' : 's'} / month`,
    description: `Up to ${count} eligible driver cancellation penalty waiver${count === 1 ? '' : 's'} per IST calendar month, subject to policy review.`,
    value: count,
    valueLabel: `${count} / month`,
  });
  return [
    { code: 'bronze', name: 'Bronze', rank: 1, minCompletedTrips: 0, perks: [] },
    {
      code: 'silver',
      name: 'Silver',
      rank: 2,
      minCompletedTrips: silver,
      badgeCode: 'loyalty_captain_silver',
      badgeTitle: 'Silver Pilot Badge',
      perks: [prioritySupport, cancelPerk(1)],
    },
    {
      code: 'gold',
      name: 'Gold',
      rank: 3,
      minCompletedTrips: gold,
      badgeCode: 'loyalty_captain_gold',
      badgeTitle: 'Gold Pilot Badge',
      perks: [prioritySupport, cancelPerk(2)],
    },
    {
      code: 'platinum',
      name: 'Platinum',
      rank: 4,
      minCompletedTrips: platinum,
      badgeCode: 'loyalty_captain_platinum',
      badgeTitle: 'Platinum Pilot Badge',
      perks: [prioritySupport, cancelPerk(4)],
    },
  ];
}

// ---------------------------------------------------------------------------
// IST calendar helpers
// ---------------------------------------------------------------------------

function istShifted(date: Date): Date {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

export function loyaltyIstDayKey(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) return '';
  const shifted = istShifted(date);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function loyaltyIstMonthKey(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) return '';
  const shifted = istShifted(date);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Monday-start IST week key (YYYY-MM-DD of the Monday). */
export function loyaltyIstWeekKey(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) return '';
  const shifted = istShifted(date);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  const dow = shifted.getUTCDay(); // 0=Sun..6=Sat
  const offset = (dow + 6) % 7; // days since Monday
  const mondayMs = Date.UTC(y, m, d) - offset * 86_400_000;
  const monday = new Date(mondayMs);
  return `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, '0')}-${String(monday.getUTCDate()).padStart(2, '0')}`;
}

function parseDayKeyUtc(key: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return new Date(NaN);
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function previousLoyaltyIstWeekKey(key: string): string {
  const date = parseDayKeyUtc(key);
  if (!Number.isFinite(date.getTime())) return '';
  const prev = new Date(date.getTime() - 7 * 86_400_000);
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-${String(prev.getUTCDate()).padStart(2, '0')}`;
}

export function previousLoyaltyIstDayKey(key: string): string {
  const date = parseDayKeyUtc(key);
  if (!Number.isFinite(date.getTime())) return '';
  const prev = new Date(date.getTime() - 86_400_000);
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-${String(prev.getUTCDate()).padStart(2, '0')}`;
}

export function previousLoyaltyIstMonthKey(key: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match) return '';
  let year = Number(match[1]);
  let month = Number(match[2]);
  month -= 1;
  if (month < 1) {
    month = 12;
    year -= 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

function istStartOfDayUtc(key: string): number {
  const date = parseDayKeyUtc(key);
  if (!Number.isFinite(date.getTime())) return NaN;
  return date.getTime() - IST_OFFSET_MS;
}

export function nextLoyaltyIstWeekReset(now: Date): Date {
  const weekKey = loyaltyIstWeekKey(now);
  const start = istStartOfDayUtc(weekKey);
  return new Date(start + 7 * 86_400_000);
}

export function nextLoyaltyIstMonthReset(now: Date): Date {
  const shifted = istShifted(now);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const nextMonthMs = Date.UTC(year, month + 1, 1) - IST_OFFSET_MS;
  return new Date(nextMonthMs);
}

export function nextLoyaltyIstDayReset(now: Date): Date {
  const dayKey = loyaltyIstDayKey(now);
  const start = istStartOfDayUtc(dayKey);
  return new Date(start + 86_400_000);
}

// ---------------------------------------------------------------------------
// Streak evaluation
// ---------------------------------------------------------------------------

function toValidTimestamps(values: Array<Date | string | number | null | undefined>): Date[] {
  const out: Date[] = [];
  for (const raw of Array.isArray(values) ? values : []) {
    if (raw === null || raw === undefined) continue;
    const date = raw instanceof Date ? raw : new Date(raw);
    if (Number.isFinite(date.getTime())) out.push(date);
  }
  return out;
}

function bestConsecutive(sortedKeys: string[], previousKey: (key: string) => string): number {
  if (!sortedKeys.length) return 0;
  let best = 1;
  let run = 1;
  for (let i = 1; i < sortedKeys.length; i += 1) {
    if (previousKey(sortedKeys[i]) === sortedKeys[i - 1]) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 1;
    }
  }
  return best;
}

function currentConsecutive(
  keys: Set<string>,
  currentKey: string,
  previousKey: (key: string) => string,
): number {
  let anchor = currentKey;
  if (!keys.has(anchor)) {
    anchor = previousKey(currentKey);
    if (!keys.has(anchor)) return 0;
  }
  let count = 0;
  let cursor = anchor;
  while (cursor && keys.has(cursor) && count < 10_000) {
    count += 1;
    cursor = previousKey(cursor);
  }
  return count;
}

export interface CustomerLoyaltyStreakResult {
  currentWeeks: number;
  bestWeeks: number;
  currentMonths: number;
  bestMonths: number;
  currentWeekKey: string;
  currentMonthKey: string;
  currentWeekQualified: boolean;
  currentMonthQualified: boolean;
  weekResetsAt: Date;
  monthResetsAt: Date;
  lastRideAt?: Date;
}

export function computeCustomerLoyaltyStreaks(
  timestampsInput: Array<Date | string | number | null | undefined>,
  now: Date,
): CustomerLoyaltyStreakResult {
  const timestamps = toValidTimestamps(timestampsInput);
  const weekKeys = new Set<string>();
  const monthKeys = new Set<string>();
  let lastRideAt: Date | undefined;
  for (const date of timestamps) {
    const week = loyaltyIstWeekKey(date);
    const month = loyaltyIstMonthKey(date);
    if (week) weekKeys.add(week);
    if (month) monthKeys.add(month);
    if (!lastRideAt || date.getTime() > lastRideAt.getTime()) lastRideAt = date;
  }
  const currentWeekKey = loyaltyIstWeekKey(now);
  const currentMonthKey = loyaltyIstMonthKey(now);
  const sortedWeeks = [...weekKeys].sort();
  const sortedMonths = [...monthKeys].sort();
  return {
    currentWeeks: currentConsecutive(weekKeys, currentWeekKey, previousLoyaltyIstWeekKey),
    bestWeeks: bestConsecutive(sortedWeeks, previousLoyaltyIstWeekKey),
    currentMonths: currentConsecutive(monthKeys, currentMonthKey, previousLoyaltyIstMonthKey),
    bestMonths: bestConsecutive(sortedMonths, previousLoyaltyIstMonthKey),
    currentWeekKey,
    currentMonthKey,
    currentWeekQualified: weekKeys.has(currentWeekKey),
    currentMonthQualified: monthKeys.has(currentMonthKey),
    weekResetsAt: nextLoyaltyIstWeekReset(now),
    monthResetsAt: nextLoyaltyIstMonthReset(now),
    ...(lastRideAt ? { lastRideAt } : {}),
  };
}

export interface CaptainLoyaltyStreakResult {
  currentDays: number;
  bestDays: number;
  currentDayKey: string;
  currentDayQualified: boolean;
  minTripsPerDay: number;
  dayResetsAt: Date;
  lastTripAt?: Date;
}

export function computeCaptainLoyaltyStreaks(
  timestampsInput: Array<Date | string | number | null | undefined>,
  now: Date,
  minTripsPerDay: number,
): CaptainLoyaltyStreakResult {
  const minTrips = Math.max(1, Math.trunc(Number(minTripsPerDay) || RIDE_LOYALTY_DEFAULTS.captainDailyMinTrips));
  const timestamps = toValidTimestamps(timestampsInput);
  const perDay = new Map<string, number>();
  let lastTripAt: Date | undefined;
  for (const date of timestamps) {
    const day = loyaltyIstDayKey(date);
    if (!day) continue;
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    if (!lastTripAt || date.getTime() > lastTripAt.getTime()) lastTripAt = date;
  }
  const qualifying = new Set<string>();
  for (const [day, count] of perDay.entries()) {
    if (count >= minTrips) qualifying.add(day);
  }
  const currentDayKey = loyaltyIstDayKey(now);
  const sortedDays = [...qualifying].sort();
  return {
    currentDays: currentConsecutive(qualifying, currentDayKey, previousLoyaltyIstDayKey),
    bestDays: bestConsecutive(sortedDays, previousLoyaltyIstDayKey),
    currentDayKey,
    currentDayQualified: qualifying.has(currentDayKey),
    minTripsPerDay: minTrips,
    dayResetsAt: nextLoyaltyIstDayReset(now),
    ...(lastTripAt ? { lastTripAt } : {}),
  };
}

// ---------------------------------------------------------------------------
// Tier progress + badge selection
// ---------------------------------------------------------------------------

export interface LoyaltyTierProgressResult {
  tier: RideLoyaltyTierDefinition;
  tiers: RideLoyaltyTierDefinition[];
  nextTier: RideLoyaltyTierDefinition | null;
  progressPct: number;
  tripsToNextTier: number;
  completedTrips: number;
}

export function resolveRideLoyaltyTier(
  audience: RideLoyaltyAudience,
  completedTripsInput: number,
  config: RideLoyaltyConfig,
): LoyaltyTierProgressResult {
  const completedTrips = Math.max(0, Math.trunc(Number(completedTripsInput) || 0));
  const tiers = buildRideLoyaltyTiers(audience, config);
  let tier = tiers[0];
  for (const candidate of tiers) {
    if (completedTrips >= candidate.minCompletedTrips) tier = candidate;
  }
  const nextTier = tiers.find((candidate) => candidate.rank === tier.rank + 1) ?? null;
  if (!nextTier) {
    return { tier, tiers, nextTier: null, progressPct: 100, tripsToNextTier: 0, completedTrips };
  }
  const span = Math.max(1, nextTier.minCompletedTrips - tier.minCompletedTrips);
  const gained = Math.max(0, completedTrips - tier.minCompletedTrips);
  return {
    tier,
    tiers,
    nextTier,
    progressPct: Math.min(100, Math.max(0, Math.floor((gained / span) * 100))),
    tripsToNextTier: Math.max(0, nextTier.minCompletedTrips - completedTrips),
    completedTrips,
  };
}

export interface LoyaltyBadgeAward {
  code: string;
  title: string;
  kind: RideLoyaltyBadgeKind;
}

function highestMilestone(milestones: number[], current: number): number | null {
  let highest: number | null = null;
  for (const milestone of milestones) {
    if (milestone <= current && (highest === null || milestone > highest)) highest = milestone;
  }
  return highest;
}

/**
 * Select only the highest currently achieved badge per axis (tier + each
 * streak type). This prevents retroactive backfilling of lower badges when a
 * subject is first evaluated at a high tier/streak.
 */
export function selectRideLoyaltyBadgeAwards(input: {
  audience: RideLoyaltyAudience;
  tier: RideLoyaltyTierDefinition;
  customerStreaks?: CustomerLoyaltyStreakResult;
  captainStreaks?: CaptainLoyaltyStreakResult;
  config: RideLoyaltyConfig;
}): LoyaltyBadgeAward[] {
  const awards: LoyaltyBadgeAward[] = [];
  if (input.tier.badgeCode && input.tier.badgeTitle) {
    awards.push({
      code: input.tier.badgeCode,
      title: input.tier.badgeTitle,
      kind: 'tier',
    });
  }
  if (input.audience === 'customer' && input.customerStreaks) {
    const week = highestMilestone(
      input.config.customerWeekMilestones,
      input.customerStreaks.currentWeeks,
    );
    if (week !== null) {
      awards.push({
        code: `loyalty_customer_week_streak_${week}`,
        title: `${week}-week ride streak`,
        kind: 'week_streak',
      });
    }
    const month = highestMilestone(
      input.config.customerMonthMilestones,
      input.customerStreaks.currentMonths,
    );
    if (month !== null) {
      awards.push({
        code: `loyalty_customer_month_streak_${month}`,
        title: `${month}-month ride streak`,
        kind: 'month_streak',
      });
    }
  }
  if (input.audience === 'captain' && input.captainStreaks) {
    const day = highestMilestone(
      input.config.captainDayMilestones,
      input.captainStreaks.currentDays,
    );
    if (day !== null) {
      awards.push({
        code: `loyalty_captain_day_streak_${day}`,
        title: `${day}-day pilot streak`,
        kind: 'day_streak',
      });
    }
  }
  return awards;
}

export function deterministicLoyaltyProfileId(input: {
  companyId: string;
  audience: RideLoyaltyAudience;
  subjectId: string;
}): string {
  const digest = createHash('sha256')
    .update(['loyalty_profile_v1', input.companyId, input.audience, input.subjectId].join('|'))
    .digest('hex')
    .slice(0, 24);
  return `loy_${digest}`;
}

export function loyaltyBadgeRuleCode(code: string): string {
  return String(code ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .slice(0, 64);
}
