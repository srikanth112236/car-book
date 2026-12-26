import { BadRequestException } from '@nestjs/common';
import { isDispatchEligible } from '../../mobility/dispatch/eligibility';
import {
  RIDE_CLASS_MIN_SEATS,
  RIDE_DEFAULT_WAVE_LIMITS,
  evaluateRideRiderEligibility,
  rideEligibilityGate,
  type RideEligibilityCandidate,
  type RideEligibilityContext,
} from './ride-eligibility';

const NOW = new Date('2026-12-20T06:00:00.000Z');

function context(overrides: Partial<RideEligibilityContext> = {}): RideEligibilityContext {
  return {
    rideId: 'ride_1',
    companyId: 'comp_a',
    zoneId: 'zone_a',
    vehicleClass: 'CAB_MINI',
    paymentMode: 'online',
    zoneActive: true,
    zoneEnabledVehicleClasses: ['BIKE', 'AUTO', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV'],
    zonePermitFlags: { bikeTaxi: true, auto: true, cab: true },
    requiresAc: true,
    wave: 1,
    startAt: NOW.toISOString(),
    ...overrides,
  };
}

function candidate(overrides: Partial<RideEligibilityCandidate> = {}): RideEligibilityCandidate {
  return {
    rider: {
      riderId: 'rider_a',
      companyId: 'comp_a',
      status: 'active',
      kycStatus: 'approved',
      documentsVerified: true,
    },
    availability: {
      status: 'ONLINE',
      acceptingJobs: true,
      lastHeartbeatAt: new Date(NOW.getTime() - 10_000).toISOString(),
    },
    location: {
      lat: 17.44,
      lng: 78.44,
      accuracyM: 30,
      capturedAt: new Date(NOW.getTime() - 5_000).toISOString(),
      mocked: false,
      spoofed: false,
    },
    vehicle: {
      vehicleId: 'veh_1',
      companyId: 'comp_a',
      active: true,
      vehicleClass: 'CAB_MINI',
      seats: 4,
      isAC: true,
      documentsVerified: true,
    },
    earningsModel: 'commission',
    commissionModeActive: true,
    compliance: { paymentPolicy: 'standard', duesPaise: 0 },
    activeRideCount: 0,
    distanceToPickupKm: 1.2,
    etaToPickupMin: 4,
    ...overrides,
  };
}

function codes(result: ReturnType<typeof evaluateRideRiderEligibility>): string[] {
  return result.reasonCodes;
}

describe('ride eligibility rules (Phase 2.1)', () => {
  it('accepts a valid commission-mode cab candidate and returns the locked policy snapshot', () => {
    const result = evaluateRideRiderEligibility(candidate(), context(), { now: NOW });
    expect(result.eligible).toBe(true);
    expect(result.riderId).toBe('rider_a');
    expect(result.reasonCodes).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.policy).toEqual({
      heartbeatMaxAgeSec: 45,
      locationMaxAccuracyM: 150,
      requireDocuments: true,
      requiredRiderDocuments: ['driving_licence'],
      requiredVehicleDocuments: ['rc', 'insurance', 'puc'],
      requireZonePermit: true,
      wave: 1,
      waveMaxDistanceKm: 2,
      waveMaxEtaMin: 8,
    });
    expect(Object.values(result.checks).every((check) => check.passed)).toBe(true);
    expect(isDispatchEligible(result)).toBe(true);
    expect(rideEligibilityGate.evaluate(candidate(), context(), { now: NOW }).eligible).toBe(true);
    expect(RIDE_CLASS_MIN_SEATS).toEqual({
      SCOOTY: 1,
      BIKE_LITE: 1,
      BIKE: 1,
      E_AUTO: 3,
      AUTO: 3,
      CAB_ECONOMY: 4,
      CAB_MINI: 4,
      CAB_PRIME: 4,
      CAB_SUV: 6,
    });
    expect(RIDE_DEFAULT_WAVE_LIMITS[2]).toEqual({ maxDistanceKm: 5, maxEtaMin: 20 });
  });

  it('defaults to commission earnings mode and validates plan-mode subscriptions', () => {
    const defaultMode = candidate();
    delete (defaultMode as any).earningsModel;
    expect(evaluateRideRiderEligibility(defaultMode, context(), { now: NOW }).eligible).toBe(true);

    const plan = (subOverrides: Record<string, any> = {}) =>
      candidate({
        earningsModel: 'plan',
        commissionModeActive: false,
        subscription: {
          companyId: 'comp_a',
          status: 'active',
          startsAt: new Date(NOW.getTime() - 86_400_000).toISOString(),
          endsAt: new Date(NOW.getTime() + 86_400_000).toISOString(),
          zoneIds: ['zone_a'],
          vehicleClasses: ['CAB_MINI'],
          ...subOverrides,
        },
      });
    expect(evaluateRideRiderEligibility(plan(), context(), { now: NOW }).eligible).toBe(true);
    expect(codes(evaluateRideRiderEligibility(plan({ status: 'expired' }), context(), { now: NOW }))).toContain('PLAN_INACTIVE');
    expect(
      codes(
        evaluateRideRiderEligibility(
          plan({ startsAt: new Date(NOW.getTime() + 60_000).toISOString() }),
          context(),
          { now: NOW },
        ),
      ),
    ).toContain('PLAN_NOT_STARTED');
    expect(
      codes(
        evaluateRideRiderEligibility(
          plan({ endsAt: new Date(NOW.getTime() - 60_000).toISOString() }),
          context(),
          { now: NOW },
        ),
      ),
    ).toContain('PLAN_EXPIRED');
    expect(
      codes(
        evaluateRideRiderEligibility(plan({ zoneIds: ['zone_other'] }), context(), { now: NOW }),
      ),
    ).toContain('PLAN_ZONE_NOT_COVERED');
    expect(
      codes(
        evaluateRideRiderEligibility(plan({ vehicleClasses: ['AUTO'] }), context(), { now: NOW }),
      ),
    ).toContain('PLAN_CLASS_NOT_COVERED');
    const grace = evaluateRideRiderEligibility(
      plan({
        status: 'grace',
        endsAt: new Date(NOW.getTime() - 60_000).toISOString(),
        graceEndsAt: new Date(NOW.getTime() + 60_000).toISOString(),
      }),
      context(),
      { now: NOW },
    );
    expect(grace.eligible).toBe(true);

    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ earningsModel: 'commission', commissionModeActive: false }),
          context(),
          { now: NOW },
        ),
      ),
    ).toContain('COMMISSION_MODE_INACTIVE');
    expect(
      codes(evaluateRideRiderEligibility(candidate({ earningsModel: 'unknown' }), context(), { now: NOW })),
    ).toContain('PLAN_INACTIVE');
  });

  it('enforces rider profile, documents and restrictions', () => {
    expect(
      evaluateRideRiderEligibility(candidate({ rider: null }), context(), { now: NOW }),
    ).toMatchObject({ eligible: false, riderId: null, reasonCodes: ['RIDER_NOT_FOUND'] });

    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({
            rider: {
              riderId: 'r2',
              companyId: 'comp_b',
              status: 'suspended',
              kycStatus: 'pending',
              supportBlocked: true,
              cooldownUntil: new Date(NOW.getTime() + 60_000).toISOString(),
              penaltyHoldUntil: new Date(NOW.getTime() + 60_000).toISOString(),
            },
          }),
          context(),
          { now: NOW },
        ),
      ),
    ).toEqual([
      'RIDER_COMPANY_MISMATCH',
      'RIDER_SUSPENDED',
      'KYC_NOT_APPROVED',
      'SUPPORT_BLOCKED',
      'COOLDOWN_ACTIVE',
      'PENALTY_HOLD_ACTIVE',
      'DOCUMENTS_NOT_VERIFIED',
    ]);

    const snapshotDocsOff = candidate({
      rider: { riderId: 'r1', companyId: 'comp_a', status: 'active', kycStatus: 'approved', documentsVerified: false },
      vehicle: { ...candidate().vehicle, documentsVerified: false },
    });
    const snapshotResult = evaluateRideRiderEligibility(snapshotDocsOff, context(), { now: NOW });
    expect(snapshotResult.reasonCodes.filter((code) => code === 'DOCUMENTS_NOT_VERIFIED')).toHaveLength(2);

    const docs = (docsOverride: any[]) =>
      candidate({ documents: docsOverride, rider: { ...candidate().rider, documentsVerified: false }, vehicle: { ...candidate().vehicle, documentsVerified: false } });
    const validDocs = [
      { type: 'driving_licence', status: 'verified', expiresAt: new Date(NOW.getTime() + 86_400_000).toISOString() },
      { type: 'rc', status: 'approved', vehicleId: 'veh_1' },
      { type: 'insurance', status: 'verified', vehicleId: 'veh_1' },
      { type: 'puc', status: 'verified', vehicleId: 'veh_1' },
    ];
    expect(evaluateRideRiderEligibility(docs(validDocs), context(), { now: NOW }).eligible).toBe(true);
    expect(codes(evaluateRideRiderEligibility(docs(validDocs.filter((d) => d.type !== 'puc')), context(), { now: NOW }))).toContain(
      'DOCUMENT_MISSING',
    );
    expect(
      codes(
        evaluateRideRiderEligibility(
          docs(validDocs.map((d) => (d.type === 'insurance' ? { ...d, expiresAt: new Date(NOW.getTime() - 1000).toISOString() } : d))),
          context(),
          { now: NOW },
        ),
      ),
    ).toContain('DOCUMENT_EXPIRED');
    expect(
      codes(
        evaluateRideRiderEligibility(
          docs(validDocs.map((d) => (d.type === 'rc' ? { ...d, status: 'pending' } : d))),
          context(),
          { now: NOW },
        ),
      ),
    ).toContain('DOCUMENT_NOT_APPROVED');
  });

  it('enforces vehicle class, seats, optional AC and zone permit flags', () => {
    expect(codes(evaluateRideRiderEligibility(candidate({ vehicle: null }), context(), { now: NOW }))).toContain('VEHICLE_MISSING');
    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ vehicle: { ...candidate().vehicle, active: false, companyId: 'comp_b', vehicleClass: 'AUTO' } }),
          context(),
          { now: NOW },
        ),
      ),
    ).toEqual(expect.arrayContaining(['VEHICLE_COMPANY_MISMATCH', 'VEHICLE_INACTIVE', 'VEHICLE_CLASS_MISMATCH']));

    const suvBase = candidate({
      vehicle: { ...candidate().vehicle, vehicleClass: 'CAB_SUV', seats: 4, isAC: true },
    });
    const suvCtx = context({ vehicleClass: 'CAB_SUV' });
    expect(codes(evaluateRideRiderEligibility(suvBase, suvCtx, { now: NOW }))).toContain('VEHICLE_SEATS_INSUFFICIENT');
    expect(
      evaluateRideRiderEligibility(
        candidate({ vehicle: { ...candidate().vehicle, vehicleClass: 'CAB_SUV', seats: 6 } }),
        suvCtx,
        { now: NOW },
      ).eligible,
    ).toBe(true);
    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ vehicle: { ...candidate().vehicle, seats: undefined } }),
          context(),
          { now: NOW },
        ),
      ),
    ).toContain('VEHICLE_SEATS_MISSING');

    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ vehicle: { ...candidate().vehicle, isAC: false } }),
          context({ requiresAc: true }),
          { now: NOW },
        ),
      ),
    ).toContain('VEHICLE_AC_REQUIRED');
    expect(
      evaluateRideRiderEligibility(
        candidate({ vehicle: { ...candidate().vehicle, isAC: false } }),
        context({ requiresAc: false }),
        { now: NOW },
      ).eligible,
    ).toBe(true);

    expect(
      codes(evaluateRideRiderEligibility(candidate(), context({ zonePermitFlags: {} }), { now: NOW })),
    ).toContain('PERMIT_NOT_ALLOWED');
    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ vehicle: { ...candidate().vehicle, vehicleClass: 'BIKE', seats: 1, isAC: false } }),
          context({ vehicleClass: 'BIKE', requiresAc: false, zonePermitFlags: { bikeTaxi: false } }),
          { now: NOW },
        ),
      ),
    ).toContain('PERMIT_NOT_ALLOWED');
    expect(
      evaluateRideRiderEligibility(
        candidate(),
        context({ zonePermitFlags: {} }),
        { now: NOW, requireZonePermit: false },
      ).eligible,
    ).toBe(true);
  });

  it('enforces availability, heartbeat, location quality/age/spoof checks', () => {
    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ availability: { status: 'OFFLINE', acceptingJobs: false, lastHeartbeatAt: new Date(NOW.getTime() - 120_000).toISOString() } }),
          context(),
          { now: NOW },
        ),
      ),
    ).toEqual(expect.arrayContaining(['RIDER_OFFLINE', 'NOT_ACCEPTING_JOBS', 'HEARTBEAT_STALE']));
    expect(codes(evaluateRideRiderEligibility(candidate({ availability: null }), context(), { now: NOW }))).toContain('RIDER_OFFLINE');

    expect(codes(evaluateRideRiderEligibility(candidate({ location: null }), context(), { now: NOW }))).toContain('LOCATION_MISSING');
    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ location: { lat: 17.44, lng: 78.44, accuracyM: 400, capturedAt: new Date(NOW.getTime() - 90_000).toISOString(), spoofed: true } }),
          context(),
          { now: NOW },
        ),
      ),
    ).toEqual(expect.arrayContaining(['LOCATION_INACCURATE', 'LOCATION_STALE', 'LOCATION_SPOOFED']));
    expect(
      evaluateRideRiderEligibility(
        candidate({ location: { lat: 17.44, lng: 78.44, accuracyM: 30, capturedAt: new Date(NOW.getTime() - 90_000).toISOString() } }),
        context(),
        { now: NOW, heartbeatMaxAgeSec: 120 },
      ).eligible,
    ).toBe(true);
  });

  it('enforces workload, zone, compliance dues/online-policy and wave limits', () => {
    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ activeRideCount: 1 }),
          context({ zoneActive: false, zoneEnabledVehicleClasses: ['BIKE'] }),
          { now: NOW },
        ),
      ),
    ).toEqual(expect.arrayContaining(['RIDER_ALREADY_ON_ACTIVE_RIDE', 'ZONE_INACTIVE', 'RIDE_VEHICLE_CLASS_NOT_ENABLED']));

    const onlineOnlyCash = evaluateRideRiderEligibility(
      candidate({ compliance: { paymentPolicy: 'online_only', duesPaise: 0 } }),
      context({ paymentMode: 'cash' }),
      { now: NOW },
    );
    expect(onlineOnlyCash.reasonCodes).toContain('ONLINE_ONLY_CASH_BLOCKED');
    expect(
      evaluateRideRiderEligibility(
        candidate({ compliance: { paymentPolicy: 'online_only', duesPaise: 0 } }),
        context({ paymentMode: 'online' }),
        { now: NOW },
      ).eligible,
    ).toBe(true);

    // CAB_MINI caps: soft 25000, hard 35000.
    const soft = evaluateRideRiderEligibility(
      candidate({ compliance: { paymentPolicy: 'standard', duesPaise: 25000 } }),
      context(),
      { now: NOW },
    );
    expect(soft.eligible).toBe(true);
    expect(soft.warnings).toHaveLength(1);
    expect(soft.warnings[0]).toContain('25000');
    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ compliance: { paymentPolicy: 'standard', duesPaise: 35000 } }),
          context(),
          { now: NOW },
        ),
      ),
    ).toContain('DUES_HARD_CAP_EXCEEDED');
    // BIKE lower caps (soft 10000/hard 15000) apply automatically by class.
    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({
            vehicle: { ...candidate().vehicle, vehicleClass: 'BIKE', seats: 1, isAC: false },
            compliance: { paymentPolicy: 'standard', duesPaise: 15000 },
          }),
          context({ vehicleClass: 'BIKE', requiresAc: false }),
          { now: NOW },
        ),
      ),
    ).toContain('DUES_HARD_CAP_EXCEEDED');
    expect(
      codes(
        evaluateRideRiderEligibility(
          candidate({ compliance: { paymentPolicy: 'standard', duesPaise: 0, blocked: true, blockReason: 'fraud' } }),
          context(),
          { now: NOW },
        ),
      ),
    ).toContain('COMPLIANCE_BLOCKED');

    expect(
      codes(evaluateRideRiderEligibility(candidate({ distanceToPickupKm: 2.01 }), context({ wave: 1 }), { now: NOW })),
    ).toContain('WAVE_DISTANCE_EXCEEDED');
    expect(
      codes(evaluateRideRiderEligibility(candidate({ etaToPickupMin: 8.01 }), context({ wave: 1 }), { now: NOW })),
    ).toContain('WAVE_ETA_EXCEEDED');
    expect(
      evaluateRideRiderEligibility(candidate({ distanceToPickupKm: 6, etaToPickupMin: 21 }), context({ wave: 2 }), { now: NOW })
        .reasonCodes,
    ).toEqual(expect.arrayContaining(['WAVE_DISTANCE_EXCEEDED', 'WAVE_ETA_EXCEEDED']));
    expect(
      evaluateRideRiderEligibility(
        candidate({ distanceToPickupKm: 6, etaToPickupMin: 21 }),
        context({ wave: 2 }),
        { now: NOW, waveLimits: { 2: { maxDistanceKm: 8, maxEtaMin: 30 } } },
      ).eligible,
    ).toBe(true);
  });

  it('rejects invalid contexts and reports deterministic category checks', () => {
    expect(() => evaluateRideRiderEligibility(candidate(), context({ companyId: '' }))).toThrow(BadRequestException);
    expect(() => evaluateRideRiderEligibility(candidate(), context({ zoneId: '' }))).toThrow(BadRequestException);
    expect(() => evaluateRideRiderEligibility(candidate(), context({ vehicleClass: 'TRUCK' }))).toThrow(BadRequestException);

    const bad = evaluateRideRiderEligibility(
      candidate({
        availability: { status: 'OFFLINE', acceptingJobs: false, lastHeartbeatAt: new Date(NOW.getTime() - 120_000).toISOString() },
        compliance: { paymentPolicy: 'online_only', duesPaise: 35000 },
      }),
      context({ paymentMode: 'cash', wave: 1 }),
      { now: NOW },
    );
    expect(bad.eligible).toBe(false);
    expect(bad.checks.availability).toMatchObject({ passed: false, codes: ['RIDER_OFFLINE', 'NOT_ACCEPTING_JOBS', 'HEARTBEAT_STALE'] });
    expect(bad.checks.compliance).toMatchObject({ passed: false, codes: ['DUES_HARD_CAP_EXCEEDED', 'ONLINE_ONLY_CASH_BLOCKED'] });
    expect(bad.checks.profile).toEqual({ passed: true, codes: [] });
  });
});
