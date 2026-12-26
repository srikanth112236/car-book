import type {
  NotificationCategory,
  NotificationEngagementTopic,
} from './notification-preferences.rules';

/**
 * Phase 0 — Frozen Kwiqdo ride notification event catalog.
 *
 * Single source of truth for every server-emitted notification to the
 * customer and captain apps:
 *  - `event`       canonical event name (also used as push `event`/`type`)
 *  - `audience`    `customer` | `captain`
 *  - `category`    preference category (null = unmapped / always allowed)
 *  - `topic`       engagement topic opt-in (null = not topic-gated)
 *  - `critical`    bypasses quiet hours (still respects an explicit category off)
 *  - `priority`    push priority (`silent` = data-only update, `critical` = time-sensitive)
 *  - `channels`    inbox / push / smsFallback (sms only for critical events)
 *  - `deepLink`    frozen deep-link template (`wheelhouse://…` / `wheelhouse-captain://…`)
 *  - `dedupe`      deterministic key template (rendered with payload fields)
 *  - `title/body`  default copy templates (placeholders `{field}`)
 *  - `i18nKey`     translation key for app-side localisation
 *  - `ttlSec`      push expiry window
 *
 * No I/O here. The apps mirror the frozen event list + deep-link routes in
 * `car-rental-captain/src/lib/pushPolicy.ts` and
 * `car-rental-mobile/src/lib/pushPolicy.ts` (asserted by unit tests in each
 * app and by `notification-event-catalog.spec.ts`).
 */

export type NotificationAudience = 'customer' | 'captain';

export type NotificationPriority = 'silent' | 'normal' | 'high' | 'critical';

export interface NotificationEventChannels {
  inbox: boolean;
  push: boolean;
  smsFallback: boolean;
}

export interface NotificationEventDefinition {
  event: string;
  audience: NotificationAudience;
  category: NotificationCategory | null;
  topic: NotificationEngagementTopic | null;
  critical: boolean;
  priority: NotificationPriority;
  channels: NotificationEventChannels;
  deepLink: string;
  dedupe: string;
  title: string;
  body: string;
  i18nKey: string;
  ttlSec: number;
  /** Android data-only silent/ongoing update (no heads-up banner). */
  silentUpdate?: boolean;
}

export const NOTIFICATION_DEEP_LINK_SCHEMES: Record<NotificationAudience, string> = {
  customer: 'wheelhouse://',
  captain: 'wheelhouse-captain://',
};

const PLACEHOLDER_PATTERN = /^[a-z][A-Za-z0-9]{0,39}$/;

const PUSH_ONLY_INBOX = { inbox: true, push: true, smsFallback: false } as const;
const INBOX_ONLY = { inbox: true, push: false, smsFallback: false } as const;
const PUSH_ONLY = { inbox: false, push: true, smsFallback: false } as const;

function customer(
  def: Omit<NotificationEventDefinition, 'audience'>,
): NotificationEventDefinition {
  return { ...def, audience: 'customer' };
}

function captain(
  def: Omit<NotificationEventDefinition, 'audience'>,
): NotificationEventDefinition {
  return { ...def, audience: 'captain' };
}

