import { BadRequestException } from '@nestjs/common';
import {
  RATE_CARD_DEFAULTS,
  isRateCardEffectiveAt,
  normalizeRateCardEffectiveWindow,
  normalizeRateCardNightWindow,
  normalizeRateCardScope,
  normalizeRateCardVehicleClass,
  normalizeRideRateCardPricing,
  pickActiveRateCard,
  rateCardWindowsOverlap,
} from './ride-ratecard.rules';
import {
  RIDE_RATE_CARD_PRESET_CLASSES,
  RIDE_RATE_CARD_PRESET_TIERS,
  RIDE_RATE_CARD_TIER_PRESETS,
  buildRateCardSeedRecords,
} from './ride-ratecard-presets';

describe('local rides rate card rules (Phase 1.2)', () => {
  it('requires exactly one scope (zoneId OR cityTier) and validates vehicle class', () => {
    expect(normalizeRateCardScope({ zoneId: ' zone_a ' })).toEqual({ zoneId: 'zone_a' });
    expect(normalizeRateCardScope({ cityTier: 'TIER_2' })).toEqual({ cityTier: 'tier_2' });
    expect(() => normalizeRateCardScope({ zoneId: 'zone_a', cityTier: 'tier_1' })).toThrow(BadRequestException);
    expect(() => normalizeRateCardScope({})).toThrow(BadRequestException);
    expect(() => normalizeRateCardScope({ zoneId: 'x'.repeat(121) })).toThrow(BadRequestException);
    expect(normalizeRateCardVehicleClass('cab_suv')).toBe('CAB_SUV');
    expect(() => normalizeRateCardVehicleClass('TRUCK')).toThrow(BadRequestException);
  });

  it('normalizes night window and effective date windows', () => {
    expect(normalizeRateCardNightWindow(undefined)).toEqual({ start: '22:00', end: '05:00' });
    expect(normalizeRateCardNightWindow({ start: '23:00', end: '04:30' })).toEqual({ start: '23:00', end: '04:30' });
    expect(() => normalizeRateCardNightWindow({ start: '24:00', end: '05:00' })).toThrow(BadRequestException);
    expect(() => normalizeRateCardNightWindow({ start: '22:00', end: '22:00' })).toThrow(BadRequestException);
    expect(() => normalizeRateCardNightWindow({ start: '22:00', end: '05:00', extra: 1 })).toThrow(BadRequestException);

    expect(normalizeRateCardEffectiveWindow({})).toEqual({});
    const window = normalizeRateCardEffectiveWindow({
      effectiveFrom: '2026-12-20T00:00:00.000Z',
      effectiveTo: '2027-01-01T00:00:00.000Z',
    });
    expect(window.effectiveFrom).toBeInstanceOf(Date);
    expect(window.effectiveTo).toBeInstanceOf(Date);
    expect(() =>
      normalizeRateCardEffectiveWindow({
        effectiveFrom: '2027-01-01T00:00:00.000Z',
        effectiveTo: '2027-01-01T00:00:00.000Z',
      }),
    ).toThrow(BadRequestException);
    expect(() => normalizeRateCardEffectiveWindow({ effectiveFrom: 'not-a-date' })).toThrow(BadRequestException);
  });

  it('normalizes pricing with locked defaults, bounds and base inheritance', () => {
    const first = normalizeRideRateCardPricing({
      baseFarePaise: 2000,
      perKmPaise: 900,
      minFarePaise: 2500,
    });
    expect(first).toEqual({
      baseFarePaise: 2000,
      includedKm: 0,
      perKmPaise: 900,
      perMinPaise: 0,
      minFarePaise: 2500,
      nightWindow: { start: '22:00', end: '05:00' },
      nightMultiplierBps: RATE_CARD_DEFAULTS.nightMultiplierBps,
      waitingFreeMinutes: 5,
      waitingPerMinPaise: 0,
      freePickupKm: 2,
      pickupPerKmPaise: 0,
      platformFeePaise: 300,
      taxPct: 0,
    });
    expect(() => normalizeRideRateCardPricing({ baseFarePaise: 2000 })).toThrow(/perKmPaise.*required/);
    expect(() =>
      normalizeRideRateCardPricing({ baseFarePaise: 2000, perKmPaise: 900, minFarePaise: 2500, perMinPaise: 1.5 }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideRateCardPricing({ baseFarePaise: 2000, perKmPaise: -1, minFarePaise: 2500 }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideRateCardPricing({ baseFarePaise: 2000, perKmPaise: 900, minFarePaise: 2500, taxPct: 101 }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideRateCardPricing({ baseFarePaise: 2000, perKmPaise: 900, minFarePaise: 2500, nightMultiplierBps: 9000 }),
    ).toThrow(BadRequestException);

    const next = normalizeRideRateCardPricing({ baseFarePaise: 2200 }, first);
    expect(next.baseFarePaise).toBe(2200);
    expect(next.perKmPaise).toBe(900);
    expect(next.minFarePaise).toBe(2500);
    expect(next.nightWindow).toEqual({ start: '22:00', end: '05:00' });
  });

  it('checks effective half-open windows, overlap, and zone > tier resolution', () => {
    const a = { effectiveFrom: new Date('2026-12-01T00:00:00Z'), effectiveTo: new Date('2027-01-01T00:00:00Z') };
    const b = { effectiveFrom: new Date('2027-01-01T00:00:00Z'), effectiveTo: new Date('2027-02-01T00:00:00Z') };
    const c = { effectiveFrom: new Date('2026-12-15T00:00:00Z') };
    expect(rateCardWindowsOverlap(a, b)).toBe(false);
    expect(rateCardWindowsOverlap(a, c)).toBe(true);
    expect(rateCardWindowsOverlap({}, {})).toBe(true);

    const card = { active: true, effectiveFrom: '2026-12-01T00:00:00Z', effectiveTo: '2027-01-01T00:00:00Z' };
    expect(isRateCardEffectiveAt(card, new Date('2026-11-30T23:59:59Z'))).toBe(false);
    expect(isRateCardEffectiveAt(card, new Date('2026-12-01T00:00:00Z'))).toBe(true);
    expect(isRateCardEffectiveAt(card, new Date('2027-01-01T00:00:00Z'))).toBe(false);
    expect(isRateCardEffectiveAt({ active: false, effectiveFrom: '2026-12-01T00:00:00Z' }, new Date('2026-12-05T00:00:00Z'))).toBe(false);

    const cards = [
      { rateCardId: 'rc_tier', version: 3, cityTier: 'tier_1', vehicleClass: 'BIKE', active: true, effectiveFrom: '2026-01-01T00:00:00Z' },
      { rateCardId: 'rc_zone', version: 1, zoneId: 'zone_a', vehicleClass: 'BIKE', active: true, effectiveFrom: '2026-01-01T00:00:00Z' },
      { rateCardId: 'rc_old', version: 1, zoneId: 'zone_a', vehicleClass: 'BIKE', active: true, effectiveFrom: '2025-01-01T00:00:00Z', effectiveTo: '2026-01-01T00:00:00Z' },
      { rateCardId: 'rc_inactive', version: 9, zoneId: 'zone_a', vehicleClass: 'BIKE', active: false },
      { rateCardId: 'rc_auto', version: 1, zoneId: 'zone_a', vehicleClass: 'AUTO', active: true },
    ];
    const at = new Date('2026-12-20T00:00:00Z');
    expect(pickActiveRateCard(cards, { zoneId: 'zone_a', cityTier: 'tier_1', vehicleClass: 'BIKE', at })?.rateCardId).toBe('rc_zone');
    expect(pickActiveRateCard(cards, { zoneId: 'zone_other', cityTier: 'tier_1', vehicleClass: 'BIKE', at })?.rateCardId).toBe('rc_tier');
    expect(pickActiveRateCard(cards, { zoneId: 'zone_a', cityTier: 'tier_1', vehicleClass: 'CAB_SUV', at })).toBeNull();
  });

  it('locks Tier 1/2/3 presets for all 9 classes and builds deterministic seed records', () => {
    expect(RIDE_RATE_CARD_PRESET_TIERS).toEqual(['tier_1', 'tier_2', 'tier_3']);
    expect(RIDE_RATE_CARD_PRESET_CLASSES).toEqual([
      'SCOOTY',
      'BIKE_LITE',
      'BIKE',
      'E_AUTO',
      'AUTO',
      'CAB_ECONOMY',
      'CAB_MINI',
      'CAB_PRIME',
      'CAB_SUV',
    ]);
    for (const tier of RIDE_RATE_CARD_PRESET_TIERS) {
      for (const cls of RIDE_RATE_CARD_PRESET_CLASSES) {
        const preset = RIDE_RATE_CARD_TIER_PRESETS[tier][cls];
        const expectedFee = cls.startsWith('CAB_') ? 600 : 300;
        expect(preset.platformFeePaise).toBe(expectedFee);
        expect(preset.taxPct).toBe(0);
        expect(preset.pickupPerKmPaise).toBeGreaterThan(0);
        expect(normalizeRideRateCardPricing(preset)).toEqual(preset);
      }
    }
    const all = buildRateCardSeedRecords({ companyId: 'comp_a', tier: 'all' });
    expect(all).toHaveLength(27);
    expect(all[0]).toMatchObject({
      rateCardId: 'rc_tier_1_scooty',
      version: 1,
      companyId: 'comp_a',
      currency: 'INR',
      cityTier: 'tier_1',
      vehicleClass: 'SCOOTY',
      active: true,
    });
    const tier3 = buildRateCardSeedRecords({ companyId: 'comp_a', tier: 'tier_3' });
    expect(tier3).toHaveLength(9);
    expect(tier3.every((record) => record.cityTier === 'tier_3')).toBe(true);
    expect(() => buildRateCardSeedRecords({ companyId: '' })).toThrow();
  });
});
