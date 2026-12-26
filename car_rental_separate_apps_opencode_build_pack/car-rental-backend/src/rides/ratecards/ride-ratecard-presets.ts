import type { RideVehicleClass } from '../contracts/ride-domain';
import type { RideZoneTier } from '../zones/ride-zone.rules';
import type { NormalizedRateCardPricing } from './ride-ratecard.rules';

/**
 * Tier 1 / Tier 2 / Tier 3 rate-card presets (Phase 1.2).
 * Values are integer paise within the published India benchmark ranges from the
 * strategy spec (bike/auto/cab base + per-km/min). taxPct stays 0 until CA/GST
 * sign-off; platformFeePaise stays 300 (Rs 3 locked fee). Review with finance
 * before enabling live zones.
 */
export type RideRateCardTierPreset = NormalizedRateCardPricing;

const NIGHT = { start: '22:00', end: '05:00' };

export const RIDE_RATE_CARD_TIER_PRESETS: Record<
  RideZoneTier,
  Record<RideVehicleClass, RideRateCardTierPreset>
> = {
  tier_1: {
    SCOOTY: {
      baseFarePaise: 2000, includedKm: 2, perKmPaise: 900, perMinPaise: 100, minFarePaise: 2500,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 100,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    BIKE_LITE: {
      baseFarePaise: 1600, includedKm: 2, perKmPaise: 750, perMinPaise: 100, minFarePaise: 2000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 100,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    BIKE: {
      baseFarePaise: 2000, includedKm: 2, perKmPaise: 900, perMinPaise: 100, minFarePaise: 2500,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 100,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    E_AUTO: {
      baseFarePaise: 2600, includedKm: 2, perKmPaise: 1150, perMinPaise: 150, minFarePaise: 3000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    AUTO: {
      baseFarePaise: 3000, includedKm: 2, perKmPaise: 1300, perMinPaise: 150, minFarePaise: 3500,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    CAB_ECONOMY: {
      baseFarePaise: 6000, includedKm: 1, perKmPaise: 1400, perMinPaise: 150, minFarePaise: 7000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 350, platformFeePaise: 300, taxPct: 0,
    },
    CAB_MINI: {
      baseFarePaise: 7000, includedKm: 1, perKmPaise: 1600, perMinPaise: 150, minFarePaise: 8000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 400, platformFeePaise: 300, taxPct: 0,
    },
    CAB_PRIME: {
      baseFarePaise: 8000, includedKm: 1, perKmPaise: 2100, perMinPaise: 200, minFarePaise: 9000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 200,
      freePickupKm: 2, pickupPerKmPaise: 400, platformFeePaise: 300, taxPct: 0,
    },
    CAB_SUV: {
      baseFarePaise: 10000, includedKm: 1, perKmPaise: 3200, perMinPaise: 250, minFarePaise: 12000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 250,
      freePickupKm: 2, pickupPerKmPaise: 500, platformFeePaise: 300, taxPct: 0,
    },
  },
  tier_2: {
    SCOOTY: {
      baseFarePaise: 1800, includedKm: 2, perKmPaise: 850, perMinPaise: 100, minFarePaise: 2300,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 100,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    BIKE_LITE: {
      baseFarePaise: 1500, includedKm: 2, perKmPaise: 700, perMinPaise: 100, minFarePaise: 1900,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 100,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    BIKE: {
      baseFarePaise: 1800, includedKm: 2, perKmPaise: 850, perMinPaise: 100, minFarePaise: 2300,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 100,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    E_AUTO: {
      baseFarePaise: 2400, includedKm: 2, perKmPaise: 1050, perMinPaise: 150, minFarePaise: 2800,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    AUTO: {
      baseFarePaise: 2800, includedKm: 2, perKmPaise: 1200, perMinPaise: 150, minFarePaise: 3200,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    CAB_ECONOMY: {
      baseFarePaise: 5500, includedKm: 1, perKmPaise: 1300, perMinPaise: 150, minFarePaise: 6500,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    CAB_MINI: {
      baseFarePaise: 6500, includedKm: 1, perKmPaise: 1500, perMinPaise: 150, minFarePaise: 7500,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 350, platformFeePaise: 300, taxPct: 0,
    },
    CAB_PRIME: {
      baseFarePaise: 7500, includedKm: 1, perKmPaise: 2000, perMinPaise: 200, minFarePaise: 8500,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 200,
      freePickupKm: 2, pickupPerKmPaise: 350, platformFeePaise: 300, taxPct: 0,
    },
    CAB_SUV: {
      baseFarePaise: 9500, includedKm: 1, perKmPaise: 3000, perMinPaise: 250, minFarePaise: 11500,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 250,
      freePickupKm: 2, pickupPerKmPaise: 450, platformFeePaise: 300, taxPct: 0,
    },
  },
  tier_3: {
    SCOOTY: {
      baseFarePaise: 1700, includedKm: 2, perKmPaise: 800, perMinPaise: 100, minFarePaise: 2200,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 100,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    BIKE_LITE: {
      baseFarePaise: 1400, includedKm: 2, perKmPaise: 650, perMinPaise: 100, minFarePaise: 1800,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 100,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    BIKE: {
      baseFarePaise: 1700, includedKm: 2, perKmPaise: 800, perMinPaise: 100, minFarePaise: 2200,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 100,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    E_AUTO: {
      baseFarePaise: 2200, includedKm: 2, perKmPaise: 950, perMinPaise: 150, minFarePaise: 2600,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    AUTO: {
      baseFarePaise: 2500, includedKm: 2, perKmPaise: 1100, perMinPaise: 150, minFarePaise: 3000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    CAB_ECONOMY: {
      baseFarePaise: 5000, includedKm: 1, perKmPaise: 1200, perMinPaise: 150, minFarePaise: 6000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    CAB_MINI: {
      baseFarePaise: 6000, includedKm: 1, perKmPaise: 1400, perMinPaise: 150, minFarePaise: 7000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 150,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    CAB_PRIME: {
      baseFarePaise: 7000, includedKm: 1, perKmPaise: 1900, perMinPaise: 200, minFarePaise: 8000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 200,
      freePickupKm: 2, pickupPerKmPaise: 300, platformFeePaise: 300, taxPct: 0,
    },
    CAB_SUV: {
      baseFarePaise: 9000, includedKm: 1, perKmPaise: 2800, perMinPaise: 250, minFarePaise: 11000,
      nightWindow: NIGHT, nightMultiplierBps: 12500, waitingFreeMinutes: 5, waitingPerMinPaise: 250,
      freePickupKm: 2, pickupPerKmPaise: 400, platformFeePaise: 300, taxPct: 0,
    },
  },
};

export const RIDE_RATE_CARD_PRESET_TIERS: RideZoneTier[] = ['tier_1', 'tier_2', 'tier_3'];
export const RIDE_RATE_CARD_PRESET_CLASSES: RideVehicleClass[] = [
  'SCOOTY',
  'BIKE_LITE',
  'BIKE',
  'E_AUTO',
  'AUTO',
  'CAB_ECONOMY',
  'CAB_MINI',
  'CAB_PRIME',
  'CAB_SUV',
];

/**
 * Deterministic version-1 seed records for a tier (or all tiers). rateCardId is
 * stable (`rc_<tier>_<class>`) so the seed script can upsert with
 * `$setOnInsert` without overwriting admin-created newer versions.
 */
export function buildRateCardSeedRecords(input: { companyId: string; tier?: RideZoneTier | 'all' }) {
  const companyId = String(input.companyId || '').trim();
  if (!companyId) throw new Error('companyId is required');
  const tiers: RideZoneTier[] =
    input.tier && input.tier !== 'all'
      ? [input.tier]
      : [...RIDE_RATE_CARD_PRESET_TIERS];
  const records: Array<Record<string, any>> = [];
  for (const tier of tiers) {
    for (const vehicleClass of RIDE_RATE_CARD_PRESET_CLASSES) {
      records.push({
        rateCardId: `rc_${tier}_${vehicleClass.toLowerCase()}`,
        version: 1,
        companyId,
        currency: 'INR',
        cityTier: tier,
        vehicleClass,
        active: true,
        ...RIDE_RATE_CARD_TIER_PRESETS[tier][vehicleClass],
        nightWindow: { ...RIDE_RATE_CARD_TIER_PRESETS[tier][vehicleClass].nightWindow },
      });
    }
  }
  return records;
}
