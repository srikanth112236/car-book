import { BadRequestException } from '@nestjs/common';

export type DeliveryNotificationChannel = 'in_app' | 'ws' | 'push' | 'sms' | 'whatsapp';
export type DeliveryNotificationAudience = 'customer' | 'rider' | 'admin';
export type DeliveryNotificationPriority = 'normal' | 'high' | 'critical';

export interface DeliveryNotificationRule {
  channels: DeliveryNotificationChannel[];
  optionalChannels?: DeliveryNotificationChannel[];
  priority: DeliveryNotificationPriority;
  /** Push payload is data-only high priority (offer full-screen/local notification). */
  pushDataOnly?: boolean;
  sound?: boolean;
  /** Optional TTL for expiring notifications (offers etc). */
  ttlSec?: number;
  deepLink?: string | ((payload: Record<string, any>) => string | undefined);
}

export interface DeliveryNotificationEventDefinition {
  key: string;
  title: string;
  description: string;
  rules: Partial<Record<DeliveryNotificationAudience, DeliveryNotificationRule>>;
}

function jobLink(payload: Record<string, any>): string | undefined {
  const jobId = String(payload.jobId || '').trim();
  return jobId ? `/rider/jobs/${jobId}` : '/rider/jobs/active';
}

function customerTrackingLink(payload: Record<string, any>): string | undefined {
  const token = String(payload.trackingToken || '').trim();
  if (token) return `/delivery/track/${encodeURIComponent(token)}`;
  const jobId = String(payload.jobId || '').trim();
  return jobId ? `/delivery/track/${encodeURIComponent(jobId)}` : '/delivery?tab=track';
}

function offerLink(payload: Record<string, any>): string | undefined {
  const offerId = String(payload.offerId || '').trim();
  return offerId ? `/rider/offers/${offerId}` : '/rider';
}

/**
 * Push/notification matrix (Plan Section 8.5) for delivery customers, riders
 * and ops. Channels in `channels` are required route intents; `optionalChannels`
 * are only attempted when the caller opts into fallback delivery.
 */
