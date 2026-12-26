import {
  DEFAULT_COMMISSION_SLABS,
  buildCommissionSnapshot,
  normalizeCommissionSlabs,
  previewCommissionPaise,
  resolveCommissionRate,
  validateCommissionSlabMode,
} from './commission-slabs.rules';

describe('commission-slabs.rules (locked v1 daily slabs)', () => {
  it('resolves the locked marginal slabs 1-10 / 11-15 / 16+', () => {
    expect(resolveCommissionRate({ tripNumber: 1 }).rateBps).toBe(1500);
    expect(resolveCommissionRate({ tripNumber: 10 }).rateBps).toBe(1500);
    expect(resolveCommissionRate({ tripNumber: 11 }).rateBps).toBe(1200);
    expect(resolveCommissionRate({ tripNumber: 15 }).rateBps).toBe(1200);
    expect(resolveCommissionRate({ tripNumber: 16 }).rateBps).toBe(1000);
    expect(resolveCommissionRate({ tripNumber: 250 }).rateBps).toBe(1000);
    expect(DEFAULT_COMMISSION_SLABS.map((slab) => slab.rateBps)).toEqual([1500, 1200, 1000]);
  });

  it('free-day activation overrides any slab to 0 bps with explicit reason', () => {
    const result = resolveCommissionRate({ tripNumber: 5, freeDayActive: true });
    expect(result).toMatchObject({
      rateBps: 0,
      slab: null,
      slabIndex: null,
      freeDayActive: true,
      overrideReason: 'commission_free_day',
    });
  });

  it('validates contiguous slabs and rejects gaps, overlaps, bad rates and closed tail', () => {
    expect(
      normalizeCommissionSlabs([
        { fromRide: 1, toRide: 10, rateBps: 1500 },
        { fromRide: 11, toRide: null, rateBps: 1000 },
      ]),
    ).toHaveLength(2);
    expect(() => normalizeCommissionSlabs([])).toThrow(/non-empty/);
    expect(() => normalizeCommissionSlabs([{ fromRide: 2, toRide: null, rateBps: 1500 }])).toThrow(/start at fromRide = 1/);
    expect(() =>
      normalizeCommissionSlabs([
        { fromRide: 1, toRide: 10, rateBps: 1500 },
        { fromRide: 12, toRide: null, rateBps: 1000 },
      ]),
    ).toThrow(/contiguous/);
    expect(() =>
      normalizeCommissionSlabs([
        { fromRide: 1, toRide: 10, rateBps: 1500 },
        { fromRide: 10, toRide: null, rateBps: 1000 },
      ]),
    ).toThrow(/contiguous/);
    expect(() =>
      normalizeCommissionSlabs([
        { fromRide: 1, toRide: 10, rateBps: 1500 },
        { fromRide: 11, toRide: 20, rateBps: 1000 },
      ]),
    ).toThrow(/open-ended/);
    expect(() => normalizeCommissionSlabs([{ fromRide: 1, toRide: null, rateBps: 10001 }])).toThrow(/between 0 and 10000/);
    expect(() => normalizeCommissionSlabs([{ fromRide: 1, toRide: null, rateBps: 10.5 }])).toThrow(/between 0 and 10000/);
  });

  it('builds immutable snapshots and previews half-up paise commission', () => {
    const snapshot = buildCommissionSnapshot({
      tripNumber: 12,
      configId: 'cslab_1',
      configVersion: 3,
      effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(snapshot).toMatchObject({
      rateBps: 1200,
      mode: 'marginal_per_ride',
      configId: 'cslab_1',
      configVersion: 3,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
    });
    expect(previewCommissionPaise(10000, 1500)).toBe(1500);
    expect(previewCommissionPaise(333, 1500)).toBe(50);
    expect(previewCommissionPaise(10000, 0)).toBe(0);
    expect(() => previewCommissionPaise(-1, 1500)).toThrow();
    expect(validateCommissionSlabMode('whole_day_retroactive')).toBe('whole_day_retroactive');
    expect(() => validateCommissionSlabMode('weird')).toThrow();
    expect(() => resolveCommissionRate({ tripNumber: 0 })).toThrow();
  });
});
