export interface PilotRetentionInput {
  pilotId: string;
  online: boolean;
  inActiveRide: boolean;
  localMinutesOfDay: number;
  dailyTargetRs?: number;
  earnedTodayRs?: number;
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
  title: string;
  body: string;
  deepLink: string;
  priority: 'high' | 'default';
}

export function evaluatePilotRetentionLoops(
  input: PilotRetentionInput,
): PilotRetentionCandidate[] {
  // Never interrupt a pilot who is actively on a trip.
  if (input.inActiveRide) return [];

  const out: PilotRetentionCandidate[] = [];

  // 1. Dynamic Earnings Goal (within ₹500 of daily target)
  if (
    typeof input.dailyTargetRs === 'number' &&
    typeof input.earnedTodayRs === 'number' &&
    input.dailyTargetRs > input.earnedTodayRs
  ) {
    const remaining = Math.round(input.dailyTargetRs - input.earnedTodayRs);
    if (remaining > 0 && remaining <= 500) {
      out.push({
        loop: 'dynamic_earnings_goal',
        title: `₹${remaining} away from your daily goal`,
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
    input.zoneSocialProof.sampleSize >= 10 &&
    input.zoneSocialProof.avgEarningsRs > 0
  ) {
    out.push({
      loop: 'zone_social_proof',
      title: `${input.zoneSocialProof.zone} avg: ₹${Math.round(input.zoneSocialProof.avgEarningsRs)}`,
      body: `Pilots averaged this ${input.zoneSocialProof.windowLabel} yesterday.`,
      deepLink: '/heatmap',
      priority: 'default',
    });
  }

  return out;
}
