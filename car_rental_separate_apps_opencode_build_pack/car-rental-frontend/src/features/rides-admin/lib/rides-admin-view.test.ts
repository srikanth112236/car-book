import { describe, expect, it } from 'vitest';
import type { RideLiveRideView } from '../api/rides-ops.api';
import {
  buildRideOpsMapProjection,
  buildRideOpsSlaView,
  formatBpsMultiplier,
  formatBpsPercent,
  formatDuesCapsOverride,
  formatPassPlanValue,
  isRideOpsCancellableStatus,
  parseRupeesToPaise,
  parseSignedRupeesToPaise,
  paiseToRupeeInput,
  rideOpsSlaTargetSeconds,
  validateRideOpsCancelInput,
} from './rides-admin-view';
import {
  newRidesComplianceIdempotencyKey,
  validateRideComplianceUpdatePayload,
  validateRideLedgerAdjustmentPayload,
} from '../api/rides-compliance.api';
import { validateRideZoneCreatePayload } from '../api/rides-config.api';

function liveRide(overrides: Partial<RideLiveRideView> = {}): RideLiveRideView {
  return {
    rideId: 'rd_1',
    status: 'en_route_pickup',
    statusSince: '2026-12-21T10:00:00.000Z',
    createdAt: '2026-12-21T09:59:00.000Z',
    pickup: { lat: 17.44, lng: 78.44, addressLabel: 'Hitech City' },
    drop: { lat: 17.46, lng: 78.48, pincode: '500081' },
    ...overrides,
  };
}

