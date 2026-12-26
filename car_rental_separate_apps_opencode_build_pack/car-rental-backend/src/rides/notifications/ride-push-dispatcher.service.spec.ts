import { createInMemoryModel } from '../rides/ride-test.models';
import { RidePushDispatcherService } from './ride-push-dispatcher.service';

const NOW = new Date('2026-12-23T04:15:00.000Z');

function dispatchResult(input: any, overrides: Record<string, any> = {}) {
  const result: any = {
    ok: true,
    event: input.event,
    notificationId: input.notificationId ?? 'ntf_derived',
    inboxNotificationId: input.inboxNotificationId ?? input.notificationId ?? 'ntf_derived',
    inboxCreated: true,
    inboxOk: true,
    push: {
      allowed: true,
      sent: 1,
      failed: 0,
      deduped: 0,
      devices: 1,
      prunedTokens: 0,
    },
    sent: 1,
    failed: 0,
    devices: 1,
    prunedTokens: 0,
    ...overrides,
  };
  return result;
}

function buildHarness(resultOverrides: Record<string, any> = {}) {
  const rides = createInMemoryModel({ name: 'rides' });
  const dispatcher = {
    dispatch: jest.fn(async (input: any) => dispatchResult(input, resultOverrides)),
  };
  const service = new RidePushDispatcherService(
    rides.model as any,
    {} as any,
    {} as any,
    {} as any,
    undefined,
    dispatcher as any,
  );
  return { service, rides, dispatcher };
}

async function seedRide(
  rides: ReturnType<typeof createInMemoryModel>,
  overrides: Record<string, any> = {},
) {
  await rides.model.create({
    companyId: 'comp_a',
    rideId: 'rd_1',
    customerId: 'cust_1',
    status: 'driver_assigned',
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1' },
    eventSequence: 3,
    ...overrides,
  });
}

