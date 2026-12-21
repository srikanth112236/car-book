import {
  RIDE_DRIVER_NO_SHOW_REASON_CODE,
  computeRidePenaltyId,
  computeRidePenaltyKey,
  evaluateRideDriverPenalty,
  normalizeRidePenaltyDecision,
  normalizeRidePenaltyEvidenceRefs,
  normalizeRidePenaltyType,
  ridePenaltyAppealDeadline,
} from './ride-penalty.rules';

const POLICY = {
  freeWindowMinutes: 3,
  freeIfDriverNotMovedMinutes: 3,
  customerFeePaise: 500,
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

describe('ride driver penalty rules (Phase 6.3)', () => {
  it('evaluates post-accept cancel and no-show policies with exemptions and unconfigured fallbacks', () => {
    expect(RIDE_DRIVER_NO_SHOW_REASON_CODE).toBe('driver_no_show');
    expect(
      evaluateRideDriverPenalty({
        type: 'post_accept_cancel',
        rideStatus: 'en_route_pickup',
        reasonCode: 'changed_mind',
        policy: POLICY,
      }),
    ).toEqual({
      applicable: true,
      type: 'post_accept_cancel',
      amountPaise: 2000,
      cooldownMinutes: 30,
      exempt: false,
      appealWindowHours: 48,
    });
    expect(
      evaluateRideDriverPenalty({
        type: 'no_show',
        rideStatus: 'arrived_pickup',
        reasonCode: 'driver_no_show',
        policy: POLICY,
      }),
    ).toMatchObject({ applicable: true, amountPaise: 4000, cooldownMinutes: 120 });
    // Driver penalties only apply after accept (post-accept statuses).
    expect(
      evaluateRideDriverPenalty({
        type: 'post_accept_cancel',
        rideStatus: 'searching_driver',
        policy: POLICY,
      }),
    ).toMatchObject({ applicable: false, reasonCode: 'PENALTY_STATUS_NOT_POST_ACCEPT' });
    expect(
      evaluateRideDriverPenalty({
        type: 'post_accept_cancel',
        rideStatus: 'in_progress',
        policy: POLICY,
      }),
    ).toMatchObject({ applicable: false, reasonCode: 'PENALTY_STATUS_NOT_POST_ACCEPT' });
    // Exempt reason codes are case-insensitive.
    expect(
      evaluateRideDriverPenalty({
        type: 'post_accept_cancel',
        rideStatus: 'driver_assigned',
        reasonCode: 'Vehicle_Breakdown',
        policy: POLICY,
      }),
    ).toMatchObject({ applicable: false, exempt: true, reasonCode: 'DRIVER_PENALTY_EXEMPT' });
    // Unconfigured/zero penalty never creates a penalty.
    expect(
      evaluateRideDriverPenalty({
        type: 'post_accept_cancel',
        rideStatus: 'driver_assigned',
        policy: { freeWindowMinutes: 3 },
      }),
    ).toMatchObject({ applicable: false, reasonCode: 'PENALTY_NOT_CONFIGURED' });
    expect(() => normalizeRidePenaltyType('unknown')).toThrow();
    expect(() => normalizeRidePenaltyDecision('reject')).toThrow();
    expect(normalizeRidePenaltyType('NO_SHOW')).toBe('no_show');
    expect(normalizeRidePenaltyDecision('Waive')).toBe('waive');
  });

  it('builds deterministic penalty ids/keys, validates evidence refs and clamps appeal deadlines', () => {
    const base = {
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_1',
      type: 'post_accept_cancel' as const,
    };
    const id = computeRidePenaltyId(base);
    expect(id).toMatch(/^rpen_[a-f0-9]{24}$/);
    expect(computeRidePenaltyId(base)).toBe(id);
    expect(computeRidePenaltyId({ ...base, type: 'no_show' })).not.toBe(id);
    expect(computeRidePenaltyId({ ...base, rideId: 'rd_2' })).not.toBe(id);
    const key = computeRidePenaltyKey({ companyId: 'comp_a', rideId: 'rd_1', type: 'post_accept_cancel' });
    expect(key).toMatch(/^rpk_[a-f0-9]{32}$/);
    expect(computeRidePenaltyKey({ companyId: 'comp_a', rideId: 'rd_1', type: 'no_show' })).not.toBe(key);

    expect(normalizeRidePenaltyEvidenceRefs(undefined)).toEqual([]);
    expect(normalizeRidePenaltyEvidenceRefs([' gps:1 ', 'gps:1', 'photo:2'])).toEqual(['gps:1', 'photo:2']);
    expect(() => normalizeRidePenaltyEvidenceRefs('gps:1')).toThrow();
    expect(() => normalizeRidePenaltyEvidenceRefs(Array.from({ length: 11 }, (_, i) => `ref_${i}`))).toThrow();
    expect(() => normalizeRidePenaltyEvidenceRefs([''])).toThrow();

    const created = new Date('2026-12-21T07:00:00.000Z');
    expect(ridePenaltyAppealDeadline(created, 48).toISOString()).toBe('2026-12-23T07:00:00.000Z');
    expect(ridePenaltyAppealDeadline(created, 999).toISOString()).toBe('2026-12-28T07:00:00.000Z');
    expect(ridePenaltyAppealDeadline(created, 0).toISOString()).toBe('2026-12-21T08:00:00.000Z');
  });
});
