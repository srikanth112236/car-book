import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { RideComplianceService, RIDE_COMPLIANCE_AUDIT_ACTIONS } from './ride-compliance.service';
import { RideFinancialService } from '../finance/ride-financial.service';
import { evaluateRideCompliancePolicy } from './rider-compliance.rules';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const USER = {
  sub: 'admin_1',
  email: 'admin@wheelhouse.test',
  companyId: 'comp_a',
  permissions: ['rides.compliance.manage'],
  branchIds: [],
  allBranches: true,
  roleIds: [],
} as any;
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;

function buildHarness() {
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ name: 'ux_rider_compliance_states_company_rider', fields: ['companyId', 'riderId'] }],
  });
  const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
  const counters = createInMemoryModel({
    name: 'ride_daily_counters',
    unique: [{ fields: ['riderId', 'istDayKey'] }],
  });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const riders = createInMemoryModel({ name: 'riders' });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const compliance = new RideComplianceService(states.model, financials.model, riders.model, audit as any);
  const financialService = new RideFinancialService(
    financials.model,
    counters.model,
    rides.model,
    assignments.model,
    availabilities.model,
    audit as any,
    compliance,
  );
  return {
    compliance,
    financialService,
    states,
    financials,
    counters,
    rides,
    assignments,
    availabilities,
    riders,
    audit,
  };
}

function auditCalls(h: ReturnType<typeof buildHarness>, action: string) {
  return h.audit.write.mock.calls.filter((call: any[]) => call[0]?.action === action);
}