describe('rides admin console view helpers (Phase 7.3)', () => {
  it('computes SLA monitoring state from server status timestamps', () => {
    const now = Date.parse('2026-12-21T10:05:00.000Z');
    expect(rideOpsSlaTargetSeconds('searching_driver')).toBe(180);
    expect(rideOpsSlaTargetSeconds('unknown')).toBe(900);

    const ok = buildRideOpsSlaView(
      liveRide({ status: 'searching_driver', statusSince: '2026-12-21T10:04:30.000Z' }),
      now,
    );
    expect(ok).toMatchObject({ state: 'ok', ageSeconds: 30, targetSeconds: 180 });
    expect(ok.ageLabel).toBe('30s');
    expect(ok.remainingSeconds).toBe(150);

    const warn = buildRideOpsSlaView(
      liveRide({ status: 'arrived_pickup', statusSince: '2026-12-21T10:00:00.000Z' }),
      now,
    );
    expect(warn).toMatchObject({ state: 'warn', ageSeconds: 300, remainingSeconds: 0 });

    const breach = buildRideOpsSlaView(
      liveRide({ status: 'arrived_pickup', statusSince: '2026-12-21T09:59:00.000Z' }),
      now,
    );
    expect(breach.state).toBe('breach');
    expect(breach.label).toContain('over 5m');

    const unknown = buildRideOpsSlaView(liveRide({ statusSince: null }), now);
    expect(unknown.state).toBe('unknown');
    expect(unknown.ageSeconds).toBeNull();
    expect(buildRideOpsSlaView(null, now).state).toBe('unknown');
  });

  it('projects only valid server pickup/drop coordinates without inventing driver positions', () => {
    const projection = buildRideOpsMapProjection([
      liveRide({ rideId: 'rd_1' }),
      liveRide({
        rideId: 'rd_2',
        pickup: { lat: 999, lng: 78.44 } as any,
        drop: { lat: 17.47, lng: 78.5 },
      }),
      liveRide({ rideId: 'rd_3', pickup: undefined, drop: undefined }),
    ]);
    expect(projection.pickupCount).toBe(1);
    expect(projection.dropCount).toBe(2);
    expect(projection.points).toHaveLength(3);
    expect(projection.bounds).toEqual({
      minLat: 17.44,
      maxLat: 17.47,
      minLng: 78.44,
      maxLng: 78.5,
    });
    for (const point of projection.points) {
      expect(point.x).toBeGreaterThanOrEqual(8);
      expect(point.x).toBeLessThanOrEqual(92);
      expect(point.y).toBeGreaterThanOrEqual(8);
      expect(point.y).toBeLessThanOrEqual(92);
    }
    expect(projection.points.find((point) => point.rideId === 'rd_1' && point.kind === 'pickup')).toMatchObject({
      lat: 17.44,
      lng: 78.44,
      label: 'Hitech City',
    });
    const empty = buildRideOpsMapProjection([]);
    expect(empty).toEqual({ points: [], bounds: null, pickupCount: 0, dropCount: 0 });
    const single = buildRideOpsMapProjection([liveRide({ drop: undefined })]);
    expect(single.points[0]).toMatchObject({ x: 50, y: 50 });
  });

  it('validates manual ops cancel reasons/notes and cancellable statuses', () => {
    expect(validateRideOpsCancelInput({ reasonCode: 'driver_no_show', note: 'Customer waited' })).toEqual({
      ok: true,
      errors: {},
    });
    expect(validateRideOpsCancelInput({ reasonCode: 'x' })).toEqual({
      ok: false,
      errors: { reasonCode: 'Cancellation reason code must be 2-64 characters' },
    });
    expect(validateRideOpsCancelInput({ reasonCode: 'r'.repeat(65), note: 'n'.repeat(501) })).toEqual({
      ok: false,
      errors: {
        reasonCode: 'Cancellation reason code must be 2-64 characters',
        note: 'Cancellation note must be 500 characters or fewer',
      },
    });
    for (const status of ['searching_driver', 'in_progress', 'payment_pending']) {
      expect(isRideOpsCancellableStatus(status)).toBe(true);
    }
    for (const status of ['completed', 'cancelled_by_customer', 'refunded', '']) {
      expect(isRideOpsCancellableStatus(status)).toBe(false);
    }
  });

  it('parses rupee strings exactly to integer paise and formats compliance values', () => {
    expect(parseRupeesToPaise('30')).toBe(3000);
    expect(parseRupeesToPaise('12.5')).toBe(1250);
    expect(parseRupeesToPaise('12.05')).toBe(1205);
    expect(parseRupeesToPaise('0')).toBe(0);
    expect(parseRupeesToPaise('')).toBeNull();
    expect(parseRupeesToPaise('-5')).toBeNull();
    expect(parseRupeesToPaise('1.234')).toBeNull();
    expect(parseRupeesToPaise('abc')).toBeNull();
    expect(parseRupeesToPaise('999999999999999999999')).toBeNull();
    expect(parseSignedRupeesToPaise('-50.25')).toBe(-5025);
    expect(parseSignedRupeesToPaise('50')).toBe(5000);
    expect(parseSignedRupeesToPaise('')).toBeNull();
    expect(parseSignedRupeesToPaise('x')).toBeNull();
    expect(paiseToRupeeInput(3000)).toBe('30');
    expect(paiseToRupeeInput(1205)).toBe('12.05');
    expect(paiseToRupeeInput(null)).toBe('');
    expect(formatBpsPercent(1500)).toBe('15%');
    expect(formatBpsPercent(1250)).toBe('12.5%');
    expect(formatBpsPercent('bad')).toBe('unavailable');
    expect(formatBpsMultiplier(12000)).toBe('1.20x');
    expect(formatBpsMultiplier(10000)).toBe('1.00x');
    expect(formatDuesCapsOverride({ softPaise: 2000, hardPaise: 4000 })).toContain('soft');
    expect(formatDuesCapsOverride(null)).toContain('class defaults');
    expect(formatPassPlanValue('pricePaise', 9900)).toContain('99.00');
    expect(formatPassPlanValue('surgeCapBps', 12000)).toContain('1.20x');
    expect(formatPassPlanValue('feeWaivedRidesPerMonth', 40)).toBe('40');
    expect(formatPassPlanValue('planId', 'wheelhouse_pass_monthly')).toBe('wheelhouse_pass_monthly');
  });

  it('validates compliance update, ledger adjustment and zone payloads client-side', () => {
    expect(
      validateRideComplianceUpdatePayload({
        duesCaps: { softPaise: 2000, hardPaise: 4000 },
        reason: 'Dues cap review',
      }),
    ).toEqual({ ok: true });
    expect(validateRideComplianceUpdatePayload({ reason: 'No changes' })).toMatchObject({ ok: false });
    expect(validateRideComplianceUpdatePayload({ clearDuesCaps: true, reason: 'x' })).toMatchObject({ ok: false });
    expect(
      validateRideComplianceUpdatePayload({ duesCaps: { softPaise: 5000, hardPaise: 4000 }, reason: 'Bad caps' }),
    ).toMatchObject({ ok: false });
    expect(
      validateRideComplianceUpdatePayload({ clearOverrides: true, slabOverrideRateBps: 1500, reason: 'Conflict' }),
    ).toMatchObject({ ok: false });
    expect(
      validateRideComplianceUpdatePayload({ slabOverrideRateBps: 1500, onlineOnlyOverride: false, reason: 'Conflict' }),
    ).toMatchObject({ ok: false });
    expect(
      validateRideComplianceUpdatePayload({ cooldownUntil: 'not-a-date', reason: 'Bad date' }),
    ).toMatchObject({ ok: false });
    expect(validateRideComplianceUpdatePayload({ clearDuesCaps: true, reason: 'Clear caps' })).toEqual({ ok: true });

    expect(
      validateRideLedgerAdjustmentPayload({ type: 'incentive', amountPaise: 5000, reason: 'Peak incentive' }),
    ).toEqual({ ok: true });
    expect(
      validateRideLedgerAdjustmentPayload({ type: 'incentive', amountPaise: 0, reason: 'Zero incentive' }),
    ).toMatchObject({ ok: false });
    expect(
      validateRideLedgerAdjustmentPayload({ type: 'adjustment', amountPaise: -500, reason: 'x' }),
    ).toMatchObject({ ok: false });
    expect(newRidesComplianceIdempotencyKey()).toMatch(/^rides-compliance-.+/);

    const zone = {
      name: 'Hyderabad Central',
      city: 'Hyderabad',
      tier: 'tier_1',
      pincodes: ['500081'],
      enabledVehicleClasses: ['BIKE'],
      paymentMethods: ['online'],
    };
    expect(validateRideZoneCreatePayload(zone)).toEqual({ ok: true });
    expect(validateRideZoneCreatePayload({ ...zone, pincodes: [] })).toMatchObject({ ok: false });
    expect(validateRideZoneCreatePayload({ ...zone, pincodes: ['12345'] })).toMatchObject({ ok: false });
    expect(validateRideZoneCreatePayload({ ...zone, tier: 'tier_9' })).toMatchObject({ ok: false });
    expect(validateRideZoneCreatePayload({ ...zone, enabledVehicleClasses: [] })).toMatchObject({ ok: false });
    expect(validateRideZoneCreatePayload({ ...zone, paymentMethods: [] })).toMatchObject({ ok: false });
  });
});
