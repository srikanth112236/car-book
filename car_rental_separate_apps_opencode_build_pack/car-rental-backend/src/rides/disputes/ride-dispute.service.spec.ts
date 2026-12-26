import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { RideDisputeService } from './ride-dispute.service';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RideRefundService } from '../finance/ride-refund.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;
const USER = {
  sub: 'disputes_admin',
  email: 'disputes@wheelhouse.test',
  companyId: 'comp_a',
  branchIds: [],
  allBranches: true,
  roleIds: [],
  permissions: ['rides.disputes.manage'],
} as any;

function buildHarness(options: { milestoneOutbox?: any; cashback?: any } = {}) {
  const disputes = createInMemoryModel({
    name: 'ride_disputes',
    unique: [{ fields: ['disputeId'] }],
  });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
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
  const service = new RideDisputeService(
    disputes.model,
    rides.model,
    refunds,
    audit as any,
    undefined,
    options.milestoneOutbox as any,
    options.cashback as any,
  );
  return { service, disputes, rides, states, entries, audit, ledger, refunds };
}

function rideDoc(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'completed',
    paymentStatus: 'paid',
    payment: { mode: 'online', status: 'paid', amountDuePaise: 7400, amountPaidPaise: 7400 },
    amountDuePaise: 7400,
    amountPaidPaise: 7400,
    fareSnapshot: { fareSubtotalPaise: 7100, totalChargePaise: 7400, currency: 'INR' },
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1', vehicleId: 'veh_1', status: 'completed', isActive: false },
    timeline: [{ status: 'completed', at: NOW.toISOString(), actor: { type: 'rider', id: 'rider_1' } }],
    events: [{ seq: 1, rideId: 'rd_1', type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 4,
    eventSequence: 1,
    completedAt: NOW,
    ...overrides,
  };
}

async function seed(h: ReturnType<typeof buildHarness>, overrides: Record<string, any> = {}) {
  await h.rides.model.create(rideDoc(overrides));
  await h.ledger.postRideCompletionEntries(
    {
      rideId: 'rd_1',
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentMode: 'online',
      paymentStatus: 'paid',
      commissionBasePaise: 7100,
      commissionPaise: 1065,
      totalChargePaise: 7400,
      completedAt: NOW,
    },
    { now: NOW },
  );
}

async function open(h: ReturnType<typeof buildHarness>, now = NOW) {
  return h.service.openDispute(
    CUSTOMER,
    'rd_1',
    { reasonCode: 'fare_dispute', description: 'Fare charged higher than quoted', evidenceRefs: ['ev_1', 'ev_1', 'ev_2'] },
    { now },
  );
}

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('RideDisputeService refund/reversal flow (Phase 3.5)', () => {
  it('opens a dispute on a completed ride, persists evidence, transitions ride to disputed, and lists it', async () => {
    const h = buildHarness();
    await seed(h);
    const ack = await open(h);
    expect(ack).toMatchObject({ ok: true, rideId: 'rd_1', status: 'disputed', message: 'Dispute opened' });
    expect(ack.disputeId).toMatch(/^rds_/);
    expect(h.rides.rows[0]).toMatchObject({
      status: 'disputed',
      version: 5,
      dispute: {
        disputeId: ack.disputeId,
        status: 'open',
        reasonCode: 'fare_dispute',
        evidenceRefs: ['ev_1', 'ev_2'],
      },
    });
    expect(h.rides.rows[0].timeline.at(-1)).toMatchObject({ status: 'disputed', reasonCode: 'fare_dispute' });
    expect(h.rides.rows[0].events.at(-1)).toMatchObject({
      type: 'ride.state_changed',
      data: expect.objectContaining({ from: 'completed', to: 'disputed' }),
    });
    expect(h.disputes.rows).toHaveLength(1);
    expect(h.disputes.rows[0]).toMatchObject({
      disputeId: ack.disputeId,
      companyId: 'comp_a',
      rideId: 'rd_1',
      customerId: 'cust_1',
      riderId: 'rider_1',
      status: 'open',
      reasonCode: 'fare_dispute',
      description: 'Fare charged higher than quoted',
      evidenceRefs: ['ev_1', 'ev_2'],
      version: 0,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.dispute.opened', entity: 'rides.dispute' }),
    );

    // Replaying open returns the existing open dispute without a duplicate row/transition.
    const replay = await open(h, new Date(NOW.getTime() + 5000));
    expect(replay).toMatchObject({ ok: true, disputeId: ack.disputeId, message: 'Dispute already open' });
    expect(h.disputes.rows).toHaveLength(1);

    const list = await h.service.listDisputes(USER, { status: 'open', page: 1, limit: 10 });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      disputeId: ack.disputeId,
      rideId: 'rd_1',
      status: 'open',
      reasonCode: 'fare_dispute',
      evidenceRefs: ['ev_1', 'ev_2'],
    });
    expect(await h.service.listDisputes({ ...USER, companyId: 'comp_b' }, {})).toEqual([]);
    expect(await h.service.listDisputes(USER, { status: 'resolved' })).toEqual([]);
    expect(list[0].createdAt).toBeDefined();
  });

  it('resolves a full refund: reverses completion ledger entries, marks ride/payment refunded, idempotency guard', async () => {
    const h = buildHarness();
    await seed(h);
    const ack = await open(h);
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ payablePaise: 6035, duesPaise: 0 });

    const resolved = await h.service.resolveDispute(
      USER,
      ack.disputeId,
      { action: 'refund', note: 'Full refund approved' },
      { now: new Date(NOW.getTime() + 60_000) },
    );
    expect(resolved).toMatchObject({
      disputeId: ack.disputeId,
      rideId: 'rd_1',
      status: 'resolved',
      action: 'refund',
      refundPaise: 7400,
      reversalEntryIds: expect.arrayContaining([expect.any(String), expect.any(String)]),
      refund: {
        kind: 'dispute',
        amountPaise: 7400,
        paymentStatusBefore: 'paid',
        paymentStatusAfter: 'refunded',
        status: 'provider_refund_pending',
        partial: false,
        providerRefund: { required: true, status: 'pending_provider', live: false, devMode: true },
      },
    });
    expect(resolved.reversalEntryIds).toHaveLength(2);
    expect(resolved.resolution).toBe('Full refund approved');

    const ride = h.rides.rows[0];
    expect(ride).toMatchObject({
      status: 'refunded',
      paymentStatus: 'refunded',
      dispute: { status: 'resolved', action: 'refund', refundPaise: 7400 },
    });
    expect(ride.refundedAt).toEqual(new Date(NOW.getTime() + 60_000));
    expect(ride.payment).toMatchObject({
      refundAmountPaise: 7400,
      refundStatus: 'provider_refund_pending',
      refundId: resolved.refund.refundId,
    });
    expect(h.disputes.rows[0]).toMatchObject({
      status: 'resolved',
      action: 'refund',
      refundPaise: 7400,
      resolvedBy: 'disputes_admin',
      version: 1,
    });
    expect(h.disputes.rows[0].resolvedAt).toEqual(new Date(NOW.getTime() + 60_000));

    // Append-only: originals untouched, reversals added; balance zero/reconciles.
    expect(h.entries.rows).toHaveLength(4);
    expect(h.entries.rows.filter((entry) => entry.type === 'reversal')).toHaveLength(2);
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 0,
      duesPaise: 0,
      signedBalancePaise: 0,
    });
    expect((await h.ledger.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.dispute.resolved',
        actorId: 'disputes_admin',
        after: expect.objectContaining({
          action: 'refund',
          refundPaise: 7400,
          reversalEntryIds: resolved.reversalEntryIds,
        }),
      }),
    );

    // Resolving again is rejected; no extra reversal entries.
    const err = await h.service
      .resolveDispute(USER, ack.disputeId, { action: 'refund' }, { now: NOW })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(errorResponse(err)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'DISPUTE_ALREADY_RESOLVED',
    });
    expect(h.entries.rows).toHaveLength(4);
  });

  it('resolves a partial refund with pro-rata reversal entries and partially_refunded payment status', async () => {
    const h = buildHarness();
    await seed(h);
    const ack = await open(h);
    const resolved = await h.service.resolveDispute(
      USER,
      ack.disputeId,
      { action: 'refund', refundPaise: 3700, note: 'Partial refund approved' },
      { now: new Date(NOW.getTime() + 60_000) },
    );
    expect(resolved).toMatchObject({
      status: 'resolved',
      action: 'refund',
      refundPaise: 3700,
      refund: { amountPaise: 3700, partial: true, paymentStatusAfter: 'partially_refunded' },
    });
    expect(h.entries.rows).toHaveLength(4);
    expect(h.entries.rows.filter((entry) => entry.type === 'reversal').map((entry) => entry.amountPaise)).toEqual([
      -3550, 533,
    ]);
    expect(h.rides.rows[0]).toMatchObject({ status: 'refunded', paymentStatus: 'partially_refunded' });
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ payablePaise: 3018, duesPaise: 0 });
    expect((await h.ledger.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);
  });

  it('supports adjust, reject and close dispute actions with locked transitions and adjustment ledger', async () => {
    const adjust = buildHarness();
    await seed(adjust);
    const adjustAck = await open(adjust);
    const adjusted = await adjust.service.resolveDispute(
      USER,
      adjustAck.disputeId,
      { action: 'adjust', adjustmentPaise: -500, note: 'Goodwill adjustment' },
      { now: NOW },
    );
    expect(adjusted).toMatchObject({
      status: 'resolved',
      action: 'adjust',
      adjustmentPaise: -500,
      adjustmentEntryId: expect.any(String),
    });
    expect(adjusted.refundPaise).toBeUndefined();
    expect(adjust.rides.rows[0].status).toBe('completed');
    expect(adjust.entries.rows).toHaveLength(3);
    expect(adjust.entries.rows[2]).toMatchObject({
      type: 'adjustment',
      amountPaise: -500,
      referenceType: 'adjustment',
      referenceId: adjustAck.disputeId,
    });
    expect(await adjust.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ payablePaise: 5535 });
    expect((await adjust.ledger.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);

    const reject = buildHarness();
    await seed(reject);
    const rejectAck = await open(reject);
    const rejected = await reject.service.resolveDispute(
      USER,
      rejectAck.disputeId,
      { action: 'reject', note: 'Insufficient evidence' },
      { now: NOW },
    );
    expect(rejected).toMatchObject({ status: 'rejected', action: 'reject', resolution: 'Insufficient evidence' });
    expect(reject.rides.rows[0].status).toBe('completed');
    expect(reject.entries.rows).toHaveLength(2);

    const close = buildHarness();
    await seed(close);
    const closeAck = await open(close);
    const closed = await close.service.resolveDispute(
      USER,
      closeAck.disputeId,
      { action: 'close', note: 'Closed by ops' },
      { now: NOW },
    );
    expect(closed).toMatchObject({ status: 'resolved', action: 'close' });
    expect(close.rides.rows[0].status).toBe('closed');
    expect(close.entries.rows).toHaveLength(2);
  });

  it('persists immutable sanitized evidence snapshots on open and resolution snapshots on resolve', async () => {
    const h = buildHarness();
    await seed(h, {
      pickupOtpHash: 'pickup_hash_secret',
      dropOtpHash: 'drop_hash_secret',
      pickupCompensation: {
        version: 1,
        verified: true,
        pickupRoadKm: 4.5,
        freePickupKm: 2,
        chargeableKm: 2.5,
        perKmPaise: 300,
        compensationPaise: 750,
        currency: 'INR',
        source: 'provider-road',
        approximate: false,
        zoneFallbackAllowed: false,
        baseline: { lat: 17.45, lng: 78.45 },
        pickup: { lat: 17.44, lng: 78.44 },
      },
      arrival: {
        pickup: {
          stage: 'pickup',
          verified: true,
          startedAt: '2026-12-20T06:40:00.000Z',
          distanceM: 20,
          radiusM: 100,
          maxAccuracyM: 150,
          device: 'device_fingerprint',
          request: { lat: 17.4403, lng: 78.4402, accuracyM: 14, capturedAt: '2026-12-20T06:40:00.000Z' },
        },
      },
      waiting: {
        status: 'stopped',
        arrivalVerified: true,
        billableMinutes: 2,
        billablePaise: 200,
        perMinutePaise: 100,
        freeMinutes: 5,
      },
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
      assignment: {
        assignmentId: 'asg_1',
        riderId: 'rider_1',
        vehicleId: 'veh_1',
        status: 'completed',
        isActive: false,
        leaseToken: 'lease_token_secret',
        deviceId: 'driver_device_1',
        rider: { phone: '9876543210', fullName: 'Rider Name' },
      },
    });
    const ack = await open(h);
    const storedDispute = h.disputes.rows[0];
    expect(storedDispute.evidenceSnapshot).toMatchObject({
      snapshotVersion: 1,
      capturedAt: NOW.toISOString(),
      dispute: { disputeId: ack.disputeId, reasonCode: 'fare_dispute' },
      ride: { rideId: 'rd_1', status: 'completed' },
      fare: {
        waitingFarePaise: 200,
        pickupCompensationPaise: 300,
        totalChargePaise: 7400,
        lineItems: expect.any(Array),
      },
      arrival: { pickup: { verified: true, distanceM: 20 } },
      waiting: { status: 'stopped', billablePaise: 200 },
      pickupCompensation: { verified: true, pickupRoadKm: 4.5, compensationPaise: 750 },
      redactions: expect.arrayContaining(['otp_hashes', 'assignment_lease_tokens', 'device_ids']),
    });
    expect(storedDispute.evidenceSnapshotHash).toMatch(/^[0-9a-f]{64}$/);
    expect(h.rides.rows[0].dispute).toMatchObject({
      disputeId: ack.disputeId,
      evidenceSnapshotHash: storedDispute.evidenceSnapshotHash,
      evidenceSnapshot: expect.objectContaining({ snapshotVersion: 1 }),
    });
    const serialized = JSON.stringify(storedDispute.evidenceSnapshot);
    for (const secret of [
      'pickup_hash_secret',
      'drop_hash_secret',
      'lease_token_secret',
      'device_fingerprint',
      'driver_device_1',
      '9876543210',
      'Rider Name',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.dispute.opened',
        after: expect.objectContaining({ evidenceSnapshotHash: storedDispute.evidenceSnapshotHash }),
      }),
    );

    const listed = await h.service.listDisputes(USER, {});
    expect(listed[0]).toMatchObject({
      disputeId: ack.disputeId,
      evidenceSnapshotHash: storedDispute.evidenceSnapshotHash,
      evidenceSnapshot: storedDispute.evidenceSnapshot,
    });

    const resolved = await h.service.resolveDispute(
      USER,
      ack.disputeId,
      { action: 'refund', refundPaise: 3700, note: 'Partial refund approved' },
      { now: new Date(NOW.getTime() + 60_000) },
    );
    expect(resolved.evidenceSnapshot).toEqual(storedDispute.evidenceSnapshot);
    expect(resolved.evidenceSnapshotHash).toBe(storedDispute.evidenceSnapshotHash);
    expect(resolved.resolutionSnapshot).toMatchObject({
      snapshotVersion: 1,
      capturedAt: new Date(NOW.getTime() + 60_000).toISOString(),
      disputeId: ack.disputeId,
      action: 'refund',
      disputeStatus: 'resolved',
      nextRideStatus: 'refunded',
      rideStatusBefore: 'disputed',
      refundPaise: 3700,
      adjustmentPaise: 0,
      totalChargePaise: 7400,
      resolution: 'Partial refund approved',
      evidenceSnapshotHash: storedDispute.evidenceSnapshotHash,
    });
    expect(resolved.resolutionSnapshot.reversalEntryIds).toHaveLength(2);
    expect(h.disputes.rows[0].resolutionSnapshot).toEqual(resolved.resolutionSnapshot);
    expect(h.disputes.rows[0].evidenceSnapshot).toEqual(storedDispute.evidenceSnapshot);
    expect(h.rides.rows[0].dispute.resolutionSnapshot).toEqual(resolved.resolutionSnapshot);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.dispute.resolved',
        after: expect.objectContaining({
          evidenceSnapshotHash: storedDispute.evidenceSnapshotHash,
          resolutionSnapshotCapturedAt: resolved.resolutionSnapshot.capturedAt,
        }),
      }),
    );
  });

  it('enforces ownership/state/amount validation and tenant boundaries', async () => {
    const h = buildHarness();
    await seed(h);
    await expect(
      h.service.openDispute({ companyId: 'comp_a', customerId: 'cust_other' } as any, 'rd_1', {
        reasonCode: 'x',
        description: 'not mine',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.openDispute(CUSTOMER, 'missing', { reasonCode: 'x', description: 'missing ride' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.openDispute(CUSTOMER, 'rd_1', { reasonCode: '', description: 'no reason' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.openDispute(CUSTOMER, 'rd_1', { reasonCode: 'x', description: '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.openDispute(CUSTOMER, 'rd_1', {
        reasonCode: 'x',
        description: 'too many refs',
        evidenceRefs: Array.from({ length: 11 }, (_, i) => `ev_${i}`),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.openDispute({ ...CUSTOMER, companyId: '' }, 'rd_1', { reasonCode: 'x', description: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const notCompleted = buildHarness();
    await notCompleted.rides.model.create(rideDoc({ status: 'payment_pending', version: 2 }));
    const notCompletedErr = await notCompleted.service
      .openDispute(CUSTOMER, 'rd_1', { reasonCode: 'x', description: 'not finished' })
      .catch((e) => e);
    expect(notCompletedErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(notCompletedErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'DISPUTE_REQUIRES_COMPLETED_RIDE',
    });

    const ack = await open(h);
    await expect(
      h.service.resolveDispute({ ...USER, companyId: '' }, ack.disputeId, { action: 'reject' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.resolveDispute(USER, 'rds_missing', { action: 'reject' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.resolveDispute(USER, ack.disputeId, { action: 'bogus' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.resolveDispute(USER, ack.disputeId, { action: 'refund', refundPaise: 7401 }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(
      h.service.resolveDispute(USER, ack.disputeId, { action: 'refund', refundPaise: 0 }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(
      h.service.resolveDispute(USER, ack.disputeId, { action: 'refund', refundPaise: 1.5 }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(
      h.service.resolveDispute(USER, ack.disputeId, { action: 'adjust', adjustmentPaise: 0 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.resolveDispute(USER, ack.disputeId, { action: 'reject', refundPaise: 100 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.resolveDispute(USER, ack.disputeId, { action: 'close', adjustmentPaise: 100 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.resolveDispute(USER, ack.disputeId, { action: 'refund', adjustmentPaise: 100 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Nothing was mutated by rejected resolution attempts.
    expect(h.rides.rows[0].status).toBe('disputed');
    expect(h.disputes.rows[0].status).toBe('open');
    expect(h.entries.rows).toHaveLength(2);
  });

  it('appends a trip.reversed outbox event when a refund reverses a completed ride', async () => {
    const outbox = {
      appendEvent: jest.fn(async (input: any) => ({
        event: { ...input },
        duplicate: false,
        created: true,
      })),
    };
    const h = buildHarness({ milestoneOutbox: outbox });
    await seed(h);
    const ack = await open(h);
    const resolvedAt = new Date(NOW.getTime() + 60_000);
    await h.service.resolveDispute(
      USER,
      ack.disputeId,
      { action: 'refund', note: 'Full refund approved' },
      { now: resolvedAt },
    );
    expect(outbox.appendEvent).toHaveBeenCalledTimes(1);
    const input = outbox.appendEvent.mock.calls[0][0];
    expect(input).toMatchObject({
      companyId: 'comp_a',
      type: 'trip.reversed',
      payload: {
        rideId: 'rd_1',
        riderId: 'rider_1',
        customerId: 'cust_1',
        service: 'ride',
        completedAt: NOW.toISOString(),
        reversedAt: resolvedAt.toISOString(),
        refundPaise: 7400,
      },
    });
    expect(input.eventId).toMatch(/^mev_[a-f0-9]{24}$/);
  });

  it('reverses redeemed cashback when a dispute refund is resolved', async () => {
    const cashback = { reverseRideCashback: jest.fn(async () => ({ reversed: true })) };
    const h = buildHarness({ cashback });
    await seed(h);
    const ack = await open(h);
    const resolvedAt = new Date(NOW.getTime() + 60_000);
    await h.service.resolveDispute(
      USER,
      ack.disputeId,
      { action: 'refund', note: 'Full refund approved' },
      { now: resolvedAt },
    );
    expect(cashback.reverseRideCashback).toHaveBeenCalledWith({
      companyId: 'comp_a',
      customerId: 'cust_1',
      rideId: 'rd_1',
      reason: 'dispute_refund',
      now: resolvedAt,
    });
  });
});
