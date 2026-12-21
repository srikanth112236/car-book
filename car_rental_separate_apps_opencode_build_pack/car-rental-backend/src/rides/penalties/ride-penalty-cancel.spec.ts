import { createInMemoryModel } from '../rides/ride-test.models';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RidePenaltyService } from './ride-penalty.service';
import { RideCancelService } from '../rides/ride-cancel.service';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const USER = {
  sub: 'ops_1',
  email: 'ops@wheelhouse.test',
  companyId: 'comp_a',
  branchIds: [],
  allBranches: true,
  roleIds: [],
  permissions: ['rides.ops.master'],
} as any;

function minutesAgo(mins: number): Date {
  return new Date(NOW.getTime() - mins * 60000);
}

function policy(overrides: Record<string, any> = {}) {
  return {
    freeWindowMinutes: 3,
    freeIfDriverNotMovedMinutes: 3,
    customerFeePaise: 500,
    driverPenaltyPaise: 200,
    noShowFeePaise: 700,
    driverPenaltyPolicy: {
      postAcceptCancelPenaltyPaise: 2000,
      postAcceptCancelCooldownMinutes: 30,
      noShowPenaltyPaise: 4000,
      noShowCooldownMinutes: 60,
      appealWindowHours: 48,
      exemptReasonCodes: ['vehicle_breakdown'],
    },
    ...overrides,
  };
}

