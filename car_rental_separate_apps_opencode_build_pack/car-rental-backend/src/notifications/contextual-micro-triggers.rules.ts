export interface MicroTriggerInput {
  userId: string;
  /** 0 = Sunday .. 5 = Friday .. 6 = Saturday */
  dayOfWeek: number;
  dayOfMonth: number;
  localMinutesOfDay: number;
  priceSensitive: boolean;
  sentDedupKeys?: string[];
  outboundAirportDaysAgo?: number | null;
  hexAlert?: {
    userHexId: string;
    alertHexId: string;
    zoneLabel: string;
    kind: 'rain' | 'event' | 'traffic';
  } | null;
  fareDropOff?: {
    destination: string;
    checksCount: number;
    minutesSinceLastCheck: number;
  } | null;
  favoritePilotNearby?: {
    name: string;
    rating: number;
    distanceKm: number;
  } | null;
}

export interface MicroTriggerCandidate {
  trigger:
    | 'airport_return_loop'
    | 'payday_weekend'
    | 'hex_event_rain_surge'
    | 'dropoff_recovery'
    | 'favorite_pilot_nearby';
  dedupKey: string;
  title: string;
  body: string;
  incentiveRs: number;
  deepLink: string;
}

export function evaluateContextualMicroTriggers(
  input: MicroTriggerInput,
): MicroTriggerCandidate[] {
  const dedup = new Set(input.sentDedupKeys ?? []);
  const out: MicroTriggerCandidate[] = [];

  const pushIfFresh = (item: MicroTriggerCandidate) => {
    if (!dedup.has(item.dedupKey)) {
      out.push(item);
    }
  };

  // 1. Airport / Station Return Loop (3-7 days after outbound trip)
  if (
    typeof input.outboundAirportDaysAgo === 'number' &&
    input.outboundAirportDaysAgo >= 3 &&
    input.outboundAirportDaysAgo <= 7
  ) {
    pushIfFresh({
      trigger: 'airport_return_loop',
      dedupKey: `airport_return:${input.userId}`,
      title: 'Landed back soon?',
      body: 'Pre-book your airport pickup in 1 tap and skip the queue.',
      incentiveRs: 0,
      deepLink: '/book?preset=airport_return',
    });
  }

  // 2. Payday (1st-3rd) or Friday evening weekend window (17:00-20:00)
  const isFridayEvening =
    input.dayOfWeek === 5 &&
    input.localMinutesOfDay >= 17 * 60 &&
    input.localMinutesOfDay <= 20 * 60;
  const isPaydayWindow =
    input.dayOfMonth >= 1 &&
    input.dayOfMonth <= 3 &&
    input.localMinutesOfDay >= 10 * 60 &&
    input.localMinutesOfDay <= 20 * 60;
  if (isFridayEvening || isPaydayWindow) {
    pushIfFresh({
      trigger: 'payday_weekend',
      dedupKey: isFridayEvening
        ? `friday_evening:${input.userId}:${input.dayOfMonth}`
        : `payday:${input.userId}:${input.dayOfMonth}`,
      title: isFridayEvening ? 'Weekend plans tonight?' : 'Month-start rides ready!',
      body: isFridayEvening
        ? 'Skip parking and ride easy with Kwiqdo tonight.'
        : 'Renew Pass or book your go-to rides with zero hassle.',
      incentiveRs: 0,
      deepLink: isFridayEvening ? '/book' : '/pass',
    });
  }

  // 3. Hyper-local 5km hex alert (never city-wide blast)
  if (input.hexAlert && input.hexAlert.userHexId === input.hexAlert.alertHexId) {
    pushIfFresh({
      trigger: 'hex_event_rain_surge',
      dedupKey: `hex:${input.hexAlert.alertHexId}:${input.hexAlert.kind}`,
      title:
        input.hexAlert.kind === 'rain'
          ? `Rain near ${input.hexAlert.zoneLabel}`
          : `Busy around ${input.hexAlert.zoneLabel}`,
      body: 'Book 5 minutes early to avoid longer pickup waits.',
      incentiveRs: 0,
      deepLink: '/book',
    });
  }

  // 4. Drop-off recovery (2+ checks, 12m wait; incentive ONLY if price-sensitive)
  if (
    input.fareDropOff &&
    input.fareDropOff.checksCount >= 2 &&
    input.fareDropOff.minutesSinceLastCheck >= 12
  ) {
    const incentiveRs = input.priceSensitive ? 25 : 0;
    pushIfFresh({
      trigger: 'dropoff_recovery',
      dedupKey: `dropoff:${input.userId}:${input.fareDropOff.destination}`,
      title: `Still heading to ${input.fareDropOff.destination}?`,
      body:
        incentiveRs > 0
          ? `Take ₹${incentiveRs} off if you book in the next 30 minutes.`
          : 'Fare is steady right now — tap to lock your ride.',
      incentiveRs,
      deepLink: '/book',
    });
  }

  // 5. Favorite high-rated pilot nearby (<= 2 km)
  if (
    input.favoritePilotNearby &&
    input.favoritePilotNearby.rating >= 4.8 &&
    input.favoritePilotNearby.distanceKm <= 2
  ) {
    pushIfFresh({
      trigger: 'favorite_pilot_nearby',
      dedupKey: `fav_pilot:${input.userId}:${input.favoritePilotNearby.name}`,
      title: `Your ${input.favoritePilotNearby.rating}★ pilot ${input.favoritePilotNearby.name} is nearby`,
      body: `Only ${input.favoritePilotNearby.distanceKm} km away — tap to book now.`,
      incentiveRs: 0,
      deepLink: '/book',
    });
  }

  return out;
}