function financialFixture(rideId: string, paymentMode: string, completedAt: Date) {
  return {
    rideId,
    companyId: 'comp_a',
    riderId: 'rider_1',
    paymentMode,
    paymentStatus: 'paid',
    completedAt,
    commissionBasePaise: 7100,
    commissionPaise: 1065,
    totalChargePaise: 7400,
  };
}

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('RideComplianceService rolling online ratio, overrides, cooldown (Phase 3.4)', () => {
  it('recomputes rolling online ratio after completions with window, min sample and 45% hysteresis recovery', async () => {
    const h = buildHarness();
    await h.riders.model.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'active' });

    // 7 cash rides then 3 online rides (chronological oldest -> newest) => 3/10 = 30% -> ONLINE_ONLY.
    const rows: any[] = [];
    for (let i = 0; i < 10; i += 1) {
      rows.push(
        financialFixture(
          `rd_${i}`,
          i < 7 ? 'cash' : i === 8 ? 'company_qr' : 'online',
          new Date(NOW.getTime() + i * 60_000),
        ),
      );
    }
    for (const row of rows) await h.financials.model.create(row);
    const first = await h.compliance.recomputeAfterCompletion({
      companyId: 'comp_a',
      riderId: 'rider_1',
      now: NOW,
      env: {},
    });
    expect(first).toMatchObject({
      rollingPaymentPolicy: 'online_only',
      effectivePaymentPolicy: 'online_only',
      config: { windowRides: 10, minSampleRides: 10, minOnlineSharePct: 40, recoveryHysteresisPct: 45 },
      evaluation: { onlineSharePct: 30, rollingWindowRides: 10, enforced: true, reason: 'below_minimum_online_share' },
    });
    expect(first.recentPaymentModes).toHaveLength(10);
    expect(first.state).toMatchObject({
      paymentPolicy: 'online_only',
      rollingPaymentPolicy: 'online_only',
      onlineSharePct: 30,
      rollingWindowRides: 10,
      policyReason: 'below_minimum_online_share',
    });
    expect(first.state.policyEvaluatedAt).toEqual(NOW);
    expect(auditCalls(h, RIDE_COMPLIANCE_AUDIT_ACTIONS.policyRecalculated)).toHaveLength(1);

    // Add 1 online ride: newest 10 = 4 online / 6 cash = 40%; still ONLINE_ONLY (needs >= 45% to recover).
    await h.financials.model.create(
      financialFixture('rd_10', 'online', new Date(NOW.getTime() + 10 * 60_000)),
    );
    const second = await h.compliance.recomputeAfterCompletion({
      companyId: 'comp_a',
      riderId: 'rider_1',
      now: new Date(NOW.getTime() + 10 * 60_000),
      env: {},
    });
    expect(second.evaluation).toMatchObject({
      paymentPolicy: 'online_only',
      onlineSharePct: 40,
      reason: 'below_recovery_threshold',
    });
    expect(second.effectivePaymentPolicy).toBe('online_only');

    // Add another online ride: newest 10 = 5 online / 5 cash = 50% >= 45% -> recovers FULL/standard.
    await h.financials.model.create(
      financialFixture('rd_11', 'online', new Date(NOW.getTime() + 11 * 60_000)),
    );
    const third = await h.compliance.recomputeAfterCompletion({
      companyId: 'comp_a',
      riderId: 'rider_1',
      now: new Date(NOW.getTime() + 11 * 60_000),
      env: {},
    });
    expect(third.evaluation).toMatchObject({
      paymentPolicy: 'standard',
      onlineSharePct: 50,
      reason: 'recovered',
    });
    expect(third.state).toMatchObject({
      paymentPolicy: 'standard',
      rollingPaymentPolicy: 'standard',
      onlineSharePct: 50,
      rollingWindowRides: 10,
    });
  });

  it('honours configured window/sample/threshold env and preserves overrides during recompute', async () => {
    const h = buildHarness();
    for (let i = 0; i < 5; i += 1) {
      await h.financials.model.create(
        financialFixture(`rd_w${i}`, i < 2 ? 'online' : 'cash', new Date(NOW.getTime() + i * 1000)),
      );
    }
    const env = {
      RIDE_ONLINE_POLICY_WINDOW_RIDES: '5',
      RIDE_ONLINE_POLICY_MIN_SAMPLE_RIDES: '5',
      RIDE_ONLINE_POLICY_MIN_ONLINE_SHARE_PCT: '50',
      RIDE_ONLINE_POLICY_RECOVERY_HYSTERESIS_PCT: '60',
    };
    const result = await h.compliance.recomputeAfterCompletion({
      companyId: 'comp_a',
      riderId: 'rider_1',
      now: NOW,
      env,
    });
    expect(result.config).toEqual({
      windowRides: 5,
      minSampleRides: 5,
      minOnlineSharePct: 50,
      recoveryHysteresisPct: 60,
    });
    // 2/5 = 40% < 50% configured threshold -> ONLINE_ONLY.
    expect(result).toMatchObject({
      rollingPaymentPolicy: 'online_only',
      effectivePaymentPolicy: 'online_only',
      evaluation: { onlineSharePct: 40, rollingWindowRides: 5 },
    });

    // Admin slab/abuse override keeps paymentPolicy ONLINE_ONLY even if rolling ratio recovers.
    const override = buildHarness();
    await override.riders.model.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'active' });
    await override.states.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentPolicy: 'online_only',
      rollingPaymentPolicy: 'standard',
      slabOverrideRateBps: 1500,
      onlineOnlyOverride: true,
      onlineSharePct: 100,
      rollingWindowRides: 10,
      duesPaise: 0,
      payablePaise: 0,
      version: 1,
    });
    for (let i = 0; i < 10; i += 1) {
      await override.financials.model.create(
        financialFixture(`rd_o${i}`, 'online', new Date(NOW.getTime() + i * 1000)),
      );
    }
    const withOverride = await override.compliance.recomputeAfterCompletion({
      companyId: 'comp_a',
      riderId: 'rider_1',
      now: NOW,
      env: {},
    });
    expect(withOverride.rollingPaymentPolicy).toBe('standard');
    expect(withOverride.effectivePaymentPolicy).toBe('online_only');
    expect(withOverride.state).toMatchObject({
      rollingPaymentPolicy: 'standard',
      paymentPolicy: 'online_only',
      onlineSharePct: 100,
      policyReason: 'override_online_only',
      slabOverrideRateBps: 1500,
      onlineOnlyOverride: true,
    });
  });

  it('serves admin compliance reads with defaults and rejects unknown riders', async () => {
    const h = buildHarness();
    await h.riders.model.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'active' });

    const dto = await h.compliance.getRiderCompliance(USER, 'rider_1', { now: NOW });
    expect(dto).toMatchObject({
      riderId: 'rider_1',
      paymentPolicy: 'standard',
      paymentPolicyLabel: 'FULL',
      rollingPaymentPolicy: 'standard',
      onlineSharePct: 0,
      rollingWindowRides: 0,
      payablePaise: 0,
      duesPaise: 0,
      onlineOnlyOverride: false,
      cooldownActive: false,
    });
    expect(dto.slabOverrideRateBps).toBeUndefined();
    expect(h.states.rows).toHaveLength(1);
    expect(h.states.rows[0]).toMatchObject({ paymentPolicy: 'standard', rollingPaymentPolicy: 'standard' });

    await expect(h.compliance.getRiderCompliance(USER, 'rider_missing', { now: NOW })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      h.compliance.getRiderCompliance({ ...USER, companyId: '' }, 'rider_1', { now: NOW }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.compliance.getRiderCompliance(USER, '', { now: NOW })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('applies audited slab/abuse override (15% + ONLINE_ONLY), ONLINE_ONLY override and clearOverrides', async () => {
    const h = buildHarness();
    await h.riders.model.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'active' });

    const abuse = await h.compliance.updateRiderCompliance(
      USER,
      'rider_1',
      { slabOverrideRateBps: 1500, reason: 'Personal QR abuse lock' },
      { now: NOW },
    );
    expect(abuse).toMatchObject({
      riderId: 'rider_1',
      paymentPolicy: 'online_only',
      paymentPolicyLabel: 'ONLINE_ONLY',
      rollingPaymentPolicy: 'standard',
      slabOverrideRateBps: 1500,
      onlineOnlyOverride: true,
      cooldownActive: false,
      reason: 'Personal QR abuse lock',
    });
    expect(abuse.updatedAt).toBeDefined();
    expect(h.states.rows[0]).toMatchObject({
      paymentPolicy: 'online_only',
      rollingPaymentPolicy: 'standard',
      slabOverrideRateBps: 1500,
      onlineOnlyOverride: true,
      overrideAppliedBy: 'admin_1',
      overrideAppliedAt: NOW,
      updatedBy: 'admin_1',
      reason: 'Personal QR abuse lock',
      version: 1,
    });
    const gate = evaluateRideCompliancePolicy({
      vehicleClass: 'CAB_MINI',
      paymentMode: 'cash',
      compliance: h.states.rows[0],
      now: NOW,
    });
    expect(gate.blockers.map((blocker) => blocker.code)).toEqual(['ONLINE_ONLY_CASH_BLOCKED']);
    expect(auditCalls(h, RIDE_COMPLIANCE_AUDIT_ACTIONS.updated)).toHaveLength(1);
    expect(auditCalls(h, RIDE_COMPLIANCE_AUDIT_ACTIONS.updated)[0][0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      entity: 'rides.compliance',
      entityId: 'rider_1',
      before: expect.objectContaining({ paymentPolicy: 'standard', slabOverrideRateBps: null }),
      after: expect.objectContaining({
        paymentPolicy: 'online_only',
        paymentPolicyLabel: 'ONLINE_ONLY',
        slabOverrideRateBps: 1500,
        onlineOnlyOverride: true,
        reason: 'Personal QR abuse lock',
      }),
    });

    const cleared = await h.compliance.updateRiderCompliance(
      USER,
      'rider_1',
      { clearOverrides: true, reason: 'Cleared after review' },
      { now: new Date(NOW.getTime() + 60_000) },
    );
    expect(cleared).toMatchObject({
      paymentPolicy: 'standard',
      paymentPolicyLabel: 'FULL',
      rollingPaymentPolicy: 'standard',
      onlineOnlyOverride: false,
    });
    expect(cleared.slabOverrideRateBps).toBeUndefined();
    expect(h.states.rows[0].overrideClearedAt).toEqual(new Date(NOW.getTime() + 60_000));
    expect(h.states.rows[0].slabOverrideRateBps).toBeUndefined();

    const manualOnlineOnly = await h.compliance.updateRiderCompliance(
      USER,
      'rider_1',
      { onlineOnlyOverride: true, reason: 'Ops requested online only' },
      { now: NOW },
    );
    expect(manualOnlineOnly).toMatchObject({
      paymentPolicy: 'online_only',
      paymentPolicyLabel: 'ONLINE_ONLY',
      onlineOnlyOverride: true,
    });
    expect(manualOnlineOnly.slabOverrideRateBps).toBeUndefined();

    const backToFull = await h.compliance.updateRiderCompliance(
      USER,
      'rider_1',
      { onlineOnlyOverride: false, reason: 'Ops restored full modes' },
      { now: NOW },
    );
    expect(backToFull).toMatchObject({
      paymentPolicy: 'standard',
      paymentPolicyLabel: 'FULL',
      onlineOnlyOverride: false,
    });
  });

  it('sets and clears compliance cooldown with audit and rejects invalid override combinations', async () => {
    const h = buildHarness();
    await h.riders.model.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'active' });
    const until = new Date(NOW.getTime() + 3600_000);

    const cooled = await h.compliance.updateRiderCompliance(
      USER,
      'rider_1',
      { cooldownUntil: until.toISOString(), reason: 'Abuse cool-down hold' },
      { now: NOW },
    );
    expect(cooled).toMatchObject({
      cooldownUntil: until.toISOString(),
      cooldownActive: true,
      cooldownReason: 'Abuse cool-down hold',
    });
    expect(h.states.rows[0]).toMatchObject({
      cooldownUntil: until,
      cooldownStartedAt: NOW,
      cooldownReason: 'Abuse cool-down hold',
    });
    expect(
      evaluateRideCompliancePolicy({
        vehicleClass: 'CAB_MINI',
        paymentMode: 'online',
        compliance: h.states.rows[0],
        now: NOW,
      }).blockers.map((blocker) => blocker.code),
    ).toEqual(['COOLDOWN_ACTIVE']);

    // Reading after expiry reports cooldownActive=false for the same stored state.
    const later = await h.compliance.getRiderCompliance(USER, 'rider_1', {
      now: new Date(until.getTime() + 1000),
    });
    expect(later).toMatchObject({ cooldownUntil: until.toISOString(), cooldownActive: false });

    const cleared = await h.compliance.updateRiderCompliance(
      USER,
      'rider_1',
      { clearCooldown: true, reason: 'Cooldown cleared by ops' },
      { now: NOW },
    );
    expect(cleared.cooldownActive).toBe(false);
    expect(cleared.cooldownUntil).toBeUndefined();
    expect(h.states.rows[0].cooldownUntil).toBeUndefined();
    expect(auditCalls(h, RIDE_COMPLIANCE_AUDIT_ACTIONS.updated)).toHaveLength(2);

    const invalidCases: Array<Record<string, any>> = [
      { slabOverrideRateBps: 1500 }, // missing reason
      { reason: 'No action here' },
      { slabOverrideRateBps: 1500, onlineOnlyOverride: false, reason: 'Conflicting flags' },
      { clearOverrides: true, slabOverrideRateBps: 1500, reason: 'Conflict clear override' },
      { clearOverrides: true, onlineOnlyOverride: true, reason: 'Conflict clear online' },
      { clearCooldown: true, cooldownUntil: until.toISOString(), reason: 'Conflict clear cooldown' },
      { slabOverrideRateBps: 10001, reason: 'Invalid override rate' },
      { cooldownUntil: 'not-a-date', reason: 'Invalid cooldown date' },
    ];
    for (const dto of invalidCases) {
      await expect(
        h.compliance.updateRiderCompliance(USER, 'rider_1', dto, { now: NOW }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    // No invalid mutation was persisted/audited beyond the two valid updates.
    expect(auditCalls(h, RIDE_COMPLIANCE_AUDIT_ACTIONS.updated)).toHaveLength(2);
  });

  it('applies and clears audited per-rider dues cap override (soft/hard paise) with validation', async () => {
    const h = buildHarness();
    await h.riders.model.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'active' });
    const updated = await h.compliance.updateRiderCompliance(
      USER,
      'rider_1',
      { duesCaps: { softPaise: 2000, hardPaise: 4000 }, reason: 'Temporary dues cap review' },
      { now: NOW },
    );
    expect(updated.duesCaps).toEqual({ softPaise: 2000, hardPaise: 4000 });
    expect(h.states.rows[0].duesCaps).toEqual({ softPaise: 2000, hardPaise: 4000 });
    const read = await h.compliance.getRiderCompliance(USER, 'rider_1', { now: NOW });
    expect(read.duesCaps).toEqual({ softPaise: 2000, hardPaise: 4000 });
    const updatedAudit = auditCalls(h, RIDE_COMPLIANCE_AUDIT_ACTIONS.updated);
    expect(updatedAudit).toHaveLength(1);
    expect(updatedAudit[0][0]).toMatchObject({
      before: { duesCaps: null },
      after: { duesCaps: { softPaise: 2000, hardPaise: 4000 }, clearedDuesCaps: false },
    });

    // The override feeds the shared compliance gate (soft warning, then hard cap block).
    expect(
      evaluateRideCompliancePolicy({
        vehicleClass: 'BIKE',
        paymentMode: 'cash',
        compliance: { ...read, caps: read.duesCaps, duesPaise: 3000 },
        now: NOW,
      }).warnings,
    ).toEqual([expect.stringContaining('soft cap 2000 paise')]);
    expect(
      evaluateRideCompliancePolicy({
        vehicleClass: 'BIKE',
        paymentMode: 'cash',
        compliance: { ...read, caps: read.duesCaps, duesPaise: 4500 },
        now: NOW,
      }).blockers.map((blocker) => blocker.code),
    ).toContain('DUES_HARD_CAP_EXCEEDED');

    const partial = await h.compliance.updateRiderCompliance(
      USER,
      'rider_1',
      { duesCaps: { hardPaise: 5000 }, reason: 'Raise hard cap only' },
      { now: NOW },
    );
    expect(partial.duesCaps).toEqual({ hardPaise: 5000 });

    const cleared = await h.compliance.updateRiderCompliance(
      USER,
      'rider_1',
      { clearDuesCaps: true, reason: 'Restore class default caps' },
      { now: NOW },
    );
    expect(cleared.duesCaps).toBeUndefined();
    expect(h.states.rows[0].duesCaps).toBeUndefined();

    const invalidCases: Array<Record<string, any>> = [
      { reason: 'No action given' },
      { clearDuesCaps: true, duesCaps: { softPaise: 1000 }, reason: 'Conflict clear caps' },
      { duesCaps: {}, reason: 'Empty caps object' },
      { duesCaps: { softPaise: 1000, hardPaise: 500 }, reason: 'Soft above hard' },
      { duesCaps: { softPaise: -1 }, reason: 'Negative soft cap' },
      { duesCaps: { hardPaise: 10.5 }, reason: 'Float hard cap' },
      { duesCaps: { softPaise: 1000, extra: 5 }, reason: 'Unknown cap field' },
      { duesCaps: 'not-an-object', reason: 'Caps must be object' },
    ];
    for (const dto of invalidCases) {
      await expect(
        h.compliance.updateRiderCompliance(USER, 'rider_1', dto, { now: NOW }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(auditCalls(h, RIDE_COMPLIANCE_AUDIT_ACTIONS.updated)).toHaveLength(3);
  });

  it('locks completion commission to the compliance slab override and updates compliance state after completions', async () => {
    const h = buildHarness();
    await h.riders.model.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'active' });
    await h.states.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentPolicy: 'online_only',
      rollingPaymentPolicy: 'standard',
      slabOverrideRateBps: 1500,
      onlineOnlyOverride: true,
      duesPaise: 0,
      payablePaise: 0,
      version: 1,
    });
    await h.counters.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      istDayKey: '2026-12-20',
      completedRides: 10,
      onlineRides: 10,
      cashRides: 0,
    });
    const ride = {
      rideId: 'rd_override',
      companyId: 'comp_a',
      customerId: 'cust_1',
      zoneId: 'zone_a',
      vehicleClass: 'CAB_MINI',
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountPaidPaise: 7400,
      assignment: { riderId: 'rider_1', vehicleId: 'veh_1' },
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
    const recorded = await h.financialService.recordRideCompletion({
      ride,
      completedAt: NOW,
      env: {},
    });
    expect(recorded.replayed).toBe(false);
    // Ride #11 would normally be 12% (1200 bps); the abuse override locks 15% (1500 bps).
    expect(recorded.financial).toMatchObject({
      rideNumberToday: 11,
      slabNumber: 2,
      rateBps: 1500,
      ratePercent: 15,
      slabOverrideApplied: true,
      slabOverrideRateBps: 1500,
      commissionBasePaise: 7100,
      commissionPaise: 1065,
      riderFareNetPaise: 6035,
    });
    expect(recorded.financial.commissionSlab).toMatchObject({ rateBps: 1500 });
    expect(h.counters.rows[0]).toMatchObject({
      completedRides: 11,
      onlineRides: 11,
      cashRides: 0,
    });
    // Compliance recompute ran; override keeps effective policy ONLINE_ONLY.
    const state = h.states.rows[0];
    expect(state).toMatchObject({
      rollingPaymentPolicy: 'standard',
      paymentPolicy: 'online_only',
      slabOverrideRateBps: 1500,
      onlineOnlyOverride: true,
      recentPaymentModes: ['online'],
      rollingWindowRides: 1,
    });
    expect(auditCalls(h, RIDE_COMPLIANCE_AUDIT_ACTIONS.policyRecalculated)).toHaveLength(1);
    expect(auditCalls(h, 'rides.financial.created')).toHaveLength(1);
    expect(auditCalls(h, 'rides.financial.created')[0][0].after).toMatchObject({
      rateBps: 1500,
      slabOverrideApplied: true,
      slabOverrideRateBps: 1500,
    });

    // End-to-end mode mix through real completions: 7 cash + 3 online => online_only 30%.
    const flow = buildHarness();
    await flow.riders.model.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'active' });
    for (let i = 0; i < 10; i += 1) {
      const mode = i < 7 ? 'cash' : i === 8 ? 'company_qr' : 'online';
      await flow.financialService.recordRideCompletion({
        ride: {
          ...ride,
          rideId: `rd_flow_${i}`,
          paymentMode: mode,
          paymentStatus: 'paid',
          amountPaidPaise: mode === 'cash' ? 0 : 7400,
        },
        completedAt: new Date(NOW.getTime() + i * 60_000),
        env: {},
      });
    }
    let stateRow = flow.states.rows[0];
    expect(stateRow).toMatchObject({
      paymentPolicy: 'online_only',
      rollingPaymentPolicy: 'online_only',
      onlineSharePct: 30,
      rollingWindowRides: 10,
    });
    expect(
      evaluateRideCompliancePolicy({
        vehicleClass: 'CAB_MINI',
        paymentMode: 'cash',
        compliance: stateRow,
        now: NOW,
      }).allowed,
    ).toBe(false);

    // Two more online rides recover at 50% (>=45% hysteresis).
    await flow.financialService.recordRideCompletion({
      ride: { ...ride, rideId: 'rd_flow_10', paymentMode: 'online' },
      completedAt: new Date(NOW.getTime() + 10 * 60_000),
      env: {},
    });
    await flow.financialService.recordRideCompletion({
      ride: { ...ride, rideId: 'rd_flow_11', paymentMode: 'online' },
      completedAt: new Date(NOW.getTime() + 11 * 60_000),
      env: {},
    });
    stateRow = flow.states.rows[0];
    expect(stateRow).toMatchObject({
      paymentPolicy: 'standard',
      rollingPaymentPolicy: 'standard',
      onlineSharePct: 50,
      rollingWindowRides: 10,
    });
    expect(flow.financials.rows).toHaveLength(12);
  });
});
