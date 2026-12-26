import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { RideCancelService } from './ride-cancel.service';
import { createInMemoryModel } from './ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');

function minutesAgo(mins: number): Date {
  return new Date(NOW.getTime() - mins * 60000);
}

function rideDoc(overrides: Record<string, any> = {}) {
  return {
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
    cancellationPolicy: {
      freeWindowMinutes: 3,
      freeIfDriverNotMovedMinutes: 3,
      customerFeePaise: 500,
      driverPenaltyPaise: 200,
      noShowFeePaise: 400,
    },
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1', vehicleId: 'veh_1' },
    timeline: [{ status: 'searching_driver', at: minutesAgo(15).toISOString(), actor: { type: 'customer', id: 'cust_1' } }],
    events: [{ seq: 1, rideId: 'rd_1', type: 'ride.created', data: {}, sentAt: minutesAgo(15).toISOString() }],
    createdAt: minutesAgo(15),
    assignedAt: minutesAgo(10),
    version: 5,
    eventSequence: 1,
    ...overrides,
  };
}

function buildHarness(options: { cashback?: any; notifications?: any } = {}) {
  const rides = createInMemoryModel({ name: 'rides' });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const offers = createInMemoryModel({ name: 'ride_offers' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RideCancelService(
    rides.model,
    assignments.model,
    offers.model,
    availabilities.model,
    audit as any,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.cashback as any,
    undefined,
    options.notifications as any,
  );
  return { service, rides, assignments, offers, availabilities, audit };
}

async function seed(harness: ReturnType<typeof buildHarness>, rideOverrides: Record<string, any> = {}) {
  await harness.rides.model.create(rideDoc(rideOverrides));
  await harness.assignments.model.create({
    assignmentId: 'asg_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    status: 'driver_assigned',
    isActive: true,
    leaseToken: 'lease_abc',
    leaseExpiresAt: new Date(NOW.getTime() + 3600_000),
    version: 0,
  });
  await harness.offers.model.create({
    offerId: 'ro_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    status: 'sent',
    expiresAt: new Date(NOW.getTime() + 15000),
    version: 0,
  });
  await harness.availabilities.model.create({
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'BUSY',
    acceptingJobs: true,
    activeJobId: 'rd_1',
    activeAssignmentId: 'asg_1',
    version: 1,
  });
}

describe('RideCancelService v1 (Phase 2.3)', () => {
  it('releases a reserved cashback installment when a ride is cancelled', async () => {
    const cashback = { reverseRideCashback: jest.fn(async () => ({ reversed: true })) };
    const harness = buildHarness({ cashback });
    await seed(harness);
    await harness.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'plans_changed' },
      { now: NOW },
    );
    expect(cashback.reverseRideCashback).toHaveBeenCalledWith({
      companyId: 'comp_a',
      customerId: 'cust_1',
      rideId: 'rd_1',
      reason: 'cancel:plans_changed',
      now: NOW,
    });
  });

  it('cancels as customer with fee/refund snapshot and releases assignment, offers, availability', async () => {
    const harness = buildHarness();
    await seed(harness);
    const res = await harness.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'plans_changed', note: 'booked elsewhere' },
      { now: NOW },
    );
    expect(res).toMatchObject({
      cancelledBy: 'customer',
      feePaise: 500,
      refundDuePaise: 9500,
      driverCompensationPaise: 200,
      ride: { rideId: 'rd_1', status: 'cancelled_by_customer' },
      policySnapshot: {
        freeWindowMinutes: 3,
        customerFeePaise: 500,
        waived: false,
      },
    });
    expect(res.ride.cancelledAt).toBe(NOW.toISOString());
    const stored = harness.rides.rows[0];
    expect(stored.status).toBe('cancelled_by_customer');
    expect(stored.version).toBe(6);
    expect(stored.eventSequence).toBe(2);
    expect(stored.cancellation).toMatchObject({
      cancelledBy: 'customer',
      reasonCode: 'plans_changed',
      note: 'booked elsewhere',
      feePaise: 500,
      refundDuePaise: 9500,
      actorId: 'cust_1',
    });
    expect(stored.timeline.at(-1)).toMatchObject({ status: 'cancelled_by_customer', reasonCode: 'plans_changed' });
    expect(stored.events.at(-1)).toMatchObject({
      seq: 2,
      type: 'ride.state_changed',
      data: expect.objectContaining({ from: 'driver_assigned', to: 'cancelled_by_customer' }),
    });
    expect(harness.assignments.rows[0]).toMatchObject({
      status: 'cancelled_by_customer',
      isActive: false,
      leaseRevokedAt: NOW,
      leaseRevokeReason: 'plans_changed',
    });
    expect(harness.assignments.rows[0].endedAt).toEqual(NOW);
    expect(harness.offers.rows[0]).toMatchObject({
      status: 'cancelled',
      cancelReason: 'plans_changed',
      cancelledAt: NOW,
    });
    expect(harness.availabilities.rows[0]).toMatchObject({ status: 'ONLINE', version: 2 });
    expect(harness.availabilities.rows[0].activeJobId).toBeUndefined();
    expect(harness.availabilities.rows[0].activeAssignmentId).toBeUndefined();
    expect(harness.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ride.cancel',
        entity: 'rides.ride',
        entityId: 'rd_1',
        before: { status: 'driver_assigned', version: 5 },
        after: expect.objectContaining({
          status: 'cancelled_by_customer',
          version: 6,
          feePaise: 500,
          refundDuePaise: 9500,
          waived: false,
        }),
      }),
    );
  });

  it('waives the fee inside the free window, handles searching cancel and driver cancel', async () => {
    const free = buildHarness();
    await seed(free, { assignedAt: minutesAgo(1), amountPaidPaise: 6900 });
    const freeRes = await free.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'changed_plans' },
      { now: NOW },
    );
    expect(freeRes).toMatchObject({
      feePaise: 0,
      refundDuePaise: 6900,
      driverCompensationPaise: 0,
      policySnapshot: { waived: true, waiverReason: 'FREE_WINDOW' },
    });

    const searching = buildHarness();
    await searching.rides.model.create(
      rideDoc({ status: 'searching_driver', assignment: {}, assignedAt: undefined, amountPaidPaise: 0, paymentStatus: 'pending' }),
    );
    await searching.offers.model.create({
      offerId: 'ro_s',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_s',
      status: 'sent',
      expiresAt: new Date(NOW.getTime() + 15000),
      version: 0,
    });
    const searchingRes = await searching.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'no_longer_needed' },
      { now: NOW },
    );
    expect(searchingRes).toMatchObject({
      feePaise: 0,
      refundDuePaise: 0,
      ride: { status: 'cancelled_by_customer' },
      policySnapshot: { waiverReason: 'NO_DRIVER_ASSIGNED' },
    });
    expect(searching.offers.rows[0].status).toBe('cancelled');

    const driver = buildHarness();
    await seed(driver);
    const driverRes = await driver.service.cancelByRider(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'rd_1',
      { reasonCode: 'vehicle_breakdown' },
      { now: NOW },
    );
    expect(driverRes).toMatchObject({
      cancelledBy: 'driver',
      feePaise: 0,
      refundDuePaise: 10000,
      driverCompensationPaise: 0,
      ride: { status: 'cancelled_by_driver' },
      policySnapshot: { waived: true, waiverReason: 'DRIVER_CANCEL' },
    });
    expect(driver.assignments.rows[0]).toMatchObject({
      status: 'cancelled_by_driver',
      isActive: false,
      leaseRevokeReason: 'vehicle_breakdown',
    });
  });

  it('enforces ownership, required reason, not found and locked transition legality', async () => {
    const harness = buildHarness();
    await seed(harness);
    await expect(
      harness.service.cancelByCustomer(
        { companyId: 'comp_a', customerId: 'cust_other' },
        'rd_1',
        { reasonCode: 'x' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      harness.service.cancelByRider(
        { companyId: 'comp_a', riderId: 'rider_other' },
        'rd_1',
        { reasonCode: 'x' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      harness.service.cancelByCustomer(
        { companyId: 'comp_a', customerId: 'cust_1' },
        'rd_missing',
        { reasonCode: 'x' },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      harness.service.cancelByCustomer(
        { companyId: 'comp_a', customerId: 'cust_1' },
        'rd_1',
        { reasonCode: '   ' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const inProgress = buildHarness();
    await seed(inProgress, { status: 'in_progress' });
    await expect(
      inProgress.service.cancelByCustomer(
        { companyId: 'comp_a', customerId: 'cust_1' },
        'rd_1',
        { reasonCode: 'too_late' },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(inProgress.rides.rows[0].status).toBe('in_progress');
    expect(inProgress.assignments.rows[0].isActive).toBe(true);
  });

  it('dispatches cancellation transitions and open-offer cancellation notices', async () => {
    const env = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;
    const notifications = {
      dispatchRideTransition: jest.fn(async () => ({})),
      dispatchOfferCancelled: jest.fn(async () => ({})),
    };
    const harness = buildHarness({ notifications });
    await seed(harness);
    await harness.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'plans_changed' },
      { now: NOW, env },
    );
    expect(notifications.dispatchRideTransition).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        seq: 2,
        toStatus: 'cancelled_by_customer',
        now: NOW,
        env,
      }),
    );
    expect(notifications.dispatchOfferCancelled).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        offerId: 'ro_1',
        riderId: 'rider_1',
        now: NOW,
        env,
      }),
    );
  });
});
