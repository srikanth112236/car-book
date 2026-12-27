import {
  DEFAULT_RICH_PUSH_COLOR,
  type PushChannelId,
  type PushPriority,
  type RichPushAction,
  type RichPushConfig,
  type RichPushStyle,
} from './rich-push';

export interface EventStyleRule {
  style: RichPushStyle;
  channelId: PushChannelId;
  priority: PushPriority;
  sound: string;
  color?: string;
  actions?: RichPushAction[];
  ttlSeconds?: number;
  collapseKey?: string;
  progress?: RichPushConfig['progress'];
  /** Extra Android Notifee hints forwarded via payload.meta */
  meta?: Record<string, string>;
}

const SOUND = {
  rideAlert: 'kwiqdo_ride_alert',
  arrived: 'kwiqdo_arrived',
  chatPop: 'kwiqdo_chat_pop',
  chime: 'kwiqdo_chime',
  urgentSos: 'kwiqdo_urgent_sos',
} as const;

const A_OPEN = (id: string, title: string): RichPushAction => ({
  id,
  title,
  intent: 'open_screen',
});

const A_DISMISS = (title = 'Dismiss'): RichPushAction => ({
  id: 'dismiss',
  title,
  intent: 'dismiss',
});

const A_REPLY: RichPushAction = {
  id: 'reply',
  title: 'Reply',
  intent: 'api_call',
};

const A_CALL: RichPushAction = {
  id: 'call',
  title: 'Call',
  intent: 'api_call',
};

