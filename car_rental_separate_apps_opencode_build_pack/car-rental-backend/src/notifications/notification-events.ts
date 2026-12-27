/**
 * Single notification/event catalogue.
 *
 * Every domain event that can create a notification lives here, together with
 * its fallback title, audience, planned channels, priority and deep link.
 * The runtime whitelist, event subscriber, direct notifiers and tests all read
 * from this file so the old three-list drift cannot come back.
 */

export type NotificationChannel = 'in-app' | 'email' | 'sms' | 'whatsapp' | 'push';
export type NotificationPriority = 'low' | 'normal' | 'high' | 'critical';
export type NotificationAudience =
  | 'company'
  | 'customer'
  | 'assignee'
  | 'driver'
  | 'seller'
  | 'admins';

export type NotificationCategory =
  | 'security'
  | 'platform'
  | 'crm'
  | 'booking'
  | 'dispatch'
  | 'inspection'
  | 'fleet'
  | 'finance'
  | 'contract'
  | 'subscription'
  | 'support'
  | 'approval'
  | 'marketing'
  | 'marketplace';

export interface NotificationEventDefinition {
  key: string;
  category: NotificationCategory;
  title: string;
  audiences: NotificationAudience[];
  priority: NotificationPriority;
  /** Planned multi-channel fan-out metadata; N1 auto delivery is in-app. */
  defaultChannels: NotificationChannel[];
  /** Whether EventsService.publish() should create in-app notifications. */
  notifyOnPublish: boolean;
  /** Whether this key is a real domain event (used to sync DOMAIN_EVENTS). */
  domainEvent: boolean;
  deepLink?: (payload: Record<string, any>) => string | undefined;
  bodyFrom?: (payload: Record<string, any>) => string | undefined;
}

type EventInput = Pick<NotificationEventDefinition, 'key' | 'category' | 'title' | 'audiences'> &
  Partial<Omit<NotificationEventDefinition, 'key' | 'category' | 'title' | 'audiences'>>;

function defineEvent(input: EventInput): NotificationEventDefinition {
  return {
    priority: 'normal',
    defaultChannels: ['in-app'],
    notifyOnPublish: true,
    domainEvent: true,
    ...input,
  };
}

const bookingLink = (p: Record<string, any>) =>
  p.bookingId ? `/admin/bookings/${p.bookingId}` : undefined;
const leadLink = (p: Record<string, any>) =>
  p.leadId ? `/admin/leads/${p.leadId}` : undefined;
const paymentLink = (p: Record<string, any>) =>
  p.paymentId ? `/admin/payments/${p.paymentId}` : '/admin/finance';
const invoiceLink = (p: Record<string, any>) =>
  p.invoiceId ? `/admin/invoices/${p.invoiceId}` : '/admin/finance';

