import { BadRequestException } from '@nestjs/common';
import {
  RIDE_PILOT_DEFAULTS,
  RIDE_PILOT_RAMP_STAGES,
  RIDE_PILOT_UAT_REQUIRED_ROLES,
  buildRidePilotAnchorZoneConfig,
  buildRidePilotSupplySeedRecords,
  computeRidePilotUatEvidenceHash,
  evaluateRidePilotLaunchGate,
  evaluateRidePilotSupportWindow,
  evaluateRidePilotUatSignoff,
  evaluateRidePilotZoneConfig,
  evaluateZoneSupplyReadiness,
  nearestRidePincode,
  planRidePilotRamp,
  type RidePilotSupplyRowInput,
} from './rides-pilot-launch.rules';

const NOW = new Date('2026-12-21T10:00:00.000Z'); // 15:30 IST, inside 06:00-23:00
const NIGHT = new Date('2026-12-21T20:00:00.000Z'); // 01:30 IST, outside support window
const LOCATIONS = {
  '500032': { lat: 17.4399, lng: 78.4983 },
  '500081': { lat: 17.4483, lng: 78.3915 },
  '500001': { lat: 17.385, lng: 78.4867 },
};

function anchorZone(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    ...buildRidePilotAnchorZoneConfig({
      companyId: 'comp_a',
      pincodes: ['500032', '500081'],
      city: 'Hyderabad',
      ...overrides,
    }),
    active: overrides.active === true,
  };
}

function rowsFromSeed(
  seed: ReturnType<typeof buildRidePilotSupplySeedRecords>,
  pincodes: readonly string[] = RIDE_PILOT_DEFAULTS.anchorPincodes,
): RidePilotSupplyRowInput[] {
  const locations = Object.fromEntries(pincodes.map((pin) => [pin, LOCATIONS[pin]]));
  const docsByRider = new Map<string, any[]>();
  for (const doc of seed.documents) {
    const list = docsByRider.get(doc.riderId) ?? [];
    list.push(doc);
    docsByRider.set(doc.riderId, list);
  }
  const vehicleByRider = new Map(seed.vehicles.map((vehicle) => [vehicle.riderId, vehicle]));
  const availabilityByRider = new Map(seed.availabilities.map((row) => [row.riderId, row]));
  return seed.riders.map((rider) => {
    const availability = availabilityByRider.get(rider.riderId)!;
    const nearest = nearestRidePincode(availability.lat, availability.lng, locations);
    return {
      riderId: rider.riderId,
      pincode: nearest?.pincode,
      zoneIds: rider.zoneIds,
      riderStatus: rider.status,
      kycStatus: rider.kycStatus,
      documentsVerified: rider.documentsVerified,
      documentsExpireAt: rider.documentsExpireAt,
      suspended: rider.suspended,
      supportBlocked: rider.supportBlocked,
      availabilityStatus: availability.status,
      acceptingJobs: availability.acceptingJobs,
      lastHeartbeatAt: availability.lastHeartbeatAt,
      stale: availability.stale,
      mockLocationFlagged: availability.mockLocationFlagged,
      lat: availability.lat,
      lng: availability.lng,
      vehicle: vehicleByRider.get(rider.riderId),
      documents: docsByRider.get(rider.riderId),
      synthetic: rider.syntheticSeed === true,
      seedSource: rider.seedSource,
    };
  });
}

function passUatFixture() {
  const evidence: Record<string, any> = {
    gate: 'RIDES-PILOT-UAT',
    pilotId: 'comp_a:zone_hyd_anchor_wave1:wave_1',
    companyId: 'comp_a',
    zoneId: 'zone_hyd_anchor_wave1',
    generatedAt: NOW.toISOString(),
    technicalOk: true,
    passed: 5,
    failed: 0,
    syntheticSupplyIncluded: true,
    liveSupplyReady: false,
    checks: [{ id: 'zone_active', ok: true }],
  };
  evidence.technicalEvidenceHash = computeRidePilotUatEvidenceHash(evidence);
  const signoffs = RIDE_PILOT_UAT_REQUIRED_ROLES.map((role) => ({
    role,
    decision: 'approved',
    signerName: `Pilot Owner ${role}`,
    signerTitle: role,
    signedAt: '2026-12-21T11:00:00.000Z',
    technicalEvidenceHash: evidence.technicalEvidenceHash,
    conditions: [],
  }));
  return { evidence, signoffs };
}

