import { BadRequestException } from '@nestjs/common';
import { createInMemoryModel } from '../rides/ride-test.models';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RidePenaltyService } from './ride-penalty.service';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const OTHER_RIDER = { companyId: 'comp_a', riderId: 'rider_2' } as any;
const USER = {
  sub: 'admin_1',
  email: 'admin@wheelhouse.test',
  companyId: 'comp_a',
  permissions: ['rides.compliance.manage'],
} as any;

const POLICY = {
  freeWindowMinutes: 3,
  freeIfDriverNotMovedMinutes: 3,
  customerFeePaise: 500,
  driverPenaltyPaise: 200,
  noShowFeePaise: 700,
  driverPenaltyPolicy: {
    postAcceptCancelPenaltyPaise: 2000,
    postAcceptCancelCooldownMinutes: 30,
    noShowPenaltyPaise: 4000,
    noShowCooldownMinutes: 120,
    appealWindowHours: 48,
    exemptReasonCodes: ['vehicle_breakdown'],
  },
};

function setup() {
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
  const service = new RidePenaltyService(penalties.model, states.model, ledger, audit as any);
  return { penalties, states, entries, audit, ledger, service };
}

async function rejected(promise: Promise<any>): Promise<{ status: number; body: Record<string, any> }> {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? (error.getResponse() as any) : error,
    };
  }
  throw new Error('Expected rejection');
}

