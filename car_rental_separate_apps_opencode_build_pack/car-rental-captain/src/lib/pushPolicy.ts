/**
 * Client-side push payload policy shared by the Kwiqdo mobile apps.
 * Pure helpers so they can be unit-tested with node --test.
 *
 * Phase 0 contract: the allow-list and route resolver mirror the backend
 * `notification-event-catalog.ts`. Both apps keep this file identical so
 * captain/customer handling never drifts from the server catalog.
 */

export type PushAudience = 'captain' | 'customer';

/**
 * Event prefixes accepted by the mobile clients. Derived from the frozen
 * server catalog (ride lifecycle, payments, rewards, payouts, offers,
 * engagement nudges, safety, chat, delivery, system) plus legacy local
 * notification prefixes. `marketing.*` is intentionally NOT allowed.
 */
export const ALLOWED_EVENT_PREFIXES = [
  'ride.',
  'payment.',
  'savings.',
  'discount.',
  'pass.',
  'referral.',
  'tier.',
  'streak.',
  'commute.',
  'favorite_captain.',
  'rewards',
  'safety.',
  'sos',
  'dispute.',
  'rating.',
  'chat',
  'delivery.',
  'offer.',
  'job.',
  'payout.',
  'earnings.',
  'advance.',
  'milestone.',
  'commission.',
  'free_day.',
  'captain.',
  'shift.',
  'system.',
  'inbox.',
  'promo.',
  'zone.',
] as const;

function asRecord(data: unknown): Record<string, unknown> {
  return data && typeof data === 'object' && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : {};
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function pushEventName(data: unknown): string {
  const record = asRecord(data);
  return (
    readString(record.event) ||
    readString(record.type) ||
    readString(record.notificationType) ||
    readString(record.category) ||
    ''
  ).toLowerCase();
}

export function isAllowedPushEvent(data: unknown): boolean {
  const event = pushEventName(data);
  if (!event) return true; // local app-generated notifications carry no event type
  return (ALLOWED_EVENT_PREFIXES as readonly string[]).some(
    (prefix) => event === prefix || event.startsWith(prefix),
  );
}

/** Foreground display decision: unknown event types are suppressed. */
export function shouldDisplayPush(data: unknown): boolean {
  return isAllowedPushEvent(data);
}

function safeId(value: unknown): string | null {
  const raw = readString(value);
  if (!raw) return null;
  return /^[A-Za-z0-9_-]{1,80}$/.test(raw) ? raw : null;
}

function pickId(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const id = safeId(record[key]);
    if (id) return id;
  }
  return null;
}

/**
 * Customer deep links (`kwiqdo://…`, legacy `wheelhouse://…` alias):
 *  - ride/{id}, ride/{id}/payment, ride/{id}/receipt, ride/{id}/chat
 *  - ride/sos/{id}, ride/scheduled
 *  - parcel/{id}, rewards, pass, invite?code=, inbox, support,
 *    settings/notifications, book?repeat=last|reverse&captainId=&schedule=15m
 */
