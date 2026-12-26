import { RideFinancialService } from './ride-financial.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-22T07:00:00.000Z');

function buildRide(rideId: string) {
  return {
    rideId,
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'CAB_MINI',
    paymentMode: 'online',
    paymentStatus: 'paid',
    amountPaidPaise: 7400,
    rateCardId: 'rc_1',
    rateCardVersion: 2,
    rateCardSnapshot: { rateCardId: 'rc_1', version: 2 },
    appliedSnapshot: { roadKm: 6 },
    assignment: {
      assignmentId: `asg_${rideId}`,
      riderId: 'rider_1',
      vehicleId: 'veh_1',
      status: 'payment_pending',
      isActive: true,
    },
    timeline: [{ status: 'payment_pending', at: NOW.toISOString(), actor: { type: 'rider', id: 'rider_1' } }],
    events: [{ seq: 1, rideId, type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 4,
    eventSequence: 1,
    completedAt: NOW,
    fareSnapshot: {
      baseFarePaise: 2000,
      distanceFarePaise: 3600,
      timeFarePaise: 1000,
      nightFarePaise: 0,
      waitingFarePaise: 200,
      pickupCompensationPaise: 300,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 7100,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      totalChargePaise: 7400,
      currency: 'INR',
    },
  };
}

describe('RideFinancialService milestone outbox wiring (Phase 3)', () => {
  it('appends one deterministic trip.completed event per recorded ride completion', async () => {
    const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
    const counters = createInMemoryModel({
      name: 'ride_daily_counters',
      unique: [{ name: 'ux_ride_daily_counters_rider_day', fields: ['riderId', 'istDayKey'] }],
    });
    const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
    const assignments = createInMemoryModel({ name: 'ride_assignments' });
    const availabilities = createInMemoryModel({ name: 'rideravailability' });
    const audit = { write: jest.fn(async () => undefined) };
    const outbox = {
      appendEvent: jest.fn(async (input: any) => ({
        event: { ...input },
        duplicate: false,
        created: true,
      })),
    };
    const service = new RideFinancialService(
      financials.model as any,
      counters.model as any,
      rides.model as any,
      assignments.model as any,
      availabilities.model as any,
      audit as any,
      undefined,
      undefined,
      outbox as any,
    );

    const first = await service.recordRideCompletion({
      ride: buildRide('rd_outbox_1'),
      completedAt: NOW,
      env: {},
    });
    expect(first.replayed).toBe(false);
    expect(outbox.appendEvent).toHaveBeenCalledTimes(1);
    const input = outbox.appendEvent.mock.calls[0][0];
    expect(input).toMatchObject({
      companyId: 'comp_a',
      type: 'trip.completed',
      payload: {
        rideId: 'rd_outbox_1',
        riderId: 'rider_1',
        customerId: 'cust_1',
        service: 'ride',
        completedAt: NOW.toISOString(),
        rideNumberToday: 1,
        totalChargePaise: 7400,
        commissionBasePaise: 7100,
        commissionPaise: 1065,
      },
    });
    expect(input.eventId).toMatch(/^mev_[a-f0-9]{24}$/);

    const replay = await service.recordRideCompletion({
      ride: buildRide('rd_outbox_1'),
      completedAt: NOW,
      env: {},
    });
    expect(replay.replayed).toBe(true);
    expect(outbox.appendEvent).toHaveBeenCalledTimes(1);
  });

  it('publishes a commission.slab_changed hint to the captain subject on completion', async () => {
    const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
    const counters = createInMemoryModel({
      name: 'ride_daily_counters',
      unique: [{ name: 'ux_ride_daily_counters_rider_day', fields: ['riderId', 'istDayKey'] }],
    });
    const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
    const assignments = createInMemoryModel({ name: 'ride_assignments' });
    const availabilities = createInMemoryModel({ name: 'rideravailability' });
    const rewardsRealtime = {
      publishCaptain: jest.fn(async () => ({ published: true })),
    };
    const service = new RideFinancialService(
      financials.model as any,
      counters.model as any,
      rides.model as any,
      assignments.model as any,
      availabilities.model as any,
      undefined,
      undefined,
      undefined,
      undefined,
      rewardsRealtime as any,
    );

    const outcome = await service.recordRideCompletion({
      ride: buildRide('rd_slab_hint_1'),
      completedAt: NOW,
      env: {},
    });
    expect(outcome.replayed).toBe(false);
    expect(rewardsRealtime.publishCaptain).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      'commission.slab_changed',
      expect.objectContaining({
        rideId: 'rd_slab_hint_1',
        service: 'ride',
        tripNumber: 1,
        slabNumber: 1,
        rateBps: 1500,
        commissionPaise: 1065,
      }),
      NOW,
    );

    // Replays do not republish the hint.
    await service.recordRideCompletion({
      ride: buildRide('rd_slab_hint_1'),
      completedAt: NOW,
      env: {},
    });
    expect(rewardsRealtime.publishCaptain).toHaveBeenCalledTimes(1);
  });

  it('notifies the unified dispatcher on completed rides (ride.completed + payment.collected)', async () => {
    const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
    const counters = createInMemoryModel({
      name: 'ride_daily_counters',
      unique: [{ name: 'ux_ride_daily_counters_rider_day', fields: ['riderId', 'istDayKey'] }],
    });
    const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
    const assignments = createInMemoryModel({ name: 'ride_assignments' });
    const availabilities = createInMemoryModel({ name: 'rideravailability' });
    const audit = { write: jest.fn(async () => undefined) };
    const notifications = {
      dispatchRideStateChange: jest.fn(async () => ({})),
      dispatchPaymentCollected: jest.fn(async () => ({})),
    };
    const service = new RideFinancialService(
      financials.model as any,
      counters.model as any,
      rides.model as any,
      assignments.model as any,
      availabilities.model as any,
      audit as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      notifications as any,
    );
    await rides.model.create({
      ...buildRide('rd_complete_notify'),
      status: 'payment_pending',
      assignment: {
        assignmentId: 'asg_rd_complete_notify',
        riderId: 'rider_1',
        vehicleId: 'veh_1',
        status: 'payment_pending',
        isActive: true,
      },
    });
    const result = await service.completeRideAndRecordFinancial({
      companyId: 'comp_a',
      rideId: 'rd_complete_notify',
      now: NOW,
      env: {},
    });
    expect(result.ride.status).toBe('completed');
    expect(notifications.dispatchRideStateChange).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_complete_notify',
        seq: 2,
        toStatus: 'completed',
        audience: 'customer',
        now: NOW,
        env: {},
      }),
    );
    expect(notifications.dispatchPaymentCollected).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_complete_notify',
        now: NOW,
        env: {},
      }),
    );
  });
});
