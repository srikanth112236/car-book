import type { RichPushConfig } from '../../../wheelhouse-shared/notifications/rich-push';
import {
  buildPromoDedupeKey,
  isPromoPushKilled,
} from './budget-fatigue-guard.rules';
import { pickSmartCopy, type SmartTopic } from './smart-copy-pool';
import {
  evaluateSmartPushEligibility,
  type SmartEligibilityInput,
} from './smart-engagement.rules';

export interface CustomerActivitySnapshot {
  userId: string;
  now: Date;
  localMinutesOfDay: number;
  locationPermissionGranted: boolean;
  /** Top recurring route detected from booking history. */
  habitRoute?: {
    destination: string;
    count: number;
    usualMinuteOfDay: number;
    etaMin: number;
  };
  /** Nearest saved/frequent pickup if location permission is granted. */
  nearbyPlace?: {
    name: string;
    distanceKm: number;
  };
  daysSinceLastRide: number;
  todaySummary?: {
    rides: number;
    spent: number;
    saved: number;
  };
  recentFareChecks?: {
    destination: string;
    count: number;
    withinMinutes: number;
  };
  weatherAlert?: {
    zone: string;
    raining: boolean;
    demandSpike: boolean;
  };
  recentCopyIds?: string[];
  env?: NodeJS.ProcessEnv;
  eligibility: Omit<SmartEligibilityInput, 'now' | 'localMinutesOfDay'>;
}

export interface CustomerSmartTriggerCandidate {
  topic: SmartTopic;
  eventKey: string;
  copyId: string;
  title: string;
  body: string;
  deepLink: string;
  pushConfig: RichPushConfig;
  meta: Record<string, string>;
}

function haversineMinutesDiff(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, 1440 - diff);
}