describe('RidePushDispatcherService unified ride lifecycle dispatch (Phase 2)', () => {
  it('dispatches customer state transitions through NotificationDispatchService with catalog copy and dedupe ids', async () => {
    const h = buildHarness();
    await seedRide(h.rides);
    const result = await h.service.dispatchRideStateChange({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 3,
      toStatus: 'driver_assigned',
      now: NOW,
    });
    expect(result).toEqual({
      notificationId: 'ntf_rd_1_3_ride.driver_assigned',
      status: 'sent',
      attempted: 1,
      sent: 1,
      deduped: 0,
      pruned: 0,
      failed: 0,
    });
    expect(h.dispatcher.dispatch).toHaveBeenCalledTimes(1);
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'customer',
        principalId: 'cust_1',
        event: 'ride.driver_assigned',
        title: 'Pilot assigned',
        body: 'Your Kwiqdo pilot is on the way. Tap to track live.',
        deepLink: 'wheelhouse://ride/rd_1',
        notificationId: 'ntf_rd_1_3_ride.driver_assigned',
        dedupeKey: 'ntf_rd_1_3_ride.driver_assigned',
        data: expect.objectContaining({
          rideId: 'rd_1',
          tier: 'T3',
          channel: 'ride_updates_v3',
          popup: 'banner',
        }),
        now: NOW,
      }),
    );
  });

  it('drops stale transitions after the ride has progressed and skips unknown statuses', async () => {
    const h = buildHarness();
    await seedRide(h.rides, { status: 'completed', eventSequence: 8 });
    const stale = await h.service.dispatchRideStateChange({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 4,
      toStatus: 'arrived_pickup',
      now: NOW,
    });
    expect(stale).toEqual({
      notificationId: 'ntf_rd_1_4_ride.driver_arrived',
      status: 'skipped_stale',
      attempted: 0,
      sent: 0,
      deduped: 0,
      pruned: 0,
      failed: 0,
    });
    expect(h.dispatcher.dispatch).not.toHaveBeenCalled();

    const unknown = await h.service.dispatchRideStateChange({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 9,
      toStatus: 'not_a_status',
      now: NOW,
    });
    expect(unknown).toMatchObject({ notificationId: null, status: 'skipped_unknown' });
  });

  it('notifies both customer and captain on cancel/no-show transitions with audience-specific ids and deep links', async () => {
    const h = buildHarness();
    await seedRide(h.rides, {
      status: 'cancelled_by_customer',
      eventSequence: 5,
    });
    const cancelled = await h.service.dispatchRideTransition({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 5,
      toStatus: 'cancelled_by_customer',
      now: NOW,
    });
    expect(cancelled.customer).toMatchObject({
      notificationId: 'ntf_rd_1_5_ride.cancelled_by_customer',
      status: 'sent',
    });
    expect(cancelled.captain).toMatchObject({
      notificationId: 'ntf_rd_1_5_ride.cancelled_by_customer_captain',
      status: 'sent',
    });
    expect(h.dispatcher.dispatch).toHaveBeenCalledTimes(2);
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'customer',
        principalId: 'cust_1',
        event: 'ride.cancelled_by_customer',
        title: 'Ride cancelled',
        deepLink: 'wheelhouse://ride/rd_1',
      }),
    );
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'captain',
        principalId: 'rider_1',
        event: 'ride.cancelled_by_customer',
        title: 'Customer cancelled the ride',
        deepLink: 'wheelhouse-captain://ride/rd_1',
        notificationId: 'ntf_rd_1_5_ride.cancelled_by_customer_captain',
      }),
    );

    const noShowHarness = buildHarness();
    await seedRide(noShowHarness.rides, {
      status: 'no_show_customer',
      eventSequence: 6,
    });
    const noShow = await noShowHarness.service.dispatchRideTransition({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 6,
      toStatus: 'no_show_customer',
      now: NOW,
    });
    expect(noShow.customer).toMatchObject({
      notificationId: 'ntf_rd_1_6_ride.no_show',
      status: 'sent',
    });
    expect(noShow.captain).toMatchObject({
      notificationId: 'ntf_rd_1_6_ride.no_show_customer_captain',
      status: 'sent',
    });
    expect(noShowHarness.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'customer',
        event: 'ride.no_show',
        title: 'Ride closed (no-show)',
        deepLink: 'wheelhouse://ride/rd_1',
      }),
    );
    expect(noShowHarness.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'captain',
        event: 'ride.no_show_customer',
        title: 'Customer marked no-show',
        deepLink: 'wheelhouse-captain://ride/rd_1',
      }),
    );
  });

  it('dispatches ride.booked / ride.scheduled_confirmed from creation events', async () => {
    const h = buildHarness();
    await seedRide(h.rides, { status: 'searching_driver', eventSequence: 1 });
    const booked = await h.service.dispatchRideLifecycleCreated({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 1,
      status: 'searching_driver',
      now: NOW,
    });
    expect(booked).toMatchObject({
      notificationId: 'ntf_rd_1_1_ride.booked',
      status: 'sent',
    });
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'customer',
        event: 'ride.booked',
        title: 'Ride booked',
        body: 'Your ride is confirmed. Tap to view pickup details.',
        deepLink: 'wheelhouse://ride/rd_1',
        notificationId: 'ntf_rd_1_1_ride.booked',
      }),
    );

    const scheduledHarness = buildHarness();
    await seedRide(scheduledHarness.rides, {
      status: 'scheduled',
      eventSequence: 1,
    });
    const scheduled = await scheduledHarness.service.dispatchRideLifecycleCreated({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 1,
      status: 'scheduled',
      now: NOW,
    });
    expect(scheduled).toMatchObject({
      notificationId: 'ntf_rd_1_1_ride.scheduled_confirmed',
      status: 'sent',
    });
    expect(scheduledHarness.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ride.scheduled_confirmed',
        deepLink: 'wheelhouse://ride/scheduled',
      }),
    );
  });

  it('notifies customer and assigned captain on payment failure', async () => {
    const h = buildHarness();
    await seedRide(h.rides, {
      status: 'payment_pending',
      eventSequence: 6,
    });
    const result = await h.service.dispatchPaymentFailed({
      companyId: 'comp_a',
      rideId: 'rd_1',
      now: NOW,
    });
    expect(result.customer).toMatchObject({
      notificationId: 'ntf_rd_1_6_ride.payment_failed',
      status: 'sent',
    });
    expect(result.captain).toMatchObject({
      notificationId: 'ntf_rd_1_6_ride.payment_failed_captain',
      status: 'sent',
    });
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'customer',
        event: 'ride.payment_failed',
        title: 'Payment did not go through',
        deepLink: 'wheelhouse://ride/rd_1/payment',
      }),
    );
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'captain',
        event: 'ride.payment_failed',
        title: 'Customer payment failed (NSF)',
        deepLink: 'wheelhouse-captain://ride/rd_1',
      }),
    );
  });

  it('notifies the assigned captain for a scheduled ride assignment', async () => {
    const h = buildHarness();
    await seedRide(h.rides, {
      status: 'driver_assigned',
      eventSequence: 3,
      scheduledAt: new Date('2026-12-24T04:15:00.000Z'),
    });
    const result = await h.service.dispatchRideScheduledAssigned({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 3,
      now: NOW,
    });
    expect(result).toMatchObject({
      notificationId: 'ntf_rd_1_3_ride.scheduled_assigned_captain',
      status: 'sent',
    });
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'captain',
        principalId: 'rider_1',
        event: 'ride.scheduled_assigned',
        title: 'Scheduled ride assigned',
        deepLink: 'wheelhouse-captain://ride/rd_1',
        notificationId: 'ntf_rd_1_3_ride.scheduled_assigned_captain',
      }),
    );
  });

  it('notifies the assigned captain when payment is collected with a deterministic reference key', async () => {
    const h = buildHarness({ inboxOk: true, push: { allowed: true, sent: 0, failed: 0, deduped: 0, devices: 0, prunedTokens: 0, skipped: 'no_active_device' }, sent: 0, failed: 0, devices: 0 });
    await seedRide(h.rides, {
      status: 'completed',
      eventSequence: 7,
    });
    const result = await h.service.dispatchPaymentCollected({
      companyId: 'comp_a',
      rideId: 'rd_1',
      paymentReference: 'pay_abc',
      now: NOW,
    });
    expect(result.status).toBe('sent');
    const call = h.dispatcher.dispatch.mock.calls[0][0];
    expect(call).toEqual(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'captain',
        principalId: 'rider_1',
        event: 'payment.collected',
        title: 'Payment received',
        deepLink: 'wheelhouse-captain://ride/rd_1',
        dedupeKey: 'payment:rd_1:collected:pay_abc',
      }),
    );
    expect(call.notificationId).toMatch(/^ntf_[a-f0-9]{24}$/);
    // The derived notification id is stable across replays.
    await h.service.dispatchPaymentCollected({
      companyId: 'comp_a',
      rideId: 'rd_1',
      paymentReference: 'pay_abc',
      now: NOW,
    });
    expect(h.dispatcher.dispatch.mock.calls[1][0].notificationId).toBe(call.notificationId);
  });

  it('pushes captain ride offers (critical fullscreen) and inbox-only offer-cancelled notices', async () => {
    const h = buildHarness();
    const offer = await h.service.dispatchCaptainOffer({
      companyId: 'comp_a',
      rideId: 'rd_1',
      offerId: 'ro_9',
      riderId: 'rider_1',
      expiresAt: new Date('2026-12-23T04:16:00.000Z'),
      now: NOW,
    });
    expect(offer).toMatchObject({
      notificationId: 'ntf_ro_9_1_offer.ride_offer_captain',
      status: 'sent',
    });
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'captain',
        principalId: 'rider_1',
        event: 'offer.ride_offer',
        title: 'New ride offer',
        body: 'A new ride is nearby. Tap to accept before it expires.',
        deepLink: 'wheelhouse-captain://offer/ro_9',
        notificationId: 'ntf_ro_9_1_offer.ride_offer_captain',
        dedupeKey: 'offer:ro_9',
        data: expect.objectContaining({
          rideId: 'rd_1',
          offerId: 'ro_9',
          tier: 'T4',
          channel: 'ride_critical_v3',
          popup: 'fullscreen',
          expiresAt: '2026-12-23T04:16:00.000Z',
        }),
        now: NOW,
      }),
    );

    const cancelled = await h.service.dispatchOfferCancelled({
      companyId: 'comp_a',
      rideId: 'rd_1',
      offerId: 'ro_9',
      riderId: 'rider_1',
      now: NOW,
    });
    expect(cancelled).toMatchObject({
      notificationId: 'ntf_ro_9_1_offer.ride_offer_cancelled_captain',
      status: 'sent',
    });
    expect(h.dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'captain',
        principalId: 'rider_1',
        event: 'offer.ride_offer_cancelled',
        title: 'Ride offer cancelled',
        deepLink: 'wheelhouse-captain://home',
        notificationId: 'ntf_ro_9_1_offer.ride_offer_cancelled_captain',
        dedupeKey: 'offer:ro_9:cancelled',
      }),
    );
  });

  it('maps dispatcher skip/prune counters onto the legacy summary contract', async () => {
    const pruned = buildHarness({
      push: { allowed: true, sent: 1, failed: 2, deduped: 1, devices: 3, prunedTokens: 1 },
      sent: 1,
      failed: 2,
      devices: 3,
      prunedTokens: 1,
    });
    await seedRide(pruned.rides);
    const prunedResult = await pruned.service.dispatchRideStateChange({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 3,
      toStatus: 'driver_assigned',
      now: NOW,
    });
    expect(prunedResult).toMatchObject({
      status: 'sent',
      attempted: 3,
      sent: 1,
      deduped: 1,
      pruned: 1,
      failed: 1,
    });

    const disabled = buildHarness({
      ok: false,
      inboxCreated: false,
      inboxOk: false,
      push: { allowed: false, sent: 0, failed: 0, deduped: 0, devices: 0, prunedTokens: 0, skipped: 'push_disabled' },
      sent: 0,
      failed: 0,
      devices: 0,
      prunedTokens: 0,
    });
    await seedRide(disabled.rides);
    const disabledResult = await disabled.service.dispatchRideStateChange({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 3,
      toStatus: 'driver_assigned',
      now: NOW,
    });
    expect(disabledResult).toMatchObject({
      status: 'skipped_disabled',
      attempted: 0,
      sent: 0,
    });
  });
});