export const DELIVERY_NOTIFICATION_EVENTS: DeliveryNotificationEventDefinition[] = [
  {
    key: 'delivery.job.booked',
    title: 'Finding a rider',
    description: 'Booking/search started; customer realtime + in-app only, never push.',
    rules: {
      customer: { channels: ['ws', 'in_app'], priority: 'normal', deepLink: customerTrackingLink },
    },
  },
  {
    key: 'delivery.offer.received',
    title: 'New delivery offer',
    description: 'Full-screen/high-priority offer push + WS modal; critical data-only push + sound + TTL.',
    rules: {
      rider: {
        channels: ['push', 'ws', 'in_app'],
        priority: 'critical',
        pushDataOnly: true,
        sound: true,
        ttlSec: 60,
        deepLink: offerLink,
      },
    },
  },
  {
    key: 'delivery.offer.closed',
    title: 'Offer closed',
    description: 'Offer taken/expired/declined: rider in-app + WS only.',
    rules: {
      rider: { channels: ['ws', 'in_app'], priority: 'normal', deepLink: offerLink },
    },
  },
  {
    key: 'delivery.rider.assigned',
    title: 'Rider assigned',
    description: 'Customer push+WS+tracking link; rider push+WS assignment confirmation; SMS optional for rider.',
    rules: {
      customer: { channels: ['push', 'ws'], priority: 'high', deepLink: customerTrackingLink },
      rider: {
        channels: ['push', 'ws'],
        optionalChannels: ['sms'],
        priority: 'high',
        deepLink: jobLink,
      },
    },
  },
  {
    key: 'delivery.job.en_route_pickup',
    title: 'Rider on the way to pickup',
    description: 'Customer WS + push; rider push/WS navigation deep link.',
    rules: {
      customer: { channels: ['ws', 'push'], priority: 'normal', deepLink: customerTrackingLink },
      rider: { channels: ['push', 'ws'], priority: 'high', deepLink: jobLink },
    },
  },
  {
    key: 'delivery.job.arrived_pickup',
    title: 'Rider arrived at pickup',
    description: 'Customer WS + push; rider push/WS pickup OTP prompt.',
    rules: {
      customer: { channels: ['ws', 'push'], priority: 'high', deepLink: customerTrackingLink },
      rider: { channels: ['push', 'ws'], priority: 'high', deepLink: jobLink },
    },
  },
  {
    key: 'delivery.job.picked_up',
    title: 'Parcel picked up',
    description: 'Customer push + WS.',
    rules: {
      customer: { channels: ['push', 'ws'], priority: 'normal', deepLink: customerTrackingLink },
    },
  },
  {
    key: 'delivery.job.in_transit',
    title: 'Parcel in transit',
    description: 'Customer push + WS.',
    rules: {
      customer: { channels: ['push', 'ws'], priority: 'normal', deepLink: customerTrackingLink },
    },
  },
  {
    key: 'delivery.job.arrived_drop',
    title: 'Rider arrived at drop',
    description: 'Customer push + WS; rider push/WS drop OTP prompt.',
    rules: {
      customer: { channels: ['push', 'ws'], priority: 'high', deepLink: customerTrackingLink },
      rider: { channels: ['push', 'ws'], priority: 'high', deepLink: jobLink },
    },
  },
  {
    key: 'delivery.job.delivered',
    title: 'Delivery completed',
    description: 'Customer push + WS receipt/rating prompt; rider push/WS earnings prompt.',
    rules: {
      customer: { channels: ['push', 'ws'], priority: 'high', deepLink: customerTrackingLink },
      rider: { channels: ['push', 'ws'], priority: 'normal', deepLink: jobLink },
    },
  },
  {
    key: 'delivery.job.no_rider_found',
    title: 'No rider found',
    description: 'Customer push + WS; ops/admin push + WS support action.',
    rules: {
      customer: { channels: ['push', 'ws'], priority: 'high', deepLink: customerTrackingLink },
      admin: { channels: ['push', 'ws'], priority: 'high', deepLink: '/admin/delivery/ops' },
    },
  },
  {
    key: 'delivery.rider.subscription_expiring',
    title: 'Rider plan expiring soon',
    description: 'Rider push + WS + in-app subscription expiry reminder (D-3/D-1/D0).',
    rules: {
      rider: {
        channels: ['push', 'ws', 'in_app'],
        priority: 'high',
        deepLink: () => '/rider/subscription',
      },
    },
  },
  {
    key: 'delivery.rider.subscription_expired',
    title: 'Rider plan expired',
    description: 'Rider push + WS + in-app subscription expired notice.',
    rules: {
      rider: {
        channels: ['push', 'ws', 'in_app'],
        priority: 'high',
        deepLink: () => '/rider/subscription',
      },
    },
  },
  {
    key: 'delivery.rider.document_expiring',
    title: 'Rider document expiring',
    description: 'Rider push + in-app document expiry reminder (D-30/D-7/D-1).',
    rules: {
      rider: {
        channels: ['push', 'in_app'],
        priority: 'normal',
        deepLink: () => '/rider/documents',
      },
    },
  },
  {
    key: 'delivery.otp.fallback',
    title: 'Delivery OTP / tracking link',
    description: 'Non-app fallback via SMS / WhatsApp DLT templates for customer and rider.',
    rules: {
      customer: { channels: ['sms', 'whatsapp'], priority: 'high' },
      rider: { channels: ['sms', 'whatsapp'], priority: 'high' },
    },
  },
  {
    key: 'delivery.payment.success',
    title: 'Payment successful',
    description: 'Rider push + WS with invoice link.',
    rules: {
      rider: {
        channels: ['push', 'ws'],
        priority: 'normal',
        deepLink: (payload) =>
          payload.invoiceId ? `/rider/invoices/${String(payload.invoiceId)}` : '/rider/subscription',
      },
    },
  },
  {
    key: 'delivery.payment.failed',
    title: 'Payment failed',
    description: 'Rider push + WS with retry/invoice link.',
    rules: {
      rider: {
        channels: ['push', 'ws'],
        priority: 'high',
        deepLink: (payload) =>
          payload.invoiceId ? `/rider/invoices/${String(payload.invoiceId)}` : '/rider/subscription',
      },
    },
  },
  {
    key: 'delivery.job.reassigned',
    title: 'Delivery job reassigned',
    description: 'Existing dispatch-ops event: rider push/WS/in-app, customer push/WS.',
    rules: {
      customer: { channels: ['push', 'ws'], priority: 'high', deepLink: customerTrackingLink },
      rider: { channels: ['push', 'ws', 'in_app'], priority: 'high', deepLink: jobLink },
    },
  },
  {
    key: 'delivery.job.redispatched',
    title: 'Delivery re-dispatch started',
    description: 'Existing dispatch-ops event: customer push + WS.',
    rules: {
      customer: { channels: ['push', 'ws'], priority: 'normal', deepLink: customerTrackingLink },
    },
  },
  {
    key: 'delivery.dispute.opened',
    title: 'Dispute opened',
    description: 'Customer/ops dispute opened: customer WS + in-app, admin queue WS + in-app alert.',
    rules: {
      customer: { channels: ['ws', 'in_app'], priority: 'high', deepLink: customerTrackingLink },
      admin: {
        channels: ['ws', 'in_app'],
        priority: 'high',
        deepLink: () => '/admin/delivery/disputes',
      },
    },
  },
  {
    key: 'delivery.dispute.updated',
    title: 'Dispute under review',
    description: 'Dispute review state updated: customer/rider WS + in-app, admin WS + in-app.',
    rules: {
      customer: { channels: ['ws', 'in_app'], priority: 'normal', deepLink: customerTrackingLink },
      rider: { channels: ['ws', 'in_app'], priority: 'normal', deepLink: jobLink },
      admin: {
        channels: ['ws', 'in_app'],
        priority: 'normal',
        deepLink: () => '/admin/delivery/disputes',
      },
    },
  },
  {
    key: 'delivery.dispute.resolved',
    title: 'Dispute resolved',
    description: 'Dispute resolution/refund decision: customer push + WS + in-app, rider WS + in-app.',
    rules: {
      customer: { channels: ['push', 'ws', 'in_app'], priority: 'high', deepLink: customerTrackingLink },
      rider: { channels: ['ws', 'in_app'], priority: 'normal', deepLink: jobLink },
    },
  },
  {
    key: 'delivery.dispute.sla_breached',
    title: 'Dispute SLA breached',
    description: 'Dispute past its support SLA deadline: admin queue WS + in-app alert.',
    rules: {
      admin: {
        channels: ['ws', 'in_app'],
        priority: 'high',
        deepLink: () => '/admin/delivery/disputes',
      },
    },
  },
  {
    key: 'delivery.rider.penalty_created',
    title: 'Penalty applied',
    description: 'Rider penalty applied through policy/ledger: rider push + WS + persisted in-app.',
    rules: {
      rider: {
        channels: ['push', 'ws', 'in_app'],
        priority: 'high',
        deepLink: () => '/rider/earnings',
      },
    },
  },
  {
    key: 'delivery.rider.penalty_appealed',
    title: 'Penalty appeal filed',
    description: 'Rider appealed a penalty: admin queue WS + in-app review alert.',
    rules: {
      admin: {
        channels: ['ws', 'in_app'],
        priority: 'normal',
        deepLink: () => '/admin/riders',
      },
    },
  },
  {
    key: 'delivery.rider.penalty_resolved',
    title: 'Penalty appeal resolved',
    description: 'Admin resolved a penalty appeal (upheld/waived): rider push + WS + persisted in-app.',
    rules: {
      rider: {
        channels: ['push', 'ws', 'in_app'],
        priority: 'high',
        deepLink: () => '/rider/earnings',
      },
    },
  },
  {
    key: 'milestone.unlocked',
    title: 'Reward unlocked',
    description: 'Pilot milestone reward unlocked (bonus credited or free-day credit issued): rider push + WS + in-app.',
    rules: {
      rider: {
        channels: ['push', 'ws', 'in_app'],
        priority: 'high',
        deepLink: (payload) => String(payload.deepLink || '/rider/rewards'),
      },
    },
  },
];