export function evaluateCustomerSmartTriggers(
  snap: CustomerActivitySnapshot,
): { allowed: true; candidates: CustomerSmartTriggerCandidate[] } | { allowed: false; reason: string } {
  if (isPromoPushKilled(snap.env)) {
    return { allowed: false, reason: 'promo_kill_switch' };
  }
  const gate = evaluateSmartPushEligibility({
    ...snap.eligibility,
    quietStart: snap.eligibility.quietStart ?? '22:00',
    quietEnd: snap.eligibility.quietEnd ?? '08:00',
    now: snap.now,
    localMinutesOfDay: snap.localMinutesOfDay,
  });
  if (!gate.allowed) {
    return { allowed: false, reason: 'reason' in gate ? gate.reason : 'blocked' };
  }

  const dedupeFor = (topic: SmartTopic) => buildPromoDedupeKey(topic, snap.userId, snap.now);

  const recentIds = snap.recentCopyIds ?? [];
  const candidates: CustomerSmartTriggerCandidate[] = [];

  // 1. Regular Route Habit (>= 3 trips around same hour ±45m)
  if (
    snap.habitRoute &&
    snap.habitRoute.count >= 3 &&
    haversineMinutesDiff(snap.localMinutesOfDay, snap.habitRoute.usualMinuteOfDay) <= 45
  ) {
    const copy = pickSmartCopy('customer.habit_route', recentIds, {
      destination: snap.habitRoute.destination,
      eta: snap.habitRoute.etaMin,
    });
    candidates.push({
      topic: 'customer.habit_route',
      eventKey: 'commute.morning',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: '/book',
      pushConfig: {
        style: 'big_text',
        enabled: true,
        templateVersion: 2,
        color: '#04A353',
        channelId: 'promos',
        priority: 'default',
        sound: 'kwiqdo_chime',
        actions: [
          { id: 'book', title: 'Book Now', intent: 'open_screen' },
          { id: 'dismiss', title: 'Later', intent: 'dismiss' },
        ],
      },
      meta: { smartTopic: 'customer.habit_route', copyId: copy.id, dedupeKey: dedupeFor('customer.habit_route'), timeoutAfterMs: '2700000' },
    });
  }

  // 2. Proximity to saved/frequent place (strictly requires location permission)
  if (
    snap.locationPermissionGranted &&
    snap.nearbyPlace &&
    snap.nearbyPlace.distanceKm <= 0.8
  ) {
    const copy = pickSmartCopy('customer.proximity_place', recentIds, {
      place: snap.nearbyPlace.name,
    });
    candidates.push({
      topic: 'customer.proximity_place',
      eventKey: 'favorite_captain.nearby',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: '/book',
      pushConfig: {
        style: 'text',
        enabled: true,
        templateVersion: 2,
        color: '#04A353',
        channelId: 'promos',
        priority: 'default',
        sound: 'kwiqdo_chime',
        actions: [{ id: 'book', title: 'Book Ride', intent: 'open_screen' }],
      },
      meta: { smartTopic: 'customer.proximity_place', copyId: copy.id, dedupeKey: dedupeFor('customer.proximity_place'), timeoutAfterMs: '1800000' },
    });
  }

  // 3. Incomplete Booking Nudge (>= 2 fare checks within 20 min)
  if (
    snap.recentFareChecks &&
    snap.recentFareChecks.count >= 2 &&
    snap.recentFareChecks.withinMinutes <= 20
  ) {
    const copy = pickSmartCopy('customer.incomplete_booking', recentIds, {
      destination: snap.recentFareChecks.destination,
    });
    candidates.push({
      topic: 'customer.incomplete_booking',
      eventKey: 'discount.reminder',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: '/book',
      pushConfig: {
        style: 'big_text',
        enabled: true,
        templateVersion: 2,
        color: '#04A353',
        channelId: 'promos',
        priority: 'default',
        sound: 'kwiqdo_chime',
        actions: [{ id: 'book', title: 'Lock Fare', intent: 'open_screen' }],
      },
      meta: { smartTopic: 'customer.incomplete_booking', copyId: copy.id, timeoutAfterMs: '1800000' },
    });
  }

  // 4. Weather / Rain Surge Early Tip
  if (snap.weatherAlert && (snap.weatherAlert.raining || snap.weatherAlert.demandSpike)) {
    const copy = pickSmartCopy('customer.weather_surge', recentIds, {
      zone: snap.weatherAlert.zone,
    });
    candidates.push({
      topic: 'customer.weather_surge',
      eventKey: 'discount.reminder',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: '/book',
      pushConfig: {
        style: 'big_text',
        enabled: true,
        templateVersion: 2,
        color: '#D97706',
        channelId: 'promos',
        priority: 'default',
        sound: 'kwiqdo_chime',
        actions: [{ id: 'book', title: 'Book Early', intent: 'open_screen' }],
      },
      meta: { smartTopic: 'customer.weather_surge', copyId: copy.id, timeoutAfterMs: '1800000' },
    });
  }

  // 5. Daily Spend & Savings Digest (8:00 PM - 9:15 PM window)
  if (
    snap.todaySummary &&
    snap.todaySummary.rides >= 1 &&
    snap.localMinutesOfDay >= 20 * 60 &&
    snap.localMinutesOfDay <= 21 * 60 + 15
  ) {
    const copy = pickSmartCopy('customer.daily_digest', recentIds, {
      rides: snap.todaySummary.rides,
      spent: snap.todaySummary.spent,
      saved: snap.todaySummary.saved,
    });
    candidates.push({
      topic: 'customer.daily_digest',
      eventKey: 'rewards.weekly_recap',
      copyId: copy.id,
      title: copy.title,
      body: copy.body,
      deepLink: '/rewards',
      pushConfig: {
        style: 'inbox',
        enabled: true,
        templateVersion: 2,
        color: '#04A353',
        channelId: 'promos',
        priority: 'default',
        sound: 'kwiqdo_chime',
        inboxLines: [
          `Rides completed: ${snap.todaySummary.rides}`,
          `Total spent: ₹${snap.todaySummary.spent}`,
          `Total saved: ₹${snap.todaySummary.saved}`,
        ],
        actions: [{ id: 'open', title: 'View Savings', intent: 'open_screen' }],
      },
      meta: { smartTopic: 'customer.daily_digest', copyId: copy.id },
    });
  }

  // 6. Playful Random Check-In (idle 2-5 days, midday/evening)
  if (
    candidates.length === 0 &&
    snap.daysSinceLastRide >= 2 &&
    snap.daysSinceLastRide <= 5 &&
    snap.localMinutesOfDay >= 11 * 60 &&
    snap.localMinutesOfDay <= 19 * 60
  ) {
    const copy = pickSmartCopy('customer.playful_checkin', recentIds);
    candidates.push({
      topic: 'customer.playful_checkin',
      eventKey: 'commute.evening',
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
          { id: 'explore', title: 'Book Ride', intent: 'open_screen' },
          { id: 'dismiss', title: 'Not Today', intent: 'dismiss' },
        ],
      },
      meta: { smartTopic: 'customer.playful_checkin', copyId: copy.id, timeoutAfterMs: '3600000' },
    });
  }

  return { allowed: true, candidates };
}
