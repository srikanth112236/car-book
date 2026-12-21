import {
  ConflictException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createInMemoryModel } from '../rides/ride-test.models';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RideSettlementTransferService } from './ride-settlement-transfer.service';
import { RIDE_SETTLEMENT_TRANSFER_INVALID } from './ride-settlement-transfer.rules';
import { RIDE_PAYOUT_SPEED_BLOCKERS } from './ride-payout-policy.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const ADMIN = { companyId: 'comp_a', sub: 'admin_1' } as any;
const OTHER_ADMIN = { companyId: 'comp_b', sub: 'admin_2' } as any;
const ENV: NodeJS.ProcessEnv = { NODE_ENV: 'test' };

function buildFinancial(rideId = 'rd_1', overrides: Record<string, any> = {}): Record<string, any> {
  return {
    companyId: 'comp_a',
    rideId,
    riderId: 'rider_1',
    currency: 'INR',
    paymentMode: 'online',
    paymentStatus: 'paid',
    paymentReference: `pay_${rideId}`,
    fareSubtotalPaise: 10000,
    commissionBasePaise: 10000,
    commissionPaise: 1500,
    riderFareNetPaise: 8500,
    platformFeePaise: 300,
    platformFeeChargePaise: 300,
    platformFeeWaived: false,
    taxPaise: 0,
    passThroughPaise: 0,
    totalChargePaise: 10300,
    ...overrides,
  };
}

const INSTANT_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_INSTANT_PAYOUT_ENABLED: 'true',
  RIDES_SETTLEMENT_MODE: 'route_split_instant',
};

function bigFinancial(rideId = 'rd_big', overrides: Record<string, any> = {}): Record<string, any> {
  return buildFinancial(rideId, {
    fareSubtotalPaise: 40000,
    commissionBasePaise: 40000,
    commissionPaise: 6000,
    riderFareNetPaise: 34000,
    platformFeeChargePaise: 300,
    platformFeePaise: 300,
    totalChargePaise: 40300,
    paymentReference: `pay_${rideId}`,
    ...overrides,
  });
}

function providerResult(overrides: Record<string, any> = {}) {
  return {
    provider: 'fake-live',
    providerReference: 'ptr_1',
    status: 'on_hold',
    live: true,
    devMode: false,
    disclosure: 'live transfer disclosure',
    ...overrides,
  };
}

function setup(options: { payoutReady?: boolean } = {}) {
  const transfers = createInMemoryModel({
    name: 'settlement_transfers',
    unique: [
      { name: 'ux_settlement_transfers_transfer_id', fields: ['transferId'] },
      { name: 'ux_settlement_transfers_idempotency', fields: ['idempotencyKey'] },
    ],
  });
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [
      { name: 'ux_mobility_ledger_entries_entry_id', fields: ['entryId'] },
      {
        name: 'ux_mobility_ledger_entries_idempotency',
        fields: ['riderId', 'referenceType', 'referenceId', 'type'],
      },
    ],
  });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ name: 'ux_rider_compliance_states_company_rider', fields: ['companyId', 'riderId'] }],
  });
  const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const provider = {
    createTransfer: jest.fn(async (_input: any) => providerResult({ status: 'on_hold' })),
    queryTransferStatus: jest.fn(async (_input: any) => providerResult({ status: 'paid' })),
    releaseTransfer: jest.fn(async (_input: any) => providerResult({ status: 'paid' })),
    reverseTransfer: jest.fn(async (_input: any) => providerResult({ status: 'reversed' })),
    cancelTransfer: jest.fn(async (_input: any) => providerResult({ status: 'cancelled' })),
  };
  const linkedAccounts = {
    assertPayoutReady: jest.fn(async (_companyId: string, _riderId: string) => {
      if (options.payoutReady === false) {
        throw new ServiceUnavailableException({
          code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
          reasonCode: 'KYC_NOT_VERIFIED',
          message: 'Rider linked account is not ready for payouts',
          blockers: ['KYC_NOT_VERIFIED'],
        });
      }
      return { ready: true, provider: 'fake-live', providerAccountId: 'acc_1', blockers: [] };
    }),
  };
  const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
  const service = new RideSettlementTransferService(
    transfers.model,
    provider as any,
    linkedAccounts as any,
    ledger,
    financials.model,
    rides.model,
    entries.model,
    audit as any,
  );
  return { transfers, entries, states, financials, rides, audit, provider, linkedAccounts, ledger, service };
}

function seedRide(
  h: ReturnType<typeof setup>,
  rideId = 'rd_1',
  overrides: Record<string, any> = {},
): any {
  const ride = {
    companyId: 'comp_a',
    rideId,
    status: 'completed',
    completedAt: NOW,
    paymentStatus: 'paid',
    paymentMode: 'online',
    amountDuePaise: 10300,
    amountPaidPaise: 10300,
    paidAt: NOW,
    payment: { mode: 'online', status: 'paid', paymentReference: `pay_${rideId}` },
    assignment: { riderId: 'rider_1', isActive: false },
    version: 3,
    ...overrides,
  };
  h.rides.rows.push(ride);
  h.financials.rows.push(buildFinancial(rideId, { ...(overrides.financial ?? {}) }));
  return ride;
}

async function codeOf(promise: Promise<any>): Promise<{ status: number; body: any }> {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? error.getResponse() : error,
    };
  }
  throw new Error('Expected throw');
}

