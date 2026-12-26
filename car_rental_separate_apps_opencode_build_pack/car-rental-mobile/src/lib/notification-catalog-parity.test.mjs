import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_EVENT_PREFIXES,
  isAllowedPushEvent,
  resolveNotificationRoute,
} from './pushPolicy.ts';
import {
  notificationCategoryForEvent,
  notificationTopicForEvent,
} from './notification-prefs-rules.ts';

/**
 * Phase 0 contract-freeze parity test.
 * Mirrors the backend `src/push/notification-event-catalog.ts` snapshot:
 * every catalog event must be allowed, routed, and mapped to the same
 * preference category + topic in this app. If the backend catalog changes,
 * update this frozen table (and the other app's copy) in the same PR.
 */
const CATALOG = [
  ["customer","ride.booked",{"event":"ride.booked","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.driver_assigned",{"event":"ride.driver_assigned","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.en_route_pickup",{"event":"ride.en_route_pickup","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.driver_arrived",{"event":"ride.driver_arrived","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.started",{"event":"ride.started","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.arrived_drop",{"event":"ride.arrived_drop","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.payment_pending",{"event":"ride.payment_pending","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/payment"},"/ride/payment/rd_sample1","rides",null],
  ["customer","ride.payment_failed",{"event":"ride.payment_failed","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/payment"},"/ride/payment/rd_sample1","rides",null],
  ["customer","ride.completed",{"event":"ride.completed","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/receipt"},"/ride/receipt/rd_sample1","rides",null],
  ["customer","ride.cancelled_by_driver",{"event":"ride.cancelled_by_driver","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.cancelled_by_customer",{"event":"ride.cancelled_by_customer","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.no_driver_found",{"event":"ride.no_driver_found","rideId":"rd_sample1","deepLink":"wheelhouse://book?repeat=last"},"/book?repeat=last","rides",null],
  ["customer","ride.no_show",{"event":"ride.no_show","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.expired",{"event":"ride.expired","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","ride.refund_processed",{"event":"ride.refund_processed","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/receipt"},"/ride/receipt/rd_sample1","rides",null],
  ["customer","ride.split_invite_expired",{"event":"ride.split_invite_expired","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/payment"},"/ride/payment/rd_sample1","rides",null],
  ["customer","ride.split_invite_paid",{"event":"ride.split_invite_paid","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/payment"},"/ride/payment/rd_sample1","rides",null],
  ["customer","ride.split_paid",{"event":"ride.split_paid","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/receipt"},"/ride/receipt/rd_sample1","rides",null],
  ["customer","ride.split_invite_failed",{"event":"ride.split_invite_failed","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/payment"},"/ride/payment/rd_sample1","rides",null],
  ["customer","ride.scheduled_reminder",{"event":"ride.scheduled_reminder","rideId":"rd_sample1","deepLink":"wheelhouse://ride/scheduled"},"/ride/scheduled","rides","commuteReminders"],
  ["customer","ride.scheduled_confirmed",{"event":"ride.scheduled_confirmed","rideId":"rd_sample1","deepLink":"wheelhouse://ride/scheduled"},"/ride/scheduled","rides","commuteReminders"],
  ["customer","ride.recurring_cancelled",{"event":"ride.recurring_cancelled","rideId":"rd_sample1","deepLink":"wheelhouse://ride/scheduled"},"/ride/scheduled","rides","commuteReminders"],
  ["customer","payment.receipt_ready",{"event":"payment.receipt_ready","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/receipt"},"/ride/receipt/rd_sample1","rides",null],
  ["customer","payment.refund_initiated",{"event":"payment.refund_initiated","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/receipt"},"/ride/receipt/rd_sample1","rides",null],
  ["customer","payment.prepaid_captured",{"event":"payment.prepaid_captured","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1"},"/ride/active?rideId=rd_sample1","rides",null],
  ["customer","payment.pending_reminder",{"event":"payment.pending_reminder","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/payment"},"/ride/payment/rd_sample1","rides",null],
  ["customer","savings.unlocked",{"event":"savings.unlocked","deepLink":"wheelhouse://rewards"},"/rewards","rewards","offersAndSavings"],
  ["customer","discount.reminder",{"event":"discount.reminder","deepLink":"wheelhouse://rewards"},"/rewards","rewards","offersAndSavings"],
  ["customer","discount.unlocked",{"event":"discount.unlocked","deepLink":"wheelhouse://rewards"},"/rewards","rewards","offersAndSavings"],
  ["customer","discount.expiring",{"event":"discount.expiring","deepLink":"wheelhouse://rewards"},"/rewards","rewards","offersAndSavings"],
  ["customer","pass.purchased",{"event":"pass.purchased","deepLink":"wheelhouse://pass"},"/pass","rewards","offersAndSavings"],
  ["customer","pass.expiring",{"event":"pass.expiring","deepLink":"wheelhouse://pass"},"/pass","rewards","offersAndSavings"],
  ["customer","pass.autopay_success",{"event":"pass.autopay_success","deepLink":"wheelhouse://pass"},"/pass","rewards","offersAndSavings"],
  ["customer","pass.autopay_failed",{"event":"pass.autopay_failed","deepLink":"wheelhouse://pass"},"/pass","rewards","offersAndSavings"],
  ["customer","pass.upsell",{"event":"pass.upsell","deepLink":"wheelhouse://pass"},"/pass","rewards","offersAndSavings"],
  ["customer","referral.rewarded",{"event":"referral.rewarded","code":"ABCD2345","deepLink":"wheelhouse://invite?code=ABCD2345"},"/invite?code=ABCD2345","rewards","offersAndSavings"],
  ["customer","tier.level_up",{"event":"tier.level_up","deepLink":"wheelhouse://rewards"},"/rewards","rewards","milestoneAlerts"],
  ["customer","streak.at_risk",{"event":"streak.at_risk","deepLink":"wheelhouse://rewards"},"/rewards","rewards","milestoneAlerts"],
  ["customer","rewards.weekly_recap",{"event":"rewards.weekly_recap","deepLink":"wheelhouse://rewards"},"/rewards","rewards","offersAndSavings"],
  ["customer","commute.morning",{"event":"commute.morning","deepLink":"wheelhouse://book?repeat=last"},"/book?repeat=last",null,"commuteReminders"],
  ["customer","commute.evening",{"event":"commute.evening","deepLink":"wheelhouse://book?repeat=reverse"},"/book?repeat=reverse",null,"commuteReminders"],
  ["customer","favorite_captain.nearby",{"event":"favorite_captain.nearby","captainId":"rider_sample1","deepLink":"wheelhouse://book?repeat=last&captainId=rider_sample1"},"/book?repeat=last&captainId=rider_sample1",null,"commuteReminders"],
  ["customer","safety.sos_acknowledged",{"event":"safety.sos_acknowledged","rideId":"rd_sample1","deepLink":"wheelhouse://ride/sos/rd_sample1"},"/ride/sos/rd_sample1","rides",null],
  ["customer","dispute.resolved",{"event":"dispute.resolved","deepLink":"wheelhouse://support"},"/support","rides",null],
  ["customer","rating.requested",{"event":"rating.requested","rideId":"rd_sample1","deepLink":"wheelhouse://ride/rd_sample1/receipt"},"/ride/receipt/rd_sample1","rides",null],
  ["customer","chat.message",{"event":"chat.message","rideId":"rd_sample1","deepLink":"wheelhouse://ride/chat/rd_sample1"},"/ride/active?rideId=chat",null,null],
  ["customer","delivery.rider_assigned",{"event":"delivery.rider_assigned","parcelId":"pcl_sample1","deepLink":"wheelhouse://parcel/pcl_sample1"},"/parcel/pcl_sample1","rides",null],
  ["customer","delivery.picked_up",{"event":"delivery.picked_up","parcelId":"pcl_sample1","deepLink":"wheelhouse://parcel/pcl_sample1"},"/parcel/pcl_sample1","rides",null],
  ["customer","delivery.delivered",{"event":"delivery.delivered","parcelId":"pcl_sample1","deepLink":"wheelhouse://parcel/pcl_sample1"},"/parcel/pcl_sample1","rides",null],
  ["customer","delivery.rto_initiated",{"event":"delivery.rto_initiated","parcelId":"pcl_sample1","deepLink":"wheelhouse://parcel/pcl_sample1"},"/parcel/pcl_sample1","rides",null],
  ["customer","delivery.failed",{"event":"delivery.failed","parcelId":"pcl_sample1","deepLink":"wheelhouse://parcel/pcl_sample1"},"/parcel/pcl_sample1","rides",null],
  ["captain","offer.ride_offer",{"event":"offer.ride_offer","offerId":"off_sample1","deepLink":"wheelhouse-captain://offer/off_sample1"},"/offer","offers",null],
  ["captain","offer.ride_offer_cancelled",{"event":"offer.ride_offer_cancelled","offerId":"off_sample1","deepLink":"wheelhouse-captain://home"},"/(tabs)/home","offers",null],
  ["captain","ride.cancelled_by_customer",{"event":"ride.cancelled_by_customer","rideId":"rd_sample1","deepLink":"wheelhouse-captain://ride/rd_sample1"},"/active-ride?rideId=rd_sample1","rides",null],
  ["captain","ride.no_show_customer",{"event":"ride.no_show_customer","rideId":"rd_sample1","deepLink":"wheelhouse-captain://ride/rd_sample1"},"/active-ride?rideId=rd_sample1","rides",null],
  ["captain","ride.payment_failed",{"event":"ride.payment_failed","rideId":"rd_sample1","deepLink":"wheelhouse-captain://ride/rd_sample1"},"/active-ride?rideId=rd_sample1","rides",null],
  ["captain","payment.collected",{"event":"payment.collected","rideId":"rd_sample1","deepLink":"wheelhouse-captain://ride/rd_sample1"},"/active-ride?rideId=rd_sample1","rides",null],
  ["captain","ride.scheduled_assigned",{"event":"ride.scheduled_assigned","rideId":"rd_sample1","deepLink":"wheelhouse-captain://ride/rd_sample1"},"/active-ride?rideId=rd_sample1","rides","commuteReminders"],
  ["captain","payout.credited",{"event":"payout.credited","deepLink":"wheelhouse-captain://earnings"},"/(tabs)/earnings","payouts",null],
  ["captain","payout.failed",{"event":"payout.failed","deepLink":"wheelhouse-captain://earnings"},"/(tabs)/earnings","payouts",null],
  ["captain","payout.scheduled",{"event":"payout.scheduled","deepLink":"wheelhouse-captain://earnings"},"/(tabs)/earnings","payouts",null],
  ["captain","earnings.adjustment",{"event":"earnings.adjustment","deepLink":"wheelhouse-captain://earnings"},"/(tabs)/earnings","payouts",null],
  ["captain","earnings.penalty",{"event":"earnings.penalty","deepLink":"wheelhouse-captain://earnings"},"/(tabs)/earnings","payouts",null],
  ["captain","advance.offer",{"event":"advance.offer","deepLink":"wheelhouse-captain://advances"},"/advances","payouts",null],
  ["captain","advance.repayment_due",{"event":"advance.repayment_due","deepLink":"wheelhouse-captain://advances"},"/advances","payouts",null],
  ["captain","milestone.unlocked",{"event":"milestone.unlocked","deepLink":"wheelhouse-captain://rewards"},"/milestones","rewards","milestoneAlerts"],
  ["captain","milestone.progress_nudge",{"event":"milestone.progress_nudge","deepLink":"wheelhouse-captain://rewards"},"/milestones","rewards","milestoneAlerts"],
  ["captain","commission.free_day_activated",{"event":"commission.free_day_activated","deepLink":"wheelhouse-captain://rewards/free-day"},"/rewards/free-day","rewards","milestoneAlerts"],
  ["captain","free_day.expiry_reminder",{"event":"free_day.expiry_reminder","deepLink":"wheelhouse-captain://rewards/free-day"},"/rewards/free-day","rewards","milestoneAlerts"],
  ["captain","referral.rewarded",{"event":"referral.rewarded","deepLink":"wheelhouse-captain://rewards"},"/milestones","rewards","offersAndSavings"],
  ["captain","tier.level_up",{"event":"tier.level_up","deepLink":"wheelhouse-captain://milestones"},"/milestones","rewards","milestoneAlerts"],
  ["captain","captain.morning_kickoff",{"event":"captain.morning_kickoff","deepLink":"wheelhouse-captain://home"},"/(tabs)/home",null,"commuteReminders"],
  ["captain","captain.afternoon_parcels",{"event":"captain.afternoon_parcels","deepLink":"wheelhouse-captain://jobs"},"/job-history",null,"commuteReminders"],
  ["captain","captain.slab_nudge",{"event":"captain.slab_nudge","deepLink":"wheelhouse-captain://home"},"/(tabs)/home",null,"milestoneAlerts"],
  ["captain","captain.milestone_nudge",{"event":"captain.milestone_nudge","deepLink":"wheelhouse-captain://rewards"},"/milestones",null,"milestoneAlerts"],
  ["captain","captain.free_day_expiry",{"event":"captain.free_day_expiry","deepLink":"wheelhouse-captain://rewards/free-day"},"/rewards/free-day","rewards","milestoneAlerts"],
  ["captain","captain.zone_busy",{"event":"captain.zone_busy","deepLink":"wheelhouse-captain://home"},"/(tabs)/home",null,"commuteReminders"],
  ["captain","captain.weekly_recap",{"event":"captain.weekly_recap","deepLink":"wheelhouse-captain://earnings"},"/(tabs)/earnings","rewards","milestoneAlerts"],
  ["captain","shift.window_starting",{"event":"shift.window_starting","deepLink":"wheelhouse-captain://shift-planner"},"/shift-planner",null,"commuteReminders"],
  ["captain","safety.sos_triggered",{"event":"safety.sos_triggered","rideId":"rd_sample1","deepLink":"wheelhouse-captain://ride/rd_sample1"},"/active-ride?rideId=rd_sample1","rides",null],
  ["captain","dispute.opened",{"event":"dispute.opened","deepLink":"wheelhouse-captain://support"},"/support","rides",null],
  ["captain","rating.requested",{"event":"rating.requested","rideId":"rd_sample1","deepLink":"wheelhouse-captain://ride/rd_sample1"},"/active-ride?rideId=rd_sample1","rides",null],
  ["captain","chat.message",{"event":"chat.message","rideId":"rd_sample1","deepLink":"wheelhouse-captain://chat/rd_sample1"},"/chat/rd_sample1",null,null],
  ["captain","system.kyc_verified",{"event":"system.kyc_verified","deepLink":"wheelhouse-captain://home"},"/(tabs)/home",null,null],
  ["captain","system.kyc_action_required",{"event":"system.kyc_action_required","deepLink":"wheelhouse-captain://kyc"},"/kyc",null,null],
  ["captain","delivery.offer_received",{"event":"delivery.offer_received","offerId":"off_sample1","deepLink":"wheelhouse-captain://jobs"},"/job-history","offers",null],
];

const EXPECTED_EVENT_PREFIXES = ["advance.","captain.","chat.","commission.","commute.","delivery.","discount.","dispute.","earnings.","favorite_captain.","free_day.","milestone.","offer.","pass.","payment.","payout.","rating.","referral.","rewards.","ride.","safety.","savings.","shift.","streak.","system.","tier."];

test('allows every frozen catalog prefix and rejects unknown/marketing events', () => {
  for (const prefix of EXPECTED_EVENT_PREFIXES) {
    assert.equal(
      ALLOWED_EVENT_PREFIXES.some((allowed) => allowed === prefix || allowed.startsWith(prefix) || prefix.startsWith(allowed)),
      true,
      'missing allowed prefix for ' + prefix,
    );
  }
  assert.equal(isAllowedPushEvent({ event: 'marketing.spam' }), false);
  assert.equal(isAllowedPushEvent({ event: 'unknown.thing' }), false);
});

test('routes and preference-maps every frozen catalog event', () => {
  assert.equal(CATALOG.length, 86);
  assert.equal(CATALOG.filter((row) => row[0] === 'customer').length, 51);
  assert.equal(CATALOG.filter((row) => row[0] === 'captain').length, 35);
  for (const [audience, event, payload, expectedRoute, expectedCategory, expectedTopic] of CATALOG) {
    const label = audience + ':' + event;
    assert.equal(isAllowedPushEvent(payload), true, label + ' should be allowed');
    assert.equal(
      resolveNotificationRoute(audience, payload),
      expectedRoute,
      label + ' route mismatch',
    );
    assert.equal(
      notificationCategoryForEvent(event),
      expectedCategory,
      label + ' category mismatch',
    );
    assert.equal(notificationTopicForEvent(event), expectedTopic, label + ' topic mismatch');
  }
});

test('frozen deep links map completed rides to receipt, payments to payment, and offers to offer', () => {
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'ride.completed',
      rideId: 'rd_9',
      deepLink: 'wheelhouse://ride/rd_9/receipt',
    }),
    '/ride/receipt/rd_9',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'ride.payment_pending',
      rideId: 'rd_9',
      deepLink: 'wheelhouse://ride/rd_9/payment',
    }),
    '/ride/payment/rd_9',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'ride.booked',
      rideId: 'rd_9',
      deepLink: 'wheelhouse://ride/rd_9',
    }),
    '/ride/active?rideId=rd_9',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'ride.split_invite_paid',
      rideId: 'rd_9',
      deepLink: 'wheelhouse://ride/rd_9/payment',
    }),
    '/ride/payment/rd_9',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'ride.scheduled_reminder',
      deepLink: 'wheelhouse://ride/scheduled',
    }),
    '/ride/scheduled',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'referral.rewarded',
      deepLink: 'wheelhouse://invite?code=abcd2345',
    }),
    '/invite?code=ABCD2345',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'offer.ride_offer',
      offerId: 'off_1',
      deepLink: 'wheelhouse-captain://offer/off_1',
    }),
    '/offer',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'payout.credited',
      payoutId: 'rpo_1',
      deepLink: 'wheelhouse-captain://earnings',
    }),
    '/(tabs)/earnings',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'shift.window_starting',
      deepLink: 'wheelhouse-captain://shift-planner',
    }),
    '/shift-planner',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'chat.message',
      rideId: 'rd_9',
      deepLink: 'wheelhouse-captain://chat/rd_9',
    }),
    '/chat/rd_9',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'system.kyc_action_required',
      deepLink: 'wheelhouse-captain://kyc',
    }),
    '/kyc',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'captain.zone_busy',
      deepLink: 'wheelhouse-captain://home',
    }),
    '/(tabs)/home',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'ride.driver_arrived',
      rideId: 'rd_9',
      deepLink: 'wheelhouse://ride/rd_9',
    }),
    '/ride/active?rideId=rd_9',
  );
});