export const CUSTOMER_EVENT_STYLE_MAP: Record<string, EventStyleRule> = {
  // Booking & Searching
  'ride.booked': {
    style: 'progress',
    channelId: 'ride_alerts',
    priority: 'default',
    sound: SOUND.chime,
    progress: { max: 100, current: 0, indeterminate: true, variant: 'indeterminate' },
    actions: [A_OPEN('track', 'View'), A_DISMISS('Hide')],
    meta: { collapseGroup: 'active_ride' },
  },
  'ride.driver_assigned': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_CALL, A_OPEN('chat', 'Chat'), A_OPEN('share', 'Share')],
    meta: { ongoing: 'true', collapseGroup: 'active_ride' },
  },
  'ride.en_route_pickup': {
    style: 'progress',
    channelId: 'ride_alerts',
    priority: 'default',
    sound: SOUND.chime,
    progress: { max: 100, current: 55, variant: 'determinate' },
    meta: { ongoing: 'true', collapseGroup: 'active_ride' },
  },
  'ride.driver_arrived': {
    style: 'fullscreen',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.urgentSos,
    color: '#DC2626',
    actions: [A_OPEN('open', 'I Am Coming'), A_CALL, A_DISMISS()],
    ttlSeconds: 180,
    meta: {
      channelOverride: 'sos_critical',
      loopSound: 'true',
      timeoutAfterMs: '30000',
      collapseGroup: 'active_ride',
    },
  },
  'ride.started': {
    style: 'progress',
    channelId: 'ride_alerts',
    priority: 'default',
    sound: SOUND.chime,
    progress: { max: 100, current: 75, variant: 'determinate' },
    actions: [A_OPEN('track', 'Track'), A_OPEN('share', 'Share')],
    meta: { ongoing: 'true', collapseGroup: 'active_ride' },
  },
  'ride.arrived_drop': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.arrived,
    actions: [A_OPEN('pay', 'Pay / View')],
    meta: { collapseGroup: 'active_ride' },
  },
  'ride.completed': {
    style: 'big_text',
    channelId: 'system',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('rate', 'Rate Ride'), A_OPEN('receipt', 'Receipt')],
    meta: { ongoing: 'false', collapseGroup: 'active_ride' },
  },
  'ride.cancelled_by_driver': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.urgentSos,
    color: '#DC2626',
    actions: [A_OPEN('rebook', 'Book Again')],
    meta: { channelOverride: 'sos_critical', ongoing: 'false', collapseGroup: 'active_ride' },
  },
  'ride.cancelled_by_customer': {
    style: 'text',
    channelId: 'system',
    priority: 'default',
    sound: SOUND.chime,
    meta: { ongoing: 'false', collapseGroup: 'active_ride' },
  },
  'ride.no_driver_found': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('retry', 'Retry')],
    meta: { ongoing: 'false', collapseGroup: 'active_ride' },
  },
  'ride.no_show': {
    style: 'big_text',
    channelId: 'system',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('rebook', 'Book Again')],
  },
  'ride.expired': {
    style: 'text',
    channelId: 'system',
    priority: 'default',
    sound: SOUND.chime,
  },
  'ride.refund_processed': {
    style: 'text',
    channelId: 'system',
    priority: 'default',
    sound: SOUND.chime,
  },
  'ride.scheduled_reminder': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('view', 'View Ride'), A_DISMISS()],
  },
  'ride.scheduled_confirmed': {
    style: 'text',
    channelId: 'system',
    priority: 'default',
    sound: SOUND.chime,
  },
  'ride.recurring_cancelled': {
    style: 'text',
    channelId: 'system',
    priority: 'default',
    sound: SOUND.chime,
  },

  // Payments & Split
  'ride.payment_pending': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('pay', 'Pay Now')],
  },
  'ride.payment_failed': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    color: '#DC2626',
    actions: [A_OPEN('retry_pay', 'Retry Payment')],
  },
  'ride.split_invite_expired': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'ride.split_invite_paid': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'ride.split_paid': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'ride.split_invite_failed': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('pay', 'View Split')],
  },
  'payment.receipt_ready': {
    style: 'big_text',
    channelId: 'system',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('receipt', 'Open Receipt')],
  },
  'payment.refund_initiated': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'payment.prepaid_captured': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'payment.pending_reminder': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('pay', 'Pay Now')],
  },

  // Rewards, Pass, Savings & Habits
  'savings.unlocked': { style: 'big_text', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'discount.reminder': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('book', 'Book Now')],
  },
  'discount.unlocked': { style: 'big_text', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'discount.expiring': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('book', 'Use Now')],
    meta: { timeoutAfterMs: '3600000' },
  },
  'pass.purchased': { style: 'image', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'pass.expiring': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('renew', 'Renew Pass')],
  },
  'pass.autopay_success': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'pass.autopay_failed': {
    style: 'big_text',
    channelId: 'system',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('pay', 'Fix Payment')],
  },
  'pass.upsell': {
    style: 'image',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('pass', 'View Pass')],
  },
  'referral.rewarded': { style: 'big_text', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'tier.level_up': { style: 'image', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'streak.at_risk': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('book', 'Keep Streak')],
  },
  'rewards.weekly_recap': { style: 'inbox', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'commute.morning': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('book', 'Book Now'), A_DISMISS('Later')],
    meta: { timeoutAfterMs: '2700000' },
  },
  'commute.evening': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('book', 'Book Home'), A_DISMISS('Later')],
    meta: { timeoutAfterMs: '2700000' },
  },
  'favorite_captain.nearby': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('book', 'Book Now')],
    meta: { timeoutAfterMs: '1800000' },
  },

  // Safety, Support, Ratings & Chat
  'safety.sos_acknowledged': {
    style: 'fullscreen',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.urgentSos,
    color: '#DC2626',
    actions: [A_OPEN('sos', 'Open Safety')],
    meta: { channelOverride: 'sos_critical' },
  },
  'dispute.resolved': { style: 'big_text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'rating.requested': {
    style: 'text',
    channelId: 'system',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('rate', 'Rate Pilot')],
  },
  'chat.message': {
    style: 'messaging',
    channelId: 'chat_messages',
    priority: 'high',
    sound: SOUND.chatPop,
    color: '#0D9488',
    actions: [A_REPLY],
  },

  // Parcels
  'delivery.rider_assigned': {
    style: 'progress',
    channelId: 'parcels',
    priority: 'high',
    sound: SOUND.arrived,
    color: '#0284C7',
    progress: { max: 100, current: 25, variant: 'milestones', steps: ['Booked', 'Assigned', 'Picked', 'Delivered'] },
  },
  'delivery.picked_up': {
    style: 'progress',
    channelId: 'parcels',
    priority: 'high',
    sound: SOUND.arrived,
    color: '#0284C7',
    progress: { max: 100, current: 55, variant: 'milestones', steps: ['Booked', 'Assigned', 'Picked', 'Delivered'] },
  },
  'delivery.delivered': {
    style: 'progress',
    channelId: 'parcels',
    priority: 'default',
    sound: SOUND.arrived,
    color: '#0284C7',
    progress: { max: 100, current: 100, variant: 'milestones', steps: ['Booked', 'Assigned', 'Picked', 'Delivered'] },
  },
  'delivery.rto_initiated': {
    style: 'big_text',
    channelId: 'parcels',
    priority: 'high',
    sound: SOUND.rideAlert,
    color: '#D97706',
  },
  'delivery.failed': {
    style: 'big_text',
    channelId: 'parcels',
    priority: 'high',
    sound: SOUND.rideAlert,
    color: '#DC2626',
  },
  'retention.nudge': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    color: '#0F766E',
    actions: [A_OPEN('book', 'Book Now'), A_DISMISS('Later')],
  },
};

