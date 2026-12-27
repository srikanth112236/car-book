import { formatInrPaise } from '../../../wheelhouse-shared/utils/money';
import type { RichPushConfig } from '../../../wheelhouse-shared/notifications/rich-push';
import { isPromoPushKilled } from './budget-fatigue-guard.rules';
import { pickSmartCopy, type SmartTopic } from './smart-copy-pool';
import {
  evaluateSmartPushEligibility,
  type SmartEligibilityInput,
} from './smart-engagement.rules';

export interface PilotActivitySnapshot {
  pilotId: string;
  now: Date;
  localMinutesOfDay: number;
  online: boolean;
  /** Real high-priority nearby ride offer (bypasses playful daily cap & quiet hours). */
  highPriorityOffer?: {
    rideId: string;
    fare: number;
    pickup: string;
    distanceKm: number;
    surge: number;
  };
  busyZone?: {
    zone: string;
    surge: number;
  };
  bonusProgress?: {
    done: number;
    target: number;
    bonusAmount: number;
  };
  usualLoginMinuteOfDay?: number;
  todayShift?: {
    trips: number;
    earnings: number;
    bonus: number;
    slabLabel: string;
  };
  parcelPeakActive?: boolean;
  recentCopyIds?: string[];
  env?: NodeJS.ProcessEnv;
  eligibility: Omit<SmartEligibilityInput, 'now' | 'localMinutesOfDay'>;
}

export interface PilotSmartTriggerCandidate {
  topic: SmartTopic;
  eventKey: string;
  copyId: string;
  title: string;
  body: string;
  deepLink: string;
  pushConfig: RichPushConfig;
  meta: Record<string, string>;
}

function minutesDiff(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, 1440 - diff);
}