function customerDeepLinkRoute(rawDeepLink: string, event: string): string | null {
  const raw = String(rawDeepLink ?? '').trim();
  const deepLink = raw.toLowerCase();
  if (!deepLink) return null;
  if (deepLink.includes('book')) {
    const repeatMatch = /[?&]repeat=(reverse|last)\b/.exec(deepLink);
    const scheduleMatch = /[?&]schedule=(15m)\b/.exec(deepLink);
    const captainMatch = /[?&]captainid=([a-z0-9_-]{1,80})\b/.exec(deepLink);
    const repeat = repeatMatch?.[1] ?? (event.includes('evening') ? 'reverse' : 'last');
    const params = [`repeat=${repeat}`];
    if (scheduleMatch?.[1]) params.push(`schedule=${scheduleMatch[1]}`);
    if (captainMatch?.[1]) params.push(`captainId=${captainMatch[1]}`);
    return `/book?${params.join('&')}`;
  }
  if (deepLink.includes('ride/scheduled')) return '/ride/scheduled';
  const sosMatch = /(?:^|\/\/)ride\/sos\/([A-Za-z0-9_-]{1,80})(?:[/?#]|$)/i.exec(raw);
  if (sosMatch) return `/ride/sos/${sosMatch[1]}`;
  const rideMatch = /(?:^|\/\/)ride\/([A-Za-z0-9_-]{1,80})(?:\/(receipt|payment|chat))?(?:[/?#]|$)/i.exec(
    raw,
  );
  if (rideMatch && rideMatch[1].toLowerCase() !== 'scheduled' && rideMatch[1].toLowerCase() !== 'sos') {
    const id = rideMatch[1];
    const sub = (rideMatch[2] ?? '').toLowerCase();
    if (sub === 'receipt') return `/ride/receipt/${id}`;
    if (sub === 'payment') return `/ride/payment/${id}`;
    if (sub === 'chat') return `/ride/chat/${id}`;
    return `/ride/active?rideId=${encodeURIComponent(id)}`;
  }
  const parcelMatch = /(?:^|\/\/)parcel\/([A-Za-z0-9_-]{1,80})(?:[/?#]|$)/i.exec(raw);
  if (parcelMatch) return `/parcel/${parcelMatch[1]}`;
  if (deepLink.includes('rewards') || deepLink.includes('savings')) return '/rewards';
  if (deepLink.includes('pass')) return '/pass';
  if (deepLink.includes('invite')) {
    const codeMatch = /[?&]code=([a-z0-9]{4,32})\b/.exec(deepLink);
    return codeMatch?.[1] ? `/invite?code=${codeMatch[1].toUpperCase()}` : '/invite';
  }
  if (deepLink.includes('notification-preferences') || deepLink.includes('settings/notifications')) {
    return '/settings/notifications';
  }
  if (deepLink.includes('inbox')) return '/inbox';
  if (deepLink.includes('support')) return '/support';
  return null;
}

/**
 * Map a notification data payload to an in-app route for the given audience.
 * Returns null when the payload does not map to a known screen (the app then
 * simply opens on its default screen).
 */
export function resolveNotificationRoute(
  audience: PushAudience,
  data: unknown,
): string | null {
  const record = asRecord(data);
  const event = pushEventName(record);
  const rideId = pickId(record, ['rideId', 'ride_id']);
  const jobId = pickId(record, ['jobId', 'job_id']);
  const parcelId = pickId(record, ['parcelId', 'parcel_id']);
  const offerId = pickId(record, ['offerId', 'offer_id']);
  const rawDeepLink = readString(record.deepLink || record.deeplink);
  const deepLink = rawDeepLink.toLowerCase();
  const wantsFreeDay =
    deepLink.includes('free-day') ||
    deepLink.includes('free_day') ||
    deepLink.includes('wallet');
  const wantsRewards =
    deepLink.includes('rewards') ||
    deepLink.includes('/milestones') ||
    deepLink.includes('milestones') ||
    deepLink.includes('savings');

  if (audience === 'captain') {
    // Deep links (`kwiqdo-captain://…`, legacy `wheelhouse-captain://…` alias)
    if (deepLink.includes('://offer')) return '/offer';
    if (deepLink.includes('://advances')) return '/advances';
    if (deepLink.includes('://shift-planner') || deepLink.includes('://plan')) return '/shift-planner';
    if (deepLink.includes('://earnings')) return '/(tabs)/earnings';
    if (deepLink.includes('://kyc')) return '/kyc';
    if (deepLink.includes('://rewards/free-day') || deepLink.includes('://wallet')) {
      return '/rewards/free-day';
    }
    if (deepLink.includes('://rewards') || deepLink.includes('://milestones')) return '/milestones';
    if (deepLink.includes('://inbox')) return '/inbox';
    if (deepLink.includes('://support')) return '/support';
    if (deepLink.includes('://home')) return '/(tabs)/home';
    if (deepLink.includes('://jobs') || deepLink.includes('://job-history')) return '/job-history';
    const chatMatch = /(?:^|\/\/)chat\/([A-Za-z0-9_-]{1,80})(?:[/?#]|$)/i.exec(rawDeepLink);
    if (chatMatch) return `/chat/${chatMatch[1]}`;
    const rideMatch = /(?:^|\/\/)ride\/([A-Za-z0-9_-]{1,80})(?:[/?#]|$)/i.exec(rawDeepLink);
    if (rideMatch && rideMatch[1].toLowerCase() !== 'scheduled') {
      return `/active-ride?rideId=${encodeURIComponent(rideMatch[1])}`;
    }
    // Event fallbacks
    if (wantsFreeDay) return '/rewards/free-day';
    if (wantsRewards) return '/milestones';
    if (event.startsWith('captain.morning_kickoff') || event.startsWith('captain.zone_busy')) {
      return '/(tabs)/home';
    }
    if (event.startsWith('captain.afternoon_parcels')) return '/job-history';
    if (event.startsWith('delivery.offer')) return '/job-history';
    if (event.startsWith('shift.')) return '/shift-planner';
    if (event.startsWith('advance.')) return '/advances';
    if (event.startsWith('captain.weekly_recap') || event.startsWith('earnings.')) {
      return '/(tabs)/earnings';
    }
    if (event.startsWith('system.') && event.includes('kyc_action')) return '/kyc';
    if (event.startsWith('system.')) return '/(tabs)/home';
    if (event.startsWith('dispute.')) return '/support';
    if (event.startsWith('rating.')) {
      return rideId ? `/active-ride?rideId=${encodeURIComponent(rideId)}` : null;
    }
    if (event.startsWith('tier.') || event.startsWith('loyalty.') || event.startsWith('referral.')) {
      return '/milestones';
    }
    if (event.startsWith('captain.milestone_nudge')) return '/milestones';
    if (event.startsWith('captain.free_day_expiry')) return '/rewards/free-day';
    if (event.includes('free_day') || event.includes('free-day') || event.includes('expiry')) {
      return '/rewards/free-day';
    }
    if (
      event.includes('milestone') ||
      event.includes('reward') ||
      event.includes('commission') ||
      event.includes('slab')
    ) {
      return '/milestones';
    }
    if (event.includes('job') && event.includes('offer')) return '/(tabs)/home';
    if (event.includes('offer') || offerId) return '/offer';
    if (event.includes('chat')) {
      if (rideId) return `/chat/${rideId}`;
      if (jobId) return '/delivery-job';
    }
    if (event.includes('job') || jobId) return '/delivery-job';
    if (event.includes('ride') || rideId) {
      return rideId
        ? `/active-ride?rideId=${encodeURIComponent(rideId)}`
        : '/(tabs)/home';
    }
    if (event.includes('sos') || event.includes('support')) return '/support';
    if (event.includes('inbox') || event.includes('notification')) return '/inbox';
    if (event.includes('earnings') || event.includes('payout')) return '/(tabs)/earnings';
    return null;
  }

  // Customer audience — deep links (`kwiqdo://…`, legacy `wheelhouse://…` alias) first
  const deepLinkRoute = customerDeepLinkRoute(rawDeepLink, event);
  if (deepLinkRoute) return deepLinkRoute;
  if (
    event.includes('scheduled_reminder') ||
    event.startsWith('ride.scheduled') ||
    event.startsWith('ride.recurring')
  ) {
    return '/ride/scheduled';
  }
  if (event.startsWith('commute.') || event.startsWith('favorite_captain.')) {
    return event.includes('evening') ? '/book?repeat=reverse' : '/book?repeat=last';
  }
  if (
    event.startsWith('discount.') ||
    event.startsWith('rewards.') ||
    event.startsWith('savings.') ||
    event.startsWith('tier.') ||
    event.startsWith('streak.')
  ) {
    return '/rewards';
  }
  if (event.startsWith('pass.')) return '/pass';
  if (event.startsWith('inbox.')) return '/inbox';
  if (event.startsWith('referral.')) return '/invite';
  if (event.startsWith('dispute.')) return '/support';
  if (event.startsWith('rating.')) {
    return rideId ? `/ride/receipt/${encodeURIComponent(rideId)}` : '/rewards';
  }
  if (event.startsWith('safety.') && rideId) return `/ride/sos/${rideId}`;
  if (wantsRewards) return '/rewards';
  if (event.includes('chat') && rideId) return `/ride/chat/${rideId}`;
  if (event.includes('sos') && rideId) return `/ride/sos/${rideId}`;
  if (event.startsWith('split') && rideId) return `/ride/payment/${rideId}`;
  if ((event.startsWith('ride.split') || event.includes('split_')) && rideId) {
    return `/ride/payment/${rideId}`;
  }
  if (event.includes('payment') && rideId) return `/ride/payment/${rideId}`;
  if ((event.includes('parcel') || event.startsWith('delivery.')) && (parcelId || jobId)) {
    return `/parcel/${encodeURIComponent(parcelId || jobId || '')}`;
  }
  if (event.includes('no_driver')) return '/book?repeat=last';
  if (event.includes('ride') && rideId) return `/ride/active?rideId=${encodeURIComponent(rideId)}`;
  if (
    event.includes('savings') ||
    event.includes('cashback') ||
    event.includes('discount') ||
    event.includes('reward') ||
    event.includes('milestone') ||
    event.includes('unlock')
  ) {
    return '/rewards';
  }
  if (event.includes('pass')) return '/pass';
  return null;
}
