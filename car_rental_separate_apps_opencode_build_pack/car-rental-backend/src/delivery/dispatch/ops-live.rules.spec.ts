import {
  computeOpsJobSla,
  detectStaleGpsReasons,
  maskOpsPhone,
  resolveOpsDeliverySlaMinutes,
  resolveOpsDispatchSlaMinutes,
  resolveOpsLivePolicy,
  resolveOpsPickupSlaMinutes,
} from './ops-live.rules';

const NOW = new Date('2026-12-19T10:00:00.000Z');

describe('delivery ops live rules (Chunk 7.1)', () => {
  it('reuses heartbeat freshness and clamps configurable SLA minutes', () => {
    expect(resolveOpsLivePolicy({})).toEqual({
      staleAfterSec: 45,
      maxLocationAccuracyM: 150,
      dispatchSlaMinutes: 5,
      pickupSlaMinutes: 30,
      deliverySlaMinutes: 60,
    });
    expect(
      resolveOpsLivePolicy({
        DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '20',
        DELIVERY_LOCATION_MAX_ACCURACY_M: '50',
        DELIVERY_OPS_DISPATCH_SLA_MINUTES: '99',
        DELIVERY_OPS_PICKUP_SLA_MINUTES: '1',
        DELIVERY_OPS_DELIVERY_SLA_MINUTES: 'junk',
      }),
    ).toEqual({
      staleAfterSec: 20,
      maxLocationAccuracyM: 50,
      dispatchSlaMinutes: 60,
      pickupSlaMinutes: 5,
      deliverySlaMinutes: 60,
    });
    expect(resolveOpsDispatchSlaMinutes({ DELIVERY_OPS_DISPATCH_SLA_MINUTES: '0' })).toBe(1);
    expect(resolveOpsPickupSlaMinutes({ DELIVERY_OPS_PICKUP_SLA_MINUTES: '9999' })).toBe(240);
    expect(resolveOpsDeliverySlaMinutes({ DELIVERY_OPS_DELIVERY_SLA_MINUTES: '2' })).toBe(10);
  });

  it('classifies stale/missing/spoofed/inaccurate GPS conditions with deterministic ordering', () => {
    const policy = resolveOpsLivePolicy({});
    expect(detectStaleGpsReasons({}, policy, NOW)).toEqual([
      'HEARTBEAT_MISSING',
      'LOCATION_MISSING',
    ]);
    expect(
      detectStaleGpsReasons(
        {
          lastHeartbeatAt: new Date(NOW.getTime() - 46_000),
          lastLocationAt: new Date(NOW.getTime() - 46_000),
          lat: 12.97,
          lng: 77.6,
          mockLocationFlagged: true,
          accuracyM: 151,
        },
        policy,
        NOW,
      ),
    ).toEqual([
      'HEARTBEAT_STALE',
      'LOCATION_STALE',
      'LOCATION_SPOOFED',
      'LOCATION_INACCURATE',
    ]);
    expect(
      detectStaleGpsReasons(
        {
          lastHeartbeatAt: new Date(NOW.getTime() + 60_000),
          lat: 12.97,
          lng: 77.6,
          lastLocationAt: NOW,
          accuracyM: 150,
        },
        policy,
        NOW,
      ),
    ).toEqual(['HEARTBEAT_STALE']);
    expect(
      detectStaleGpsReasons(
        {
          lastHeartbeatAt: NOW,
          geo: { type: 'Point', coordinates: [77.6, 12.97] },
          lastLocationAt: NOW,
          stale: true,
        },
        policy,
        NOW,
      ),
    ).toEqual(['LOCATION_STALE']);
  });

  it('computes dispatch/pickup/delivery SLA deadlines from job timeline and slots', () => {
    const policy = resolveOpsLivePolicy({});
    expect(
      computeOpsJobSla(
        {
          status: 'searching_rider',
          dispatch: { startedAt: new Date('2026-12-19T09:50:00.000Z') },
          createdAt: new Date('2026-12-19T09:40:00.000Z'),
        },
        NOW,
        policy,
      ),
    ).toEqual({
      stage: 'dispatch',
      slaDeadline: new Date('2026-12-19T09:55:00.000Z'),
      slaRemainingSec: 0,
      slaOverdueSec: 300,
      slaBreached: true,
    });
    expect(
      computeOpsJobSla(
        {
          status: 'rider_assigned',
          schedule: { pickupSlotAt: new Date('2026-12-19T10:10:00.000Z') },
          assignment: { leaseIssuedAt: new Date('2026-12-19T09:00:00.000Z') },
        },
        NOW,
        policy,
      ),
    ).toMatchObject({
      stage: 'pickup',
      slaDeadline: new Date('2026-12-19T10:40:00.000Z'),
      slaRemainingSec: 2400,
      slaOverdueSec: 0,
      slaBreached: false,
    });
    expect(
      computeOpsJobSla(
        {
          status: 'in_transit',
          createdAt: new Date('2026-12-19T05:00:00.000Z'),
          timeline: [
            { status: 'picked_up', at: new Date('2026-12-19T09:30:00.000Z') },
            { status: 'in_transit', at: new Date('2026-12-19T09:40:00.000Z') },
          ],
        },
        NOW,
        policy,
      ),
    ).toEqual({
      stage: 'delivery',
      slaDeadline: new Date('2026-12-19T10:30:00.000Z'),
      slaRemainingSec: 1800,
      slaOverdueSec: 0,
      slaBreached: false,
    });
  });

  it('masks phone numbers for admin display', () => {
    expect(maskOpsPhone('9876543210')).toBe('98******10');
    expect(maskOpsPhone('+91 98765 43210')).toBe('98******10');
    expect(maskOpsPhone('12345')).toBe('1***5');
    expect(maskOpsPhone('12')).toBeUndefined();
    expect(maskOpsPhone(undefined)).toBeUndefined();
  });
});
