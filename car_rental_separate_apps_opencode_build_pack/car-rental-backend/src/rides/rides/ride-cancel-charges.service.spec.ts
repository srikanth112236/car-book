import { ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { RideCancelService } from './ride-cancel.service';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RideRefundService } from '../finance/ride-refund.service';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RIDE_DEV_GATEWAY_REFUND_DISCLOSURE } from '../finance/ride-payment-provider.rules';
import { RIDE_REFUND_PROVIDER_FAILED_DISCLOSURE } from '../finance/ride-refund.rules';
import { createInMemoryModel } from './ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const PICKUP = { lat: 17.44, lng: 78.44 };
const USER = {
  sub: 'ops_1',
  email: 'ops@wheelhouse.test',
  companyId: 'comp_a',
  branchIds: [],
  allBranches: true,
  roleIds: [],
  permissions: ['rides.ops.manage'],
} as any;

function minutesAgo(mins: number): Date {
  return new Date(NOW.getTime() - mins * 60000);
}

function buildHarness(options: { gateway?: any } = {}) {
  const rides = createInMemoryModel({ name: 'rides' });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const offers = createInMemoryModel({ name: 'ride_offers' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [{ fields: ['entryId'] }, { fields: ['riderId', 'referenceType', 'referenceId', 'type'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
  const refunds = new RideRefundService(ledger);
  const service = new RideCancelService(
    rides.model,
    assignments.model,
    offers.model,
    availabilities.model,
    audit as any,
    undefined,
    refunds,
    options.gateway,
  );
  return { service, rides, assignments, offers, availabilities, states, entries, audit, ledger, refunds };
}

function rideDoc(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'en_route_pickup',
    paymentStatus: 'paid',
    payment: { mode: 'online', status: 'paid', amountDuePaise: 10000, amountPaidPaise: 10000 },
    amountDuePaise: 10000,
    amountPaidPaise: 10000,
    pickup: PICKUP,
    drop: { lat: 17.45, lng: 78.46 },
    fareSnapshot: { fareSubtotalPaise: 9700, totalChargePaise: 10000, currency: 'INR' },
    rateCardSnapshot: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
    cancellationPolicy: {
      freeWindowMinutes: 3,
      freeIfDriverNotMovedMinutes: 3,
      customerFeePaise: 500,
      driverPenaltyPaise: 200,
      noShowFeePaise: 400,
    },
    assignment: {
      assignmentId: 'asg_1',
      riderId: 'rider_1',
      vehicleId: 'veh_1',
      status: 'en_route_pickup',
      isActive: true,
      startLocation: { lat: 17.45, lng: 78.45, capturedAt: minutesAgo(5).toISOString() },
      pickupDistanceM: 1400,
    },
    timeline: [{ status: 'searching_driver', at: minutesAgo(15).toISOString(), actor: { type: 'customer', id: 'cust_1' } }],
    events: [{ seq: 1, rideId: 'rd_1', type: 'ride.created', data: {}, sentAt: minutesAgo(15).toISOString() }],
    createdAt: minutesAgo(15),
    assignedAt: minutesAgo(5),
    version: 5,
    eventSequence: 1,
    ...overrides,
  };
}

async function seed(
  h: ReturnType<typeof buildHarness>,
  rideOverrides: Record<string, any> = {},
  availabilityOverrides: Record<string, any> = {},
) {
  await h.rides.model.create(rideDoc(rideOverrides));
  await h.assignments.model.create({
    assignmentId: 'asg_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    status: String(rideOverrides.status ?? 'en_route_pickup'),
    isActive: true,
    leaseToken: 'lease_abc',
    leaseExpiresAt: new Date(NOW.getTime() + 3600_000),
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
    acceptingJobs: true,
    activeJobId: 'rd_1',
    activeAssignmentId: 'asg_1',
    lat: 17.45,
    lng: 78.45,
    accuracyM: 20,
    lastLocationAt: NOW,
    lastHeartbeatAt: NOW,
    stale: false,
    mockLocationFlagged: false,
    version: 1,
    ...availabilityOverrides,
  });
}

describe('RideCancelService charges, evidence snapshots and refund/reversal flow (Phase 3.5)', () => {
  it('waives the fee with server-derived stationary 3+ min evidence and moving-away evidence', async () => {
    const stationary = buildHarness();
    await seed(stationary, { assignedAt: minutesAgo(5) });
    const res = await stationary.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'changed_plans', lat: 17.4401, lng: 78.4402 },
      { now: NOW, env: {} },
    );
    expect(res).toMatchObject({
      cancelledBy: 'customer',
      feePaise: 0,
      refundDuePaise: 10000,
      driverCompensationPaise: 0,
      policySnapshot: { waived: true, waiverReason: 'DRIVER_NOT_MOVED' },
      chargeBreakdown: {
        cancellationFeePaise: 0,
        pickupChargePaise: 0,
        waitingChargePaise: 0,
        payableBeforeCapPaise: 0,
        capApplied: false,
        chargedPaise: 0,
      },
    });
    expect(res.evidenceSnapshot).toMatchObject({
      cancelledBy: 'customer',
      fromStatus: 'en_route_pickup',
      requestLocation: { lat: 17.4401, lng: 78.4402 },
      driverMovement: {
        tracked: true,
        source: 'assignment_baseline_availability_current',
        movedTowardPickup: false,
        movingAway: false,
        sufficientEvidence: true,
        reason: 'STATIONARY_OR_UNCHANGED',
      },
    });
    expect(res.evidenceSnapshot.driverMovement.stationaryMinutes).toBeGreaterThanOrEqual(3);
    expect(res.ride.paymentStatus).toBe('refunded');
    expect(res.refund).toMatchObject({
      kind: 'cancellation',
      amountPaise: 10000,
      feePaise: 0,
      paymentStatusBefore: 'paid',
      paymentStatusAfter: 'refunded',
      status: 'provider_refund_pending',
      providerRefund: {
        required: true,
        status: 'pending_provider',
        provider: 'rides-dev-gateway',
        live: false,
        devMode: true,
      },
    });
    const stored = stationary.rides.rows[0];
    expect(stored.cancellation.evidence.driverMovement.tracked).toBe(true);
    expect(stored.cancellation.chargeBreakdown).toMatchObject({ chargedPaise: 0 });
    expect(stored.cancellation.refund.refundId).toBe(res.refund.refundId);
    expect(stored.refund.status).toBe('provider_refund_pending');
    expect(stored.payment.refundId).toBe(res.refund.refundId);

    const movingAway = buildHarness();
    await seed(movingAway, { assignedAt: minutesAgo(5) }, { lat: 17.47, lng: 78.47 });
    const moving = await movingAway.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'driver_wrong_way' },
      { now: NOW, env: {} },
    );
    expect(moving).toMatchObject({
      feePaise: 0,
      refundDuePaise: 10000,
      policySnapshot: { waived: true, waiverReason: 'DRIVER_MOVING_AWAY' },
    });
    expect(moving.evidenceSnapshot.driverMovement).toMatchObject({ tracked: true, movingAway: true });
  });

  it('charges the fee when evidence shows the driver moved toward pickup, and when evidence is stale/missing', async () => {
    const moved = buildHarness();
    await seed(moved, { assignedAt: minutesAgo(5) }, { lat: 17.4405, lng: 78.4405 });
    const movedRes = await moved.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'plans_changed' },
      { now: NOW, env: {} },
    );
    expect(movedRes).toMatchObject({
      feePaise: 500,
      refundDuePaise: 9500,
      driverCompensationPaise: 200,
      policySnapshot: { waived: false },
    });
    expect(movedRes.evidenceSnapshot.driverMovement).toMatchObject({
      tracked: true,
      movedTowardPickup: true,
      movingAway: false,
      stationaryMinutes: 0,
    });
    expect(movedRes.refund).toMatchObject({
      amountPaise: 9500,
      feePaise: 500,
      paymentStatusAfter: 'partially_refunded',
      status: 'provider_refund_pending',
    });
    expect(movedRes.ride.paymentStatus).toBe('partially_refunded');

    const stale = buildHarness();
    await seed(stale, { assignedAt: minutesAgo(5) }, { stale: true });
    const staleRes = await stale.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'plans_changed' },
      { now: NOW, env: {} },
    );
    expect(staleRes).toMatchObject({ feePaise: 500, refundDuePaise: 9500 });
    expect(staleRes.evidenceSnapshot.driverMovement).toMatchObject({
      tracked: false,
      sufficientEvidence: false,
      reason: 'LOCATION_STALE',
    });
  });

  it('applies pickup/no-show + verified waiting charges with evidence snapshot on arrived_pickup cancel', async () => {
    const h = buildHarness();
    await seed(h, {
      status: 'arrived_pickup',
      assignedAt: minutesAgo(12),
      arrivedPickupAt: minutesAgo(10),
      arrival: {
        pickup: {
          verified: true,
          startedAt: minutesAgo(10).toISOString(),
          distanceM: 16,
          radiusM: 100,
          maxAccuracyM: 150,
        },
      },
    });
    const res = await h.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'customer_no_show', note: 'Customer not at pickup' },
      { now: NOW, env: {} },
    );
    expect(res).toMatchObject({
      feePaise: 900,
      refundDuePaise: 9100,
      driverCompensationPaise: 200,
      chargeBreakdown: {
        cancellationFeePaise: 0,
        pickupChargePaise: 400,
        waitingChargePaise: 500,
        payableBeforeCapPaise: 900,
        capApplied: false,
        chargedPaise: 900,
      },
      policySnapshot: { waived: false },
    });
    expect(res.evidenceSnapshot.pickupArrival).toMatchObject({ present: true, verified: true, distanceM: 16 });
    expect(res.evidenceSnapshot.waiting).toMatchObject({ arrivalVerified: true, billablePaise: 500 });
    const stored = h.rides.rows[0];
    expect(stored.status).toBe('cancelled_by_customer');
    expect(stored.cancellation).toMatchObject({
      feePaise: 900,
      refundDuePaise: 9100,
      chargeBreakdown: { pickupChargePaise: 400, waitingChargePaise: 500, chargedPaise: 900 },
      evidence: { pickupArrival: { verified: true }, waiting: { billablePaise: 500 } },
    });
    expect(stored.paymentStatus).toBe('partially_refunded');
    expect(stored.refund.amountPaise).toBe(9100);
  });

  it('reverses existing ride ledger entries idempotently when a paid ride is cancelled/refunded', async () => {
    const h = buildHarness();
    await seed(h, { assignedAt: minutesAgo(10) }, { lat: 17.4405, lng: 78.4405 });
    await h.ledger.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'ride_fare',
      amountPaise: 7100,
      referenceType: 'ride',
      referenceId: 'rd_1',
      rideId: 'rd_1',
      now: NOW,
    });
    const res = await h.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'plans_changed' },
      { now: NOW, env: {} },
    );
    expect(res.feePaise).toBe(500);
    expect(res.refundDuePaise).toBe(9500);
    expect(res.refund.reversalEntryIds).toHaveLength(1);
    expect(res.refund.partial).toBe(true);
    const entries = h.entries.rows;
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({ type: 'reversal', reversalOfEntryId: entries[0].entryId });
    expect(entries[1].amountPaise).toBe(-6745);
    expect(entries[1].metadata).toMatchObject({ partial: true, refundPaise: 9500, totalChargePaise: 10000 });
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 355,
      duesPaise: 0,
    });
    expect((await h.ledger.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);
    expect(h.rides.rows[0].refund.reversalEntryIds).toEqual(res.refund.reversalEntryIds);
  });

  it('supports audited ops cancellation with request/ownership checks', async () => {
    const h = buildHarness();
    await seed(h, { assignedAt: minutesAgo(1) });
    const res = await h.service.cancelByOps(USER, 'rd_1', { reasonCode: 'support_cancel', note: 'call center' }, { now: NOW });
    expect(res).toMatchObject({
      cancelledBy: 'ops',
      feePaise: 0,
      refundDuePaise: 10000,
      ride: { status: 'cancelled_by_customer' },
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ride.cancel',
        actorId: 'ops_1',
        after: expect.objectContaining({ status: 'cancelled_by_customer', reasonCode: 'support_cancel', refund: expect.any(Object) }),
      }),
    );
    await expect(
      h.service.cancelByOps({ ...USER, companyId: '' }, 'rd_1', { reasonCode: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.cancelByOps(USER, 'missing', { reasonCode: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('executes a provider refund only after a paid cancellation is recorded and keeps ledger reversal idempotent', async () => {
    const gateway = new RidesPaymentProviderService();
    const h = buildHarness({ gateway });
    await seed(
      h,
      {
        assignedAt: minutesAgo(10),
        payment: {
          mode: 'online',
          status: 'paid',
          amountDuePaise: 10000,
          amountPaidPaise: 10000,
          providerPaymentId: 'pay_ref_1',
        },
      },
      { lat: 17.4405, lng: 78.4405 },
    );
    await h.ledger.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'ride_fare',
      amountPaise: 7100,
      referenceType: 'ride',
      referenceId: 'rd_1',
      rideId: 'rd_1',
      now: NOW,
    });
    const res = await h.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'plans_changed' },
      { now: NOW, env: {} },
    );
    expect(res.feePaise).toBe(500);
    expect(res.refundDuePaise).toBe(9500);
    expect(res.refund).toMatchObject({
      status: 'provider_refund_processed',
      providerRefund: {
        required: true,
        status: 'processed',
        provider: 'rides-dev-gateway',
        providerRefundId: expect.stringMatching(/^dev_rfnd_/),
        live: false,
        devMode: true,
        disclosure: RIDE_DEV_GATEWAY_REFUND_DISCLOSURE,
        retryable: false,
        attempts: 1,
        processedAt: NOW.toISOString(),
      },
    });
    const stored = h.rides.rows[0];
    expect(stored.status).toBe('cancelled_by_customer');
    expect(stored.paymentStatus).toBe('partially_refunded');
    expect(stored.refund.status).toBe('provider_refund_processed');
    expect(stored.refund.providerRefund).toMatchObject({
      status: 'processed',
      providerRefundId: res.refund.providerRefund.providerRefundId,
    });
    expect(stored.payment.refundStatus).toBe('provider_refund_processed');
    expect(stored.payment.providerRefund.status).toBe('processed');
    expect(stored.cancellation.refund.status).toBe('provider_refund_processed');
    expect(h.entries.rows).toHaveLength(2);
    const replay = await h.refunds.reverseRideLedgerEntries({
      companyId: 'comp_a',
      rideId: 'rd_1',
      refundPaise: 9500,
      totalChargePaise: 10000,
      reason: 'Replay after refund',
      now: NOW,
    });
    expect(replay.reversalEntryIds).toEqual(res.refund.reversalEntryIds);
    expect(h.entries.rows).toHaveLength(2);
  });

  it('records a retryable provider refund failure without blocking cancellation or double-reversing the ledger', async () => {
    const gateway = {
      createRefund: jest.fn(async () => {
        throw new ServiceUnavailableException({
          code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
          reasonCode: 'HTTP_502:BAD_GATEWAY',
          provider: 'razorpay',
        });
      }),
    };
    const h = buildHarness({ gateway });
    await seed(
      h,
      {
        assignedAt: minutesAgo(5),
        payment: {
          mode: 'online',
          status: 'paid',
          amountDuePaise: 10000,
          amountPaidPaise: 10000,
          providerPaymentId: 'pay_ref_1',
        },
      },
      { lat: 17.47, lng: 78.47 },
    );
    await h.ledger.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'ride_fare',
      amountPaise: 7100,
      referenceType: 'ride',
      referenceId: 'rd_1',
      rideId: 'rd_1',
      now: NOW,
    });
    const res = await h.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'driver_wrong_way' },
      { now: NOW, env: {} },
    );
    expect(gateway.createRefund).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({
      feePaise: 0,
      refundDuePaise: 10000,
      ride: { status: 'cancelled_by_customer', paymentStatus: 'refunded' },
      refund: {
        amountPaise: 10000,
        status: 'provider_refund_failed',
        paymentStatusAfter: 'refunded',
        providerRefund: {
          required: true,
          status: 'failed',
          provider: 'razorpay',
          live: false,
          devMode: true,
          disclosure: RIDE_REFUND_PROVIDER_FAILED_DISCLOSURE,
          reasonCode: 'HTTP_502:BAD_GATEWAY',
          retryable: true,
          attempts: 1,
          failedAt: NOW.toISOString(),
        },
      },
    });
    const stored = h.rides.rows[0];
    expect(stored.status).toBe('cancelled_by_customer');
    expect(stored.refund.status).toBe('provider_refund_failed');
    expect(stored.payment.refundStatus).toBe('provider_refund_failed');
    expect(stored.payment.providerRefund.status).toBe('failed');
    expect(stored.cancellation.refund.status).toBe('provider_refund_failed');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ride.cancel',
        after: expect.objectContaining({
          refund: expect.objectContaining({
            status: 'provider_refund_failed',
            amountPaise: 10000,
          }),
        }),
      }),
    );
    expect(h.entries.rows).toHaveLength(2);
    expect(h.entries.rows[1]).toMatchObject({ type: 'reversal', reversalOfEntryId: h.entries.rows[0].entryId });
  });

  it('keeps the manual cash refund path when a gateway exists', async () => {
    const gateway = { createRefund: jest.fn() };
    const h = buildHarness({ gateway });
    await seed(
      h,
      {
        paymentMode: 'cash',
        assignedAt: minutesAgo(5),
        payment: { mode: 'cash', status: 'paid', amountDuePaise: 10000, amountPaidPaise: 10000 },
      },
      { lat: 17.47, lng: 78.47 },
    );
    const res = await h.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'driver_wrong_way' },
      { now: NOW, env: {} },
    );
    expect(gateway.createRefund).not.toHaveBeenCalled();
    expect(res.refund).toMatchObject({
      status: 'manual_refund_due',
      amountPaise: 10000,
    });
    expect(res.refund.providerRefund).toBeUndefined();
  });

  it('waives the customer fee using zone-configured wrong-way heading evidence', async () => {
    const h = buildHarness();
    await seed(
      h,
      {
        assignedAt: minutesAgo(5),
        cancellationPolicy: {
          ...rideDoc().cancellationPolicy,
          freeWindowMinutes: 0,
        },
      },
      {
        lat: 17.45,
        lng: 78.45,
        headingDegrees: 45,
        speedKmh: 20,
      },
    );
    const res = await h.service.cancelByCustomer(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { reasonCode: 'driver_wrong_way' },
      { now: NOW, env: {} },
    );
    expect(res).toMatchObject({
      feePaise: 0,
      refundDuePaise: 10000,
      driverCompensationPaise: 0,
      policySnapshot: { waived: true, waiverReason: 'DRIVER_WRONG_WAY' },
      evidenceSnapshot: {
        driverMovement: {
          tracked: true,
          wrongWay: true,
          headingDegrees: 45,
          speedKmh: 20,
          reason: 'WRONG_WAY',
        },
      },
    });
    expect(res.evidenceSnapshot.driverMovement.headingDeltaDegrees).toBeGreaterThanOrEqual(120);
    expect(h.rides.rows[0].cancellation).toMatchObject({
      feePaise: 0,
      waiverReason: 'DRIVER_WRONG_WAY',
    });
  });
});
