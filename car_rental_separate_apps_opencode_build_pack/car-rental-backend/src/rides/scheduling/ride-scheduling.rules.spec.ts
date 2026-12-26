import {
  aggregateCoarseHeatmap,
  buildRideShiftSuggestions,
  normalizeIntermediateStops,
  resolveRideSchedulingConfig,
  shouldRedispatchScheduledRide,
  shouldSendT10Reminder,
  shouldSendT30Reminder,
  validateScheduledAt,
} from './ride-scheduling.rules';

describe('ride-scheduling.rules (Phase 6)', () => {
  const now = new Date('2026-12-21T10:00:00.000Z').getTime();

  it('validates scheduled pickup window (15m..7d)', () => {
    expect(validateScheduledAt('2026-12-21T10:05:00.000Z', now).ok).toBe(false);
    expect(validateScheduledAt('2026-12-21T12:00:00.000Z', now).ok).toBe(true);
    expect(validateScheduledAt('2027-01-10T12:00:00.000Z', now).ok).toBe(false);
  });

  it('orders up to 3 intermediate stops and rejects 4+', () => {
    const ordered = normalizeIntermediateStops([
      { lat: 17.44, lng: 78.35, label: 'Stop A' },
      { lat: 17.45, lng: 78.37, label: 'Stop B' },
    ]);
    expect(ordered[0].sequence).toBe(1);
    expect(ordered[1].sequence).toBe(2);
    expect(() =>
      normalizeIntermediateStops([
        { lat: 1, lng: 1 },
        { lat: 2, lng: 2 },
        { lat: 3, lng: 3 },
        { lat: 4, lng: 4 },
      ]),
    ).toThrow();
  });

  it('triggers T-30m reminder and T-15m re-dispatch accurately', () => {
    expect(shouldSendT30Reminder('2026-12-21T10:25:00.000Z', now, false)).toBe(true);
    expect(shouldSendT30Reminder('2026-12-21T10:25:00.000Z', now, true)).toBe(false);
    expect(shouldSendT30Reminder('2026-12-21T11:30:00.000Z', now, false)).toBe(false);

    expect(shouldRedispatchScheduledRide('2026-12-21T10:10:00.000Z', false, now)).toBe(true);
    expect(shouldRedispatchScheduledRide('2026-12-21T10:10:00.000Z', true, now)).toBe(false);
  });

  it('aggregates coarse heatmap polygons without exposing raw GPS points', () => {
    const result = aggregateCoarseHeatmap([
      { lat: 17.44123, lng: 78.34891 },
      { lat: 17.44567, lng: 78.34111 },
      { lat: 17.44901, lng: 78.34222 },
    ]);
    expect(result.ttlSec).toBe(60);
    expect(result.cells).toHaveLength(1);
    expect(result.cells[0]).toMatchObject({
      demandCount: 3,
      demandLevel: 'medium',
    });
    expect(result.cells[0].polygon).toHaveLength(6);
    expect(result.cells[0].centerLat).not.toBe(17.44123);
  });
});

describe('ride-scheduling P1.3 additions', () => {
  const nowMs = new Date('2026-12-23T04:15:00.000Z').getTime(); // Wed 09:45 IST

  it('resolves scheduling config defaults and clamps overrides', () => {
    expect(resolveRideSchedulingConfig({})).toEqual({
      promoteLeadMinutes: 30,
      tickIntervalMs: 30_000,
      heatmapCacheTtlSeconds: 180,
      heatmapMinCellCount: 5,
    });
    expect(
      resolveRideSchedulingConfig({
        RIDE_SCHEDULED_PROMOTE_LEAD_MINUTES: '999',
        RIDE_HEATMAP_MIN_CELL_COUNT: '0',
        RIDE_HEATMAP_CACHE_TTL_SECONDS: '10',
      }),
    ).toEqual({
      promoteLeadMinutes: 120,
      tickIntervalMs: 30_000,
      heatmapCacheTtlSeconds: 30,
      heatmapMinCellCount: 1,
    });
  });

  it('sends T-10 reminders only inside the final 10 minutes and once', () => {
    expect(shouldSendT10Reminder('2026-12-23T04:24:00.000Z', nowMs, false)).toBe(true);
    expect(shouldSendT10Reminder('2026-12-23T04:24:00.000Z', nowMs, true)).toBe(false);
    expect(shouldSendT10Reminder('2026-12-23T04:40:00.000Z', nowMs, false)).toBe(false);
    expect(shouldSendT10Reminder('2026-12-23T04:10:00.000Z', nowMs, false)).toBe(false);
  });

  it('builds ranked shift suggestions from demand + earnings rows', () => {
    const rows = buildRideShiftSuggestions({
      demandAts: [
        '2026-12-23T01:00:00.000Z',
        '2026-12-23T01:30:00.000Z',
        '2026-12-23T01:45:00.000Z',
        '2026-12-21T15:00:00.000Z',
      ],
      earnings: [
        { completedAt: '2026-12-23T01:10:00.000Z', riderFareNetPaise: 60000 },
        { completedAt: '2026-12-23T01:20:00.000Z', riderFareNetPaise: 40000 },
      ],
    });
    expect(rows[0]).toMatchObject({
      dayOfWeek: 3,
      hourIst: 6,
      windowLabel: '06:00–09:00',
      demandCount: 3,
      completedCount: 2,
      avgNetEarningsPaise: 50000,
      expectedEarningsPaise: 150000,
    });
    expect(rows[1]).toMatchObject({ dayOfWeek: 1, hourIst: 18, demandCount: 1, completedCount: 0 });
  });
});