export const CAPTAIN_EVENT_STYLE_MAP: Record<string, EventStyleRule> = {
  // Incoming Offers & Urgent
  'offer.ride_offer': {
    style: 'fullscreen',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.urgentSos,
    actions: [A_OPEN('accept', 'Accept'), A_DISMISS('Decline')],
    ttlSeconds: 45,
    meta: {
      channelOverride: 'sos_critical',
      loopSound: 'true',
      timeoutAfterMs: '30000',
      collapseGroup: 'ride_offer',
    },
  },
  'delivery.offer_received': {
    style: 'fullscreen',
    channelId: 'parcels',
    priority: 'high',
    sound: SOUND.rideAlert,
    color: '#0284C7',
    actions: [A_OPEN('accept', 'Accept'), A_DISMISS('Decline')],
    ttlSeconds: 45,
    meta: {
      loopSound: 'true',
      timeoutAfterMs: '30000',
      collapseGroup: 'ride_offer',
    },
  },
  'offer.ride_offer_cancelled': {
    style: 'text',
    channelId: 'ride_alerts',
    priority: 'default',
    sound: SOUND.chime,
    meta: { collapseGroup: 'ride_offer', timeoutAfterMs: '8000' },
  },
  'ride.cancelled_by_customer': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    color: '#DC2626',
    meta: { ongoing: 'false' },
  },
  'ride.no_show_customer': { style: 'big_text', channelId: 'ride_alerts', priority: 'default', sound: SOUND.chime },
  'ride.payment_failed': { style: 'big_text', channelId: 'ride_alerts', priority: 'high', sound: SOUND.rideAlert, color: '#DC2626' },
  'ride.scheduled_assigned': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('view', 'View Trip')],
  },
  'shift.window_starting': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('online', 'Go Online')],
  },

  // Safety & Disputes
  'safety.sos_triggered': {
    style: 'fullscreen',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.urgentSos,
    color: '#DC2626',
    actions: [A_OPEN('sos', 'Open SOS')],
    meta: { channelOverride: 'sos_critical' },
  },
  'dispute.opened': { style: 'big_text', channelId: 'system', priority: 'high', sound: SOUND.rideAlert },

  // Chat & Ratings
  'chat.message': {
    style: 'messaging',
    channelId: 'chat_messages',
    priority: 'high',
    sound: SOUND.chatPop,
    color: '#0D9488',
    actions: [A_REPLY],
  },
  'rating.requested': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },

  // Payouts, Earnings & Advances
  'payment.collected': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'payout.credited': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'payout.failed': {
    style: 'big_text',
    channelId: 'ride_alerts',
    priority: 'high',
    sound: SOUND.rideAlert,
    color: '#DC2626',
    actions: [A_OPEN('earnings', 'View Payouts')],
  },
  'payout.scheduled': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'earnings.adjustment': { style: 'big_text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'earnings.penalty': { style: 'big_text', channelId: 'system', priority: 'high', sound: SOUND.rideAlert, color: '#DC2626' },
  'advance.offer': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('advance', 'View Offer')],
  },
  'advance.repayment_due': {
    style: 'big_text',
    channelId: 'system',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('advance', 'Pay Now')],
  },

  // Bonus, Slabs, Zones & Smart Nudges
  'milestone.unlocked': { style: 'big_text', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'milestone.progress_nudge': {
    style: 'progress',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    progress: { max: 100, current: 70, variant: 'determinate' },
  },
  'commission.free_day_activated': { style: 'image', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'free_day.expiry_reminder': { style: 'big_text', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'referral.rewarded': { style: 'big_text', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'tier.level_up': { style: 'image', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'captain.morning_kickoff': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('online', 'Go Online'), A_DISMISS('Snooze')],
  },
  'captain.afternoon_parcels': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    actions: [A_OPEN('parcels', 'View Parcels')],
  },
  'captain.slab_nudge': {
    style: 'progress',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    progress: { max: 100, current: 65, variant: 'determinate' },
  },
  'captain.milestone_nudge': {
    style: 'progress',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    progress: { max: 100, current: 75, variant: 'determinate' },
  },
  'captain.free_day_expiry': { style: 'big_text', channelId: 'promos', priority: 'default', sound: SOUND.chime },
  'captain.zone_busy': {
    style: 'image',
    channelId: 'promos',
    priority: 'high',
    sound: SOUND.rideAlert,
    actions: [A_OPEN('heatmap', 'Go Online')],
    meta: { timeoutAfterMs: '1200000' },
  },
  'captain.weekly_recap': { style: 'inbox', channelId: 'promos', priority: 'default', sound: SOUND.chime },

  // KYC
  'system.kyc_verified': { style: 'text', channelId: 'system', priority: 'default', sound: SOUND.chime },
  'system.kyc_action_required': {
    style: 'big_text',
    channelId: 'system',
    priority: 'high',
    sound: SOUND.rideAlert,
    color: '#D97706',
    actions: [A_OPEN('kyc', 'Fix Now')],
  },
  'retention.pilot_nudge': {
    style: 'big_text',
    channelId: 'promos',
    priority: 'default',
    sound: SOUND.chime,
    color: '#0F766E',
    actions: [A_OPEN('go_online', 'Open App'), A_DISMISS('Later')],
  },
};

export function getDefaultEventStyleRule(
  eventKey: string,
  audience?: 'customer' | 'captain' | string,
): EventStyleRule | undefined {
  if (audience === 'captain') {
    return CAPTAIN_EVENT_STYLE_MAP[eventKey] ?? CUSTOMER_EVENT_STYLE_MAP[eventKey];
  }
  return CUSTOMER_EVENT_STYLE_MAP[eventKey] ?? CAPTAIN_EVENT_STYLE_MAP[eventKey];
}

export function getDefaultRichPushConfig(
  eventKey: string,
  audience?: 'customer' | 'captain' | string,
): RichPushConfig {
  const rule = getDefaultEventStyleRule(eventKey, audience);
  if (!rule) {
    return {
      style: 'text',
      enabled: true,
      templateVersion: 2,
      color: DEFAULT_RICH_PUSH_COLOR,
      channelId: 'system',
      priority: 'default',
      sound: SOUND.chime,
      actions: [],
    };
  }
  return {
    style: rule.style,
    enabled: true,
    templateVersion: 2,
    color: rule.color ?? DEFAULT_RICH_PUSH_COLOR,
    channelId: rule.channelId,
    priority: rule.priority,
    sound: rule.sound,
    ...(rule.actions ? { actions: rule.actions } : {}),
    ...(rule.ttlSeconds ? { ttlSeconds: rule.ttlSeconds } : {}),
    ...(rule.collapseKey ? { collapseKey: rule.collapseKey } : {}),
    ...(rule.progress ? { progress: rule.progress } : {}),
  };
}