describe('rides pilot launch rules (Phase 8.8)', () => {
  it('builds a limited Wave 1 anchor zone config with explicit thresholds/support window', () => {
    const zone = buildRidePilotAnchorZoneConfig({ companyId: 'comp_a' });
    expect(zone).toMatchObject({
      companyId: 'comp_a',
      zoneId: RIDE_PILOT_DEFAULTS.anchorZoneId,
      city: RIDE_PILOT_DEFAULTS.anchorCity,
      tier: 'tier_1',
      pincodes: ['500032', '500081'],
      enabledVehicleClasses: ['BIKE'],
      paymentMethods: ['online'],
      permitFlags: { bikeTaxi: true },
      minimumSupply: { minOnlineRiders: 6, minVerifiedVehicles: 6, minRidersPerPincode: 2, minVerifiedVehiclesPerPincode: 2 },
      supportCoverageWindow: { allDay: false, start: '06:00', end: '23:00', timezone: 'Asia/Kolkata' },
      active: false,
      maxRoadKm: 60,
    });
    expect(zone.launchConfig).toBeUndefined();
    expect(() => buildRidePilotAnchorZoneConfig({ companyId: '' })).toThrow(BadRequestException);
    expect(() => buildRidePilotAnchorZoneConfig({ companyId: 'comp_a', pincodes: ['012345'] })).toThrow(BadRequestException);
    expect(() => buildRidePilotAnchorZoneConfig({ companyId: 'comp_a', vehicleClasses: ['TRUCK'] })).toThrow(BadRequestException);
  });

  it('evaluates support coverage windows in Asia/Kolkata including overnight and invalid inputs', () => {
    const schedule = { allDay: false, start: '06:00', end: '23:00', timezone: 'Asia/Kolkata' };
    expect(evaluateRidePilotSupportWindow(schedule, NOW)).toMatchObject({
      configured: true,
      valid: true,
      openNow: true,
      blockers: [],
    });
    expect(evaluateRidePilotSupportWindow(schedule, NIGHT)).toMatchObject({
      configured: true,
      valid: true,
      openNow: false,
    });
    expect(
      evaluateRidePilotSupportWindow(
        { allDay: false, start: '22:00', end: '06:00', timezone: 'Asia/Kolkata' },
        NIGHT,
      ),
    ).toMatchObject({ valid: true, openNow: true });
    expect(evaluateRidePilotSupportWindow(undefined, NOW)).toMatchObject({
      configured: false,
      valid: false,
      blockers: ['SUPPORT_WINDOW_REQUIRED'],
    });
    expect(evaluateRidePilotSupportWindow({}, NOW).blockers).toEqual(['SUPPORT_WINDOW_REQUIRED']);
    expect(
      evaluateRidePilotSupportWindow({ allDay: true, timezone: 'Invalid/Zone' }, NOW),
    ).toMatchObject({ valid: false, blockers: ['SUPPORT_WINDOW_INVALID'] });
    expect(
      evaluateRidePilotSupportWindow({ allDay: false, start: '09:00', end: '09:00', timezone: 'Asia/Kolkata' }, NOW)
        .blockers,
    ).toEqual(['SUPPORT_WINDOW_INVALID']);
  });

  it('evaluates limited zone config, thresholds, permits, caps and payment gates', () => {
    const zone = anchorZone();
    expect(evaluateRidePilotZoneConfig(zone, { env: { NODE_ENV: 'development' }, now: NOW })).toMatchObject({
      ok: true,
      enabledVehicleClasses: ['BIKE'],
      paymentMethods: ['online'],
      blockers: [],
    });
    expect(evaluateRidePilotZoneConfig(zone, { env: { NODE_ENV: 'production' }, now: NOW })).toMatchObject({
      ok: false,
    });

    const tooMany = {
      ...zone,
      enabledVehicleClasses: ['BIKE', 'AUTO', 'CAB_MINI'],
      paymentMethods: ['online', 'company_qr', 'cash'],
      permitFlags: { bikeTaxi: true, auto: true, cab: true },
    };
    expect(evaluateRidePilotZoneConfig(tooMany, { env: {}, now: NOW }).blockers).toEqual(
      expect.arrayContaining([
        'PILOT_TOO_MANY_VEHICLE_CLASSES:3>2',
        'PILOT_TOO_MANY_PAYMENT_MODES:3>2',
      ]),
    );

    const badFields = {
      ...zone,
      enabledVehicleClasses: ['TRUCK'],
      paymentMethods: ['card'],
      pincodes: [],
      permitFlags: {},
      minimumSupply: { minOnlineRiders: 0 },
      supportCoverageWindow: {},
    };
    const bad = evaluateRidePilotZoneConfig(badFields, { env: {}, now: NOW });
    expect(bad.ok).toBe(false);
    expect(bad.blockers).toEqual(
      expect.arrayContaining([
        'PILOT_VEHICLE_CLASS_INVALID:TRUCK',
        'PILOT_VEHICLE_CLASSES_MISSING',
        'PILOT_PAYMENT_MODE_INVALID:card',
        'PILOT_PAYMENT_MODES_MISSING',
        'PILOT_PINCODES_MISSING',
        'PILOT_SUPPLY_THRESHOLD_NOT_CONFIGURED:minOnlineRiders',
        'SUPPORT_WINDOW_REQUIRED',
      ]),
    );

    const legacy = anchorZone();
    delete legacy.minimumSupply.minVerifiedVehiclesPerPincode;
    const legacyEval = evaluateRidePilotZoneConfig(legacy, { env: {}, now: NOW });
    expect(legacyEval.ok).toBe(true);
    expect(legacyEval.thresholds.minVerifiedVehiclesPerPincode).toBe(2);
    expect(legacyEval.minVerifiedVehiclesPerPincodeFallbackUsed).toBe(true);

    const blockedLaunch = anchorZone({
      paymentMethods: ['cash'],
      launchConfig: { launchMode: 'disabled' },
    });
    expect(evaluateRidePilotZoneConfig(blockedLaunch, { env: { NODE_ENV: 'development' }, now: NOW }).blockers).toEqual(
      expect.arrayContaining([expect.stringContaining('PILOT_PAYMENT_MODE_BLOCKED:cash:')]),
    );
  });

  it('seeds deterministic synthetic supply records near pincode centroids', () => {
    const zone = anchorZone();
    const seed = buildRidePilotSupplySeedRecords({
      companyId: 'comp_a',
      zone,
      now: NOW,
      pincodeLocations: LOCATIONS,
    });
    expect(seed.summary).toMatchObject({
      synthetic: true,
      seedSource: 'rides-pilot-launch:wave1',
      zoneId: zone.zoneId,
      companyId: 'comp_a',
      riderCount: 6,
      vehicleCount: 6,
      availabilityCount: 6,
      documentCount: 42,
    });
    expect(seed.summary.pincodeCounts).toEqual({
      '500032': { riders: 3, vehicles: 3, documents: 21 },
      '500081': { riders: 3, vehicles: 3, documents: 21 },
    });
    expect(seed.riders.every((rider) => rider.syntheticSeed === true)).toBe(true);
    expect(seed.vehicles.every((vehicle) => vehicle.syntheticSeed === true && vehicle.documentsVerified === true)).toBe(true);
    expect(seed.availabilities.every((row) => row.status === 'ONLINE' && row.acceptingJobs === true && row.h3r9)).toBe(true);
    expect(() =>
      buildRidePilotSupplySeedRecords({
        companyId: 'comp_a',
        zone,
        now: NOW,
        pincodeLocations: { '500032': LOCATIONS['500032'] },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      buildRidePilotSupplySeedRecords({
        companyId: 'comp_a',
        zone,
        now: NOW,
        pincodeLocations: LOCATIONS,
        maxRiders: 2,
      }),
    ).toThrow(BadRequestException);
  });

  it('evaluates supply readiness thresholds per pincode and online totals honestly (synthetic excluded unless allowed)', () => {
    const zone = anchorZone({ active: true });
    const seed = buildRidePilotSupplySeedRecords({
      companyId: 'comp_a',
      zone,
      now: NOW,
      pincodeLocations: LOCATIONS,
    });
    const rows = rowsFromSeed(seed, zone.pincodes);
    const options = { env: { NODE_ENV: 'development' }, now: NOW };

    const local = evaluateZoneSupplyReadiness({ zone, supply: rows }, { ...options, allowSyntheticSupply: true, requireActive: true });
    expect(local).toMatchObject({
      ok: true,
      liveSupplyReady: false,
      includesSyntheticSupply: true,
      allowSyntheticSupply: true,
      counts: {
        rows: 6,
        verifiedRiders: 6,
        onlineVerifiedRiders: 6,
        verifiedVehicles: 6,
        syntheticRows: 6,
        syntheticVerifiedRiders: 6,
        syntheticVerifiedVehicles: 6,
        skippedSyntheticRows: 0,
      },
      supportWindow: { valid: true, openNow: true },
    });
    expect(local.perPincode).toEqual([
      expect.objectContaining({ pincode: '500032', verifiedRiders: 3, verifiedVehicles: 3, onlineVerifiedRiders: 3, ok: true }),
      expect.objectContaining({ pincode: '500081', verifiedRiders: 3, verifiedVehicles: 3, onlineVerifiedRiders: 3, ok: true }),
    ]);

    const live = evaluateZoneSupplyReadiness({ zone, supply: rows }, { ...options, allowSyntheticSupply: false });
    expect(live.ok).toBe(false);
    expect(live.liveSupplyReady).toBe(false);
    expect(live.counts.skippedSyntheticRows).toBe(6);
    expect(live.blockers).toEqual(
      expect.arrayContaining([
        'MIN_ONLINE_RIDERS_NOT_MET:0<6',
        'MIN_RIDERS_PER_PINCODE_NOT_MET:500032:0<2',
      ]),
    );

    const closed = evaluateZoneSupplyReadiness(
      { zone, supply: rows, now: NIGHT },
      { ...options, now: NIGHT, allowSyntheticSupply: true },
    );
    expect(closed.ok).toBe(false);
    expect(closed.blockers).toEqual(expect.arrayContaining(['SUPPORT_WINDOW_CLOSED_NOW']));

    const inactive = evaluateZoneSupplyReadiness(
      { zone: { ...zone, active: false }, supply: rows },
      { ...options, allowSyntheticSupply: true, requireActive: true },
    );
    expect(inactive.blockers).toEqual(expect.arrayContaining(['ZONE_NOT_ACTIVE']));

    const zeroThresholds = evaluateZoneSupplyReadiness(
      { zone: { ...zone, minimumSupply: { minOnlineRiders: 0, minVerifiedVehicles: 0, minRidersPerPincode: 0, minVerifiedVehiclesPerPincode: 0 } }, supply: rows },
      { ...options, allowSyntheticSupply: true },
    );
    expect(zeroThresholds.ok).toBe(false);
    expect(zeroThresholds.blockers).toEqual(
      expect.arrayContaining([
        'PILOT_SUPPLY_THRESHOLD_NOT_CONFIGURED:minOnlineRiders',
        'PILOT_SUPPLY_THRESHOLD_NOT_CONFIGURED:minVerifiedVehiclesPerPincode',
      ]),
    );
  });

  it('fails closed for missing/expired docs, mocked/stale GPS, wrong permits and pincode shortfalls', () => {
    const zone = anchorZone({ active: true });
    const seed = buildRidePilotSupplySeedRecords({
      companyId: 'comp_a',
      zone,
      now: NOW,
      pincodeLocations: LOCATIONS,
    });
    const base = rowsFromSeed(seed, zone.pincodes);
    const options = { env: { NODE_ENV: 'development' }, now: NOW, allowSyntheticSupply: true };

    const noDocs = base.map((row, index) => (index === 0 ? { ...row, documents: [] } : row));
    expect(evaluateZoneSupplyReadiness({ zone, supply: noDocs }, options).ok).toBe(false);

    const expiredDocs = base.map((row, index) =>
      index === 0
        ? {
            ...row,
            documents: (row.documents ?? []).map((doc) =>
              doc.type === 'driving_licence' ? { ...doc, expiresAt: '2026-01-01T00:00:00.000Z' } : doc,
            ),
          }
        : row,
    );
    expect(evaluateZoneSupplyReadiness({ zone, supply: expiredDocs }, options).ok).toBe(false);

    const mocked = base.map((row, index) => (index < 6 ? { ...row, mockLocationFlagged: true } : row));
    const mockedResult = evaluateZoneSupplyReadiness({ zone, supply: mocked }, options);
    expect(mockedResult.ok).toBe(false);
    expect(mockedResult.blockers).toEqual(expect.arrayContaining(['MIN_ONLINE_RIDERS_NOT_MET:0<6']));

    const stale = base.map((row) => ({
      ...row,
      lastHeartbeatAt: '2026-12-21T09:50:00.000Z',
    }));
    expect(evaluateZoneSupplyReadiness({ zone, supply: stale }, options).blockers).toEqual(
      expect.arrayContaining(['MIN_ONLINE_RIDERS_NOT_MET:0<6']),
    );

    const noPermit = { ...zone, permitFlags: { bikeTaxi: false } };
    const permitResult = evaluateZoneSupplyReadiness({ zone: noPermit, supply: base }, options);
    expect(permitResult.ok).toBe(false);
    expect(permitResult.blockers).toEqual(
      expect.arrayContaining([
        'ZONE_PERMIT_NOT_ALLOWED:bikeTaxi',
        'MIN_VERIFIED_VEHICLES_NOT_MET:0<6',
      ]),
    );

    const short = base.filter((row) => row.pincode !== '500081');
    const shortResult = evaluateZoneSupplyReadiness({ zone, supply: short }, options);
    expect(shortResult.ok).toBe(false);
    expect(shortResult.perPincode.find((row) => row.pincode === '500081')).toMatchObject({
      verifiedRiders: 0,
      riderShortfall: 2,
      ok: false,
    });
  });

  it('plans config-only staged ramp from anchor to next zones/tiers with prior-stage gating', () => {
    expect(RIDE_PILOT_RAMP_STAGES.map((stage) => stage.id)).toEqual([
      'wave_1_anchor',
      'wave_2_tier_1_next_zones',
      'wave_3_tier_2_zones',
      'wave_4_tier_3_zones',
    ]);
    const anchorId = 'zone_anchor';
    const plan = planRidePilotRamp({
      anchorZoneId: anchorId,
      requireLiveSupply: true,
      zones: [
        { zoneId: anchorId, tier: 'tier_1', active: true, ready: true, liveSupplyReady: true },
        { zoneId: 'zone_w2', tier: 'tier_1', active: false, ready: true, liveSupplyReady: true },
        { zoneId: 'zone_t2', tier: 'tier_2', active: false, ready: true, liveSupplyReady: true },
      ],
    });
    expect(plan.configOnly).toBe(true);
    expect(plan.stages.map((stage) => stage.id)).toEqual([
      'wave_1_anchor',
      'wave_2_tier_1_next_zones',
      'wave_3_tier_2_zones',
      'wave_4_tier_3_zones',
    ]);
    expect(plan.stages[0]).toMatchObject({ configured: true, complete: true, activeZoneIds: [anchorId] });
    expect(plan.stages[1]).toMatchObject({
      configured: true,
      complete: false,
      readyInactiveZoneIds: ['zone_w2'],
      activatableZoneIds: ['zone_w2'],
    });
    expect(plan.stages[2].activatableZoneIds).toEqual([]);
    expect(plan.stages[2].blockers).toEqual(expect.arrayContaining(['PRIOR_STAGE_INCOMPLETE']));
    expect(plan.nextActivatableZoneIds).toEqual(['zone_w2']);
    expect(plan.allConfiguredZonesActiveAndReady).toBe(false);

    const activated = planRidePilotRamp({
      anchorZoneId: anchorId,
      zones: [
        { zoneId: anchorId, tier: 'tier_1', active: true, ready: true },
        { zoneId: 'zone_w2', tier: 'tier_1', active: true, ready: true },
        { zoneId: 'zone_t2', tier: 'tier_2', active: false, ready: true },
      ],
    });
    expect(activated.stages[1].complete).toBe(true);
    expect(activated.stages[2]).toMatchObject({ activatableZoneIds: ['zone_t2'] });
    expect(activated.nextActivatableZoneIds).toEqual(['zone_t2']);

    const inactiveAnchor = planRidePilotRamp({
      anchorZoneId: anchorId,
      zones: [{ zoneId: anchorId, tier: 'tier_1', active: false, ready: true }],
    });
    expect(inactiveAnchor.stages[0].activatableZoneIds).toEqual([anchorId]);
    expect(inactiveAnchor.nextActivatableZoneIds).toEqual([anchorId]);
    expect(inactiveAnchor.blockers).toEqual(expect.arrayContaining(['ANCHOR_NOT_ACTIVE']));

    const missingAnchor = planRidePilotRamp({ anchorZoneId: anchorId, zones: [] });
    expect(missingAnchor.blockers).toEqual(expect.arrayContaining(['ANCHOR_ZONE_NOT_CONFIGURED']));
    expect(missingAnchor.nextActivatableZoneIds).toEqual([]);

    const syntheticAnchor = planRidePilotRamp({
      anchorZoneId: anchorId,
      requireLiveSupply: true,
      zones: [{ zoneId: anchorId, tier: 'tier_1', active: true, ready: true, liveSupplyReady: false }],
    });
    expect(syntheticAnchor.stages[0].complete).toBe(false);
    expect(syntheticAnchor.nextActivatableZoneIds).toEqual([]);
  });

  it('verifies UAT technical evidence hash + role sign-offs without fabricating approvals', () => {
    const { evidence, signoffs } = passUatFixture();
    const passed = evaluateRidePilotUatSignoff({ evidence, signoffs }, new Date('2026-12-21T12:00:00.000Z'));
    expect(passed).toMatchObject({
      ok: true,
      evidenceOk: true,
      approvedRoles: [...RIDE_PILOT_UAT_REQUIRED_ROLES],
      missingRoles: [],
      staleRoles: [],
      rejectedRoles: [],
      blockers: [],
    });
    expect(passed.expectedTechnicalEvidenceHash).toBe(evidence.technicalEvidenceHash);

    const missing = evaluateRidePilotUatSignoff({ evidence, signoffs: signoffs.slice(1) }, NOW);
    expect(missing.ok).toBe(false);
    expect(missing.missingRoles).toEqual(['owner']);

    const stale = signoffs.map((row, index) =>
      index === 0 ? { ...row, technicalEvidenceHash: '0'.repeat(64) } : row,
    );
    const staleResult = evaluateRidePilotUatSignoff({ evidence, signoffs: stale }, NOW);
    expect(staleResult.ok).toBe(false);
    expect(staleResult.staleRoles).toEqual(['owner']);

    const rejected = signoffs.map((row, index) =>
      index === 1 ? { ...row, decision: 'rejected' } : row,
    );
    expect(evaluateRidePilotUatSignoff({ evidence, signoffs: rejected }, NOW).ok).toBe(false);

    const conditional = signoffs.map((row, index) =>
      index === 2 ? { ...row, decision: 'approved_with_conditions', conditions: [] } : row,
    );
    const conditionalResult = evaluateRidePilotUatSignoff({ evidence, signoffs: conditional }, NOW);
    expect(conditionalResult.blockers).toEqual(expect.arrayContaining(['UAT_SIGNOFF_CONDITIONS_REQUIRED:support_lead']));

    const placeholderSigner = signoffs.map((row, index) =>
      index === 3 ? { ...row, signerName: 'pending' } : row,
    );
    expect(evaluateRidePilotUatSignoff({ evidence, signoffs: placeholderSigner }, NOW).blockers).toEqual(
      expect.arrayContaining(['UAT_SIGNOFF_SIGNER_INVALID:finance']),
    );

    const failedEvidence = { ...evidence, technicalOk: false, failed: 1 };
    expect(evaluateRidePilotUatSignoff({ evidence: failedEvidence, signoffs }, NOW).ok).toBe(false);
    expect(evaluateRidePilotUatSignoff({ evidence, signoffs: undefined }, NOW).ok).toBe(false);

    const hashA = computeRidePilotUatEvidenceHash(evidence);
    const hashB = computeRidePilotUatEvidenceHash({ ...evidence, passed: 6 });
    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).not.toBe(hashB);
    expect(hashA).toBe(computeRidePilotUatEvidenceHash({ ...evidence }));
  });

  it('combines supply readiness + UAT sign-off and requires live supply when requested', () => {
    const zone = anchorZone({ active: true });
    const seed = buildRidePilotSupplySeedRecords({
      companyId: 'comp_a',
      zone,
      now: NOW,
      pincodeLocations: LOCATIONS,
    });
    const supply = evaluateZoneSupplyReadiness(
      { zone, supply: rowsFromSeed(seed), now: NOW },
      { env: { NODE_ENV: 'development' }, allowSyntheticSupply: true, requireActive: true },
    );
    const { evidence, signoffs } = passUatFixture();
    const uat = evaluateRidePilotUatSignoff({ evidence, signoffs }, new Date('2026-12-21T12:00:00.000Z'));
    expect(supply.ok).toBe(true);
    expect(uat.ok).toBe(true);

    const localGate = evaluateRidePilotLaunchGate({ supply, uat });
    expect(localGate).toMatchObject({ ok: true, supplyReady: true, liveSupplyReady: false, uatSignedOff: true });

    const liveGate = evaluateRidePilotLaunchGate({ supply, uat, requireLiveSupply: true });
    expect(liveGate.ok).toBe(false);
    expect(liveGate.blockers).toEqual(expect.arrayContaining(['LIVE_SUPPLY_REQUIRED']));
  });
});