describe('RideSettlementTransferService (Phase 5.3)', () => {
  it('capture creates an on_hold transfer idempotently and completion release marks paid + posts settlement_payout once', async () => {
    const h = setup();
    const ride = seedRide(h);
    const financial = buildFinancial('rd_1');
    const balanceBefore = await h.ledger.getBalance('comp_a', 'rider_1');
    expect(balanceBefore.signedBalancePaise).toBe(0);

    const pendingRide = { ...ride, status: 'payment_pending', completedAt: undefined };
    const created = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      financial,
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
      ride: pendingRide,
      completionVerified: false,
      actorId: 'tester',
      now: NOW,
      env: ENV,
    });
    expect(created.status).toBe('created');
    expect(created.transfer).toMatchObject({
      transferId: expect.stringMatching(/^stf_[a-f0-9]{24}$/),
      status: 'on_hold',
      provider: 'fake-live',
      providerReference: 'ptr_1',
      live: true,
      devMode: false,
      riderTransferPaise: 8500,
      platformSharePaise: 1800,
      duesOffsetPaise: 0,
      settlementMode: 'disabled',
    });
    expect(h.transfers.rows).toHaveLength(1);
    expect(h.provider.createTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        providerAccountId: 'acc_1',
        amountPaise: 8500,
        currency: 'INR',
        rideId: 'rd_1',
        paymentId: 'pay_rd_1',
        idempotencyKey: created.transfer.idempotencyKey,
      }),
    );

    // Replay-safe: same deterministic key returns the same row, no provider call.
    const replay = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      financial,
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
      ride: pendingRide,
      completionVerified: false,
      env: ENV,
    });
    expect(replay.status).toBe('replayed');
    expect(h.transfers.rows).toHaveLength(1);
    expect(h.provider.createTransfer).toHaveBeenCalledTimes(1);

    // No release without verified drop OTP/completion evidence.
    const blocked = await h.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_1',
      ride: { ...ride, status: 'payment_pending', completedAt: undefined },
      env: ENV,
      now: NOW,
    });
    expect(blocked.status).toBe('blocked');
    expect(blocked.reason).toBe('RELEASE_EVIDENCE_REQUIRED');
    expect(h.provider.releaseTransfer).not.toHaveBeenCalled();
    expect((await h.service.getTransferForRide('comp_a', 'rd_1')).status).toBe('on_hold');

    // Post completion ledger entries to verify the transfer debit nets to zero.
    await h.ledger.postRideCompletionEntries(financial, { now: NOW, actorId: 'tester' });
    const afterCompletion = await h.ledger.getBalance('comp_a', 'rider_1');
    expect(afterCompletion.signedBalancePaise).toBe(8500);

    const released = await h.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_1',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
      actorId: 'tester',
    });
    expect(released.status).toBe('released');
    expect(released.transfer).toMatchObject({
      status: 'paid',
      paidAt: NOW,
      releaseEvidence: 'completion',
    });
    expect(h.provider.releaseTransfer).toHaveBeenCalledTimes(1);
    expect(h.provider.releaseTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        providerReference: 'ptr_1',
        amountPaise: 8500,
        idempotencyKey: `${created.transfer.idempotencyKey}:release:1`,
      }),
    );
    const payoutEntries = h.entries.rows.filter((entry: any) => entry.type === 'settlement_payout');
    expect(payoutEntries).toHaveLength(1);
    expect(payoutEntries[0]).toMatchObject({
      amountPaise: -8500,
      referenceType: 'settlement',
      referenceId: created.transfer.transferId,
      rideId: 'rd_1',
      riderId: 'rider_1',
    });
    const afterTransfer = await h.ledger.getBalance('comp_a', 'rider_1');
    expect(afterTransfer.signedBalancePaise).toBe(0);

    // Replay release: no second provider release or ledger debit.
    const replayRelease = await h.service.releaseTransfer({
      companyId: 'comp_a',
      transferId: created.transfer.transferId,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(replayRelease.status).toBe('paid');
    expect(h.provider.releaseTransfer).toHaveBeenCalledTimes(1);
    expect(h.entries.rows.filter((entry: any) => entry.type === 'settlement_payout')).toHaveLength(1);
  });

  it('applies dues offset (partial offset) and skips transfer when dues exceed rider share', async () => {
    const h = setup();
    const ride = seedRide(h);
    const financial = buildFinancial('rd_1');
    // Prior dues 2000 via a signed adjustment before completion.
    await h.ledger.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'adjustment',
      amountPaise: -2000,
      referenceType: 'adjustment',
      referenceId: 'prior_dues_1',
      description: 'prior dues',
      now: NOW,
    });
    await h.ledger.postRideCompletionEntries(financial, { now: NOW, actorId: 'tester' });
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).signedBalancePaise).toBe(6500);

    const created = await h.service.settleCompletion({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      financial,
      duesPaise: 2000,
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(created).toMatchObject({ status: 'created', released: true });
    expect(created.transfer).toMatchObject({
      priorDuesPaise: 2000,
      duesOffsetPaise: 2000,
      platformSharePaise: 3800,
      riderTransferPaise: 6500,
      remainingDuesPaise: 0,
      status: 'paid',
    });
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).signedBalancePaise).toBe(0);
    const payout = h.entries.rows.find((entry: any) => entry.type === 'settlement_payout');
    expect(payout.amountPaise).toBe(-6500);

    // Dues greater than rider share -> no transfer created / provider untouched.
    const h2 = setup();
    seedRide(h2, 'rd_2');
    const skipped = await h2.service.settleCompletion({
      companyId: 'comp_a',
      rideId: 'rd_2',
      riderId: 'rider_1',
      financial: buildFinancial('rd_2'),
      duesPaise: 20000,
      paymentMode: 'online',
      paymentId: 'pay_rd_2',
      ride: h2.rides.rows[0],
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(skipped).toMatchObject({ status: 'not_required', released: false, reason: 'ZERO_RIDER_TRANSFER' });
    expect(h2.transfers.rows).toHaveLength(0);
    expect(h2.provider.createTransfer).not.toHaveBeenCalled();
  });

  it('fails closed on payout readiness/gate and persists the blocked transfer for ops exceptions', async () => {
    const h = setup({ payoutReady: false });
    const ride = seedRide(h);
    const created = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      financial: buildFinancial('rd_1'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(created).toMatchObject({ status: 'blocked', reason: 'KYC_NOT_VERIFIED' });
    expect(created.transfer).toMatchObject({
      status: 'on_hold',
      releaseBlockedReason: 'KYC_NOT_VERIFIED',
      live: false,
    });
    expect(created.transfer.providerReference).toBeUndefined();
    expect(h.provider.createTransfer).not.toHaveBeenCalled();

    const release = await h.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_1',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(release.status).toBe('blocked');
    expect(release.reason).toBe('KYC_NOT_VERIFIED');
    expect(h.provider.releaseTransfer).not.toHaveBeenCalled();

    const exceptions = await h.service.listExceptions(ADMIN, { now: NOW });
    expect(exceptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'TRANSFER_RELEASE_BLOCKED',
          transferId: created.transfer.transferId,
          severity: 'high',
        }),
      ]),
    );

    // Production gate fail-closed.
    const h2 = setup();
    seedRide(h2, 'rd_2');
    const prod = await h2.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_2',
      riderId: 'rider_1',
      financial: buildFinancial('rd_2'),
      paymentMode: 'online',
      paymentId: 'pay_rd_2',
      ride: h2.rides.rows[0],
      completionVerified: true,
      env: { NODE_ENV: 'production' },
      now: NOW,
    });
    expect(prod.status).toBe('blocked');
    expect(prod.reason).toBe('SPLIT_SETTLEMENT_MODE_REQUIRED');
    expect(h2.provider.createTransfer).not.toHaveBeenCalled();
    const prodRelease = await codeOf(
      h2.service.releaseTransfer({
        companyId: 'comp_a',
        rideId: 'rd_2',
        completionVerified: true,
        env: { NODE_ENV: 'production' },
        now: NOW,
      }),
    );
    expect(prodRelease.status).toBe(503);
    expect(prodRelease.body.code).toBe('RIDE_SETTLEMENT_NOT_CONFIGURED');
  });

  it('records provider create failure as failed and release failure without ever retrying blindly', async () => {
    const h = setup();
    const ride = seedRide(h);
    h.provider.createTransfer.mockRejectedValueOnce(
      new ServiceUnavailableException({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYOUT_TIMEOUT',
        message: 'timed out',
      }),
    );
    const failedCreate = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      financial: buildFinancial('rd_1'),
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(failedCreate).toMatchObject({ status: 'failed', reason: 'PAYOUT_TIMEOUT' });
    expect(failedCreate.transfer).toMatchObject({ status: 'failed', failureReason: 'PAYOUT_TIMEOUT' });

    // Retry: status must be queried first. Provider says not_found -> recreate.
    h.provider.queryTransferStatus.mockResolvedValueOnce(providerResult({ status: 'not_found', providerReference: '' }));
    h.provider.createTransfer.mockResolvedValueOnce(providerResult({ status: 'on_hold', providerReference: 'ptr_retry_1' }));
    h.provider.releaseTransfer.mockResolvedValueOnce(providerResult({ status: 'processing', providerReference: 'ptr_retry_1' }));
    const retried = await h.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_1',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
      actorId: 'tester',
    });
    expect(h.provider.queryTransferStatus).toHaveBeenCalledTimes(1);
    expect(h.provider.createTransfer).toHaveBeenCalledTimes(2);
    expect(h.provider.releaseTransfer).toHaveBeenCalledTimes(1);
    expect(retried.status).toBe('released');
    expect(retried.transfer).toMatchObject({
      status: 'processing',
      providerReference: 'ptr_retry_1',
      releaseAttempts: 1,
    });

    // Release timeout after provider call: row becomes failed with attempts recorded.
    const h2 = setup();
    const ride2 = seedRide(h2, 'rd_2');
    await h2.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_2',
      riderId: 'rider_1',
      financial: buildFinancial('rd_2'),
      paymentMode: 'online',
      paymentId: 'pay_rd_2',
      ride: { ...ride2, status: 'payment_pending', completedAt: undefined },
      completionVerified: false,
      env: ENV,
      now: NOW,
    });
    h2.provider.releaseTransfer.mockRejectedValueOnce(
      new ServiceUnavailableException({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYOUT_TIMEOUT',
        message: 'timed out',
      }),
    );
    const firstRelease = await h2.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_2',
      ride: ride2,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(firstRelease.status).toBe('failed');
    expect(firstRelease.transfer).toMatchObject({
      status: 'failed',
      failureReason: 'PAYOUT_TIMEOUT',
      releaseAttempts: 1,
    });
    expect(h2.provider.releaseTransfer).toHaveBeenCalledTimes(1);

    // Second attempt: query first. Provider reports paid -> reconcile paid, never call release again.
    h2.provider.queryTransferStatus.mockResolvedValueOnce(providerResult({ status: 'paid' }));
    const second = await h2.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_2',
      ride: ride2,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(h2.provider.queryTransferStatus).toHaveBeenCalledTimes(1);
    expect(h2.provider.releaseTransfer).toHaveBeenCalledTimes(1);
    expect(second.status).toBe('released');
    expect(second.transfer.status).toBe('paid');

    // Third scenario: query fails -> no release call at all.
    const h3 = setup();
    const ride3 = seedRide(h3, 'rd_3');
    await h3.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_3',
      riderId: 'rider_1',
      financial: buildFinancial('rd_3'),
      paymentMode: 'online',
      paymentId: 'pay_rd_3',
      ride: { ...ride3, status: 'payment_pending', completedAt: undefined },
      completionVerified: false,
      env: ENV,
      now: NOW,
    });
    h3.provider.releaseTransfer.mockRejectedValueOnce(
      new ServiceUnavailableException({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYOUT_TIMEOUT',
        message: 'timed out',
      }),
    );
    await h3.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_3',
      ride: ride3,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    h3.provider.queryTransferStatus.mockRejectedValueOnce(
      new ServiceUnavailableException({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYOUT_TIMEOUT',
        message: 'timed out',
      }),
    );
    const blockedRetry = await h3.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_3',
      ride: ride3,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(blockedRetry.status).toBe('failed');
    expect(h3.provider.queryTransferStatus).toHaveBeenCalledTimes(1);
    expect(h3.provider.releaseTransfer).toHaveBeenCalledTimes(1);
    expect((await h3.service.getTransferForRide('comp_a', 'rd_3')).lastProviderError).toBe('PAYOUT_TIMEOUT');
  });

  it('processes transfer webhooks idempotently, enforces amounts and keeps stale events from downgrading state', async () => {
    const h = setup();
    const ride = seedRide(h);
    const created = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      financial: buildFinancial('rd_1'),
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
      ride,
      completionVerified: false,
      env: ENV,
      now: NOW,
    });
    const transferId = created.transfer.transferId;
    await h.ledger.postRideCompletionEntries(buildFinancial('rd_1'), { now: NOW, actorId: 'tester' });

    // Amount mismatch fails closed (permanent error).
    await expect(
      h.service.applyTransferWebhook({
        transferId,
        eventId: 'evt_bad',
        eventKind: 'transfer_processed',
        amountPaise: 1,
        env: ENV,
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect((await h.service.findTransferById(transferId)).status).toBe('on_hold');

    // Unknown transfer defers (provider webhook may arrive before/without row).
    const deferred = await h.service.applyTransferWebhook({
      providerReference: 'ptr_missing',
      eventId: 'evt_missing',
      eventKind: 'transfer_created',
      env: ENV,
      now: NOW,
    });
    expect(deferred).toMatchObject({ status: 'deferred', reason: 'TRANSFER_NOT_FOUND' });

    const doc = h.transfers.rows[0];
    const first = await h.service.applyTransferWebhook({
      providerReference: 'ptr_1',
      eventId: 'evt_paid_1',
      eventType: 'transfer.processed',
      eventKind: 'transfer_processed',
      providerStatus: 'processed',
      amountPaise: 8500,
      env: ENV,
      now: NOW,
    });
    expect(first.status).toBe('processed');
    expect(first.transfer).toMatchObject({ status: 'paid', paidAt: NOW });
    expect(first.result).toMatchObject({ transferStatus: 'paid' });
    expect(h.entries.rows.filter((entry: any) => entry.type === 'settlement_payout')).toHaveLength(1);
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).signedBalancePaise).toBe(0);

    // Duplicate event id is a replay, no double ledger entry.
    const dup = await h.service.applyTransferWebhook({
      providerReference: 'ptr_1',
      eventId: 'evt_paid_1',
      eventKind: 'transfer_processed',
      amountPaise: 8500,
      env: ENV,
      now: NOW,
    });
    expect(dup).toMatchObject({ status: 'replayed', reason: 'EVENT_ALREADY_APPLIED' });
    // Different event id but already paid: replayed without double posting.
    const already = await h.service.applyTransferWebhook({
      providerReference: 'ptr_1',
      eventId: 'evt_paid_2',
      eventKind: 'transfer_processed',
      amountPaise: 8500,
      env: ENV,
      now: NOW,
    });
    expect(already.status).toBe('replayed');
    expect(h.entries.rows.filter((entry: any) => entry.type === 'settlement_payout')).toHaveLength(1);

    // Stale failure after paid is ignored.
    const staleFail = await h.service.applyTransferWebhook({
      providerReference: 'ptr_1',
      eventId: 'evt_fail_stale',
      eventKind: 'transfer_failed',
      failureReason: 'provider failed',
      env: ENV,
      now: NOW,
    });
    expect(staleFail).toMatchObject({ status: 'ignored', reason: 'STALE_TRANSFER_FAILURE_IGNORED' });
    expect((await h.service.findTransferById(transferId)).status).toBe('paid');

    // Verified reversal webhook reverses the ledger posting once.
    const reversed = await h.service.applyTransferWebhook({
      providerReference: 'ptr_1',
      eventId: 'evt_rev_1',
      eventKind: 'transfer_reversed',
      env: ENV,
      now: NOW,
    });
    expect(reversed.status).toBe('processed');
    expect(reversed.transfer.status).toBe('reversed');
    const reversalEntries = h.entries.rows.filter((entry: any) => entry.type === 'reversal');
    expect(reversalEntries).toHaveLength(1);
    expect(reversalEntries[0]).toMatchObject({ amountPaise: 8500, reversalOfEntryId: doc.ledgerEntryId });
    const replayRev = await h.service.applyTransferWebhook({
      providerReference: 'ptr_1',
      eventId: 'evt_rev_2',
      eventKind: 'transfer_reversed',
      env: ENV,
      now: NOW,
    });
    expect(replayRev.status).toBe('replayed');
    expect(h.entries.rows.filter((entry: any) => entry.type === 'reversal')).toHaveLength(1);
  });

  it('handles failed webhook then requires a provider status check before any retry', async () => {
    const h = setup();
    const ride = seedRide(h);
    const created = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      financial: buildFinancial('rd_1'),
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
      ride,
      completionVerified: false,
      env: ENV,
      now: NOW,
    });
    const webhookFailed = await h.service.applyTransferWebhook({
      transferId: created.transfer.transferId,
      eventId: 'evt_failed_1',
      eventKind: 'transfer_failed',
      failureReason: 'beneficiary_bank_failed',
      env: ENV,
      now: NOW,
    });
    expect(webhookFailed.status).toBe('processed');
    expect(webhookFailed.transfer).toMatchObject({
      status: 'failed',
      failureReason: 'beneficiary_bank_failed',
    });

    // Query provider status first: it reports failed -> retry release allowed with a new key.
    await h.ledger.postRideCompletionEntries(buildFinancial('rd_1'), { now: NOW, actorId: 'tester' });
    h.provider.queryTransferStatus.mockResolvedValueOnce(providerResult({ status: 'failed' }));
    h.provider.releaseTransfer.mockResolvedValueOnce(providerResult({ status: 'paid' }));
    const released = await h.service.releaseTransfer({
      companyId: 'comp_a',
      rideId: 'rd_1',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(h.provider.queryTransferStatus).toHaveBeenCalledTimes(1);
    expect(h.provider.releaseTransfer).toHaveBeenCalledTimes(1);
    expect(h.provider.releaseTransfer.mock.calls[0][0].idempotencyKey).toMatch(/:release:1$/);
    expect(released.status).toBe('paid');
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).signedBalancePaise).toBe(0);
  });

  it('reverses paid transfers on full refunds, flags partial refunds, and cancels un-paid transfers', async () => {
    const h = setup();
    const ride = seedRide(h);
    const created = await h.service.settleCompletion({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      financial: buildFinancial('rd_1'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(created.transfer.status).toBe('paid');

    const partial = await h.service.reverseForRide({
      companyId: 'comp_a',
      rideId: 'rd_1',
      refundPaise: 5000,
      paidPaise: 10300,
      reason: 'partial dispute refund',
      now: NOW,
      env: ENV,
    });
    expect(partial).toMatchObject({ status: 'partial_exception', reason: 'PARTIAL_REFUND_AFTER_TRANSFER' });
    expect(h.provider.reverseTransfer).not.toHaveBeenCalled();
    expect((await h.service.getTransferForRide('comp_a', 'rd_1')).reversalError).toBe(
      'PARTIAL_REFUND_AFTER_TRANSFER',
    );

    const reversed = await h.service.reverseForRide({
      companyId: 'comp_a',
      rideId: 'rd_1',
      refundPaise: 10300,
      paidPaise: 10300,
      reason: 'full refund after transfer',
      now: NOW,
      env: ENV,
    });
    expect(reversed.status).toBe('reversed');
    expect(reversed.transfer).toMatchObject({ status: 'reversed', reversedAt: NOW });
    expect(h.provider.reverseTransfer).toHaveBeenCalledTimes(1);
    const reversal = h.entries.rows.find((entry: any) => entry.type === 'reversal');
    expect(reversal).toMatchObject({ amountPaise: 8500, reversalOfEntryId: created.transfer.ledgerEntryId });

    // Replay of full reversal is a replay (no second provider call/ledger entry).
    const replay = await h.service.reverseForRide({
      companyId: 'comp_a',
      rideId: 'rd_1',
      refundPaise: 10300,
      paidPaise: 10300,
      reason: 'full refund replay',
      now: NOW,
      env: ENV,
    });
    expect(replay.status).toBe('reversed');
    expect(h.provider.reverseTransfer).toHaveBeenCalledTimes(1);
    expect(h.entries.rows.filter((entry: any) => entry.type === 'reversal')).toHaveLength(1);

    // Un-paid cancellation cancels at the provider and never posts ledger.
    const h2 = setup();
    const ride2 = seedRide(h2, 'rd_2');
    await h2.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_2',
      riderId: 'rider_1',
      financial: buildFinancial('rd_2'),
      paymentMode: 'online',
      paymentId: 'pay_rd_2',
      ride: ride2,
      completionVerified: false,
      env: ENV,
      now: NOW,
    });
    const cancelled = await h2.service.reverseForRide({
      companyId: 'comp_a',
      rideId: 'rd_2',
      cancelled: true,
      refundPaise: 10300,
      paidPaise: 10300,
      reason: 'Cancellation: CUSTOMER_CANCELLED',
      now: NOW,
      env: ENV,
    });
    expect(cancelled.status).toBe('cancelled');
    expect(h2.provider.cancelTransfer).toHaveBeenCalledTimes(1);
    expect(h2.provider.reverseTransfer).not.toHaveBeenCalled();
    expect((await h2.service.getTransferForRide('comp_a', 'rd_2')).status).toBe('cancelled');

    // Locally cancelled when no provider reference was ever created.
    const h3 = setup({ payoutReady: false });
    const ride3 = seedRide(h3, 'rd_3');
    await h3.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_3',
      riderId: 'rider_1',
      financial: buildFinancial('rd_3'),
      paymentMode: 'online',
      paymentId: 'pay_rd_3',
      ride: ride3,
      completionVerified: false,
      env: ENV,
      now: NOW,
    });
    const localCancel = await h3.service.reverseForRide({
      companyId: 'comp_a',
      rideId: 'rd_3',
      cancelled: true,
      refundPaise: 10300,
      paidPaise: 10300,
      reason: 'Cancellation before provider create',
      now: NOW,
      env: ENV,
    });
    expect(localCancel.status).toBe('cancelled');
    expect(h3.provider.cancelTransfer).not.toHaveBeenCalled();
  });

  it('lists tenant-scoped transfers/exceptions and reconciles with zero drift when matched', async () => {
    const h = setup();
    const ride = seedRide(h);
    const created = await h.service.settleCompletion({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      financial: buildFinancial('rd_1'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    // Another tenant's transfer must never leak.
    h.transfers.rows.push({
      ...h.transfers.rows[0],
      transferId: 'stf_other',
      idempotencyKey: 'rsplit_other',
      companyId: 'comp_b',
      rideId: 'rd_9',
    });

    const list = await h.service.listTransfers(ADMIN, {});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      transferId: created.transfer.transferId,
      rideId: 'rd_1',
      riderId: 'rider_1',
      paymentMode: 'online',
      grossChargePaise: 10300,
      commissionPaise: 1500,
      platformFeePaise: 300,
      duesOffsetPaise: 0,
      platformSharePaise: 1800,
      riderTransferPaise: 8500,
      settlementMode: 'disabled',
      status: 'paid',
      providerReference: 'ptr_1',
    });
    expect(JSON.stringify(list)).not.toContain('stf_other');
    expect(await h.service.listTransfers(ADMIN, { status: 'failed' })).toHaveLength(0);
    const otherList = await h.service.listTransfers(OTHER_ADMIN, {});
    expect(otherList).toHaveLength(1);
    expect(otherList[0].transferId).toBe('stf_other');

    const exceptions = await h.service.listExceptions(ADMIN, { now: NOW });
    expect(exceptions).toEqual([]);

    const reconcile = await h.service.reconcile(
      ADMIN,
      {
        periodFrom: new Date(NOW.getTime() - 3600_000).toISOString(),
        periodTo: new Date(NOW.getTime() + 3600_000).toISOString(),
      },
      { now: NOW },
    );
    expect(reconcile).toMatchObject({
      matchedCount: 1,
      exceptionCount: 0,
      totalCommissionPaise: 1500,
      totalPlatformFeePaise: 300,
      totalDuesOffsetPaise: 0,
      totalRiderTransferPaise: 8500,
      ledgerDriftPaise: 0,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.settlement.reconciled', companyId: 'comp_a' }),
    );

    const badPeriod = await codeOf(
      h.service.reconcile(
        ADMIN,
        {
          periodFrom: new Date(NOW.getTime() + 3600_000).toISOString(),
          periodTo: NOW.toISOString(),
        },
        { now: NOW },
      ),
    );
    expect(badPeriod.status).toBe(400);
    expect(badPeriod.body.code).toBe(RIDE_SETTLEMENT_TRANSFER_INVALID);

    // Forbidden without tenant scope.
    const noTenant = await codeOf(h.service.listTransfers({ sub: 'x' } as any, {}));
    expect(noTenant.status).toBe(403);
  });

  it('returns not_required for cash payments and blocks release with financial mismatch', async () => {
    const h = setup();
    const cash = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_cash',
      riderId: 'rider_1',
      financial: buildFinancial('rd_cash', { paymentMode: 'cash', paymentReference: undefined }),
      paymentMode: 'cash',
      env: ENV,
      now: NOW,
    });
    expect(cash.status).toBe('not_required');
    expect(h.transfers.rows).toHaveLength(0);

    const ride = seedRide(h, 'rd_5');
    const created = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_5',
      riderId: 'rider_1',
      financial: buildFinancial('rd_5'),
      paymentMode: 'online',
      paymentId: 'pay_rd_5',
      ride,
      completionVerified: false,
      env: ENV,
      now: NOW,
    });
    // Mutate financial snapshot after capture to simulate mismatch: release fails closed.
    h.financials.rows.find((row: any) => row.rideId === 'rd_5').commissionPaise = 1400;
    await expect(
      h.service.releaseTransfer({
        companyId: 'comp_a',
        transferId: created.transfer.transferId,
        completionVerified: true,
        env: ENV,
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.provider.releaseTransfer).not.toHaveBeenCalled();
    const blocked = await h.service.findTransferById(created.transfer.transferId);
    expect(blocked.releaseBlockedReason).toBe('FINANCIAL_MISMATCH');
  });

  it('applies one free instant per IST day, charges the instant fee afterwards, posts separate ledger entries and reverses both', async () => {
    const h = setup();
    const ride1 = seedRide(h, 'rd_big1', { financial: bigFinancial('rd_big1') });
    const ride2 = seedRide(h, 'rd_big2', { financial: bigFinancial('rd_big2') });
    await h.ledger.postRideCompletionEntries(bigFinancial('rd_big1'), { now: NOW, actorId: 'tester' });
    await h.ledger.postRideCompletionEntries(bigFinancial('rd_big2'), { now: NOW, actorId: 'tester' });

    const first = await h.service.settleCompletion({
      companyId: 'comp_a',
      rideId: 'rd_big1',
      riderId: 'rider_1',
      financial: bigFinancial('rd_big1'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_big1',
      payoutSpeed: 'instant',
      ride: ride1,
      completionVerified: true,
      env: INSTANT_ENV,
      now: NOW,
    });
    expect(first).toMatchObject({ status: 'created', released: true });
    expect(first.transfer).toMatchObject({
      status: 'paid',
      payoutSpeed: 'instant',
      payoutFeePaise: 0,
      netPayoutPaise: 34000,
      freeInstantApplied: true,
      payoutPolicyApplied: true,
      riderTransferPaise: 34000,
    });
    expect(h.provider.createTransfer.mock.calls[0][0]).toMatchObject({
      amountPaise: 34000,
      payoutSpeed: 'instant',
    });
    expect(h.provider.releaseTransfer.mock.calls[0][0]).toMatchObject({
      amountPaise: 34000,
      payoutSpeed: 'instant',
    });
    expect(h.entries.rows.filter((entry: any) => entry.rideId === 'rd_big1').map((entry: any) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 40000],
      ['commission', -6000],
      ['settlement_payout', -34000],
    ]);
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).signedBalancePaise).toBe(34000);

    // Second instant payout on the same IST day: free quota consumed -> flat fee applies.
    const second = await h.service.settleCompletion({
      companyId: 'comp_a',
      rideId: 'rd_big2',
      riderId: 'rider_1',
      financial: bigFinancial('rd_big2'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_big2',
      payoutSpeed: 'instant',
      ride: ride2,
      completionVerified: true,
      env: INSTANT_ENV,
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(second).toMatchObject({ status: 'created', released: true });
    expect(second.transfer).toMatchObject({
      status: 'paid',
      payoutSpeed: 'instant',
      payoutFeePaise: 500,
      netPayoutPaise: 33500,
      freeInstantApplied: false,
      riderTransferPaise: 34000,
    });
    expect(h.provider.createTransfer.mock.calls[1][0]).toMatchObject({
      amountPaise: 33500,
      payoutSpeed: 'instant',
    });
    const ride2Entries = h.entries.rows
      .filter((entry: any) => entry.rideId === 'rd_big2')
      .map((entry: any) => [entry.type, entry.amountPaise])
      .sort((a: any, b: any) => String(a[0]).localeCompare(String(b[0])));
    expect(ride2Entries).toEqual([
      ['commission', -6000],
      ['payout_fee', -500],
      ['ride_fare', 40000],
      ['settlement_payout', -33500],
    ]);
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).signedBalancePaise).toBe(0);

    // Webhook amounts must match the net provider payout, not the gross rider transfer.
    await expect(
      h.service.applyTransferWebhook({
        transferId: second.transfer.transferId,
        eventId: 'evt_wrong_gross',
        eventKind: 'transfer_processed',
        amountPaise: 34000,
        env: INSTANT_ENV,
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    // Admin DTO exposes payout speed/fee/net/free flag; reconciliation is green.
    const listed = await h.service.listTransfers(ADMIN, {});
    const listedSecond = listed.find((row: any) => row.rideId === 'rd_big2');
    expect(listedSecond).toMatchObject({
      payoutSpeed: 'instant',
      payoutFeePaise: 500,
      netPayoutPaise: 33500,
      freeInstantApplied: false,
      riderTransferPaise: 34000,
    });
    expect(listed.find((row: any) => row.rideId === 'rd_big1')).toMatchObject({
      payoutSpeed: 'instant',
      payoutFeePaise: 0,
      netPayoutPaise: 34000,
      freeInstantApplied: true,
    });
    expect(await h.service.listExceptions(ADMIN, { now: NOW })).toEqual([]);
    const reconcile = await h.service.reconcile(
      ADMIN,
      {
        periodFrom: new Date(NOW.getTime() - 3600_000).toISOString(),
        periodTo: new Date(NOW.getTime() + 3600_000).toISOString(),
      },
      { now: NOW },
    );
    expect(reconcile).toMatchObject({
      matchedCount: 2,
      exceptionCount: 0,
      totalRiderTransferPaise: 68000,
      ledgerDriftPaise: 0,
    });

    // Full refund reverses both settlement_payout and payout_fee ledger entries once.
    const reversed = await h.service.reverseForRide({
      companyId: 'comp_a',
      rideId: 'rd_big2',
      refundPaise: 40300,
      paidPaise: 40300,
      reason: 'full refund after instant payout',
      actorId: 'ops_1',
      now: new Date(NOW.getTime() + 120_000),
      env: INSTANT_ENV,
    });
    expect(reversed.status).toBe('reversed');
    expect(h.provider.reverseTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ amountPaise: 33500, payoutSpeed: 'instant' }),
    );
    const reversals = h.entries.rows.filter(
      (entry: any) => entry.rideId === 'rd_big2' && entry.type === 'reversal',
    );
    expect(reversals.map((entry: any) => entry.amountPaise).sort((a: number, b: number) => a - b)).toEqual([
      500, 33500,
    ]);
    const reversedReplay = await h.service.reverseForRide({
      companyId: 'comp_a',
      rideId: 'rd_big2',
      refundPaise: 40300,
      paidPaise: 40300,
      reason: 'replay',
      now: new Date(NOW.getTime() + 180_000),
      env: INSTANT_ENV,
    });
    expect(reversedReplay.status).toBe('reversed');
    expect(
      h.entries.rows.filter((entry: any) => entry.rideId === 'rd_big2' && entry.type === 'reversal'),
    ).toHaveLength(2);
  });

  it('applies the same-day fee and re-evaluates payout policy when releasing a previously blocked transfer', async () => {
    const h = setup();
    const ride = seedRide(h, 'rd_same', { financial: bigFinancial('rd_same') });
    await h.ledger.postRideCompletionEntries(bigFinancial('rd_same'), { now: NOW, actorId: 'tester' });

    const blocked = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_same',
      riderId: 'rider_1',
      financial: bigFinancial('rd_same'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_same',
      payoutSpeed: 'same_day',
      ride,
      completionVerified: false,
      env: ENV,
      now: NOW,
    });
    expect(blocked).toMatchObject({
      status: 'blocked',
      reason: RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled,
    });
    expect(blocked.transfer).toMatchObject({
      payoutSpeed: 'same_day',
      payoutPolicyApplied: false,
      releaseBlockedReason: RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled,
    });
    expect(h.provider.createTransfer).not.toHaveBeenCalled();

    // Releasing with the flag still off keeps it blocked (no provider call).
    const blockedRelease = await h.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_same',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(blockedRelease.status).toBe('blocked');
    expect(blockedRelease.reason).toBe(RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled);
    expect(h.provider.createTransfer).not.toHaveBeenCalled();
    expect(h.provider.releaseTransfer).not.toHaveBeenCalled();

    // Flag enabled -> policy re-evaluated, provider status queried before create/release.
    h.provider.queryTransferStatus.mockResolvedValueOnce(
      providerResult({ status: 'not_found', providerReference: '' }),
    );
    const released = await h.service.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_same',
      ride,
      completionVerified: true,
      env: INSTANT_ENV,
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(released.status).toBe('released');
    expect(released.transfer).toMatchObject({
      status: 'paid',
      payoutSpeed: 'same_day',
      payoutFeePaise: 500,
      netPayoutPaise: 33500,
      freeInstantApplied: false,
      payoutPolicyApplied: true,
    });
    expect(h.provider.queryTransferStatus).toHaveBeenCalledTimes(1);
    expect(h.provider.createTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        amountPaise: 33500,
        payoutSpeed: 'same_day',
      }),
    );
    expect(h.provider.releaseTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        amountPaise: 33500,
        payoutSpeed: 'same_day',
      }),
    );
    expect(
      h.entries.rows.find(
        (entry: any) => entry.rideId === 'rd_same' && entry.type === 'payout_fee',
      ),
    ).toMatchObject({ amountPaise: -500 });
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).signedBalancePaise).toBe(0);
  });

  it('blocks split settlement and instant payouts from per-zone launch compliance config (Phase 5.6)', async () => {
    // Explicit zone config with splitSettlement=false blocks the split transfer.
    const h = setup();
    const ride = seedRide(h, 'rd_zone_no_split', {
      dispatch: {
        zoneSnapshot: {
          paymentMethods: ['online'],
          launchConfig: {
            launchMode: 'route_split',
            cashAndPersonalQrEnabled: false,
            settlementFeatures: {
              splitSettlement: false,
              instantPayout: false,
              manualBatchPayout: false,
            },
            approvals: { routePaApprovalRef: 'route-pa-1', financeSignoffRef: 'finance-1' },
          },
        },
      },
    });
    const blocked = await h.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_zone_no_split',
      riderId: 'rider_1',
      financial: buildFinancial('rd_zone_no_split'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_zone_no_split',
      ride,
      completionVerified: true,
      env: ENV,
      now: NOW,
    });
    expect(blocked).toMatchObject({ status: 'blocked', reason: 'ZONE_SPLIT_SETTLEMENT_DISABLED' });
    expect(blocked.transfer).toMatchObject({
      status: 'on_hold',
      releaseBlockedReason: 'ZONE_SPLIT_SETTLEMENT_DISABLED',
    });
    expect(h.provider.createTransfer).not.toHaveBeenCalled();

    // Zone route_split (not route_split_instant) blocks instant payout even if global instant env is on.
    const h2 = setup();
    const ride2 = seedRide(h2, 'rd_zone_no_instant', {
      financial: bigFinancial('rd_zone_no_instant'),
      dispatch: {
        zoneSnapshot: {
          paymentMethods: ['online'],
          launchConfig: {
            launchMode: 'route_split',
            cashAndPersonalQrEnabled: false,
            settlementFeatures: {
              splitSettlement: true,
              instantPayout: true,
              manualBatchPayout: false,
            },
            approvals: { routePaApprovalRef: 'route-pa-1', financeSignoffRef: 'finance-1' },
          },
        },
      },
    });
    const blockedInstant = await h2.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_zone_no_instant',
      riderId: 'rider_1',
      financial: bigFinancial('rd_zone_no_instant'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_zone_no_instant',
      payoutSpeed: 'instant',
      ride: ride2,
      completionVerified: true,
      env: INSTANT_ENV,
      now: NOW,
    });
    expect(blockedInstant).toMatchObject({
      status: 'blocked',
      reason: 'ZONE_INSTANT_SETTLEMENT_MODE_REQUIRED',
    });
    expect(h2.provider.createTransfer).not.toHaveBeenCalled();

    // Production with no zone launch config fails closed before provider calls.
    const h3 = setup();
    const ride3 = seedRide(h3, 'rd_zone_prod_missing', {
      dispatch: { zoneSnapshot: { paymentMethods: ['online'] } },
    });
    const blockedProd = await h3.service.createCapturedTransfer({
      companyId: 'comp_a',
      rideId: 'rd_zone_prod_missing',
      riderId: 'rider_1',
      financial: buildFinancial('rd_zone_prod_missing'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_zone_prod_missing',
      ride: ride3,
      completionVerified: true,
      env: {
        ...ENV,
        NODE_ENV: 'production',
        RIDES_SETTLEMENT_MODE: 'route_split',
        RIDES_SPLIT_SETTLEMENT_ENABLED: 'true',
        RIDES_ROUTE_ELIGIBILITY_REF: 'route-ref-1',
      },
      now: NOW,
    });
    expect(blockedProd).toMatchObject({ status: 'blocked', reason: 'ZONE_LAUNCH_CONFIG_MISSING' });
    expect(h3.provider.createTransfer).not.toHaveBeenCalled();
  });
});