export const DELIVERY_NOTIFICATION_MATRIX: Record<string, DeliveryNotificationEventDefinition> =
  Object.fromEntries(DELIVERY_NOTIFICATION_EVENTS.map((definition) => [definition.key, definition]));

export interface ResolvedDeliveryNotificationRoute {
  event: string;
  title: string;
  audience: DeliveryNotificationAudience;
  channels: DeliveryNotificationChannel[];
  optionalChannels: DeliveryNotificationChannel[];
  priority: DeliveryNotificationPriority;
  pushDataOnly: boolean;
  sound: boolean;
  ttlSec?: number;
  deepLink?: string;
}

export function deliveryNotificationEventDefinition(
  event: string,
): DeliveryNotificationEventDefinition | undefined {
  return DELIVERY_NOTIFICATION_MATRIX[String(event || '').trim()];
}

export function deliveryNotificationAudiences(
  event: string,
): DeliveryNotificationAudience[] {
  const definition = deliveryNotificationEventDefinition(event);
  if (!definition) return [];
  return (Object.keys(definition.rules) as DeliveryNotificationAudience[]).filter(
    (audience) => Boolean(definition.rules[audience]),
  );
}

export function resolveDeliveryNotificationRoutes(
  event: string,
  payload: Record<string, any> = {},
): ResolvedDeliveryNotificationRoute[] {
  const key = String(event || '').trim();
  const definition = deliveryNotificationEventDefinition(key);
  if (!definition) {
    throw new BadRequestException(`Unknown delivery notification event '${key}'`);
  }
  const routes: ResolvedDeliveryNotificationRoute[] = [];
  for (const audience of ['customer', 'rider', 'admin'] as DeliveryNotificationAudience[]) {
    const rule = definition.rules[audience];
    if (!rule) continue;
    const deepLink =
      typeof rule.deepLink === 'function'
        ? rule.deepLink(payload)
        : typeof rule.deepLink === 'string'
          ? rule.deepLink
          : undefined;
    routes.push({
      event: key,
      title: definition.title,
      audience,
      channels: [...new Set(rule.channels)],
      optionalChannels: [...new Set(rule.optionalChannels ?? [])],
      priority: rule.priority,
      pushDataOnly: Boolean(rule.pushDataOnly),
      sound: Boolean(rule.sound),
      ...(rule.ttlSec !== undefined ? { ttlSec: rule.ttlSec } : {}),
      ...(deepLink ? { deepLink } : {}),
    });
  }
  return routes;
}

export function resolveDeliveryNotificationRoute(
  event: string,
  audience: DeliveryNotificationAudience,
  payload: Record<string, any> = {},
): ResolvedDeliveryNotificationRoute | null {
  return (
    resolveDeliveryNotificationRoutes(event, payload).find((route) => route.audience === audience) ??
    null
  );
}
