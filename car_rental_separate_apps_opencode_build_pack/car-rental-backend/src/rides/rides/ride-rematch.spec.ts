import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { RideCancelService } from './ride-cancel.service';
import { RideRiderService } from '../dispatch/ride-rider.service';
import { createInMemoryModel } from './ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');

function minutesAgo(mins: number): Date {
  return new Date(NOW.getTime() - mins * 60000);
}

function buildCancelHarness(dispatchResult: any = { reopened: true, skip: false, ride: null }) {
  const rides = createInMemoryModel({ name: 'rides' });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const offers = createInMemoryModel({ name: 'ride_offers' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const audit = { write: jest.fn(async () => undefined) };
  const dispatch: any = {
    reopenForRematch: jest.fn(async (input: any) => ({
      ...dispatchResult,
      ride:
        dispatchResult.ride ?? {
          rideId: input.rideId,
          companyId: input.companyId,
          status: 'searching_driver',
          vehicleClass: 'BIKE',
          fareSnapshot: { totalChargePaise: 10000, currency: 'INR' },
          pickup: {},
          drop: {},
        },
    })),
    advanceDispatch: jest.fn(async () => ({ skipped: true, dispatchedOffers: [] })),
  };
  const presence = {
    isReady: () => true,
    syncAvailability: jest.fn(async () => true),
    removePresence: jest.fn(async () => true),
  };
  const service = new RideCancelService(
    rides.model,
    assignments.model,
    offers.model,
    availabilities.model,
    audit as any,
    dispatch,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    presence as any,
  );
  return { service, rides, assignments, offers, availabilities, audit, dispatch, presence };
}

async function seedCancel(h: ReturnType<typeof buildCancelHarness>) {
  await h.rides.model.create({
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'driver_assigned',
    paymentStatus: 'paid',
    amountDuePaise: 10000,
    amountPaidPaise: 10000,
    fareSnapshot: { totalChargePaise: 10000, currency: 'INR' },
    cancellationPolicy: { freeWindowMinutes: 3, customerFeePaise: 500, driverPenaltyPaise: 200, noShowFeePaise: 400 },
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1', vehicleId: 'veh_1' },
    timeline: [{ status: 'searching_driver', at: minutesAgo(10).toISOString(), actor: { type: 'customer', id: 'cust_1' } }],
    events: [{ seq: 1, rideId: 'rd_1', type: 'ride.created', data: {}, sentAt: minutesAgo(10).toISOString() }],
    createdAt: minutesAgo(10),
    assignedAt: minutesAgo(5),
    version: 2,
    eventSequence: 1,
  });
  await h.assignments.model.create({
    assignmentId: 'asg_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    status: 'driver_assigned',
    isActive: true,
    leaseToken: 'lease_1',
    version: 0,
  });
  await h.offers.model.create({
    offerId: 'ro_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    status: 'sent',
    expiresAt: new Date(NOW.getTime() + 15000),
    version: 0,
  });
  await h.availabilities.model.create({
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'BUSY',
    activeJobId: 'rd_1',
    activeAssignmentId: 'asg_1',
    version: 0,
  });
}

describe('Phase 2.4 re-wave hooks (driver cancel re-match, decline re-wave)', () => {
  it('re-matches after driver cancellation by reopening the ride search excluding the cancelling driver', async () => {
    const h = buildCancelHarness();
    await seedCancel(h);
    const result = await h.service.cancelByRider(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'rd_1',
      { reasonCode: 'vehicle_breakdown' },
      { now: NOW, env: {} },
    );
    expect(h.dispatch.reopenForRematch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        now: NOW,
        env: {},
        reasonCode: 'vehicle_breakdown',
        excludeRiderIds: ['rider_1'],
      }),
    );
    expect(result).toMatchObject({
      cancelledBy: 'driver',
      feePaise: 0,
      refundDuePaise: 10000,
      ride: { status: 'searching_driver' },
    });
    expect(h.presence.syncAvailability).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      expect.objectContaining({
        status: 'ONLINE',
        acceptingJobs: true,
        activeJobId: null,
        activeAssignmentId: null,
      }),
    );
    expect(h.rides.rows[0].status).toBe('cancelled_by_driver');
    expect(h.assignments.rows[0]).toMatchObject({ isActive: false, status: 'cancelled_by_driver' });
    expect(h.offers.rows[0].status).toBe('cancelled');
  });

  it('keeps cancelled_by_driver when driver-cancel re-match is disabled or re-open does not apply', async () => {
    const disabled = buildCancelHarness();
    await seedCancel(disabled);
    const res = await disabled.service.cancelByRider(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'rd_1',
      { reasonCode: 'vehicle_breakdown' },
      { now: NOW, env: { RIDE_REMATCH_ON_DRIVER_CANCEL: 'false' } },
    );
    expect(res.ride.status).toBe('cancelled_by_driver');
    expect(disabled.dispatch.reopenForRematch).not.toHaveBeenCalled();

    const skipped = buildCancelHarness({ reopened: false, skipped: true, skipReason: 'RIDE_CHANGED' });
    await seedCancel(skipped);
    const res2 = await skipped.service.cancelByRider(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'rd_1',
      { reasonCode: 'vehicle_breakdown' },
      { now: NOW, env: {} },
    );
    expect(res2.ride.status).toBe('cancelled_by_driver');
    expect(skipped.dispatch.reopenForRematch).toHaveBeenCalledTimes(1);

    const customer = buildCancelHarness();
    await seedCancel(customer);
    const customerRes = await customer.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'plans_changed' },
      { now: NOW, env: {} },
    );
    expect(customerRes.ride.status).toBe('cancelled_by_customer');
    expect(customer.dispatch.reopenForRematch).not.toHaveBeenCalled();
  });

  it('re-waves after an offer decline and respects RIDE_REWAVE_ON_DECLINE', async () => {
    const offers = createInMemoryModel({ name: 'ride_offers' });
    const assignments = createInMemoryModel({ name: 'ride_assignments' });
    const rides = createInMemoryModel({ name: 'rides' });
    const audit = { write: jest.fn(async () => undefined) };
    const dispatch: any = { advanceDispatch: jest.fn(async () => ({ skipped: false, dispatchedOffers: [] })) };
    const service = new RideRiderService(offers.model, assignments.model, rides.model, audit as any, dispatch);
    await offers.model.create({
      offerId: 'ro_1',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      status: 'sent',
      expiresAt: new Date(NOW.getTime() + 15000),
      offerSnapshot: { vehicleClass: 'BIKE', paymentMode: 'online', netEarningsPaise: 1000 },
      version: 0,
    });
    const ack = await service.declineOffer(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'ro_1',
      { reasonCode: 'too_far' },
      { now: NOW, env: {} },
    );
    expect(ack).toMatchObject({ ok: true, status: 'declined' });
    expect(dispatch.advanceDispatch).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp_a', rideId: 'rd_1', now: NOW, env: {} }),
    );

    const h2 = buildCancelHarness();
    const offers2 = createInMemoryModel({ name: 'ride_offers' });
    const service2 = new RideRiderService(
      offers2.model,
      assignments.model,
      rides.model,
      audit as any,
      h2.dispatch,
    );
    await offers2.model.create({
      offerId: 'ro_2',
      companyId: 'comp_a',
      rideId: 'rd_2',
      riderId: 'rider_2',
      status: 'sent',
      expiresAt: new Date(NOW.getTime() + 15000),
      offerSnapshot: { vehicleClass: 'BIKE', paymentMode: 'online', netEarningsPaise: 1000 },
      version: 0,
    });
    await service2.declineOffer(
      { companyId: 'comp_a', riderId: 'rider_2' },
      'ro_2',
      { reasonCode: 'too_far' },
      { now: NOW, env: { RIDE_REWAVE_ON_DECLINE: 'false' } },
    );
    expect(h2.dispatch.advanceDispatch).not.toHaveBeenCalled();
  });

  it('enforces cancellation ownership errors unchanged', async () => {
    const h = buildCancelHarness();
    await seedCancel(h);
    await expect(
      h.service.cancelByRider({ companyId: 'comp_a', riderId: 'rider_other' }, 'rd_1', { reasonCode: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.cancelByCustomer({ companyId: 'comp_a', customerId: 'cust_1' }, 'missing', { reasonCode: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