export const NOTIFICATION_EVENTS: NotificationEventDefinition[] = [
  // ---- Leads / CRM ----
  defineEvent({
    key: 'lead.created',
    category: 'crm',
    title: 'New lead received',
    audiences: ['assignee'], // falls back to company-wide when unassigned
    defaultChannels: ['in-app', 'push'],
    deepLink: leadLink,
  }),
  defineEvent({
    key: 'lead.assigned',
    category: 'crm',
    title: 'Lead assigned to you',
    audiences: ['assignee'],
    defaultChannels: ['in-app', 'push', 'email'],
    deepLink: leadLink,
  }),
  defineEvent({
    key: 'lead.status_changed',
    category: 'crm',
    title: 'Lead status updated',
    audiences: ['assignee'],
    deepLink: leadLink,
  }),
  defineEvent({
    key: 'lead.note_added',
    category: 'crm',
    title: 'New note added to lead',
    audiences: ['assignee'],
    deepLink: leadLink,
  }),
  defineEvent({
    key: 'lead.followup_completed',
    category: 'crm',
    title: 'Lead follow-up completed',
    audiences: ['assignee'],
    deepLink: leadLink,
  }),
  defineEvent({
    key: 'followup.due',
    category: 'crm',
    title: 'Follow-up due',
    audiences: ['assignee'],
    priority: 'high',
    defaultChannels: ['in-app', 'push', 'email'],
    deepLink: leadLink,
  }),
  defineEvent({
    key: 'review.requested',
    category: 'crm',
    title: 'Review requested',
    audiences: ['customer'],
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: () => '/customer/bookings',
  }),
  defineEvent({
    key: 'marketing.promotional_offer',
    category: 'marketing',
    title: 'Special promotional offer',
    audiences: ['customer'],
    defaultChannels: ['email', 'sms', 'whatsapp', 'in-app'],
    notifyOnPublish: false,
    domainEvent: false,
  }),

  // ---- Quotes / bookings ----
  defineEvent({
    key: 'quote.sent',
    category: 'booking',
    title: 'Quote sent',
    audiences: ['company'],
    deepLink: (p) => (p.leadId ? `/admin/leads/${p.leadId}` : '/admin/bookings'),
  }),
  defineEvent({
    key: 'quote.accepted',
    category: 'booking',
    title: 'Quote accepted',
    audiences: ['company'],
    priority: 'high',
    deepLink: (p) => (p.leadId ? `/admin/leads/${p.leadId}` : '/admin/bookings'),
  }),
  defineEvent({
    key: 'booking.created',
    category: 'booking',
    title: 'New booking created',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email', 'whatsapp'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.confirmed',
    category: 'booking',
    title: 'Booking confirmed',
    audiences: ['company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'email', 'sms', 'whatsapp'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.cancelled',
    category: 'booking',
    title: 'Booking cancelled',
    audiences: ['company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'email', 'sms', 'whatsapp'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.status_changed',
    category: 'booking',
    title: 'Booking status updated',
    audiences: ['company'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.no_show',
    category: 'booking',
    title: 'Booking marked No Show',
    audiences: ['company', 'customer'],
    priority: 'high',
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.rescheduled',
    category: 'booking',
    title: 'Booking rescheduled',
    audiences: ['company', 'customer', 'driver'],
    priority: 'high',
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.waitlist_offered',
    category: 'booking',
    title: 'Waitlisted slot available',
    audiences: ['company'],
    priority: 'high',
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.assets_released',
    category: 'booking',
    title: 'Booking assets released',
    audiences: ['company'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.delivery_updated',
    category: 'booking',
    title: 'Doorstep delivery updated',
    audiences: ['company', 'customer'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.reminder',
    category: 'booking',
    title: 'Upcoming booking reminder',
    audiences: ['company', 'customer', 'driver'],
    priority: 'high',
    defaultChannels: ['in-app', 'push', 'sms', 'email'],
    deepLink: bookingLink,
  }),

  // ---- Marketplace ----
  defineEvent({
    key: 'marketplace.booking.created',
    category: 'marketplace',
    title: 'New marketplace booking request',
    audiences: ['seller', 'company'],
    priority: 'high',
    defaultChannels: ['in-app', 'push', 'email'],
    deepLink: (p) => (p.sellerId ? '/vendor/bookings' : bookingLink(p)),
  }),
  defineEvent({
    key: 'marketplace.booking.confirmed',
    category: 'marketplace',
    title: 'Marketplace booking confirmed',
    audiences: ['seller', 'company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: (p) => (p.sellerId ? '/vendor/bookings' : bookingLink(p)),
  }),
  defineEvent({
    key: 'marketplace.booking.cancelled',
    category: 'marketplace',
    title: 'Marketplace booking cancelled',
    audiences: ['seller', 'company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: (p) => (p.sellerId ? '/vendor/bookings' : bookingLink(p)),
  }),
  defineEvent({
    key: 'marketplace.booking.completed',
    category: 'marketplace',
    title: 'Marketplace booking completed',
    audiences: ['seller', 'company'],
    defaultChannels: ['in-app', 'email'],
    deepLink: (p) => (p.sellerId ? '/vendor/bookings' : bookingLink(p)),
  }),
  defineEvent({
    key: 'marketplace.booking.rejected',
    category: 'marketplace',
    title: 'Marketplace booking declined',
    audiences: ['customer', 'company'],
    priority: 'high',
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: (p) => (p.sellerId ? '/vendor/bookings' : bookingLink(p)),
  }),
  defineEvent({
    key: 'marketplace.driver_assigned',
    category: 'dispatch',
    title: 'Driver assigned to marketplace booking',
    audiences: ['driver', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'push', 'sms'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'marketplace.dispute.opened',
    category: 'marketplace',
    title: 'Marketplace dispute opened',
    audiences: ['seller', 'company'],
    priority: 'high',
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/vendor/disputes',
  }),
  defineEvent({
    key: 'marketplace.dispute.resolved',
    category: 'marketplace',
    title: 'Marketplace dispute resolved',
    audiences: ['seller', 'customer', 'company'],
    defaultChannels: ['in-app', 'email'],
    deepLink: (p) => (p.sellerId ? '/vendor/disputes' : bookingLink(p)),
  }),
  defineEvent({
    key: 'marketplace.seller.approved',
    category: 'marketplace',
    title: 'Seller account approved',
    audiences: ['seller'],
    priority: 'high',
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/vendor/dashboard',
  }),
  defineEvent({
    key: 'marketplace.seller.rejected',
    category: 'marketplace',
    title: 'Seller application needs attention',
    audiences: ['seller'],
    priority: 'high',
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/vendor/profile',
  }),
  defineEvent({
    key: 'marketplace.settlement.approved',
    category: 'marketplace',
    title: 'Settlement approved for payout',
    audiences: ['seller'],
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/vendor/payouts',
  }),
  defineEvent({
    key: 'marketplace.pool.seat_joined',
    category: 'marketplace',
    title: 'New pool seat request',
    audiences: ['seller'],
    priority: 'high',
    defaultChannels: ['in-app', 'push'],
    deepLink: () => '/vendor',
  }),
  defineEvent({
    key: 'marketplace.pool.departed',
    category: 'marketplace',
    title: 'Pool trip departed',
    audiences: ['seller', 'customer'],
    defaultChannels: ['in-app'],
  }),
  // Phase 0 bus events: catalogued + persisted to the outbox so search-alert
  // and chat subscribers can react later; no automatic notification is written
  // for these yet (notifyOnPublish: false avoids noisy tenant-wide alerts).
  defineEvent({
    key: 'marketplace.listing.created',
    category: 'marketplace',
    title: 'Marketplace listing created',
    audiences: ['company'],
    notifyOnPublish: false,
    deepLink: (p) => (p.listingId ? `/vendor/listings/${p.listingId}` : '/vendor/listings'),
  }),
  defineEvent({
    key: 'marketplace.listing.updated',
    category: 'marketplace',
    title: 'Marketplace listing updated',
    audiences: ['company'],
    notifyOnPublish: false,
    deepLink: (p) => (p.listingId ? `/vendor/listings/${p.listingId}` : '/vendor/listings'),
  }),
  defineEvent({
    key: 'marketplace.ride.created',
    category: 'marketplace',
    title: 'One-way ride listed',
    audiences: ['company'],
    notifyOnPublish: false,
    deepLink: (p) => (p.rideId ? `/marketplace/rides/${p.rideId}` : '/marketplace?mode=oneway'),
  }),
  defineEvent({
    key: 'marketplace.message.sent',
    category: 'marketplace',
    title: 'New booking message',
    audiences: ['seller', 'customer'],
    priority: 'low',
    defaultChannels: ['in-app'],
    notifyOnPublish: true,
    deepLink: (p) =>
      p.vendorDeepLink
        ? String(p.vendorDeepLink)
        : p.bookingId
          ? `/vendor/bookings/${p.bookingId}`
          : '/vendor/bookings',
  }),
  defineEvent({
    key: 'marketplace.search.matched',
    category: 'marketplace',
    title: 'New listing matches your saved search',
    audiences: ['customer'],
    priority: 'normal',
    defaultChannels: ['in-app', 'email'],
    notifyOnPublish: true,
    deepLink: () => '/customer/marketplace/saved-searches',
  }),

  // ---- Dispatch / driver / ride ----
  defineEvent({
    key: 'driver.assigned',
    category: 'dispatch',
    title: 'Driver assigned',
    audiences: ['driver', 'customer', 'company'],
    priority: 'high',
    defaultChannels: ['in-app', 'push', 'sms'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'driver.accepted',
    category: 'dispatch',
    title: 'Driver accepted the trip',
    audiences: ['company', 'customer'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'driver.arrived',
    category: 'dispatch',
    title: 'Driver arrived at pickup',
    audiences: ['company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'push', 'sms'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'ride.started',
    category: 'dispatch',
    title: 'Ride started',
    audiences: ['company', 'customer'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'ride.completed',
    category: 'dispatch',
    title: 'Ride completed',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'driver.sos',
    category: 'dispatch',
    title: 'Driver SOS - immediate action required',
    audiences: ['admins'],
    priority: 'critical',
    defaultChannels: ['in-app', 'push', 'sms', 'email'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'delivery.job.reassigned',
    category: 'dispatch',
    title: 'Delivery job reassigned',
    audiences: ['company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'push'],
    notifyOnPublish: false,
    deepLink: (p) =>
      p.jobId ? `/admin/delivery/jobs/${String(p.jobId)}` : '/admin/delivery',
  }),
  defineEvent({
    key: 'delivery.job.redispatched',
    category: 'dispatch',
    title: 'Delivery redispatch requested',
    audiences: ['company', 'customer'],
    priority: 'normal',
    defaultChannels: ['in-app'],
    notifyOnPublish: false,
    deepLink: (p) =>
      p.jobId ? `/admin/delivery/jobs/${String(p.jobId)}` : '/admin/delivery',
  }),
  defineEvent({
    key: 'relay.leg_assigned',
    category: 'dispatch',
    title: 'Relay leg assigned',
    audiences: ['company', 'driver', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'push', 'sms'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'relay.leg_started',
    category: 'dispatch',
    title: 'Relay leg started',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'push'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'relay.leg_completed',
    category: 'dispatch',
    title: 'Relay leg completed',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'relay.leg_escalated',
    category: 'dispatch',
    title: 'Relay leg needs attention',
    audiences: ['company', 'admins'],
    priority: 'critical',
    defaultChannels: ['in-app', 'push', 'sms', 'email'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'relay.leg_replaced',
    category: 'booking',
    title: 'Relay leg replaced',
    audiences: ['company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'sms', 'whatsapp'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'relay.journey_completed',
    category: 'booking',
    title: 'Relay journey completed',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'relay.journey_cancelled',
    category: 'booking',
    title: 'Relay journey cancelled',
    audiences: ['company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: bookingLink,
  }),

  // ---- Inspections / handover / damage ----
  defineEvent({
    key: 'inspection.submitted',
    category: 'inspection',
    title: 'Handover submitted for approval',
    audiences: ['company'],
    priority: 'high',
    defaultChannels: ['in-app', 'push'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'inspection.approved',
    category: 'inspection',
    title: 'Handover approved',
    audiences: ['company', 'customer'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'inspection.rejected',
    category: 'inspection',
    title: 'Handover declined',
    audiences: ['company', 'customer'],
    priority: 'high',
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'inspection.supplemented',
    category: 'inspection',
    title: 'Supplemental handover evidence added',
    audiences: ['company'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'inspection.damage_disputed',
    category: 'inspection',
    title: 'Damage claim disputed',
    audiences: ['company'],
    priority: 'high',
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.damage.billed',
    category: 'inspection',
    title: 'Damage charge billed',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'booking.damage.waived',
    category: 'inspection',
    title: 'Damage charge waived',
    audiences: ['company', 'customer'],
    deepLink: bookingLink,
  }),

  // ---- Fleet / compliance ----
  defineEvent({
    key: 'document.expiring',
    category: 'fleet',
    title: 'Document expiring soon',
    audiences: ['company', 'driver'],
    priority: 'high',
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: () => '/admin/compliance',
  }),
  defineEvent({
    key: 'maintenance.due',
    category: 'fleet',
    title: 'Preventive maintenance due',
    audiences: ['admins'],
    priority: 'high',
    defaultChannels: ['in-app', 'push', 'email'],
    deepLink: () => '/admin/fleet-ops',
  }),
  defineEvent({
    key: 'incident.sla_breached',
    category: 'fleet',
    title: 'Incident SLA breached',
    audiences: ['admins'],
    priority: 'critical',
    defaultChannels: ['in-app', 'push', 'sms', 'email'],
    deepLink: () => '/admin/fleet-ops',
  }),

  // ---- Finance / rewards ----
  defineEvent({
    key: 'payment.received',
    category: 'finance',
    title: 'Payment received',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: paymentLink,
  }),
  defineEvent({
    key: 'invoice.created',
    category: 'finance',
    title: 'Invoice issued',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: invoiceLink,
  }),
  defineEvent({
    key: 'invoice.overdue',
    category: 'finance',
    title: 'Invoice overdue',
    audiences: ['company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: invoiceLink,
  }),
  defineEvent({
    key: 'booking.deposit.held',
    category: 'finance',
    title: 'Security deposit held',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'refund.requested',
    category: 'finance',
    title: 'Refund requested',
    audiences: ['company'],
    priority: 'high',
    deepLink: () => '/admin/finance',
  }),
  defineEvent({
    key: 'refund.approved',
    category: 'finance',
    title: 'Refund approved',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/admin/finance',
  }),
  defineEvent({
    key: 'payment.refunded',
    category: 'finance',
    title: 'Refund completed',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: paymentLink,
  }),
  defineEvent({
    key: 'invoice.credit_note',
    category: 'finance',
    title: 'Credit note issued',
    audiences: ['company', 'customer'],
    deepLink: invoiceLink,
  }),
  defineEvent({
    key: 'reward.earned',
    category: 'finance',
    title: 'Reward points earned',
    audiences: ['customer'],
    deepLink: () => '/customer/rewards',
  }),
  defineEvent({
    key: 'reward.expiring',
    category: 'finance',
    title: 'Reward points expiring soon',
    audiences: ['customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/customer/rewards',
  }),
  defineEvent({
    key: 'retention.nudge',
    category: 'marketing',
    title: 'Special ride update for you',
    audiences: ['customer'],
    defaultChannels: ['in-app', 'push'],
    bodyFrom: (p) => p.summary || p.body,
    deepLink: (p) => p.deepLink || '/book',
  }),
  defineEvent({
    key: 'retention.pilot_nudge',
    category: 'marketing',
    title: 'Earnings tip from Kwiqdo',
    audiences: ['driver'],
    defaultChannels: ['in-app', 'push'],
    bodyFrom: (p) => p.summary || p.body,
    deepLink: (p) => p.deepLink || '/(tabs)/home',
  }),
  defineEvent({
    key: 'referral.rewarded',
    category: 'finance',
    title: 'Referral rewarded',
    audiences: ['company'],
    deepLink: () => '/admin/referrals',
  }),

  // ---- Contracts / CaaS subscriptions ----
  defineEvent({
    key: 'contract.signed',
    category: 'contract',
    title: 'Contract signed',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: bookingLink,
  }),
  defineEvent({
    key: 'contract.renewal_due',
    category: 'contract',
    title: 'Contract renewal due',
    audiences: ['company'],
    priority: 'high',
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/admin/saas-billing',
  }),
  defineEvent({
    key: 'subscription.created',
    category: 'subscription',
    title: 'CaaS subscription request received',
    audiences: ['customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/admin/subscriptions',
  }),
  defineEvent({
    key: 'subscription.assigned',
    category: 'subscription',
    title: 'CaaS subscription assigned',
    audiences: ['customer'],
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: () => '/admin/subscriptions',
  }),
  defineEvent({
    key: 'subscription.handover_completed',
    category: 'subscription',
    title: 'CaaS vehicle handover completed',
    audiences: ['customer'],
    defaultChannels: ['in-app', 'sms', 'whatsapp'],
    deepLink: () => '/admin/subscriptions',
  }),
  defineEvent({
    key: 'subscription.return_requested',
    category: 'subscription',
    title: 'CaaS vehicle return requested',
    audiences: ['customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/admin/subscriptions',
  }),
  defineEvent({
    key: 'subscription.return_processed',
    category: 'subscription',
    title: 'CaaS return processed',
    audiences: ['customer'],
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: () => '/admin/subscriptions',
  }),
  defineEvent({
    key: 'subscription.renewal_due',
    category: 'subscription',
    title: 'CaaS subscription renewal due',
    audiences: ['company', 'customer'],
    priority: 'high',
    defaultChannels: ['in-app', 'email', 'sms'],
    deepLink: () => '/admin/subscriptions',
  }),
  defineEvent({
    key: 'subscription.swap_requested',
    category: 'subscription',
    title: 'CaaS vehicle swap requested',
    audiences: ['company'],
    defaultChannels: ['in-app', 'push'],
    deepLink: () => '/admin/subscriptions',
  }),
  defineEvent({
    key: 'subscription.swap_processed',
    category: 'subscription',
    title: 'CaaS vehicle swap processed',
    audiences: ['company', 'customer'],
    deepLink: () => '/admin/subscriptions',
  }),
  defineEvent({
    key: 'subscription.payment_approved',
    category: 'subscription',
    title: 'CaaS payment approved',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/admin/subscriptions',
  }),
  defineEvent({
    key: 'subscription.renewed',
    category: 'subscription',
    title: 'CaaS subscription renewed',
    audiences: ['company', 'customer'],
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/admin/subscriptions',
  }),

  // ---- Billing / platform ----
  defineEvent({
    key: 'billing.trial_expiring_soon',
    category: 'platform',
    title: 'Your trial or subscription expires soon',
    audiences: ['company'],
    priority: 'high',
    defaultChannels: ['in-app', 'email'],
    deepLink: () => '/admin/saas-billing',
  }),
  defineEvent({
    key: 'superadmin.broadcast_offer',
    category: 'platform',
    title: 'Special offer from Kwiqdo',
    audiences: ['assignee'],
    deepLink: () => '/admin/saas-billing',
    notifyOnPublish: false,
    domainEvent: false,
    defaultChannels: ['in-app', 'email'],
  }),
  defineEvent({
    key: 'partner.application',
    category: 'platform',
    title: 'New sales partner application',
    audiences: ['admins'],
    notifyOnPublish: false,
    domainEvent: false,
  }),
  defineEvent({
    key: 'partner.payout_requested',
    category: 'finance',
    title: 'Partner payout requested',
    audiences: ['admins'],
    priority: 'high',
    notifyOnPublish: false,
    domainEvent: false,
    deepLink: () => '/superadmin/payouts-settlements',
  }),
  defineEvent({
    key: 'partner.payout_approved',
    category: 'finance',
    title: 'Payout request approved',
    audiences: ['customer'],
    notifyOnPublish: false,
    domainEvent: false,
    deepLink: () => '/superadmin/payouts-settlements',
  }),
  defineEvent({
    key: 'partner.payout_rejected',
    category: 'finance',
    title: 'Payout request declined',
    audiences: ['customer'],
    notifyOnPublish: false,
    domainEvent: false,
    deepLink: () => '/superadmin/payouts-settlements',
  }),
  defineEvent({
    key: 'partner.commission',
    category: 'platform',
    title: 'Partner commission earned',
    audiences: ['company'],
    deepLink: () => '/superadmin/partner-commissions',
  }),
  defineEvent({
    key: 'tenant.created',
    category: 'platform',
    title: 'New tenant created',
    audiences: ['admins'],
    priority: 'high',
    defaultChannels: ['in-app', 'email'],
  }),

  // ---- Support / approvals / manual ----
  defineEvent({
    key: 'support.new_ticket',
    category: 'support',
    title: 'New support ticket',
    audiences: ['admins'],
    priority: 'high',
    notifyOnPublish: false,
    domainEvent: false,
    deepLink: () => '/superadmin/support-tickets',
  }),
  defineEvent({
    key: 'support.ticket_reply',
    category: 'support',
    title: 'Support ticket reply',
    audiences: ['admins'],
    priority: 'high',
    notifyOnPublish: false,
    domainEvent: false,
  }),
  defineEvent({
    key: 'support.ticket_status_update',
    category: 'support',
    title: 'Support ticket status updated',
    audiences: ['customer'],
    notifyOnPublish: false,
    domainEvent: false,
    deepLink: () => '/admin/tenant-support',
  }),
  defineEvent({
    key: 'ticket.created',
    category: 'support',
    title: 'Support ticket created',
    audiences: ['admins'],
    deepLink: () => '/superadmin/support-tickets',
  }),
  defineEvent({
    key: 'ticket.comment_added',
    category: 'support',
    title: 'Support ticket reply',
    audiences: ['company'],
    deepLink: () => '/superadmin/support-tickets',
  }),
  defineEvent({
    key: 'ticket.status_changed',
    category: 'support',
    title: 'Support ticket status updated',
    audiences: ['company'],
    deepLink: () => '/admin/tenant-support',
  }),
  defineEvent({
    key: 'approval.overdue',
    category: 'approval',
    title: 'Overdue approval',
    audiences: ['admins'],
    priority: 'high',
    notifyOnPublish: false,
    domainEvent: false,
    deepLink: () => '/admin/approvals',
  }),
  defineEvent({
    key: 'approval.escalated',
    category: 'approval',
    title: 'Escalated approval',
    audiences: ['admins'],
    priority: 'critical',
    notifyOnPublish: false,
    domainEvent: false,
    deepLink: () => '/admin/approvals',
  }),
  defineEvent({
    key: 'approval.digest',
    category: 'approval',
    title: 'Daily approvals digest',
    audiences: ['admins'],
    notifyOnPublish: false,
    domainEvent: false,
    deepLink: () => '/admin/approvals',
  }),
  defineEvent({
    key: 'manual',
    category: 'platform',
    title: 'Notification',
    audiences: ['company'],
    notifyOnPublish: false,
    domainEvent: false,
  }),
];

export const NOTIFICATION_EVENT_MAP: Record<string, NotificationEventDefinition> =
  Object.fromEntries(NOTIFICATION_EVENTS.map((def) => [def.key, def]));

export function notificationEventFor(key: string): NotificationEventDefinition | undefined {
  return NOTIFICATION_EVENT_MAP[key];
}

export function isNotificationEventKey(key: string): boolean {
  return Boolean(NOTIFICATION_EVENT_MAP[key]);
}

/** The canonical list published on `EventsService.DOMAIN_EVENTS`. */
export const CATALOG_DOMAIN_EVENTS = NOTIFICATION_EVENTS.filter((def) => def.domainEvent).map(
  (def) => def.key,
);

/**
 * Events that are intentionally realtime-only (no persisted notification yet)
 * or handled by a dedicated path. Keeping them explicit stops silent drift.
 */
export const IGNORED_NOTIFICATION_EVENTS: Record<string, string> = {
  'auth.sessions_revoked': 'Socket disconnect is handled synchronously; security alerts belong to N2/N5.',
  'booking.handover_updated': 'High-frequency live handover sync; delivered over Socket.IO only.',
  'booking.message': 'Booking chat streaming is realtime-only.',
  'driver.status_changed': 'Availability churn; trip lifecycle events cover actionable driver states.',
};

export const IGNORED_NOTIFICATION_EVENT_KEYS = new Set(
  Object.keys(IGNORED_NOTIFICATION_EVENTS),
);

export function isIgnoredNotificationEvent(key: string): boolean {
  return IGNORED_NOTIFICATION_EVENT_KEYS.has(key);
}

/** Resolve the fallback body for an event payload. */
export function notificationBodyFor(
  def: NotificationEventDefinition,
  payload: Record<string, any> = {},
): string {
  const fromDef = def.bodyFrom?.(payload);
  if (fromDef) return fromDef;
  return String(
    payload.summary ??
      payload.message ??
      payload.bookingNumber ??
      payload.leadNumber ??
      payload.quoteNumber ??
      payload.invoiceNumber ??
      payload.paymentNumber ??
      payload.ticketId ??
      payload.subscriptionId ??
      def.title,
  ).slice(0, 2000);
}

/** Resolve a deep link for a notification payload. */
export function notificationDeepLinkFor(
  def: NotificationEventDefinition | undefined,
  payload: Record<string, any> = {},
): string | undefined {
  const explicit = payload.deepLink ? String(payload.deepLink) : undefined;
  if (explicit) return explicit;
  return def?.deepLink?.(payload);
}