export const NOTIFICATION_EVENT_CATALOG: readonly NotificationEventDefinition[] = Object.freeze([
  // -------------------------------------------------------------------------
  // CUSTOMER — ride lifecycle & payment
  // -------------------------------------------------------------------------
  customer({
    event: 'ride.booked',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:booked',
    title: 'Ride booked',
    body: 'Your ride is confirmed. Tap to view pickup details.',
    i18nKey: 'notifications.ride.booked',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.driver_assigned',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:{seq}:driver_assigned',
    title: 'Pilot assigned',
    body: 'Your Kwiqdo pilot is on the way. Tap to track live.',
    i18nKey: 'notifications.ride.driver_assigned',
    ttlSec: 120,
  }),
  customer({
    event: 'ride.en_route_pickup',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'silent',
    channels: PUSH_ONLY,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:{seq}:en_route',
    title: 'Pilot on the way',
    body: 'Heading to your pickup point.',
    i18nKey: 'notifications.ride.en_route_pickup',
    ttlSec: 60,
    silentUpdate: true,
  }),
  customer({
    event: 'ride.driver_arrived',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'critical',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:{seq}:arrived_pickup',
    title: 'Your pilot has arrived',
    body: 'Tap to view ride details and share your pickup OTP.',
    i18nKey: 'notifications.ride.driver_arrived',
    ttlSec: 180,
  }),
  customer({
    event: 'ride.started',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:{seq}:started',
    title: 'Ride started',
    body: 'Have a safe trip with Kwiqdo.',
    i18nKey: 'notifications.ride.started',
    ttlSec: 60,
  }),
  customer({
    event: 'ride.arrived_drop',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:{seq}:arrived_drop',
    title: 'Reached destination',
    body: 'Tap to view your drop OTP and complete handover.',
    i18nKey: 'notifications.ride.arrived_drop',
    ttlSec: 180,
  }),
  customer({
    event: 'ride.payment_pending',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/payment',
    dedupe: 'ride:{rideId}:{seq}:payment_pending',
    title: 'Complete your payment',
    body: 'Tap to finish payment for your Kwiqdo ride.',
    i18nKey: 'notifications.ride.payment_pending',
    ttlSec: 300,
  }),
  customer({
    event: 'ride.payment_failed',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/payment',
    dedupe: 'ride:{rideId}:payment_failed:{seq}',
    title: 'Payment did not go through',
    body: 'Retry online or settle with Cash / UPI. Your fare is locked.',
    i18nKey: 'notifications.ride.payment_failed',
    ttlSec: 600,
  }),
  customer({
    event: 'ride.completed',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/receipt',
    dedupe: 'ride:{rideId}:completed',
    title: 'Ride completed',
    body: 'Thanks for riding with Kwiqdo. View your receipt.',
    i18nKey: 'notifications.ride.completed',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.cancelled_by_driver',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'critical',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:cancelled_driver',
    title: 'Pilot cancelled the ride',
    body: 'Tap to book another ride quickly.',
    i18nKey: 'notifications.ride.cancelled_by_driver',
    ttlSec: 300,
  }),
  customer({
    event: 'ride.cancelled_by_customer',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:cancelled_customer',
    title: 'Ride cancelled',
    body: 'Your ride has been cancelled.',
    i18nKey: 'notifications.ride.cancelled_by_customer',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.no_driver_found',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://book?repeat=last',
    dedupe: 'ride:{rideId}:no_driver_found',
    title: 'No pilots available nearby',
    body: 'Tap to retry or choose another vehicle class.',
    i18nKey: 'notifications.ride.no_driver_found',
    ttlSec: 300,
  }),
  customer({
    event: 'ride.no_show',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:no_show',
    title: 'Ride closed (no-show)',
    body: 'Tap to view trip details.',
    i18nKey: 'notifications.ride.no_show',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.expired',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'ride:{rideId}:expired',
    title: 'Ride request expired',
    body: 'Tap to book again.',
    i18nKey: 'notifications.ride.expired',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.refund_processed',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/receipt',
    dedupe: 'ride:{rideId}:refund_processed',
    title: 'Refund processed',
    body: 'Your refund has been processed. Tap to view the receipt.',
    i18nKey: 'notifications.ride.refund_processed',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.split_invite_expired',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/payment',
    dedupe: 'ride:{rideId}:split_invite_expired',
    title: 'Split invite expired',
    body: 'A split-fare invite expired. Tap to review the payment options.',
    i18nKey: 'notifications.ride.split_invite_expired',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.split_invite_paid',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/payment',
    dedupe: 'ride:{rideId}:split_invite_paid:{inviteId}',
    title: 'Split share paid',
    body: 'A co-rider paid their share. Tap to see the remaining amount.',
    i18nKey: 'notifications.ride.split_invite_paid',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.split_paid',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/receipt',
    dedupe: 'ride:{rideId}:split_paid',
    title: 'Split fare paid',
    body: 'Your split fare is fully paid. Tap to view the receipt.',
    i18nKey: 'notifications.ride.split_paid',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.split_invite_failed',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/payment',
    dedupe: 'ride:{rideId}:split_invite_failed:{inviteId}',
    title: 'Split payment failed',
    body: 'A co-rider’s payment failed. Tap to retry or pay the balance.',
    i18nKey: 'notifications.ride.split_invite_failed',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.scheduled_reminder',
    category: 'rides',
    topic: 'commuteReminders',
    critical: false,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/scheduled',
    dedupe: 'ride:{rideId}:scheduled_reminder:{slot}',
    title: 'Scheduled ride reminder',
    body: 'Your scheduled ride is coming up. Tap to view details.',
    i18nKey: 'notifications.ride.scheduled_reminder',
    ttlSec: 1800,
  }),
  customer({
    event: 'ride.scheduled_confirmed',
    category: 'rides',
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/scheduled',
    dedupe: 'ride:{rideId}:scheduled_confirmed',
    title: 'Scheduled ride confirmed',
    body: 'Your scheduled ride is booked. We will remind you before pickup.',
    i18nKey: 'notifications.ride.scheduled_confirmed',
    ttlSec: 3600,
  }),
  customer({
    event: 'ride.recurring_cancelled',
    category: 'rides',
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/scheduled',
    dedupe: 'ride:{rideId}:recurring_cancelled',
    title: 'Recurring ride cancelled',
    body: 'A recurring ride series was cancelled. Tap to review schedules.',
    i18nKey: 'notifications.ride.recurring_cancelled',
    ttlSec: 3600,
  }),

  // CUSTOMER — payments
  customer({
    event: 'payment.receipt_ready',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/receipt',
    dedupe: 'payment:{rideId}:receipt_ready',
    title: 'Receipt ready',
    body: 'Your ride receipt is ready to view.',
    i18nKey: 'notifications.payment.receipt_ready',
    ttlSec: 3600,
  }),
  customer({
    event: 'payment.refund_initiated',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/receipt',
    dedupe: 'payment:{rideId}:refund_initiated:{refundId}',
    title: 'Refund initiated',
    body: 'Your refund is being processed. We will notify you when it completes.',
    i18nKey: 'notifications.payment.refund_initiated',
    ttlSec: 3600,
  }),
  customer({
    event: 'payment.prepaid_captured',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}',
    dedupe: 'payment:{rideId}:prepaid_captured',
    title: 'Payment received',
    body: 'Your prepaid ride payment is confirmed.',
    i18nKey: 'notifications.payment.prepaid_captured',
    ttlSec: 3600,
  }),
  customer({
    event: 'payment.pending_reminder',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/payment',
    dedupe: 'payment:{rideId}:pending_reminder:{slot}',
    title: 'Payment pending',
    body: 'Complete your pending ride payment to finish the trip.',
    i18nKey: 'notifications.payment.pending_reminder',
    ttlSec: 600,
  }),

  // CUSTOMER — rewards, pass, referrals, loyalty
  customer({
    event: 'savings.unlocked',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://rewards',
    dedupe: 'savings:{walletId}:unlocked',
    title: 'Savings unlocked',
    body: 'Your cashback is unlocked and applied automatically on upcoming rides.',
    i18nKey: 'notifications.savings.unlocked',
    ttlSec: 3600,
  }),
  customer({
    event: 'discount.reminder',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://rewards',
    dedupe: 'discount:reminder:{stampNumber}:{istDate}',
    title: 'Your ride discount is ready',
    body: 'Your instant ride discount is applied automatically at checkout.',
    i18nKey: 'notifications.discount.reminder',
    ttlSec: 3600,
  }),
  customer({
    event: 'discount.unlocked',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://rewards',
    dedupe: 'discount:{couponId}:unlocked',
    title: 'New ride discount unlocked',
    body: 'A new instant ride discount is ready to use.',
    i18nKey: 'notifications.discount.unlocked',
    ttlSec: 3600,
  }),
  customer({
    event: 'discount.expiring',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://rewards',
    dedupe: 'discount:{couponId}:expiring:{validUntil}',
    title: 'Discount expiring soon',
    body: 'Use your ride discount before it expires.',
    i18nKey: 'notifications.discount.expiring',
    ttlSec: 3600,
  }),
  customer({
    event: 'pass.purchased',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://pass',
    dedupe: 'pass:{passId}:purchased',
    title: 'Kwiqdo Pass active',
    body: 'Your Pass benefits are active from your next ride.',
    i18nKey: 'notifications.pass.purchased',
    ttlSec: 3600,
  }),
  customer({
    event: 'pass.expiring',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://pass',
    dedupe: 'pass:{passId}:expiring:{daysLeft}d',
    title: 'Kwiqdo Pass expiring soon',
    body: 'Renew your Pass to keep zero platform fee and discounts.',
    i18nKey: 'notifications.pass.expiring',
    ttlSec: 3600,
  }),
  customer({
    event: 'pass.autopay_success',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://pass',
    dedupe: 'pass:{passId}:autopay:{periodKey}',
    title: 'Pass auto-payment successful',
    body: 'Your Kwiqdo Pass renewed and stays active.',
    i18nKey: 'notifications.pass.autopay_success',
    ttlSec: 3600,
  }),
  customer({
    event: 'pass.autopay_failed',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://pass',
    dedupe: 'pass:{passId}:autopay_failed:{periodKey}',
    title: 'Pass auto-payment failed',
    body: 'We could not renew your Pass. Update payment method to keep benefits.',
    i18nKey: 'notifications.pass.autopay_failed',
    ttlSec: 7200,
  }),
  customer({
    event: 'pass.upsell',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://pass',
    dedupe: 'pass:upsell:{istMonth}',
    title: 'Your rides could cost less',
    body: 'Upgrade to Kwiqdo Pass for zero platform fee and monthly savings.',
    i18nKey: 'notifications.pass.upsell',
    ttlSec: 3600,
  }),
  customer({
    event: 'referral.rewarded',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://invite?code={code}',
    dedupe: 'referral:{referralId}:rewarded',
    title: 'Referral reward credited',
    body: 'Your referral reward has been credited to your account.',
    i18nKey: 'notifications.referral.rewarded',
    ttlSec: 3600,
  }),
  customer({
    event: 'tier.level_up',
    category: 'rewards',
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://rewards',
    dedupe: 'tier:{istMonth}:level_up:{tier}',
    title: 'You levelled up',
    body: 'You unlocked a new loyalty tier with better ride benefits.',
    i18nKey: 'notifications.tier.level_up',
    ttlSec: 3600,
  }),
  customer({
    event: 'streak.at_risk',
    category: 'rewards',
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://rewards',
    dedupe: 'streak:{istDate}:at_risk',
    title: 'Keep your streak alive',
    body: 'One ride today keeps your streak going.',
    i18nKey: 'notifications.streak.at_risk',
    ttlSec: 3600,
  }),
  customer({
    event: 'rewards.weekly_recap',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://rewards',
    dedupe: 'rewards:weekly_recap:{istWeek}',
    title: 'Your weekly ride recap',
    body: 'See how much you saved on rides this week.',
    i18nKey: 'notifications.rewards.weekly_recap',
    ttlSec: 3600,
  }),

  // CUSTOMER — engagement nudges (playful/daily; not preference-category gated)
  customer({
    event: 'commute.morning',
    category: null,
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://book?repeat=last',
    dedupe: 'commute:morning:{istDate}',
    title: 'Heading to your usual spot?',
    body: 'A ride to your frequent destination is a tap away.',
    i18nKey: 'notifications.commute.morning',
    ttlSec: 3600,
  }),
  customer({
    event: 'commute.evening',
    category: null,
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://book?repeat=reverse',
    dedupe: 'commute:evening:{istDate}',
    title: 'Heading back?',
    body: 'Book your ride home in one tap.',
    i18nKey: 'notifications.commute.evening',
    ttlSec: 3600,
  }),
  customer({
    event: 'favorite_captain.nearby',
    category: null,
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://book?repeat=last&captainId={captainId}',
    dedupe: 'favorite_captain:{captainId}:{istDate}',
    title: 'Your favourite pilot is nearby',
    body: 'A 5-star pilot you liked is free nearby. Book them for your trip?',
    i18nKey: 'notifications.favorite_captain.nearby',
    ttlSec: 3600,
  }),

  // CUSTOMER — safety, trust, chat
  customer({
    event: 'safety.sos_acknowledged',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: { inbox: true, push: true, smsFallback: true },
    deepLink: 'wheelhouse://ride/sos/{rideId}',
    dedupe: 'safety:{rideId}:sos_acknowledged',
    title: 'Safety team notified',
    body: 'Your SOS alert was received. Our safety desk is with you.',
    i18nKey: 'notifications.safety.sos_acknowledged',
    ttlSec: 900,
  }),
  customer({
    event: 'dispute.resolved',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://support',
    dedupe: 'dispute:{disputeId}:resolved',
    title: 'Issue resolved',
    body: 'Your ride issue has been reviewed and resolved.',
    i18nKey: 'notifications.dispute.resolved',
    ttlSec: 3600,
  }),
  customer({
    event: 'rating.requested',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://ride/{rideId}/receipt',
    dedupe: 'rating:{rideId}:requested',
    title: 'Rate your ride',
    body: 'How was your trip? Share a quick rating and help your pilot.',
    i18nKey: 'notifications.rating.requested',
    ttlSec: 3600,
  }),
  customer({
    event: 'chat.message',
    category: null,
    topic: null,
    critical: false,
    priority: 'high',
    channels: PUSH_ONLY,
    deepLink: 'wheelhouse://ride/chat/{rideId}',
    dedupe: 'chat:{rideId}:{messageId}',
    title: 'New ride message',
    body: 'You have a new message about your ride.',
    i18nKey: 'notifications.chat.message',
    ttlSec: 300,
  }),

  // CUSTOMER — parcel/delivery status
  customer({
    event: 'delivery.rider_assigned',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://parcel/{parcelId}',
    dedupe: 'delivery:{parcelId}:rider_assigned',
    title: 'Pilot assigned for parcel',
    body: 'Your Kwiqdo pilot is heading to pickup.',
    i18nKey: 'notifications.delivery.rider_assigned',
    ttlSec: 300,
  }),
  customer({
    event: 'delivery.picked_up',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://parcel/{parcelId}',
    dedupe: 'delivery:{parcelId}:picked_up',
    title: 'Parcel picked up',
    body: 'Your parcel is on the way to the receiver.',
    i18nKey: 'notifications.delivery.picked_up',
    ttlSec: 3600,
  }),
  customer({
    event: 'delivery.delivered',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://parcel/{parcelId}',
    dedupe: 'delivery:{parcelId}:delivered',
    title: 'Parcel delivered',
    body: 'Handover verified. View proof of delivery in the app.',
    i18nKey: 'notifications.delivery.delivered',
    ttlSec: 3600,
  }),
  customer({
    event: 'delivery.rto_initiated',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://parcel/{parcelId}',
    dedupe: 'delivery:{parcelId}:rto_initiated',
    title: 'Return to origin initiated',
    body: 'Your parcel could not be delivered and is returning.',
    i18nKey: 'notifications.delivery.rto_initiated',
    ttlSec: 1800,
  }),
  customer({
    event: 'delivery.failed',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse://parcel/{parcelId}',
    dedupe: 'delivery:{parcelId}:failed',
    title: 'Delivery attempt failed',
    body: 'Tap to review delivery status and next steps.',
    i18nKey: 'notifications.delivery.failed',
    ttlSec: 1800,
  }),

  // -------------------------------------------------------------------------
  // CAPTAIN — ride offers & ride lifecycle
  // -------------------------------------------------------------------------
  captain({
    event: 'offer.ride_offer',
    category: 'offers',
    topic: null,
    critical: true,
    priority: 'critical',
    channels: { inbox: true, push: true, smsFallback: true },
    deepLink: 'wheelhouse-captain://offer/{offerId}',
    dedupe: 'offer:{offerId}',
    title: 'New ride offer',
    body: 'A new ride is nearby. Tap to accept before it expires.',
    i18nKey: 'notifications.offer.ride_offer',
    ttlSec: 45,
  }),
  captain({
    event: 'offer.ride_offer_cancelled',
    category: 'offers',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: INBOX_ONLY,
    deepLink: 'wheelhouse-captain://home',
    dedupe: 'offer:{offerId}:cancelled',
    title: 'Ride offer cancelled',
    body: 'This ride offer is no longer available.',
    i18nKey: 'notifications.offer.ride_offer_cancelled',
    ttlSec: 60,
  }),
  captain({
    event: 'ride.cancelled_by_customer',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://ride/{rideId}',
    dedupe: 'ride:{rideId}:cancelled_customer',
    title: 'Customer cancelled the ride',
    body: 'The customer cancelled this ride. You are free for new trips.',
    i18nKey: 'notifications.captain.ride_cancelled_by_customer',
    ttlSec: 300,
  }),
  captain({
    event: 'ride.no_show_customer',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://ride/{rideId}',
    dedupe: 'ride:{rideId}:no_show_customer',
    title: 'Customer marked no-show',
    body: 'This ride was closed as a customer no-show.',
    i18nKey: 'notifications.captain.ride_no_show_customer',
    ttlSec: 3600,
  }),
  captain({
    event: 'ride.payment_failed',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://ride/{rideId}',
    dedupe: 'ride:{rideId}:payment_failed:{seq}',
    title: 'Customer payment failed (NSF)',
    body: 'Online payment did not go through. Confirm Cash/UPI, retry link or log carry-over.',
    i18nKey: 'notifications.captain.ride_payment_failed',
    ttlSec: 600,
  }),
  captain({
    event: 'payment.collected',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://ride/{rideId}',
    dedupe: 'payment:{rideId}:collected:{paymentReference}',
    title: 'Payment received',
    body: 'Customer payment is confirmed for this ride.',
    i18nKey: 'notifications.captain.payment_collected',
    ttlSec: 3600,
  }),
  captain({
    event: 'ride.scheduled_assigned',
    category: 'rides',
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://ride/{rideId}',
    dedupe: 'ride:{rideId}:scheduled_assigned',
    title: 'Scheduled ride assigned',
    body: 'A scheduled ride is assigned to you. Tap to view pickup details.',
    i18nKey: 'notifications.captain.ride_scheduled_assigned',
    ttlSec: 3600,
  }),

  // CAPTAIN — money, payouts, advances
  captain({
    event: 'payout.credited',
    category: 'payouts',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://earnings',
    dedupe: 'payout:{payoutId}:credited',
    title: 'Payout credited',
    body: 'Your payout was credited to your bank / UPI account.',
    i18nKey: 'notifications.captain.payout_credited',
    ttlSec: 3600,
  }),
  captain({
    event: 'payout.failed',
    category: 'payouts',
    topic: null,
    critical: false,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://earnings',
    dedupe: 'payout:{payoutId}:failed',
    title: 'Payout failed',
    body: 'Your payout could not be completed and the amount was released back.',
    i18nKey: 'notifications.captain.payout_failed',
    ttlSec: 3600,
  }),
  captain({
    event: 'payout.scheduled',
    category: 'payouts',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: INBOX_ONLY,
    deepLink: 'wheelhouse-captain://earnings',
    dedupe: 'payout:{payoutId}:scheduled',
    title: 'Payout scheduled',
    body: 'Your payout is scheduled for release.',
    i18nKey: 'notifications.captain.payout_scheduled',
    ttlSec: 3600,
  }),
  captain({
    event: 'earnings.adjustment',
    category: 'payouts',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://earnings',
    dedupe: 'earnings:adjustment:{entryId}',
    title: 'Earnings adjusted',
    body: 'An adjustment was added to your earnings ledger.',
    i18nKey: 'notifications.captain.earnings_adjustment',
    ttlSec: 3600,
  }),
  captain({
    event: 'earnings.penalty',
    category: 'payouts',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://earnings',
    dedupe: 'earnings:penalty:{penaltyId}',
    title: 'Penalty applied',
    body: 'A penalty was applied to your earnings ledger. Tap to review.',
    i18nKey: 'notifications.captain.earnings_penalty',
    ttlSec: 3600,
  }),
  captain({
    event: 'advance.offer',
    category: 'payouts',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://advances',
    dedupe: 'advance:{advanceId}:offer',
    title: 'Advance offer available',
    body: 'You have a new earnings advance offer. Tap to review terms.',
    i18nKey: 'notifications.captain.advance_offer',
    ttlSec: 3600,
  }),
  captain({
    event: 'advance.repayment_due',
    category: 'payouts',
    topic: null,
    critical: false,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://advances',
    dedupe: 'advance:{advanceId}:repayment_due:{installmentNumber}',
    title: 'Advance repayment due',
    body: 'An advance installment is due soon. Tap to view repayment schedule.',
    i18nKey: 'notifications.captain.advance_repayment_due',
    ttlSec: 3600,
  }),

  // CAPTAIN — rewards, free day, milestones, referrals, tiers
  captain({
    event: 'milestone.unlocked',
    category: 'rewards',
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://rewards',
    dedupe: 'milestone:{grantId}:unlocked',
    title: 'Reward unlocked',
    body: 'You unlocked a new reward. Tap to view it.',
    i18nKey: 'notifications.captain.milestone_unlocked',
    ttlSec: 3600,
  }),
  captain({
    event: 'milestone.progress_nudge',
    category: 'rewards',
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://rewards',
    dedupe: 'milestone:{ruleId}:{thresholdKey}:{periodKey}',
    title: 'Almost there',
    body: 'A few more rides unlock your next reward.',
    i18nKey: 'notifications.captain.milestone_progress_nudge',
    ttlSec: 3600,
  }),
  captain({
    event: 'commission.free_day_activated',
    category: 'rewards',
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://rewards/free-day',
    dedupe: 'free_day:{activationId}:activated',
    title: 'Commission-free day activated',
    body: 'Today is commission-free. Tap to see your savings.',
    i18nKey: 'notifications.captain.free_day_activated',
    ttlSec: 3600,
  }),
  captain({
    event: 'free_day.expiry_reminder',
    category: 'rewards',
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://rewards/free-day',
    dedupe: 'free_day:{creditId}:{daysLeft}d',
    title: 'Free-day credit expiring soon',
    body: 'Your commission-free day credit expires soon. Activate it before it expires.',
    i18nKey: 'notifications.captain.free_day_expiry',
    ttlSec: 3600,
  }),
  captain({
    event: 'referral.rewarded',
    category: 'rewards',
    topic: 'offersAndSavings',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://rewards',
    dedupe: 'referral:{referralId}:rewarded',
    title: 'Referral reward credited',
    body: 'Your pilot referral reward has been credited.',
    i18nKey: 'notifications.captain.referral_rewarded',
    ttlSec: 3600,
  }),
  captain({
    event: 'tier.level_up',
    category: 'rewards',
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://milestones',
    dedupe: 'tier:{istMonth}:level_up:{tier}',
    title: 'You levelled up',
    body: 'You unlocked a new pilot tier. Tap to view benefits.',
    i18nKey: 'notifications.captain.tier_level_up',
    ttlSec: 3600,
  }),

  // CAPTAIN — engagement nudges (playful/daily; not preference-category gated)
  captain({
    event: 'captain.morning_kickoff',
    category: null,
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://home',
    dedupe: 'captain:morning_kickoff:{istDate}',
    title: 'Morning kickoff',
    body: 'Your zone is busy right now. Go online and hit your first slab.',
    i18nKey: 'notifications.captain.morning_kickoff',
    ttlSec: 3600,
  }),
  captain({
    event: 'captain.afternoon_parcels',
    category: null,
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://jobs',
    dedupe: 'captain:afternoon_parcels:{istDate}',
    title: 'Parcel jobs nearby',
    body: 'Passenger rides slow? Parcel jobs are live nearby.',
    i18nKey: 'notifications.captain.afternoon_parcels',
    ttlSec: 3600,
  }),
  captain({
    event: 'captain.slab_nudge',
    category: null,
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://home',
    dedupe: 'captain:slab_nudge:{istDate}:{slabNumber}',
    title: 'Slab progress',
    body: 'Nice pace — a few more trips unlock a lower commission rate.',
    i18nKey: 'notifications.captain.slab_nudge',
    ttlSec: 3600,
  }),
  captain({
    event: 'captain.milestone_nudge',
    category: null,
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://rewards',
    dedupe: 'captain:milestone_nudge:{istDate}:{ruleId}',
    title: 'Almost there',
    body: 'So close — a few more trips unlock your next reward.',
    i18nKey: 'notifications.captain.milestone_nudge',
    ttlSec: 3600,
  }),
  captain({
    event: 'captain.free_day_expiry',
    category: 'rewards',
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://rewards/free-day',
    dedupe: 'captain:free_day_expiry:{istDate}',
    title: 'Free Day credit expiring',
    body: 'Your Free Day credit expires in 7 days. Tap to activate it.',
    i18nKey: 'notifications.captain.free_day_expiry_nudge',
    ttlSec: 3600,
  }),
  captain({
    event: 'captain.zone_busy',
    category: null,
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://home',
    dedupe: 'captain:zone_busy:{istDate}',
    title: 'Your zone is buzzing',
    body: 'Riders are requesting trips near you. Go online to catch them.',
    i18nKey: 'notifications.captain.zone_busy',
    ttlSec: 3600,
  }),
  captain({
    event: 'captain.weekly_recap',
    category: 'rewards',
    topic: 'milestoneAlerts',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://earnings',
    dedupe: 'captain:weekly_recap:{istWeek}',
    title: 'Your weekly earnings recap',
    body: 'See your trips, net earnings and rewards for the week.',
    i18nKey: 'notifications.captain.weekly_recap',
    ttlSec: 3600,
  }),
  captain({
    event: 'shift.window_starting',
    category: null,
    topic: 'commuteReminders',
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://shift-planner',
    dedupe: 'shift:{istDate}:{startHour}:window_starting',
    title: 'Your shift starts soon',
    body: 'Your planned online window starts soon. Open the app to go online.',
    i18nKey: 'notifications.captain.shift_window_starting',
    ttlSec: 3600,
  }),

  // CAPTAIN — safety, disputes, rating, chat
  captain({
    event: 'safety.sos_triggered',
    category: 'rides',
    topic: null,
    critical: true,
    priority: 'critical',
    channels: { inbox: true, push: true, smsFallback: true },
    deepLink: 'wheelhouse-captain://ride/{rideId}',
    dedupe: 'safety:{rideId}:sos_triggered',
    title: 'Safety alert',
    body: 'A safety alert was raised on an active ride. Tap to respond.',
    i18nKey: 'notifications.captain.safety_sos_triggered',
    ttlSec: 600,
  }),
  captain({
    event: 'dispute.opened',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://support',
    dedupe: 'dispute:{disputeId}:opened',
    title: 'Ride issue reported',
    body: 'A customer reported an issue on a ride. Tap to view details.',
    i18nKey: 'notifications.captain.dispute_opened',
    ttlSec: 3600,
  }),
  captain({
    event: 'rating.requested',
    category: 'rides',
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://ride/{rideId}',
    dedupe: 'rating:{rideId}:captain_requested',
    title: 'Rate your customer',
    body: 'How was your rider? Rate the trip to keep the platform safe.',
    i18nKey: 'notifications.captain.rating_requested',
    ttlSec: 3600,
  }),
  captain({
    event: 'chat.message',
    category: null,
    topic: null,
    critical: false,
    priority: 'high',
    channels: PUSH_ONLY,
    deepLink: 'wheelhouse-captain://chat/{rideId}',
    dedupe: 'chat:{rideId}:{messageId}',
    title: 'New ride message',
    body: 'You have a new message from your customer.',
    i18nKey: 'notifications.captain.chat_message',
    ttlSec: 300,
  }),

  // CAPTAIN — system/KYC notices
  captain({
    event: 'system.kyc_verified',
    category: null,
    topic: null,
    critical: false,
    priority: 'normal',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://home',
    dedupe: 'system:{riderId}:kyc_verified:{documentVersion}',
    title: 'Verification approved',
    body: 'Your documents are verified. You can keep taking trips and payouts.',
    i18nKey: 'notifications.captain.system_kyc_verified',
    ttlSec: 3600,
  }),
  captain({
    event: 'system.kyc_action_required',
    category: null,
    topic: null,
    critical: false,
    priority: 'high',
    channels: PUSH_ONLY_INBOX,
    deepLink: 'wheelhouse-captain://kyc',
    dedupe: 'system:{riderId}:kyc_action_required:{documentVersion}',
    title: 'Document action required',
    body: 'A document needs attention before payouts can continue.',
    i18nKey: 'notifications.captain.system_kyc_action_required',
    ttlSec: 3600,
  }),

  // CAPTAIN — parcel offer (if parcel flows are enabled in the pilot app)
  captain({
    event: 'delivery.offer_received',
    category: 'offers',
    topic: null,
    critical: true,
    priority: 'critical',
    channels: { inbox: true, push: true, smsFallback: true },
    deepLink: 'wheelhouse-captain://jobs',
    dedupe: 'delivery_offer:{offerId}',
    title: 'New parcel offer',
    body: 'A new parcel job is nearby. Tap to review before it expires.',
    i18nKey: 'notifications.captain.delivery_offer_received',
    ttlSec: 45,
  }),
]);

