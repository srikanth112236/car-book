import { BadRequestException } from '@nestjs/common';
import {
  allocateFareShares,
  normalizeRelayLegs,
  signLegTrackingToken,
  verifyLegTrackingToken,
} from './relay.util';
import { canTransitionRelayLeg } from './schemas/relay-leg.schema';

const HUBS = new Map<string, any>([
  [
    'hub-a',
    {
      _id: 'hub-a',
      name: 'Nagpur Relay Hub',
      code: 'NAG',
      city: 'Nagpur',
      address: 'Wardha Road, Nagpur',
      bufferMinutes: 30,
      active: true,
    },
  ],
  [
    'hub-b',
    {
      _id: 'hub-b',
      name: 'Bhopal Relay Hub',
      code: 'BHO',
      city: 'Bhopal',
      address: 'Hoshangabad Road, Bhopal',
      bufferMinutes: 20,
      active: true,
    },
  ],
]);

function future(minutes: number) {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

describe('Relay leg planning helpers (B11)', () => {
  it('builds an ordered multi-leg plan with hub snapshots and totals', () => {
    const plan = normalizeRelayLegs(
      [
        {
          toHubId: 'hub-a',
          pickupAddress: 'Hyderabad Airport',
          scheduledAt: future(60),
          estimatedHours: 8,
          estimatedKm: 500,
        },
        {
          fromHubId: 'hub-a',
          toHubId: 'hub-b',
          scheduledAt: future(60 + 8 * 60 + 30),
          estimatedHours: 6,
          estimatedKm: 380,
        },
        {
          fromHubId: 'hub-b',
          dropoffAddress: 'Delhi Airport',
          scheduledAt: future(60 + 14 * 60 + 50 + 20),
          estimatedHours: 10,
          estimatedKm: 760,
        },
      ],
      HUBS,
    );
    expect(plan.legs).toHaveLength(3);
    expect(plan.legs[0].dropoffAddress).toBe('Wardha Road, Nagpur');
    expect(plan.legs[1].pickupAddress).toBe('Wardha Road, Nagpur');
    expect(plan.legs[2].fromHub?.code).toBe('BHO');
    expect(plan.totalKm).toBe(1640);
    expect(plan.totalHours).toBe(24);
    expect(plan.hubIds).toEqual(['hub-a', 'hub-b']);
    expect(plan.legs.map((leg) => leg.legNumber)).toEqual([1, 2, 3]);
  });

  it('rejects fewer than two legs and unknown hubs', () => {
    expect(() =>
      normalizeRelayLegs(
        [{ pickupAddress: 'A', dropoffAddress: 'B', scheduledAt: future(60), estimatedHours: 2 }],
        HUBS,
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRelayLegs(
        [
          { fromHubId: 'missing', dropoffAddress: 'B', scheduledAt: future(60), estimatedHours: 2 },
          { pickupAddress: 'B', dropoffAddress: 'C', scheduledAt: future(300), estimatedHours: 2 },
        ],
        HUBS,
      ),
    ).toThrow(/Relay hub not found/i);
  });

  it('requires leg continuity at the shared relay hub or address', () => {
    expect(() =>
      normalizeRelayLegs(
        [
          { toHubId: 'hub-a', pickupAddress: 'A', scheduledAt: future(60), estimatedHours: 2 },
          { fromHubId: 'hub-b', dropoffAddress: 'C', scheduledAt: future(600), estimatedHours: 2 },
        ],
        HUBS,
      ),
    ).toThrow(/handoff hub/i);
    expect(() =>
      normalizeRelayLegs(
        [
          { pickupAddress: 'A', dropoffAddress: 'B', scheduledAt: future(60), estimatedHours: 2 },
          { pickupAddress: 'Other', dropoffAddress: 'C', scheduledAt: future(600), estimatedHours: 2 },
        ],
        HUBS,
      ),
    ).toThrow(/pickup must match/i);
  });

  it('enforces the configured handoff buffer between consecutive legs', () => {
    expect(() =>
      normalizeRelayLegs(
        [
          { toHubId: 'hub-a', pickupAddress: 'A', scheduledAt: future(60), estimatedHours: 2 },
          { fromHubId: 'hub-a', dropoffAddress: 'C', scheduledAt: future(60 + 120 + 10), estimatedHours: 2 },
        ],
        HUBS,
      ),
    ).toThrow(/handoff buffer/i);
    const plan = normalizeRelayLegs(
      [
        { toHubId: 'hub-a', pickupAddress: 'A', scheduledAt: future(60), estimatedHours: 2 },
        { fromHubId: 'hub-a', dropoffAddress: 'C', scheduledAt: future(60 + 120 + 30), estimatedHours: 2 },
      ],
      HUBS,
    );
    expect(plan.legs).toHaveLength(2);
  });

  it('allocates the parent invoice total across legs without losing rounding', () => {
    const shares = allocateFareShares(1000, [
      { estimatedKm: 100, estimatedHours: 2 },
      { estimatedKm: 200, estimatedHours: 4 },
      { estimatedKm: 300, estimatedHours: 6 },
    ]);
    expect(shares).toEqual([166.67, 333.33, 500]);
    expect(shares.reduce((sum, value) => Math.round((sum + value) * 100) / 100, 0)).toBe(1000);
    const uneven = allocateFareShares(100, [{ estimatedKm: 1 }, { estimatedKm: 1 }, { estimatedKm: 1 }]);
    expect(Math.round(uneven.reduce((sum, value) => sum + value, 0) * 100) / 100).toBe(100);
    const hours = allocateFareShares(600, [
      { estimatedKm: 0, estimatedHours: 2 },
      { estimatedKm: 0, estimatedHours: 4 },
    ]);
    expect(hours).toEqual([200, 400]);
  });

  it('signs and verifies per-leg tracking tokens with expiry and scope checks', () => {
    const secret = 'test-relay-secret';
    const token = signLegTrackingToken(
      {
        legId: 'leg-1',
        bookingId: 'booking-1',
        companyId: 'company-1',
        exp: Date.now() + 60_000,
        scope: 'leg-tracking',
      },
      secret,
    );
    expect(verifyLegTrackingToken(token, secret)).toMatchObject({
      legId: 'leg-1',
      bookingId: 'booking-1',
      companyId: 'company-1',
      scope: 'leg-tracking',
    });
    expect(verifyLegTrackingToken(token, 'wrong-secret')).toBeNull();
    expect(verifyLegTrackingToken(`${token}tampered`, secret)).toBeNull();
    const expired = signLegTrackingToken(
      {
        legId: 'leg-1',
        bookingId: 'booking-1',
        companyId: 'company-1',
        exp: Date.now() - 1000,
        scope: 'leg-tracking',
      },
      secret,
    );
    expect(verifyLegTrackingToken(expired, secret)).toBeNull();
  });

  it('defines strict per-leg transitions including escalation and replacement paths', () => {
    expect(canTransitionRelayLeg('Scheduled', 'Driver Assigned')).toBe(true);
    expect(canTransitionRelayLeg('Driver Assigned', 'Driver Accepted')).toBe(true);
    expect(canTransitionRelayLeg('Driver Arrived', 'In Progress')).toBe(true);
    expect(canTransitionRelayLeg('In Progress', 'Completed')).toBe(true);
    expect(canTransitionRelayLeg('In Progress', 'Escalated')).toBe(true);
    expect(canTransitionRelayLeg('Escalated', 'Replaced')).toBe(true);
    expect(canTransitionRelayLeg('Escalated', 'In Progress')).toBe(true);
    expect(canTransitionRelayLeg('Completed', 'Escalated')).toBe(false);
    expect(canTransitionRelayLeg('Scheduled', 'Completed')).toBe(false);
    expect(canTransitionRelayLeg('Replaced', 'In Progress')).toBe(false);
  });
});