function setup() {
  const rides = createInMemoryModel({ name: 'rides' });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const offers = createInMemoryModel({ name: 'ride_offers' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const penalties = createInMemoryModel({
    name: 'ride_penalties',
    unique: [{ fields: ['penaltyId'] }, { fields: ['penaltyKey'] }],
  });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [
      { fields: ['entryId'] },
      { fields: ['riderId', 'referenceType', 'referenceId', 'type'] },
    ],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
  const penaltyService = new RidePenaltyService(penalties.model, states.model, ledger, audit as any);
  const cancelService = new RideCancelService(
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
    penaltyService,
  );
  return {
    rides,
    assignments,
    offers,
    availabilities,
    penalties,
    states,
    entries,
    audit,
    ledger,
    penaltyService,
    cancelService,
  };
}

async function seedRide(
  h: ReturnType<typeof setup>,
  rideId: string,
  overrides: Record<string, any> = {},
) {
  await h.rides.model.create({
    rideId,
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'en_route_pickup',
    paymentStatus: 'paid',
    amountDuePaise: 10000,
    amountPaidPaise: 10000,
    fareSnapshot: { totalChargePaise: 10000, currency: 'INR' },
    cancellationPolicy: policy(),
    assignment: { assignmentId: `asg_${rideId}`, riderId: 'rider_1', vehicleId: 'veh_1' },
    pickup: { lat: 17.44, lng: 78.44 },
    drop: { lat: 17.45, lng: 78.46 },
    timeline: [
      {
        status: 'searching_driver',
        at: minutesAgo(15).toISOString(),
        actor: { type: 'customer', id: 'cust_1' },
      },
    ],
    events: [
      { seq: 1, rideId, type: 'ride.created', data: {}, sentAt: minutesAgo(15).toISOString() },
    ],
    createdAt: minutesAgo(15),
    assignedAt: minutesAgo(10),
    version: 5,
    eventSequence: 1,
    ...overrides,
  });
  await h.assignments.model.create({
    assignmentId: `asg_${rideId}`,
    companyId: 'comp_a',
    rideId,
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    status: String(overrides.status ?? 'en_route_pickup'),
    isActive: true,
    leaseToken: 'lease_abc',
    leaseExpiresAt: new Date(NOW.getTime() + 3600_000),
    version: 0,
  });
  await h.availabilities.model.create({
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'BUSY',
    acceptingJobs: true,
    activeJobId: rideId,
    activeAssignmentId: `asg_${rideId}`,
    version: 1,
  });
}

describe('cancellation + driver penalty policy integration (Phase 6.3)', () => {
  it('applies a post-accept cancel penalty on driver cancel, respects exemptions and skips customer cancels', async () => {
    const h = setup();
    await seedRide(h, 'rd_driver');
    const res = await h.cancelService.cancelByRider(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'rd_driver',
      { reasonCode: 'changed_mind' },
      { now: NOW, env: {} },
    );
    expect(res).toMatchObject({
      cancelledBy: 'driver',
      feePaise: 0,
      refundDuePaise: 10000,
      ride: { status: 'cancelled_by_driver' },
      driverPenalty: {
        riderId: 'rider_1',
        rideId: 'rd_driver',
        type: 'post_accept_cancel',
        status: 'applied',
        amountPaise: 2000,
        cooldownMinutes: 30,
        applied: true,
        replayed: false,
        ledgerEntryId: expect.stringMatching(/^mle_/),
      },
    });
    expect(h.penalties.rows).toHaveLength(1);
    expect(h.penalties.rows[0]).toMatchObject({
      riderId: 'rider_1',
      rideId: 'rd_driver',
      type: 'post_accept_cancel',
      status: 'applied',
      amountPaise: 2000,
    });
    expect(h.entries.rows).toHaveLength(1);
    expect(h.entries.rows[0]).toMatchObject({
      riderId: 'rider_1',
      type: 'penalty',
      amountPaise: -2000,
      referenceType: 'penalty',
      referenceId: h.penalties.rows[0].penaltyId,
    });
    expect(h.states.rows[0]).toMatchObject({
      riderId: 'rider_1',
      cooldownUntil: new Date(NOW.getTime() + 30 * 60_000),
      cooldownReason: `driver_penalty:${h.penalties.rows[0].penaltyId}`,
    });
    const stored = h.rides.rows.find((row) => row.rideId === 'rd_driver');
    expect(stored.cancellation).toMatchObject({
      driverPenalty: expect.objectContaining({
        penaltyId: h.penalties.rows[0].penaltyId,
        type: 'post_accept_cancel',
        amountPaise: 2000,
      }),
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ride.cancel',
        after: expect.objectContaining({
          driverPenalty: expect.objectContaining({ type: 'post_accept_cancel', amountPaise: 2000 }),
        }),
      }),
    );

    // Exempt reason code configured by the zone creates no penalty.
    const exempt = setup();
    await seedRide(exempt, 'rd_exempt', {
      cancellationPolicy: policy({
        driverPenaltyPolicy: {
          ...policy().driverPenaltyPolicy,
          exemptReasonCodes: ['vehicle_breakdown'],
        },
      }),
    });
    const exemptRes = await exempt.cancelService.cancelByRider(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'rd_exempt',
      { reasonCode: 'vehicle_breakdown' },
      { now: NOW, env: {} },
    );
    expect(exemptRes.driverPenalty).toBeUndefined();
    expect(exempt.penalties.rows).toHaveLength(0);
    expect(exempt.entries.rows).toHaveLength(0);

    // Unconfigured driver penalty policy => no penalty.
    const unconfigured = setup();
    await seedRide(unconfigured, 'rd_plain', {
      cancellationPolicy: {
        freeWindowMinutes: 3,
        freeIfDriverNotMovedMinutes: 3,
        customerFeePaise: 500,
        driverPenaltyPaise: 200,
        noShowFeePaise: 700,
      },
    });
    const plainRes = await unconfigured.cancelService.cancelByRider(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'rd_plain',
      { reasonCode: 'changed_mind' },
      { now: NOW, env: {} },
    );
    expect(plainRes.driverPenalty).toBeUndefined();
    expect(unconfigured.penalties.rows).toHaveLength(0);

    // Customer cancellation never creates a driver penalty.
    const customer = setup();
    await seedRide(customer, 'rd_customer');
    const customerRes = await customer.cancelService.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_customer',
      { reasonCode: 'plans_changed' },
      { now: NOW, env: {} },
    );
    expect(customerRes.driverPenalty).toBeUndefined();
    expect(customer.penalties.rows).toHaveLength(0);
  });

  it('applies a driver no-show penalty when ops cancels with driver_no_show and refunds the customer in full', async () => {
    const h = setup();
    await seedRide(h, 'rd_noshow', { status: 'arrived_pickup' });
    const res = await h.cancelService.cancelByOps(
      USER,
      'rd_noshow',
      { reasonCode: 'driver_no_show', note: 'Driver did not arrive after waiting' },
      { now: NOW, env: {} },
    );
    expect(res).toMatchObject({
      cancelledBy: 'ops',
      feePaise: 0,
      refundDuePaise: 10000,
      driverCompensationPaise: 0,
      ride: { status: 'cancelled_by_driver' },
      policySnapshot: { waived: true, waiverReason: 'DRIVER_NO_SHOW' },
      driverPenalty: {
        riderId: 'rider_1',
        rideId: 'rd_noshow',
        type: 'no_show',
        status: 'applied',
        amountPaise: 4000,
        cooldownMinutes: 60,
        applied: true,
      },
    });
    expect(h.penalties.rows).toHaveLength(1);
    expect(h.penalties.rows[0]).toMatchObject({
      type: 'no_show',
      reasonCode: 'driver_no_show',
      rideStatus: 'arrived_pickup',
      amountPaise: 4000,
    });
    expect(h.entries.rows[0]).toMatchObject({
      type: 'penalty',
      amountPaise: -4000,
      riderId: 'rider_1',
    });
    expect(h.states.rows[0]).toMatchObject({
      cooldownUntil: new Date(NOW.getTime() + 60 * 60_000),
    });
    const stored = h.rides.rows.find((row) => row.rideId === 'rd_noshow');
    expect(stored).toMatchObject({
      status: 'cancelled_by_driver',
      paymentStatus: 'refunded',
      cancellation: {
        waived: true,
        waiverReason: 'DRIVER_NO_SHOW',
        feePaise: 0,
        refundDuePaise: 10000,
        driverPenalty: expect.objectContaining({ type: 'no_show', amountPaise: 4000 }),
      },
    });
    expect(h.assignments.rows[0]).toMatchObject({
      status: 'cancelled_by_driver',
      isActive: false,
      leaseRevokeReason: 'driver_no_show',
    });
  });
});