describe('RidePenaltyService (Phase 6.3)', () => {
  it('applies post-accept cancel and no-show penalties idempotently with ledger debit and cooldown', async () => {
    const h = setup();
    const applied = await h.service.applyForRideEvent({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_1',
      type: 'post_accept_cancel',
      reasonCode: 'changed_mind',
      rideStatus: 'en_route_pickup',
      ridePolicy: POLICY,
      actorId: 'rider_1',
      now: NOW,
    });
    expect(applied).toMatchObject({
      applied: true,
      replayed: false,
      penalty: {
        riderId: 'rider_1',
        rideId: 'rd_1',
        type: 'post_accept_cancel',
        status: 'applied',
        amountPaise: 2000,
        currency: 'INR',
        reasonCode: 'changed_mind',
        rideStatus: 'en_route_pickup',
        cooldownMinutes: 30,
        cooldownUntil: new Date(NOW.getTime() + 30 * 60_000).toISOString(),
        appealDeadlineAt: new Date(NOW.getTime() + 48 * 3600_000).toISOString(),
        ledgerEntryId: expect.stringMatching(/^mle_/),
      },
    });
    expect(h.penalties.rows).toHaveLength(1);
    const penalty = h.penalties.rows[0];
    expect(penalty.penaltyId).toMatch(/^rpen_[a-f0-9]{24}$/);
    expect(h.entries.rows).toHaveLength(1);
    expect(h.entries.rows[0]).toMatchObject({
      riderId: 'rider_1',
      type: 'penalty',
      amountPaise: -2000,
      referenceType: 'penalty',
      referenceId: penalty.penaltyId,
      rideId: 'rd_1',
    });
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 0,
      duesPaise: 2000,
      signedBalancePaise: -2000,
    });
    expect(h.states.rows[0]).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      cooldownUntil: new Date(NOW.getTime() + 30 * 60_000),
      cooldownReason: `driver_penalty:${penalty.penaltyId}`,
    });

    // Replay is idempotent: no duplicate row/ledger/balance change.
    const replay = await h.service.applyForRideEvent({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_1',
      type: 'post_accept_cancel',
      reasonCode: 'changed_mind',
      rideStatus: 'en_route_pickup',
      ridePolicy: POLICY,
      now: new Date(NOW.getTime() + 1000),
    });
    expect(replay).toMatchObject({
      applied: false,
      replayed: true,
      penalty: { penaltyId: penalty.penaltyId, status: 'applied' },
    });
    expect(h.penalties.rows).toHaveLength(1);
    expect(h.entries.rows).toHaveLength(1);
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ duesPaise: 2000 });

    // Driver no-show penalty extends cooldown and debits separately.
    const noShow = await h.service.applyForRideEvent({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_2',
      type: 'no_show',
      reasonCode: 'driver_no_show',
      rideStatus: 'arrived_pickup',
      ridePolicy: POLICY,
      actorId: 'ops_1',
      now: NOW,
    });
    expect(noShow).toMatchObject({
      applied: true,
      penalty: { type: 'no_show', amountPaise: 4000, cooldownMinutes: 120 },
    });
    expect(h.penalties.rows).toHaveLength(2);
    expect(h.entries.rows).toHaveLength(2);
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ duesPaise: 6000 });
    expect(new Date(h.states.rows[0].cooldownUntil).getTime()).toBe(
      NOW.getTime() + 120 * 60_000,
    );

    // Exempt reason / unconfigured policy / pre-accept status never create a penalty.
    for (const [rideId, policy, status, reason] of [
      ['rd_exempt', POLICY, 'driver_assigned', 'vehicle_breakdown'],
      ['rd_unconfigured', { freeWindowMinutes: 3 }, 'driver_assigned', 'changed_mind'],
      ['rd_searching', POLICY, 'searching_driver', 'changed_mind'],
    ] as const) {
      const result = await h.service.applyForRideEvent({
        companyId: 'comp_a',
        riderId: 'rider_1',
        rideId,
        type: 'post_accept_cancel',
        reasonCode: reason,
        rideStatus: status,
        ridePolicy: policy as any,
        now: NOW,
      });
      expect(result).toMatchObject({ applied: false, replayed: false, penalty: null });
    }
    expect(h.penalties.rows).toHaveLength(2);
    expect(h.entries.rows).toHaveLength(2);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.penalty.applied',
        entity: 'rides.penalty',
        entityId: penalty.penaltyId,
      }),
    );
  });

  it('lists tenant/rider-scoped penalties and enforces the appeal state machine and window', async () => {
    const h = setup();
    const p1 = await h.service.applyForRideEvent({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_1',
      type: 'post_accept_cancel',
      rideStatus: 'driver_assigned',
      ridePolicy: POLICY,
      now: NOW,
    });
    const p2 = await h.service.applyForRideEvent({
      companyId: 'comp_a',
      riderId: 'rider_2',
      rideId: 'rd_2',
      type: 'no_show',
      rideStatus: 'arrived_pickup',
      ridePolicy: POLICY,
      now: NOW,
    });
    await h.service.applyForRideEvent({
      companyId: 'comp_b',
      riderId: 'rider_1',
      rideId: 'rd_other_tenant',
      type: 'post_accept_cancel',
      rideStatus: 'driver_assigned',
      ridePolicy: POLICY,
      now: NOW,
    });

    const riderList = await h.service.listRiderPenalties(RIDER, {
      riderId: 'rider_2', // malicious override ignored
      status: 'applied',
    });
    expect(riderList).toHaveLength(1);
    expect(riderList[0]).toMatchObject({ penaltyId: p1.penalty.penaltyId, riderId: 'rider_1' });
    const otherList = await h.service.listRiderPenalties(OTHER_RIDER, {});
    expect(otherList.map((row) => row.penaltyId)).toEqual([p2.penalty!.penaltyId]);
    const adminList = await h.service.listAdminPenalties(USER, {});
    expect(adminList).toHaveLength(2);
    expect(await h.service.listAdminPenalties(USER, { type: 'no_show' })).toHaveLength(1);
    expect(await h.service.listAdminPenalties(USER, { riderId: 'rider_1' })).toHaveLength(1);
    expect(await h.service.listAdminPenalties({ ...USER, companyId: 'comp_b' } as any, {})).toHaveLength(1);

    // Validation errors.
    await expect(
      h.service.appealPenalty(RIDER, p1.penalty!.penaltyId, { reason: 'short' }, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.appealPenalty(
        RIDER,
        p1.penalty!.penaltyId,
        {
          reason: 'Valid appeal reason text',
          evidenceRefs: Array.from({ length: 11 }, (_, i) => `ref_${i}`),
        },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    const missing = await rejected(
      h.service.appealPenalty(RIDER, 'rpen_missing', { reason: 'Valid appeal reason text' }, { now: NOW }),
    );
    expect(missing).toMatchObject({ status: 404, body: { code: 'RIDE_NOT_FOUND', reasonCode: 'PENALTY_NOT_FOUND' } });
    const foreign = await rejected(
      h.service.appealPenalty(OTHER_RIDER, p1.penalty!.penaltyId, { reason: 'Valid appeal reason text' }, { now: NOW }),
    );
    expect(foreign.status).toBe(403);
    expect(foreign.body.code).toBe('RIDE_FORBIDDEN');

    const appealAt = new Date(NOW.getTime() + 3600_000);
    const appealed = await h.service.appealPenalty(
      RIDER,
      p1.penalty!.penaltyId,
      { reason: 'Driver had a medical emergency', evidenceRefs: ['hospital_note:1'] },
      { now: appealAt },
    );
    expect(appealed).toMatchObject({
      penaltyId: p1.penalty!.penaltyId,
      status: 'appealed',
      appealReason: 'Driver had a medical emergency',
      appealEvidenceRefs: ['hospital_note:1'],
      appealSubmittedAt: appealAt.toISOString(),
    });
    expect(appealed.appealDecision).toBeUndefined();
    const duplicate = await rejected(
      h.service.appealPenalty(RIDER, p1.penalty!.penaltyId, { reason: 'Second appeal attempt' }, { now: appealAt }),
    );
    expect(duplicate).toMatchObject({
      status: 409,
      body: { code: 'RIDE_INVALID_TRANSITION', reasonCode: 'PENALTY_APPEAL_ALREADY_FILED' },
    });

    // Appeal window expiry: create a fresh penalty and appeal after 49h.
    const p3 = await h.service.applyForRideEvent({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_3',
      type: 'post_accept_cancel',
      rideStatus: 'driver_assigned',
      ridePolicy: POLICY,
      now: NOW,
    });
    const expired = await rejected(
      h.service.appealPenalty(
        RIDER,
        p3.penalty!.penaltyId,
        { reason: 'Late appeal after window' },
        { now: new Date(NOW.getTime() + 49 * 3600_000) },
      ),
    );
    expect(expired).toMatchObject({
      status: 409,
      body: { code: 'RIDE_INVALID_TRANSITION', reasonCode: 'PENALTY_APPEAL_WINDOW_EXPIRED' },
    });
  });

  it('resolves appealed penalties: uphold keeps debit; waive posts reversal credit and releases cooldown', async () => {
    const h = setup();
    const upholdPenalty = await h.service.applyForRideEvent({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_uphold',
      type: 'post_accept_cancel',
      rideStatus: 'driver_assigned',
      ridePolicy: POLICY,
      now: NOW,
    });
    const waivePenalty = await h.service.applyForRideEvent({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_waive',
      type: 'no_show',
      rideStatus: 'arrived_pickup',
      ridePolicy: POLICY,
      now: NOW,
    });
    const appealAt = new Date(NOW.getTime() + 1000);
    await h.service.appealPenalty(RIDER, upholdPenalty.penalty!.penaltyId, { reason: 'Please waive this penalty' }, { now: appealAt });
    await h.service.appealPenalty(RIDER, waivePenalty.penalty!.penaltyId, { reason: 'Please waive this penalty' }, { now: appealAt });

    const notAppealed = await h.service.applyForRideEvent({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_not_appealed',
      type: 'post_accept_cancel',
      rideStatus: 'driver_assigned',
      ridePolicy: POLICY,
      now: NOW,
    });
    const preResolve = await rejected(
      h.service.resolvePenalty(USER, notAppealed.penalty!.penaltyId, { decision: 'waive', note: 'Not appealed yet' }, { now: NOW }),
    );
    expect(preResolve).toMatchObject({
      status: 409,
      body: { code: 'RIDE_INVALID_TRANSITION', reasonCode: 'PENALTY_NOT_APPEALED' },
    });

    const upheld = await h.service.resolvePenalty(
      USER,
      upholdPenalty.penalty!.penaltyId,
      { decision: 'uphold', note: 'Evidence confirms driver cancelled' },
      { now: appealAt },
    );
    expect(upheld).toMatchObject({
      penaltyId: upholdPenalty.penalty!.penaltyId,
      status: 'upheld',
      appealDecision: 'uphold',
      appealResolvedBy: 'admin_1',
      appealResolutionNote: 'Evidence confirms driver cancelled',
      upheldAt: appealAt.toISOString(),
    });
    expect(upheld.reversalEntryId).toBeUndefined();
    expect(h.entries.rows.filter((row) => row.type === 'reversal')).toHaveLength(0);
    const duplicateResolve = await rejected(
      h.service.resolvePenalty(USER, upholdPenalty.penalty!.penaltyId, { decision: 'waive', note: 'Second resolution' }, { now: appealAt }),
    );
    expect(duplicateResolve).toMatchObject({
      status: 409,
      body: { code: 'RIDE_INVALID_TRANSITION', reasonCode: 'PENALTY_APPEAL_ALREADY_RESOLVED' },
    });
    const appealAfterResolve = await rejected(
      h.service.appealPenalty(RIDER, upholdPenalty.penalty!.penaltyId, { reason: 'Attempt appeal after resolve' }, { now: appealAt }),
    );
    expect(appealAfterResolve).toMatchObject({
      status: 409,
      body: { code: 'RIDE_INVALID_TRANSITION', reasonCode: 'PENALTY_APPEAL_ALREADY_RESOLVED' },
    });

    const beforeWaiveBalance = await h.ledger.getBalance('comp_a', 'rider_1');
    expect(beforeWaiveBalance.duesPaise).toBe(8000);
    const waived = await h.service.resolvePenalty(
      USER,
      waivePenalty.penalty!.penaltyId,
      { decision: 'waive', note: 'Driver provided valid proof' },
      { now: appealAt },
    );
    expect(waived).toMatchObject({
      penaltyId: waivePenalty.penalty!.penaltyId,
      status: 'waived',
      appealDecision: 'waive',
      waivedAt: appealAt.toISOString(),
      reversalEntryId: expect.stringMatching(/^mle_/),
    });
    const reversal = h.entries.rows.find((row) => row.type === 'reversal');
    expect(reversal).toMatchObject({
      riderId: 'rider_1',
      type: 'reversal',
      amountPaise: 4000,
      reversalOfEntryId: waivePenalty.penalty!.ledgerEntryId,
    });
    // 8000 total penalties - 4000 reversed = 4000 dues remaining (uphold + not appealed).
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ duesPaise: 4000 });
    // Cooldown belongs to the last applied penalty; waiving it releases the cooldown.
    const state = h.states.rows.find((row) => row.riderId === 'rider_1');
    expect(state.cooldownUntil).toBeUndefined();
    expect(state.cooldownReason).toBeUndefined();
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.penalty.resolved',
        entity: 'rides.penalty',
        entityId: waivePenalty.penalty!.penaltyId,
        after: expect.objectContaining({ status: 'waived', decision: 'waive', cooldownReleased: true }),
      }),
    );
    const missing = await rejected(
      h.service.resolvePenalty({ ...USER, companyId: 'comp_b' } as any, waivePenalty.penalty!.penaltyId, {
        decision: 'waive',
        note: 'Cross tenant attempt',
      }, { now: appealAt }),
    );
    expect(missing).toMatchObject({ status: 404, body: { code: 'RIDE_NOT_FOUND', reasonCode: 'PENALTY_NOT_FOUND' } });
  });
});