export function evaluatePilotSmartTriggers(
  snap: PilotActivitySnapshot,
): { allowed: true; candidates: PilotSmartTriggerCandidate[] } | { allowed: false; reason: string } {
  const recentIds = snap.recentCopyIds ?? [];
  const candidates: PilotSmartTriggerCandidate[] = [];

  // 1. Real High-Priority / High-Fare Ride Offer (>= ₹300 or surge >= 1.25x within 3 km)
  // Urgent operational alert: never blocked by playful daily cap or quiet hours.
  if (
    !snap.eligibility.inActiveRide &&
    snap.highPriorityOffer &&
    snap.highPriorityOffer.distanceKm <= 3 &&
    (snap.highPriorityOffer.fare >= 300 || snap.highPriorityOffer.surge >= 1.25)
  ) {
    const o = snap.highPriorityOffer;
    const copy = pickSmartCopy('pilot.high_priority_nearby', recentIds, {
      fare: o.fare,
      pickup: o.pickup,
      distance: o.distanceKm,
    });
    candidates.push({
      topic: 'pilot.high_priority_nearby',
      eventKey: 'offer.ride_offer',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: `/offer/${o.rideId}`,
      pushConfig: {
        style: 'fullscreen',
        enabled: true,
        templateVersion: 2,
        color: '#04A353',
        channelId: 'ride_alerts',
        priority: 'high',
        sound: 'kwiqdo_urgent_sos',
        ttlSeconds: 45,
        actions: [
          { id: 'accept', title: 'Accept', intent: 'open_screen' },
          { id: 'dismiss', title: 'Decline', intent: 'dismiss' },
        ],
      },
      meta: {
        smartTopic: 'pilot.high_priority_nearby',
        copyId: copy.id,
        channelOverride: 'sos_critical',
        loopSound: 'true',
        timeoutAfterMs: '30000',
        collapseGroup: 'ride_offer',
        speakText: `High fare ride offer. ${o.fare} rupees. ${o.pickup}, ${o.distanceKm} kilometres away.`,
      },
    });
  }

  // Non-urgent / engagement triggers must pass kill switch & anti-spam guardrails.
  if (isPromoPushKilled(snap.env)) {
    return candidates.length > 0
      ? { allowed: true, candidates }
      : { allowed: false, reason: 'promo_kill_switch' };
  }
  const gate = evaluateSmartPushEligibility({
    ...snap.eligibility,
    quietStart: snap.eligibility.quietStart ?? '22:30',
    quietEnd: snap.eligibility.quietEnd ?? '06:30',
    now: snap.now,
    localMinutesOfDay: snap.localMinutesOfDay,
  });
  if (!gate.allowed) {
    return candidates.length > 0
      ? { allowed: true, candidates }
      : { allowed: false, reason: 'reason' in gate ? gate.reason : 'blocked' };
  }

  const dayKey = snap.now.toISOString().slice(0, 10);
  const dedupeFor = (topic: SmartTopic) => `${snap.pilotId}:${topic}:${dayKey}`;

  // 2. Busy / Surge Zone Alert
  if (snap.busyZone && snap.busyZone.surge >= 1.2 && !snap.online) {
    const copy = pickSmartCopy('pilot.zone_busy', recentIds, {
      zone: snap.busyZone.zone,
      surge: snap.busyZone.surge,
    });
    candidates.push({
      topic: 'pilot.zone_busy',
      eventKey: 'captain.zone_busy',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: '/heatmap',
      pushConfig: {
        style: 'image',
        enabled: true,
        templateVersion: 2,
        color: '#04A353',
        channelId: 'promos',
        priority: 'high',
        sound: 'kwiqdo_ride_alert',
        actions: [{ id: 'go_online', title: 'Go Online', intent: 'open_screen' }],
      },
      meta: { smartTopic: 'pilot.zone_busy', copyId: copy.id, dedupeKey: dedupeFor('pilot.zone_busy'), timeoutAfterMs: '1200000' },
    });
  }

  // 3. Today's Bonus Progress (1–2 trips left)
  if (snap.bonusProgress) {
    const remaining = snap.bonusProgress.target - snap.bonusProgress.done;
    if (remaining >= 1 && remaining <= 2) {
      const copy = pickSmartCopy('pilot.bonus_progress', recentIds, {
        done: snap.bonusProgress.done,
        target: snap.bonusProgress.target,
        remaining,
        bonus: snap.bonusProgress.bonusAmount,
      });
      candidates.push({
        topic: 'pilot.bonus_progress',
        eventKey: 'captain.milestone_nudge',
        copyId: copy.id,
        title: copy.title,
        body: copy.body,
        deepLink: '/rewards',
        pushConfig: {
          style: 'progress',
          enabled: true,
          templateVersion: 2,
          color: '#04A353',
          channelId: 'promos',
          priority: 'default',
          sound: 'kwiqdo_chime',
          progress: {
            max: Math.max(1, snap.bonusProgress.target),
            current: Math.max(0, snap.bonusProgress.done),
            variant: 'determinate',
          },
          actions: [{ id: 'online', title: 'Keep Earning', intent: 'open_screen' }],
        },
        meta: { smartTopic: 'pilot.bonus_progress', copyId: copy.id, dedupeKey: dedupeFor('pilot.bonus_progress') },
      });
    }
  }

  // 4. Afternoon Parcel Peak (14:00 - 17:00)
  if (
    snap.parcelPeakActive &&
    snap.localMinutesOfDay >= 14 * 60 &&
    snap.localMinutesOfDay <= 17 * 60
  ) {
    const copy = pickSmartCopy('pilot.parcel_peak', recentIds);
    candidates.push({
      topic: 'pilot.parcel_peak',
      eventKey: 'captain.afternoon_parcels',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: '/(tabs)/home',
      pushConfig: {
        style: 'big_text',
        enabled: true,
        templateVersion: 2,
        color: '#0284C7',
        channelId: 'parcels',
        priority: 'default',
        sound: 'kwiqdo_arrived',
        actions: [{ id: 'open', title: 'View Parcels', intent: 'open_screen' }],
      },
      meta: { smartTopic: 'pilot.parcel_peak', copyId: copy.id, dedupeKey: dedupeFor('pilot.parcel_peak'), timeoutAfterMs: '1800000' },
    });
  }

  // 5. End-of-Day Earnings Digest (21:00 - 21:55)
  if (
    snap.todayShift &&
    snap.todayShift.trips >= 1 &&
    snap.localMinutesOfDay >= 21 * 60 &&
    snap.localMinutesOfDay <= 21 * 60 + 55
  ) {
    const copy = pickSmartCopy('pilot.daily_digest', recentIds, {
      trips: snap.todayShift.trips,
      earnings: snap.todayShift.earnings,
      bonus: snap.todayShift.bonus,
    });
    candidates.push({
      topic: 'pilot.daily_digest',
      eventKey: 'captain.weekly_recap',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: '/(tabs)/earnings',
      pushConfig: {
        style: 'inbox',
        enabled: true,
        templateVersion: 2,
        color: '#04A353',
        channelId: 'system',
        priority: 'default',
        sound: 'kwiqdo_chime',
        inboxLines: [
          `Trips completed: ${snap.todayShift.trips}`,
          `Total earned: ${formatInrPaise(Math.round(snap.todayShift.earnings * 100))}`,
          `Bonus unlocked: ${formatInrPaise(Math.round(snap.todayShift.bonus * 100))}`,
          `Current slab: ${snap.todayShift.slabLabel}`,
        ],
        actions: [{ id: 'earnings', title: 'View Earnings', intent: 'open_screen' }],
      },
      meta: { smartTopic: 'pilot.daily_digest', copyId: copy.id, dedupeKey: dedupeFor('pilot.daily_digest') },
    });
  }

  // 6. Playful Readiness Check-In (offline near usual login hour ±45m)
  if (
    !snap.online &&
    typeof snap.usualLoginMinuteOfDay === 'number' &&
    minutesDiff(snap.localMinutesOfDay, snap.usualLoginMinuteOfDay) <= 45 &&
    !candidates.some((c) => c.topic === 'pilot.zone_busy')
  ) {
    const copy = pickSmartCopy('pilot.playful_readiness', recentIds);
    candidates.push({
      topic: 'pilot.playful_readiness',
      eventKey: 'captain.morning_kickoff',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: '/(tabs)/home',
      pushConfig: {
        style: 'big_text',
        enabled: true,
        templateVersion: 2,
        color: '#04A353',
        channelId: 'promos',
        priority: 'default',
        sound: 'kwiqdo_chime',
        actions: [
          { id: 'go_online', title: 'Go Online', intent: 'open_screen' },
          { id: 'dismiss', title: 'Snooze', intent: 'dismiss' },
        ],
      },
      meta: { smartTopic: 'pilot.playful_readiness', copyId: copy.id, dedupeKey: dedupeFor('pilot.playful_readiness'), timeoutAfterMs: '3600000' },
    });
  }

  return { allowed: true, candidates };
}
