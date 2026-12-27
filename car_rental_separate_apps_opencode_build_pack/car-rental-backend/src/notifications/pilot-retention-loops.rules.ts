import { formatInrPaise } from '../../../wheelhouse-shared/utils/money';
import { isPromoPushKilled } from './budget-fatigue-guard.rules';
import { isInsideQuietHours } from './smart-engagement.rules';

export interface PilotRetentionInput {
  pilotId: string;
  online: boolean;
  inActiveRide: boolean;
  localMinutesOfDay: number;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  dailyTargetRs?: number;
  earnedTodayRs?: number;
  dailyTargetPaise?: number;
  earnedTodayPaise?: number;
  tripsToday?: number;
  idleMinutes?: number;
  bestDemandHex?: {
    zone: string;
    distanceKm: number;
    pingMultiplier: number;
  } | null;
  zeroCancelStreakDays?: number;
  /** Strictly backed by real historical zone stats (requires sampleSize >= 10). */
  zoneSocialProof?: {
    zone: string;
    avgEarningsRs: number;
    avgEarningsPaise?: number;
    windowLabel: string;
    sampleSize: number;
  } | null;
}

export interface PilotRetentionCandidate {
  loop:
    | 'dynamic_earnings_goal'
    | 'idle_time_rescue'
    | 'streak_protection'
    | 'zone_social_proof';
  dedupeKey: string;
  title: string;
  body: string;
  deepLink: string;
  priority: 'high' | 'default';
}

export function evaluatePilotRetentionLoops(
  input: PilotRetentionInput,
): PilotRetentionCandidate[] {
  // Respect global kill switch, active rides, and pilot quiet hours (22:30-06:30).
  if (isPromoPushKilled(input.env)) return [];
  if (input.inActiveRide) return [];
  if (isInsideQuietHours(input.localMinutesOfDay, '22:30', '06:30')) return [];

  const dayKey = (input.now ?? new Date()).toISOString().slice(0, 10);
  const dedupeFor = (loop: PilotRetentionCandidate['loop']) =>
    `${input.pilotId}:${loop}:${dayKey}`;

  const out: PilotRetentionCandidate[] = [];

  // 1. Dynamic Earnings Goal (within ₹500 of daily target)
  const targetPaise =
    typeof input.dailyTargetPaise === 'number'
      ? Math.round(input.dailyTargetPaise)
      : typeof input.dailyTargetRs === 'number'
        ? Math.round(input.dailyTargetRs * 100)
        : null;
  const earnedPaise =
    typeof input.earnedTodayPaise === 'number'
      ? Math.round(input.earnedTodayPaise)
      : typeof input.earnedTodayRs === 'number'
        ? Math.round(input.earnedTodayRs * 100)
        : null;
  if (targetPaise !== null && earnedPaise !== null && targetPaise > earnedPaise) {
    const remainingPaise = targetPaise - earnedPaise;
    if (remainingPaise > 0 && remainingPaise <= 50_000) {
      out.push({
        loop: 'dynamic_earnings_goal',
        dedupeKey: dedupeFor('dynamic_earnings_goal'),
        title: `${formatInrPaise(remainingPaise)} away from your daily goal`,
        body: 'Just 1–2 short trips can finish your target today.',
        deepLink: '/(tabs)/earnings',
        priority: 'default',
      });
    }
  }

  // 2. Idle-Time Rescue (online >= 20m with 0 offers -> guide to demand hex <= 3 km)
  if (
    input.online &&
    (input.idleMinutes ?? 0) >= 20 &&
    input.bestDemandHex &&
    input.bestDemandHex.distanceKm <= 3
  ) {
    out.push({
      loop: 'idle_time_rescue',
      dedupeKey: dedupeFor('idle_time_rescue'),
      title: `Move ${input.bestDemandHex.distanceKm} km to ${input.bestDemandHex.zone}`,
      body: `Up to ${input.bestDemandHex.pingMultiplier}x faster pings right now.`,
      deepLink: '/heatmap',
      priority: 'high',
    });
  }

  // 3. Streak Protection (zero-cancel streak >= 3d, no trips yet in evening)
  if (
    (input.zeroCancelStreakDays ?? 0) >= 3 &&
    (input.tripsToday ?? 0) === 0 &&
    input.localMinutesOfDay >= 16 * 60 &&
    input.localMinutesOfDay <= 20 * 60 + 30
  ) {
    out.push({
      loop: 'streak_protection',
      dedupeKey: dedupeFor('streak_protection'),
      title: `Keep your ${input.zeroCancelStreakDays}-day streak alive`,
      body: 'Complete 1 trip today to protect your zero-cancel bonus tier.',
      deepLink: '/(tabs)/home',
      priority: 'default',
    });
  }

  // 4. Real Zone Social Proof (guarded against thin/fake samples)
  if (
    !input.online &&
    input.zoneSocialProof &&
    input.zoneSocialProof.sampleSize >= 10
  ) {
    const avgPaise =
      typeof input.zoneSocialProof.avgEarningsPaise === 'number'
        ? Math.round(input.zoneSocialProof.avgEarningsPaise)
        : Math.round((input.zoneSocialProof.avgEarningsRs || 0) * 100);
    if (avgPaise > 0) {
      out.push({
        loop: 'zone_social_proof',
        dedupeKey: dedupeFor('zone_social_proof'),
        title: `${input.zoneSocialProof.zone} avg: ${formatInrPaise(avgPaise)}`,
        body: `Pilots averaged this ${input.zoneSocialProof.windowLabel} yesterday.`,
        deepLink: '/heatmap',
        priority: 'default',
      });
    }
  }

  return out;
}
