import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RideComplianceService } from '../compliance/ride-compliance.service';
import { RideFinanceSummaryService, RIDE_LEDGER_ADJUSTMENT_AUDIT_ACTION } from './ride-finance-summary.service';
import {
  RideLedgerReconciliationService,
  RIDE_LEDGER_RECONCILIATION_AUDIT_ACTION,
} from './ride-ledger-reconciliation.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z'); // 12:30 IST Dec 20
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const USER = {
  sub: 'admin_1',
  email: 'admin@wheelhouse.test',
  companyId: 'comp_a',
  branchIds: [],
  allBranches: true,
  roleIds: [],
  permissions: ['rides.compliance.manage'],
} as any;

function buildHarness() {
  const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
  const counters = createInMemoryModel({
    name: 'ride_daily_counters',
    unique: [{ fields: ['riderId', 'istDayKey'] }],
  });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [{ fields: ['entryId'] }, { fields: ['riderId', 'referenceType', 'referenceId', 'type'] }],
  });
  const riders = createInMemoryModel({ name: 'riders', unique: [{ fields: ['riderId'] }] });
  const transfers = createInMemoryModel({
    name: 'settlement_transfers',
    unique: [
      { name: 'ux_settlement_transfers_transfer_id', fields: ['transferId'] },
      { name: 'ux_settlement_transfers_idempotency', fields: ['idempotencyKey'] },
    ],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
  const compliance = new RideComplianceService(states.model, financials.model, riders.model, audit as any);
  const summary = new RideFinanceSummaryService(
    financials.model,
    counters.model,
    ledger,
    compliance,
    riders.model,
    audit as any,
    transfers.model,
  );
  const reconciliation = new RideLedgerReconciliationService(
    entries.model,
    states.model,
    ledger,
    audit as any,
  );
  return {
    summary,
    reconciliation,
    ledger,
    compliance,
    financials,
    counters,
    states,
    entries,
    riders,
    transfers,
    audit,
  };
}

function financialRow(rideId: string, completedAt: Date, overrides: Record<string, any> = {}) {
  return {
    rideId,
    companyId: 'comp_a',
    riderId: 'rider_1',
    paymentMode: 'online',
    paymentStatus: 'paid',
    completedAt,
    istDayKey: '2026-12-20',
    rideNumberToday: 1,
    slabNumber: 1,
    rateBps: 1500,
    commissionBasePaise: 7100,
    commissionPaise: 1065,
    riderFareNetPaise: 6035,
    totalChargePaise: 7400,
    ...overrides,
  };
}

function auditCalls(h: ReturnType<typeof buildHarness>, action: string) {
  return h.audit.write.mock.calls.filter((call: any[]) => call[0]?.action === action);
}

describe('RideFinanceSummaryService + reconciliation (Phase 3.6)', () => {
  it('returns safe zero defaults for a new rider and enforces rider identity', async () => {
    const h = buildHarness();
    const summary = await h.summary.getFinanceSummary(RIDER, { now: NOW, env: {} });
    expect(summary).toMatchObject({
      currency: 'INR',
      payablePaise: 0,
      duesPaise: 0,
      todayEarningsPaise: 0,
      todayNetEarningsPaise: 0,
      todayGrossFarePaise: 0,
      todayRideCount: 0,
      todayCommissionPaise: 0,
      slabNumber: 1,
      rateBps: 1500,
      nextSlabRidesRemaining: 10,
      onlineSharePct: 0,
      rollingWindowRides: 0,
      paymentPolicy: 'standard',
      paymentPolicyLabel: 'FULL',
      instantPayout: expect.objectContaining({ extraInstantFeePaise: 500 }),
    });
    expect(summary.duesCaps).toMatchObject({
      BIKE: { softPaise: 10000, hardPaise: 15000 },
      CAB_MINI: { softPaise: 25000, hardPaise: 35000 },
    });
    expect(summary.commissionSlabs).toHaveLength(3);
    expect(summary.commissionSlabs[0]).toMatchObject({
      slab: 1,
      fromRide: 1,
      toRide: 10,
      rateBps: 1500,
      current: true,
    });
    expect(summary.onlinePolicy).toMatchObject({
      windowRides: 10,
      minSampleRides: 10,
      minOnlineSharePct: 40,
      recoveryHysteresisPct: 45,
      rollingWindowRides: 0,
      onlineSharePct: 0,
      enforced: false,
      policy: 'standard',
      label: 'FULL',
    });

    await expect(h.summary.getFinanceSummary({ companyId: '', riderId: 'rider_1' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('aggregates today IST earnings/slab progress/balance and honours slab override, policy, and env window config', async () => {
    const h = buildHarness();
    await h.financials.model.create(financialRow('rd_t1', new Date(NOW.getTime() - 60_000)));
    await h.financials.model.create(financialRow('rd_t2', new Date(NOW.getTime() - 120_000)));
    // Yesterday (IST) row must not count toward today.
    await h.financials.model.create(
      financialRow('rd_y1', new Date(NOW.getTime() - 24 * 3600_000), {
        commissionPaise: 852,
        riderFareNetPaise: 6248,
        istDayKey: '2026-12-19',
      }),
    );
    await h.counters.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      istDayKey: '2026-12-20',
      completedRides: 2,
      onlineRides: 2,
      cashRides: 0,
    });
    await h.ledger.postRideCompletionEntries(
      {
        rideId: 'rd_t1',
        companyId: 'comp_a',
        riderId: 'rider_1',
        paymentMode: 'online',
        commissionBasePaise: 7100,
        commissionPaise: 1065,
        totalChargePaise: 7400,
        completedAt: new Date(NOW.getTime() - 60_000),
      },
      { now: NOW },
    );
    await h.ledger.postRideCompletionEntries(
      {
        rideId: 'rd_t2',
        companyId: 'comp_a',
        riderId: 'rider_1',
        paymentMode: 'online',
        commissionBasePaise: 7100,
        commissionPaise: 1065,
        totalChargePaise: 7400,
        completedAt: new Date(NOW.getTime() - 120_000),
      },
      { now: NOW },
    );
    await h.states.model.updateOne(
      { companyId: 'comp_a', riderId: 'rider_1' },
      {
        $set: {
          paymentPolicy: 'standard',
          rollingPaymentPolicy: 'standard',
          onlineSharePct: 100,
          rollingWindowRides: 10,
          policyEvaluatedAt: NOW,
        },
      },
    );

    const summary = await h.summary.getFinanceSummary(RIDER, { now: NOW, env: {} });
    expect(summary).toMatchObject({
      payablePaise: 12070,
      duesPaise: 0,
      todayEarningsPaise: 12070,
      todayNetEarningsPaise: 12070,
      todayGrossFarePaise: 14200,
      todayRideCount: 2,
      todayCommissionPaise: 2130,
      slabNumber: 1,
      rateBps: 1500,
      nextSlabRidesRemaining: 8,
      onlineSharePct: 100,
      rollingWindowRides: 10,
      paymentPolicy: 'standard',
      paymentPolicyLabel: 'FULL',
    });
    expect(summary.onlinePolicy).toMatchObject({ enforced: true });

    // Slab boundaries: completed 10 -> next ride slab 2 (12%, 5 remaining); 20 -> slab 3 (10%, 0 remaining).
    await h.counters.model.updateOne(
      { companyId: 'comp_a', riderId: 'rider_1', istDayKey: '2026-12-20' },
      { $set: { completedRides: 10 } },
    );
    expect(await h.summary.getFinanceSummary(RIDER, { now: NOW })).toMatchObject({
      slabNumber: 2,
      rateBps: 1200,
      nextSlabRidesRemaining: 5,
    });
    await h.counters.model.updateOne(
      { companyId: 'comp_a', riderId: 'rider_1', istDayKey: '2026-12-20' },
      { $set: { completedRides: 20 } },
    );
    expect(await h.summary.getFinanceSummary(RIDER, { now: NOW })).toMatchObject({
      slabNumber: 3,
      rateBps: 1000,
      nextSlabRidesRemaining: 0,
    });

    // Slab/abuse override locks effective rate 15% + ONLINE_ONLY; env overrides online window config.
    await h.states.model.updateOne(
      { companyId: 'comp_a', riderId: 'rider_1' },
      {
        $set: {
          slabOverrideRateBps: 1500,
          onlineOnlyOverride: true,
          paymentPolicy: 'online_only',
          rollingPaymentPolicy: 'standard',
        },
      },
    );
    const overridden = await h.summary.getFinanceSummary(RIDER, {
      now: NOW,
      env: {
        RIDE_ONLINE_POLICY_WINDOW_RIDES: '5',
        RIDE_ONLINE_POLICY_MIN_SAMPLE_RIDES: '4',
        RIDE_ONLINE_POLICY_MIN_ONLINE_SHARE_PCT: '60',
        RIDE_ONLINE_POLICY_RECOVERY_HYSTERESIS_PCT: '70',
      },
    });
    expect(overridden).toMatchObject({
      slabNumber: 3,
      rateBps: 1500,
      nextSlabRidesRemaining: 0,
      paymentPolicy: 'online_only',
      paymentPolicyLabel: 'ONLINE_ONLY',
    });
    expect(overridden.onlinePolicy).toMatchObject({
      windowRides: 5,
      minSampleRides: 4,
      minOnlineSharePct: 60,
      recoveryHysteresisPct: 70,
      enforced: true,
      policy: 'online_only',
      label: 'ONLINE_ONLY',
    });
  });

  it('derives online ratio/policy from recent financials when no evaluated compliance state exists', async () => {
    const h = buildHarness();
    for (let i = 0; i < 10; i += 1) {
      await h.financials.model.create(
        financialRow(`rd_${i}`, new Date(NOW.getTime() - (i + 1) * 60000), {
          paymentMode: i < 3 ? 'online' : 'cash',
        }),
      );
    }
    const summary = await h.summary.getFinanceSummary(RIDER, { now: NOW, env: {} });
    expect(summary).toMatchObject({
      todayRideCount: 10,
      rollingWindowRides: 10,
      onlineSharePct: 30,
      paymentPolicy: 'online_only',
      paymentPolicyLabel: 'ONLINE_ONLY',
      slabNumber: 2,
      rateBps: 1200,
      nextSlabRidesRemaining: 5,
    });
  });

  it('lists rider ledger newest-first with signed running balanceAfterPaise and pagination', async () => {
    const h = buildHarness();
    const post = (type: string, amountPaise: number, offsetSec: number, referenceId: string, description?: string) =>
      h.ledger.postEntry({
        companyId: 'comp_a',
        riderId: 'rider_1',
        type,
        amountPaise,
        referenceType: 'test',
        referenceId,
        description,
        occurredAt: new Date(NOW.getTime() + offsetSec * 1000),
        now: NOW,
      });
    await post('ride_fare', 7100, 1, 'ref1', 'Ride fare');
    await post('commission', -1065, 2, 'ref2', 'Commission');
    await post('incentive', 100, 3, 'ref3', 'Incentive');
    await post('penalty', -50, 4, 'ref4', 'Penalty');

    const page1 = await h.summary.listLedger(RIDER, { page: 1, limit: 2 });
    expect(page1).toHaveLength(2);
    expect(page1[0]).toMatchObject({
      riderId: 'rider_1',
      type: 'penalty',
      amountPaise: -50,
      balanceAfterPaise: 6085,
      referenceType: 'test',
      referenceId: 'ref4',
      description: 'Penalty',
    });
    expect(page1[1]).toMatchObject({
      type: 'incentive',
      amountPaise: 100,
      balanceAfterPaise: 6135,
    });
    expect(page1[0].entryId).toMatch(/^mle_/);
    expect(new Date(page1[0].occurredAt).getTime()).toBeGreaterThan(new Date(page1[1].occurredAt).getTime());

    const page2 = await h.summary.listLedger(RIDER, { page: 2, limit: 2 });
    expect(page2.map((entry) => [entry.type, entry.amountPaise, entry.balanceAfterPaise])).toEqual([
      ['commission', -1065, 6035],
      ['ride_fare', 7100, 7100],
    ]);
    expect(await h.summary.listLedger(RIDER, { page: 3, limit: 2 })).toEqual([]);
    expect(await h.summary.listLedger(RIDER)).toHaveLength(4);
    await expect(h.summary.listLedger({ companyId: '', riderId: 'rider_1' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('applies audited admin incentive/penalty/adjustment ledger entries idempotently', async () => {
    const h = buildHarness();
    await h.riders.model.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'active' });

    const first = await h.summary.adjustRiderLedger(
      USER,
      'rider_1',
      { type: 'incentive', amountPaise: 250, reason: 'Peak hour incentive', referenceId: 'inc_1' },
      { now: NOW },
    );
    expect(first).toMatchObject({
      riderId: 'rider_1',
      type: 'incentive',
      amountPaise: 250,
      balanceAfterPaise: 250,
      referenceType: 'adjustment',
      referenceId: 'inc_1',
      description: 'Peak hour incentive',
    });
    expect(first.entryId).toMatch(/^mle_/);
    expect(auditCalls(h, RIDE_LEDGER_ADJUSTMENT_AUDIT_ACTION)).toHaveLength(1);
    expect(auditCalls(h, RIDE_LEDGER_ADJUSTMENT_AUDIT_ACTION)[0][0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      entity: 'rides.mobilityLedger',
      entityId: first.entryId,
      after: expect.objectContaining({
        riderId: 'rider_1',
        type: 'incentive',
        amountPaise: 250,
        referenceType: 'adjustment',
        referenceId: 'inc_1',
        reason: 'Peak hour incentive',
        payablePaise: 250,
        duesPaise: 0,
        signedBalancePaise: 250,
      }),
    });

    // Replay same reference/type returns existing entry without a second entry/balance/audit.
    const replay = await h.summary.adjustRiderLedger(
      USER,
      'rider_1',
      { type: 'incentive', amountPaise: 250, reason: 'Peak hour incentive', referenceId: 'inc_1' },
      { now: new Date(NOW.getTime() + 1000) },
    );
    expect(replay.entryId).toBe(first.entryId);
    expect(h.entries.rows).toHaveLength(1);
    expect(auditCalls(h, RIDE_LEDGER_ADJUSTMENT_AUDIT_ACTION)).toHaveLength(1);

    const penalty = await h.summary.adjustRiderLedger(
      USER,
      'rider_1',
      { type: 'penalty', amountPaise: -500, reason: 'Late cancellation penalty', referenceId: 'pen_1' },
      { now: NOW },
    );
    expect(penalty).toMatchObject({
      type: 'penalty',
      amountPaise: -500,
      balanceAfterPaise: -250,
    });
    const summary = await h.summary.getFinanceSummary(RIDER, { now: NOW, env: {} });
    expect(summary).toMatchObject({ payablePaise: 0, duesPaise: 250 });

    const signedAdjustment = await h.summary.adjustRiderLedger(
      USER,
      'rider_1',
      { type: 'adjustment', amountPaise: 1000, reason: 'Manual goodwill correction' },
      { now: NOW },
    );
    expect(signedAdjustment).toMatchObject({
      type: 'adjustment',
      amountPaise: 1000,
      balanceAfterPaise: 750,
      referenceType: 'adjustment',
    });
    expect(h.entries.rows).toHaveLength(3);

    await expect(
      h.summary.adjustRiderLedger(USER, 'rider_missing', {
        type: 'incentive',
        amountPaise: 100,
        reason: 'Missing rider test',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.summary.adjustRiderLedger({ ...USER, companyId: '' }, 'rider_1', {
        type: 'incentive',
        amountPaise: 100,
        reason: 'No company test',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    for (const dto of [
      { type: 'reversal', amountPaise: 100, reason: 'Invalid type test' },
      { type: 'incentive', amountPaise: 0, reason: 'Zero amount test' },
      { type: 'incentive', amountPaise: 1.5, reason: 'Float amount test' },
      { type: 'incentive', amountPaise: 100, reason: 'tiny' },
      { type: 'incentive', amountPaise: 100, reason: 'Long ref test', referenceId: 'r'.repeat(121) },
    ]) {
      await expect(
        h.summary.adjustRiderLedger(USER, 'rider_1', dto as any, { now: NOW }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(h.entries.rows).toHaveLength(3);
    expect(auditCalls(h, RIDE_LEDGER_ADJUSTMENT_AUDIT_ACTION)).toHaveLength(3);
  });

  it('reconciles ledger sums vs materialized balances per rider/all riders and reports drift', async () => {
    const h = buildHarness();
    // Rider 1 online completion -> payable 6035.
    await h.ledger.postRideCompletionEntries(
      {
        rideId: 'rd_1',
        companyId: 'comp_a',
        riderId: 'rider_1',
        paymentMode: 'online',
        commissionBasePaise: 7100,
        commissionPaise: 1065,
        totalChargePaise: 7400,
        completedAt: NOW,
      },
      { now: NOW },
    );
    // Rider 2 cash completion -> dues 1365.
    await h.ledger.postRideCompletionEntries(
      {
        rideId: 'rd_2',
        companyId: 'comp_a',
        riderId: 'rider_2',
        paymentMode: 'cash',
        commissionBasePaise: 7100,
        commissionPaise: 1065,
        totalChargePaise: 7400,
        completedAt: NOW,
      },
      { now: NOW },
    );
    // Rider 3 in another tenant.
    await h.ledger.postEntry({
      companyId: 'comp_b',
      riderId: 'rider_3',
      type: 'incentive',
      amountPaise: 100,
      referenceType: 'adjustment',
      referenceId: 'c_b_1',
      now: NOW,
    });

    const single = await h.reconciliation.reconcileRider('comp_a', 'rider_1');
    expect(single).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      materialized: { payablePaise: 6035, duesPaise: 0, signedBalancePaise: 6035 },
      ledger: {
        entryCount: 2,
        totalCreditsPaise: 7100,
        totalDebitsPaise: 1065,
        netSignedPaise: 6035,
        payablePaise: 6035,
        duesPaise: 0,
      },
      driftPayablePaise: 0,
      driftDuesPaise: 0,
      driftSignedBalancePaise: 0,
      matches: true,
    });
    expect(await h.reconciliation.reconcileRider('comp_a', 'rider_2')).toMatchObject({
      materialized: { payablePaise: 0, duesPaise: 1365, signedBalancePaise: -1365 },
      ledger: { netSignedPaise: -1365, payablePaise: 0, duesPaise: 1365, entryCount: 3 },
      matches: true,
    });

    const all = await h.reconciliation.reconcileAll({ now: NOW });
    expect(all).toMatchObject({
      generatedAt: NOW.toISOString(),
      checkedRiders: 3,
      matchedCount: 3,
      driftCount: 0,
      totalDriftPayablePaise: 0,
      totalDriftDuesPaise: 0,
      totalDriftSignedBalancePaise: 0,
      matches: true,
      driftRiders: [],
    });
    expect(auditCalls(h, RIDE_LEDGER_RECONCILIATION_AUDIT_ACTION)).toHaveLength(1);
    const scoped = await h.reconciliation.reconcileAll({ companyId: 'comp_a', now: NOW, includeMatched: true });
    expect(scoped).toMatchObject({ companyId: 'comp_a', checkedRiders: 2, matchedCount: 2, driftCount: 0 });
    expect(scoped.riders).toHaveLength(2);
    expect(scoped.riders?.[0]).toMatchObject({ companyId: 'comp_a', matches: true });

    // Tamper materialized balances to simulate drift.
    await h.states.model.updateOne(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { $set: { payablePaise: 6100, signedBalancePaise: 6100 } },
    );
    await h.states.model.updateOne(
      { companyId: 'comp_a', riderId: 'rider_2' },
      { $set: { duesPaise: 1000, signedBalancePaise: -1000 } },
    );
    const driftedSingle = await h.reconciliation.reconcileRider('comp_a', 'rider_1');
    expect(driftedSingle).toMatchObject({
      driftPayablePaise: 65,
      driftDuesPaise: 0,
      driftSignedBalancePaise: 65,
      matches: false,
    });

    const drifted = await h.reconciliation.reconcileAll({ companyId: 'comp_a', now: NOW });
    expect(drifted).toMatchObject({
      checkedRiders: 2,
      matchedCount: 0,
      driftCount: 2,
      totalDriftPayablePaise: 65,
      totalDriftDuesPaise: -365,
      totalDriftSignedBalancePaise: 430,
      matches: false,
    });
    expect(drifted.driftRiders).toHaveLength(2);
    expect(drifted.driftRiders[0]).toMatchObject({
      riderId: 'rider_1',
      driftPayablePaise: 65,
      driftDuesPaise: 0,
      matches: false,
    });
    expect(drifted.driftRiders[1]).toMatchObject({
      riderId: 'rider_2',
      driftPayablePaise: 0,
      driftDuesPaise: -365,
      matches: false,
    });
    expect(await h.reconciliation.runReconciliation({ companyId: 'comp_b' })).toMatchObject({
      checkedRiders: 1,
      matchedCount: 1,
      driftCount: 0,
    });
    await expect(h.reconciliation.reconcileRider('', 'rider_1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.reconciliation.reconcileRider('comp_a', '')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns rider payout UX data with configured fees, free-instant eligibility/quota usage and blockers (Phase 5.4)', async () => {
    const h = buildHarness();
    // Balance + recent online rides -> eligible for the free instant tier threshold/online share.
    await h.ledger.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'incentive',
      amountPaise: 40000,
      referenceType: 'adjustment',
      referenceId: 'seed_payable',
      description: 'seed payable',
      now: NOW,
    });
    await h.financials.model.create(financialRow('rd_p1', new Date(NOW.getTime() - 60_000)));
    await h.financials.model.create(financialRow('rd_p2', new Date(NOW.getTime() - 120_000)));
    await h.transfers.model.create({
      transferId: 'stf_free_1',
      idempotencyKey: 'rsplit_free_1',
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_p1',
      payoutSpeed: 'instant',
      freeInstantApplied: true,
      status: 'paid',
      riderTransferPaise: 6035,
      payoutFeePaise: 0,
      netPayoutPaise: 6035,
      createdAt: new Date(NOW.getTime() - 60_000),
    });
    // Cancelled free slot does not consume the quota.
    await h.transfers.model.create({
      transferId: 'stf_free_cancelled',
      idempotencyKey: 'rsplit_free_cancelled',
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_p2',
      payoutSpeed: 'instant',
      freeInstantApplied: true,
      status: 'cancelled',
      riderTransferPaise: 6035,
      createdAt: new Date(NOW.getTime() - 30_000),
    });
    // Yesterday's free instant payout is outside today's IST window.
    await h.transfers.model.create({
      transferId: 'stf_free_yesterday',
      idempotencyKey: 'rsplit_free_yesterday',
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_old',
      payoutSpeed: 'instant',
      freeInstantApplied: true,
      status: 'paid',
      riderTransferPaise: 6035,
      createdAt: new Date(NOW.getTime() - 24 * 3600_000),
    });

    const defaultEnv: NodeJS.ProcessEnv = {};
    const off = await h.summary.getFinanceSummary(RIDER, { now: NOW, env: defaultEnv });
    expect(off.instantPayout).toMatchObject({
      defaultSpeed: 'standard',
      instantPayoutEnabled: false,
      instantPayoutBlockers: ['INSTANT_PAYOUT_FLAG_DISABLED'],
      freeInstantUsedToday: 1,
      freeInstantRemainingToday: 0,
      cleanDues: true,
      onlineSharePct: 100,
      payablePaise: 40000,
      extraInstantFeePaise: 500,
      freeInstantPayoutsPerDay: 1,
      freeInstantMinAmountPaise: 30000,
      minOnlineSharePctForFreeInstant: 40,
    });
    expect(off.instantPayout.standard).toMatchObject({ available: true, feePaise: 0 });
    expect(off.instantPayout.instant).toMatchObject({
      available: false,
      freeEligible: false,
      estimatedFeePaise: 500,
      freeInstantBlockers: ['FREE_INSTANT_DAILY_LIMIT_REACHED'],
    });

    const instantEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'test',
      RIDES_INSTANT_PAYOUT_ENABLED: 'true',
      RIDES_SETTLEMENT_MODE: 'route_split_instant',
      RIDE_PAYOUT_FREE_INSTANT_PER_DAY: '2',
      RIDE_PAYOUT_INSTANT_FEE_PAISE: '700',
      RIDE_PAYOUT_SAME_DAY_FEE_PAISE: '250',
    };
    const on = await h.summary.getFinanceSummary(RIDER, { now: NOW, env: instantEnv });
    expect(on.instantPayout).toMatchObject({
      instantPayoutEnabled: true,
      instantPayoutBlockers: [],
      freeInstantUsedToday: 1,
      freeInstantRemainingToday: 1,
      extraInstantFeePaise: 700,
      freeInstantPayoutsPerDay: 2,
    });
    expect(on.instantPayout.instant).toMatchObject({
      available: true,
      freeEligible: true,
      feePaise: 700,
      estimatedFeePaise: 0,
      feeReasonCode: 'FREE_INSTANT_ELIGIBLE',
      freeInstantRemainingToday: 1,
      thresholdPaise: 30000,
      minOnlineSharePct: 40,
    });
    expect(on.instantPayout.sameDay).toMatchObject({ available: true, feePaise: 250 });

    const consumedEnv = { ...instantEnv, RIDE_PAYOUT_FREE_INSTANT_PER_DAY: '1' };
    const consumed = await h.summary.getFinanceSummary(RIDER, { now: NOW, env: consumedEnv });
    expect(consumed.instantPayout).toMatchObject({
      freeInstantUsedToday: 1,
      freeInstantRemainingToday: 0,
    });
    expect(consumed.instantPayout.instant).toMatchObject({
      available: true,
      freeEligible: false,
      estimatedFeePaise: 700,
      feeReasonCode: 'INSTANT_FEE',
      freeInstantBlockers: ['FREE_INSTANT_DAILY_LIMIT_REACHED'],
    });
  });
});
