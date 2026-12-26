/**
 * Pure commission slab rules (captain daily slabs).
 *
 * Locked v1 defaults: trips 1-10 = 15%, 11-15 = 12%, 16+ = 10% (marginal per
 * trip number, per IST day). Slabs are validated, versioned and snapshotted on
 * each trip at completion; a commission-free-day activation overrides to 0 bps.
 */

export const COMMISSION_SLAB_MODES = ['marginal_per_ride', 'whole_day_retroactive'] as const;
export type CommissionSlabMode = (typeof COMMISSION_SLAB_MODES)[number];

export const DEFAULT_COMMISSION_SLAB_MODE: CommissionSlabMode = 'marginal_per_ride';

export interface CommissionSlabTier {
  fromRide: number;
  toRide: number | null;
  rateBps: number;
}

export const DEFAULT_COMMISSION_SLABS: readonly CommissionSlabTier[] = [
  { fromRide: 1, toRide: 10, rateBps: 1500 },
  { fromRide: 11, toRide: 15, rateBps: 1200 },
  { fromRide: 16, toRide: null, rateBps: 1000 },
];

export interface CommissionSlabResolution {
  rateBps: number;
  slabIndex: number | null;
  slab: CommissionSlabTier | null;
  mode: CommissionSlabMode;
  tripNumber: number;
  freeDayActive: boolean;
  overrideReason?: 'commission_free_day';
}

export interface CommissionSnapshot extends CommissionSlabResolution {
  configId?: string;
  configVersion?: number;
  effectiveFrom?: string;
}

function int(value: unknown): number | null {
  const num = Number(value);
  return Number.isInteger(num) ? num : null;
}

/**
 * Validate + normalize slab tiers. Throws Error with a deterministic message
 * for overlapping/gapped tiers, invalid rates, or missing open-ended last tier.
 */
export function normalizeCommissionSlabs(input: unknown): CommissionSlabTier[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error('slabs must be a non-empty array');
  }
  if (input.length > 12) {
    throw new Error('slabs must contain at most 12 tiers');
  }
  const tiers: CommissionSlabTier[] = input.map((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      throw new Error(`slab[${index}] must be an object`);
    }
    const src = raw as Record<string, unknown>;
    const fromRide = int(src.fromRide);
    if (fromRide === null || fromRide < 1) {
      throw new Error(`slab[${index}].fromRide must be an integer >= 1`);
    }
    let toRide: number | null;
    if (src.toRide === null || src.toRide === undefined) {
      toRide = null;
    } else {
      toRide = int(src.toRide);
      if (toRide === null || toRide < fromRide) {
        throw new Error(`slab[${index}].toRide must be null or an integer >= fromRide`);
      }
    }
    const rateBps = int(src.rateBps);
    if (rateBps === null || rateBps < 0 || rateBps > 10_000) {
      throw new Error(`slab[${index}].rateBps must be an integer between 0 and 10000`);
    }
    return { fromRide, toRide, rateBps };
  });
  tiers.sort((a, b) => a.fromRide - b.fromRide);
  if (tiers[0].fromRide !== 1) {
    throw new Error('slabs must start at fromRide = 1');
  }
  for (let i = 0; i < tiers.length; i += 1) {
    const current = tiers[i];
    const isLast = i === tiers.length - 1;
    if (!isLast) {
      if (current.toRide === null) {
        throw new Error(`slab[${i}] must have a finite toRide (only the last slab is open-ended)`);
      }
      if (tiers[i + 1].fromRide !== current.toRide + 1) {
        throw new Error(
          `slab[${i + 1}] must start at ${current.toRide + 1} to stay contiguous without gaps or overlaps`,
        );
      }
    } else if (current.toRide !== null) {
      throw new Error('the last slab must have toRide = null (open-ended)');
    }
  }
  return tiers;
}

export function resolveCommissionRate(input: {
  slabs?: readonly CommissionSlabTier[];
  mode?: CommissionSlabMode;
  tripNumber: number;
  freeDayActive?: boolean;
}): CommissionSlabResolution {
  const tripNumber = int(input?.tripNumber);
  if (tripNumber === null || tripNumber < 1) {
    throw new Error('tripNumber must be an integer >= 1');
  }
  const mode = input?.mode ?? DEFAULT_COMMISSION_SLAB_MODE;
  if (!(COMMISSION_SLAB_MODES as readonly string[]).includes(mode)) {
    throw new Error(`Unknown commission slab mode '${String(mode)}'`);
  }
  if (input?.freeDayActive === true) {
    return {
      rateBps: 0,
      slabIndex: null,
      slab: null,
      mode,
      tripNumber,
      freeDayActive: true,
      overrideReason: 'commission_free_day',
    };
  }
  const slabs =
    input?.slabs === undefined ? [...DEFAULT_COMMISSION_SLABS] : normalizeCommissionSlabs(input.slabs);
  const slabIndex = slabs.findIndex(
    (tier) => tripNumber >= tier.fromRide && (tier.toRide === null || tripNumber <= tier.toRide),
  );
  if (slabIndex < 0) {
    throw new Error(`No commission slab matches trip number ${tripNumber}`);
  }
  const slab = slabs[slabIndex];
  return {
    rateBps: slab.rateBps,
    slabIndex,
    slab: { ...slab },
    mode,
    tripNumber,
    freeDayActive: false,
  };
}

export function buildCommissionSnapshot(input: {
  slabs?: readonly CommissionSlabTier[];
  mode?: CommissionSlabMode;
  tripNumber: number;
  freeDayActive?: boolean;
  configId?: string;
  configVersion?: number;
  effectiveFrom?: Date | string;
}): CommissionSnapshot {
  const resolution = resolveCommissionRate(input);
  const effectiveFrom =
    input.effectiveFrom instanceof Date
      ? input.effectiveFrom.toISOString()
      : input.effectiveFrom
        ? String(input.effectiveFrom)
        : undefined;
  return {
    ...resolution,
    ...(input.configId ? { configId: input.configId } : {}),
    ...(input.configVersion !== undefined ? { configVersion: input.configVersion } : {}),
    ...(effectiveFrom ? { effectiveFrom } : {}),
  };
}

/** Half-up integer paise commission for a base amount and bps rate. */
export function previewCommissionPaise(commissionBasePaise: number, rateBps: number): number {
  const base = Number(commissionBasePaise);
  if (!Number.isSafeInteger(base) || base < 0) {
    throw new Error('commissionBasePaise must be a non-negative integer paise amount');
  }
  const rate = int(rateBps);
  if (rate === null || rate < 0 || rate > 10_000) {
    throw new Error('rateBps must be an integer between 0 and 10000');
  }
  return Math.floor((base * rate + 5000) / 10_000);
}

export function validateCommissionSlabMode(value: unknown): CommissionSlabMode {
  const mode = String(value ?? '').trim() as CommissionSlabMode;
  if (!(COMMISSION_SLAB_MODES as readonly string[]).includes(mode)) {
    throw new Error(`mode must be one of ${COMMISSION_SLAB_MODES.join(', ')}`);
  }
  return mode;
}
