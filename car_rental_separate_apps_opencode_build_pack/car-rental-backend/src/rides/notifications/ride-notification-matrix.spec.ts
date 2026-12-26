import {
  buildNotificationId,
  buildRideDeepLink,
  isStaleRideNotification,
  resolveRideNotification,
  resolveRideNotificationByEvent,
} from './ride-notification-matrix';

describe('ride-notification-matrix (B0-2)', () => {
  it('maps arrived_pickup and cancelled_by_driver to T4 critical alerts', () => {
    const arrived = resolveRideNotification('arrived_pickup');
    expect(arrived).toMatchObject({
      tier: 'T4',
      channel: 'ride_critical_v3',
      popup: 'fullscreen',
      iosInterruptionLevel: 'time-sensitive',
    });

    const cancelled = resolveRideNotification('cancelled_by_driver');
    expect(cancelled).toMatchObject({
      tier: 'T4',
      channel: 'ride_critical_v3',
      popup: 'fullscreen',
      ongoing: 'end',
      liveActivity: 'end',
    });
  });

  it('never leaks OTP digits, phone numbers, or rupee fare amounts in alert copy', () => {
    const statuses = [
      'driver_assigned',
      'en_route_pickup',
      'arrived_pickup',
      'in_progress',
      'arrived_drop',
      'payment_pending',
      'completed',
      'cancelled_by_driver',
      'cancelled_by_customer',
      'no_driver_found',
      'no_show_customer',
      'expired',
    ];
    for (const status of statuses) {
      const d = resolveRideNotification(status);
      expect(d).not.toBeNull();
      const combined = `${d!.title} ${d!.body}`;
      expect(combined).not.toMatch(/\d{4}/);
      expect(combined).not.toMatch(/₹|INR|\+91/);
    }
  });

  it('detects stale notifications when ride progressed further', () => {
    expect(isStaleRideNotification('arrived_pickup', 'in_progress')).toBe(true);
    expect(isStaleRideNotification('driver_assigned', 'completed')).toBe(true);
    expect(isStaleRideNotification('arrived_pickup', 'arrived_pickup')).toBe(false);
    expect(isStaleRideNotification('in_progress', 'arrived_pickup')).toBe(false);
  });

  it('builds deterministic notificationId and deep link', () => {
    const d = resolveRideNotification('payment_pending')!;
    expect(buildNotificationId('rd_1', 7, d.type)).toBe('ntf_rd_1_7_ride.payment_pending');
    expect(buildRideDeepLink(d, 'rd_1')).toBe('wheelhouse://ride/rd_1/payment');
  });

  it('maps delivery parcel events into the unified push matrix without PII', () => {
    const offer = resolveRideNotification('delivery.offer_received');
    expect(offer).toMatchObject({
      tier: 'T4',
      channel: 'ride_critical_v3',
      popup: 'fullscreen',
      iosInterruptionLevel: 'time-sensitive',
    });
    expect(buildRideDeepLink(offer!, 'dlv_9')).toBe('wheelhouse://delivery/offer/dlv_9');

    for (const key of [
      'delivery.offer_received',
      'delivery.rider_assigned',
      'delivery.picked_up',
      'delivery.delivered',
      'delivery.rto_initiated',
      'delivery.failed',
    ]) {
      const d = resolveRideNotification(key);
      expect(d).not.toBeNull();
      const combined = `${d!.title} ${d!.body}`;
      expect(combined).not.toMatch(/\d{4}/);
      expect(combined).not.toMatch(/₹|INR|\+91/);
    }
  });

  it('maps captain offer, cancel, no-show and payment events onto the frozen catalog', () => {
    const offer = resolveRideNotificationByEvent('captain', 'offer.ride_offer')!;
    expect(offer).toMatchObject({
      type: 'offer.ride_offer',
      audience: 'captain',
      tier: 'T4',
      channel: 'ride_critical_v3',
      popup: 'fullscreen',
      title: 'New ride offer',
      iosInterruptionLevel: 'time-sensitive',
    });
    expect(buildRideDeepLink(offer, 'ro_9')).toBe('wheelhouse-captain://offer/ro_9');
    expect(buildNotificationId('rd_1', 7, offer.type, 'captain')).toBe(
      'ntf_rd_1_7_offer.ride_offer_captain',
    );
    // Legacy customer id format stays unchanged.
    expect(buildNotificationId('rd_1', 7, 'ride.payment_pending')).toBe(
      'ntf_rd_1_7_ride.payment_pending',
    );

    const cancelled = resolveRideNotification('cancelled_by_customer', 'captain')!;
    expect(cancelled).toMatchObject({
      type: 'ride.cancelled_by_customer',
      audience: 'captain',
      title: 'Customer cancelled the ride',
      deepLinkScheme: 'wheelhouse-captain',
    });
    expect(buildRideDeepLink(cancelled, 'rd_1')).toBe('wheelhouse-captain://ride/rd_1');
    expect(resolveRideNotification('cancelled_by_customer', 'customer')).toMatchObject({
      type: 'ride.cancelled_by_customer',
      audience: 'customer',
      title: 'Ride cancelled',
    });

    const noShow = resolveRideNotification('no_show_customer', 'captain')!;
    expect(noShow).toMatchObject({
      type: 'ride.no_show_customer',
      audience: 'captain',
      title: 'Customer marked no-show',
    });
    const noShowCustomer = resolveRideNotification('no_show_customer', 'customer')!;
    expect(noShowCustomer).toMatchObject({
      type: 'ride.no_show',
      audience: 'customer',
      title: 'Ride closed (no-show)',
    });

    const customerPaymentFailed = resolveRideNotificationByEvent(
      'customer',
      'ride.payment_failed',
    )!;
    expect(customerPaymentFailed).toMatchObject({
      type: 'ride.payment_failed',
      audience: 'customer',
      title: 'Payment did not go through',
    });
    expect(buildRideDeepLink(customerPaymentFailed, 'rd_1')).toBe(
      'wheelhouse://ride/rd_1/payment',
    );
    const captainPaymentFailed = resolveRideNotificationByEvent(
      'captain',
      'ride.payment_failed',
    )!;
    expect(captainPaymentFailed).toMatchObject({
      type: 'ride.payment_failed',
      audience: 'captain',
      title: 'Customer payment failed (NSF)',
    });
    expect(buildRideDeepLink(captainPaymentFailed, 'rd_1')).toBe(
      'wheelhouse-captain://ride/rd_1',
    );

    const collected = resolveRideNotificationByEvent('captain', 'payment.collected')!;
    expect(collected).toMatchObject({
      type: 'payment.collected',
      audience: 'captain',
      title: 'Payment received',
    });
    expect(buildRideDeepLink(collected, 'rd_1')).toBe('wheelhouse-captain://ride/rd_1');

    const offerCancelled = resolveRideNotificationByEvent(
      'captain',
      'offer.ride_offer_cancelled',
    )!;
    expect(offerCancelled).toMatchObject({
      type: 'offer.ride_offer_cancelled',
      audience: 'captain',
      title: 'Ride offer cancelled',
    });
    expect(buildRideDeepLink(offerCancelled, 'ro_9')).toBe('wheelhouse-captain://home');

    for (const descriptor of [
      offer,
      cancelled,
      noShow,
      noShowCustomer,
      customerPaymentFailed,
      captainPaymentFailed,
      collected,
      offerCancelled,
    ]) {
      const combined = `${descriptor.title} ${descriptor.body}`;
      expect(combined).not.toMatch(/\d{4}/);
      expect(combined).not.toMatch(/₹|INR|\+91/);
    }
  });

  it('maps booking, scheduled confirmation and no-driver customer events', () => {
    const booked = resolveRideNotificationByEvent('customer', 'ride.booked')!;
    expect(booked).toMatchObject({
      type: 'ride.booked',
      audience: 'customer',
      title: 'Ride booked',
    });
    expect(buildRideDeepLink(booked, 'rd_1')).toBe('wheelhouse://ride/rd_1');

    const scheduled = resolveRideNotificationByEvent('customer', 'ride.scheduled_confirmed')!;
    expect(scheduled).toMatchObject({
      type: 'ride.scheduled_confirmed',
      audience: 'customer',
      title: 'Scheduled ride confirmed',
    });
    expect(buildRideDeepLink(scheduled, 'rd_1')).toBe('wheelhouse://ride/scheduled');

    const noDriver = resolveRideNotification('no_driver_found')!;
    expect(buildRideDeepLink(noDriver, 'rd_1')).toBe('wheelhouse://book?repeat=last');
  });
});