export function notificationEventKey(
  audience: NotificationAudience,
  event: string,
): string {
  return `${audience}:${String(event ?? '').trim().toLowerCase()}`;
}

/** Look up the frozen definition for an audience + event (case-insensitive). */
export function findNotificationEventDefinition(
  audience: NotificationAudience,
  event: string,
): NotificationEventDefinition | undefined {
  const key = notificationEventKey(audience, event);
  return NOTIFICATION_EVENT_CATALOG.find(
    (definition) => notificationEventKey(definition.audience, definition.event) === key,
  );
}

export function listNotificationEventsForAudience(
  audience: NotificationAudience,
): NotificationEventDefinition[] {
  return NOTIFICATION_EVENT_CATALOG.filter((definition) => definition.audience === audience);
}

/** All event name prefixes present in the catalog (e.g. `ride.`, `payout.`). */
export function listNotificationEventPrefixes(): string[] {
  const prefixes = new Set<string>();
  for (const definition of NOTIFICATION_EVENT_CATALOG) {
    const event = definition.event;
    const dot = event.indexOf('.');
    prefixes.add(dot >= 0 ? `${event.slice(0, dot)}.` : event);
  }
  return [...prefixes].sort();
}

/** Extract `{placeholder}` token names in declaration order. */
export function extractNotificationPlaceholders(template: string): string[] {
  const names: string[] = [];
  for (const match of String(template ?? '').matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

/**
 * Validate the catalog invariants (used by the contract spec and admin
 * tooling). Returns a list of human-readable problems; empty means valid.
 */
export function validateNotificationEventCatalog(
  catalog: readonly NotificationEventDefinition[] = NOTIFICATION_EVENT_CATALOG,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const allowedCategories = new Set([
    'offers',
    'rewards',
    'payouts',
    'rides',
    'marketing',
  ]);
  const allowedTopics = new Set([
    'commuteReminders',
    'offersAndSavings',
    'milestoneAlerts',
  ]);
  const allowedPriorities = new Set(['silent', 'normal', 'high', 'critical']);

  for (const def of catalog) {
    const label = `${def.audience}:${def.event}`;
    if (!def.event || !/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(def.event)) {
      problems.push(`${label}: event must be dot-separated lowercase identifiers`);
    }
    if (def.audience !== 'customer' && def.audience !== 'captain') {
      problems.push(`${label}: invalid audience`);
    }
    const key = notificationEventKey(def.audience, def.event);
    if (seen.has(key)) problems.push(`${label}: duplicate audience:event entry`);
    seen.add(key);
    if (def.category !== null && !allowedCategories.has(def.category)) {
      problems.push(`${label}: invalid category ${String(def.category)}`);
    }
    if (def.topic !== null && !allowedTopics.has(def.topic)) {
      problems.push(`${label}: invalid topic ${String(def.topic)}`);
    }
    if (!allowedPriorities.has(def.priority)) {
      problems.push(`${label}: invalid priority ${String(def.priority)}`);
    }
    if (!def.title.trim() || !def.body.trim()) {
      problems.push(`${label}: title and body are required`);
    }
    if (!def.i18nKey.startsWith('notifications.')) {
      problems.push(`${label}: i18nKey must start with notifications.`);
    }
    if (!def.channels.inbox && !def.channels.push) {
      problems.push(`${label}: at least one of inbox/push must be enabled`);
    }
    if (def.channels.smsFallback && !def.critical) {
      problems.push(`${label}: SMS fallback is only allowed for critical events`);
    }
    if (!/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(def.dedupe) && !def.dedupe.includes(':')) {
      problems.push(`${label}: dedupe template is invalid`);
    }
    if (!Number.isInteger(def.ttlSec) || def.ttlSec < 30 || def.ttlSec > 86_400) {
      problems.push(`${label}: ttlSec must be an integer between 30 and 86400`);
    }
    const scheme = NOTIFICATION_DEEP_LINK_SCHEMES[def.audience];
    if (!def.deepLink.startsWith(scheme)) {
      problems.push(`${label}: deepLink must start with ${scheme}`);
    }
    if (/\s/.test(def.deepLink)) {
      problems.push(`${label}: deepLink must not contain whitespace`);
    }
    if (!def.deepLink.slice(scheme.length).match(/^[A-Za-z0-9/_{}?&=.-]+$/)) {
      problems.push(`${label}: deepLink contains unsupported characters`);
    }
    if (/[A-Z]/.test(def.event)) {
      problems.push(`${label}: event must be lowercase`);
    }
    for (const template of [def.deepLink, def.dedupe, def.title, def.body]) {
      for (const match of String(template).matchAll(/\{([^{}]*)\}/g)) {
        if (!PLACEHOLDER_PATTERN.test(match[1])) {
          problems.push(`${label}: invalid placeholder {${match[1]}}`);
        }
      }
    }
    if (def.priority === 'silent' && def.channels.inbox) {
      problems.push(`${label}: silent updates must not create inbox noise`);
    }
  }
  return problems;
}
