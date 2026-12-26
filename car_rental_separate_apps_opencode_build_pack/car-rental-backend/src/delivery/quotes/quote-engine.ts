import { BadRequestException } from '@nestjs/common';
import type { DeliveryCancellationRuleDto, LineItemDto } from '../contracts/common.dto';

/**
 * Pure transparent delivery quote formula engine (Chunk 2.4).
 *
 *   subtotal = Base fare
 *            + max(distanceKm, minKm) * perKm
 *            + weight slab fee
 *            + volume slab fee
 *            + loading / helper (when loadingHelp)
 *            + fragile / cold-chain fees (when selected)
 *            + night slot fee (when pickupSlotAt is in night window)
 *   tax = subtotal * taxPct / 100
 *   total = subtotal + tax
 *
 * All amounts are rounded to paise (2 decimals) and clamped non-negative.
 */

export interface QuoteSlab {
  upToKg: number;
  fee: number;
}

export interface QuotePricingRule {
  ruleId?: string;
  zoneId?: string;
  companyId?: string;
  vehicleClass?: string;
  baseFare: number;
  perKm: number;
  minKm?: number;
  weightSlabs?: QuoteSlab[];
  volumeSlabs?: QuoteSlab[];
  loadingFee?: number;
  helperFee?: number;
  waitingFeePerMin?: number;
  fragileFee?: number;
  coldChainFee?: number;
  nightFee?: number;
  platformFee?: number;
  taxPct?: number;
  commissionPct?: number;
  cancellationPolicy?: DeliveryCancellationRuleDto[];
  activeFrom?: string | Date;
  activeTo?: string | Date;
  active?: boolean;
}

export interface QuoteParcelSnapshot {
  category?: string;
  description?: string;
  weightKg: number;
  volumeCbm: number;
  quantity?: number;
  dimensionsCm?: { lengthCm: number; widthCm: number; heightCm: number };
  declaredValue?: number;
  fragile?: boolean;
  coldChain?: boolean;
  loadingHelp?: boolean;
  prohibitedAttestation?: boolean;
}

export interface QuoteEngineInput {
  distanceKm: number;
  rule: QuotePricingRule;
  parcel: QuoteParcelSnapshot;
  pickupSlotAt?: string | Date;
  env?: NodeJS.ProcessEnv;
}

export interface QuoteInsuranceDisclosure {
  active: false;
  disclosure: string;
  declaredValue?: number;
}

export interface QuoteCalculation {
  lineItems: LineItemDto[];
  subtotal: number;
  taxPct: number;
  tax: number;
  total: number;
  riderPayoutPreview: number;
  cancellationSchedule: DeliveryCancellationRuleDto[];
  insurance: QuoteInsuranceDisclosure;
  applied: {
    distanceKm: number;
    minKm: number;
    billableKm: number;
    weightSlab?: QuoteSlab;
    volumeSlab?: QuoteSlab;
    nightSlot: boolean;
    loadingHelp: boolean;
    fragile: boolean;
    coldChain: boolean;
  };
}

export const DEFAULT_DELIVERY_CANCELLATION_POLICY: DeliveryCancellationRuleDto[] = [
  { stage: 'before_assign', feeType: 'none' },
  { stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 },
  { stage: 'after_pickup', feeType: 'not_allowed' },
];

export function money(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : Math.max(0, rounded);
}

export function nonNegative(value: unknown, fallback = 0): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

function normalizeSlabs(raw: unknown): QuoteSlab[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry: any) => ({
      upToKg: Number(entry?.upToKg),
      fee: Number(entry?.fee),
    }))
    .filter((entry) => Number.isFinite(entry.upToKg) && entry.upToKg >= 0 && Number.isFinite(entry.fee))
    .map((entry) => ({ upToKg: entry.upToKg, fee: Math.max(0, entry.fee) }))
    .sort((a, b) => a.upToKg - b.upToKg);
}

/** Pick the smallest slab whose upToKg >= value; throws clearly when value exceeds all configured slabs. */
export function selectSlab(slabsRaw: unknown, value: number, kind: 'weight' | 'volume'): QuoteSlab | null {
  const slabs = normalizeSlabs(slabsRaw);
  if (slabs.length === 0) return null;
  const match = slabs.find((slab) => value <= slab.upToKg + 1e-9);
  if (!match) {
    const max = slabs[slabs.length - 1].upToKg;
    throw new BadRequestException(
      `No ${kind} slab configured for ${value} ${kind === 'weight' ? 'kg' : 'cbm'} (max ${max})`,
    );
  }
  return match;
}

function envNumber(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Night window check in IST (or DELIVERY_TZ_OFFSET_MINUTES). Default 22:00–06:00;
 * start inclusive, end exclusive; supports windows wrapping midnight.
 */
export function isNightPickup(slot: string | Date | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!slot) return false;
  const date = slot instanceof Date ? slot : new Date(slot);
  if (Number.isNaN(date.getTime())) return false;
  const offsetMinutes = envNumber(env, 'DELIVERY_TZ_OFFSET_MINUTES', 330);
  const localMinutes = (((date.getUTCHours() * 60 + date.getUTCMinutes() + offsetMinutes) % 1440) + 1440) % 1440;
  const hour = localMinutes / 60;
  const rawStart = Math.trunc(envNumber(env, 'DELIVERY_NIGHT_START_HOUR', 22));
  const rawEnd = Math.trunc(envNumber(env, 'DELIVERY_NIGHT_END_HOUR', 6));
  const start = rawStart >= 0 && rawStart <= 23 ? rawStart : 22;
  const end = rawEnd >= 0 && rawEnd <= 24 ? rawEnd : 6;
  if (start === end) return false;
  if (start > end) return hour >= start || hour < end;
  return hour >= start && hour < end;
}

function normalizeCancellationPolicy(policy: unknown): DeliveryCancellationRuleDto[] {
  if (!Array.isArray(policy) || policy.length === 0) {
    return DEFAULT_DELIVERY_CANCELLATION_POLICY.map((rule) => ({ ...rule }));
  }
  const stages = new Set(['before_assign', 'after_assign_before_pickup', 'after_pickup']);
  const feeTypes = new Set(['none', 'flat', 'percent_base', 'not_allowed']);
  const seen = new Set<string>();
  const out: DeliveryCancellationRuleDto[] = [];
  for (const raw of policy as any[]) {
    const stage = String(raw?.stage || '');
    const feeType = String(raw?.feeType || '');
    if (!stages.has(stage) || !feeTypes.has(feeType) || seen.has(stage)) continue;
    seen.add(stage);
    const item: DeliveryCancellationRuleDto = { stage: stage as DeliveryCancellationRuleDto['stage'], feeType: feeType as DeliveryCancellationRuleDto['feeType'] };
    if (raw?.feeValue !== undefined && raw?.feeValue !== null && Number.isFinite(Number(raw.feeValue))) {
      item.feeValue = money(Number(raw.feeValue));
    }
    out.push(item);
  }
  return out.length ? out : DEFAULT_DELIVERY_CANCELLATION_POLICY.map((rule) => ({ ...rule }));
}

function insuranceDisclosure(declaredValue: number | undefined): QuoteInsuranceDisclosure {
  const base =
    declaredValue !== undefined
      ? `Insurance not yet active — declared value ₹${declaredValue.toFixed(0)} is disclosed for transparency; coverage is pending legal sign-off (D8).`
      : 'Insurance not yet active — declared-value coverage is not in force yet (D8 pending legal sign-off).';
  return {
    active: false,
    disclosure: base,
    ...(declaredValue !== undefined ? { declaredValue } : {}),
  };
}

export function buildDeliveryQuote(input: QuoteEngineInput): QuoteCalculation {
  const distanceKm = Number(input.distanceKm);
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new BadRequestException('distanceKm must be a non-negative number');
  }
  const rule = input.rule ?? ({} as QuotePricingRule);
  const parcel = input.parcel ?? ({} as QuoteParcelSnapshot);
  const rawWeightKg = nonNegative(parcel.weightKg, 0);
  const rawVolumeCbm = nonNegative(parcel.volumeCbm, 0);
  const quantity = Math.max(1, Math.trunc(nonNegative(parcel.quantity, 1)));
  const dims = parcel.dimensionsCm;
  const volumetricPerItemKg =
    dims && dims.lengthCm > 0 && dims.widthCm > 0 && dims.heightCm > 0
      ? money((dims.lengthCm * dims.widthCm * dims.heightCm) / 5000)
      : 0;
  const billablePerItemKg = Math.max(rawWeightKg, volumetricPerItemKg);
  const weightKg = money(billablePerItemKg * quantity);
  const volumeCbm = Number((rawVolumeCbm * quantity).toFixed(4));
  const usedVolumetric = volumetricPerItemKg > rawWeightKg;
  const env = input.env ?? process.env;

  if (input.pickupSlotAt !== undefined && input.pickupSlotAt !== null) {
    const date = input.pickupSlotAt instanceof Date ? input.pickupSlotAt : new Date(input.pickupSlotAt);
    if (Number.isNaN(date.getTime())) throw new BadRequestException('pickupSlotAt must be a valid ISO date');
  }

  const baseFare = money(nonNegative(rule.baseFare));
  const perKm = nonNegative(rule.perKm);
  const minKm = nonNegative(rule.minKm, 0);
  const billableKm = Math.max(distanceKm, minKm);
  const distanceAmount = money(billableKm * perKm);
  const lineItems: LineItemDto[] = [
    { code: 'base_fare', label: 'Base fare', amount: baseFare },
    { code: 'distance', label: `Road distance (${billableKm.toFixed(2)} km × ₹${perKm}/km)`, amount: distanceAmount },
  ];
  let preTaxSubtotal = baseFare + distanceAmount;

  const weightSlab = selectSlab(rule.weightSlabs, weightKg, 'weight');
  if (weightSlab) {
    const amount = money(weightSlab.fee);
    const noteParts: string[] = [];
    if (quantity > 1) noteParts.push(`${quantity} pcs`);
    if (usedVolumetric) noteParts.push(`vol. ${weightKg.toFixed(2)} kg`);
    const suffix = noteParts.length ? ` · ${noteParts.join(', ')}` : '';
    lineItems.push({ code: 'weight_slab', label: `Weight slab (up to ${weightSlab.upToKg} kg${suffix})`, amount });
    preTaxSubtotal += amount;
  }
  const volumeSlab = selectSlab(rule.volumeSlabs, volumeCbm, 'volume');
  if (volumeSlab) {
    const amount = money(volumeSlab.fee);
    const volSuffix = quantity > 1 ? ` · ${quantity} pcs` : '';
    lineItems.push({ code: 'volume_slab', label: `Volume slab (up to ${volumeSlab.upToKg} cbm${volSuffix})`, amount });
    preTaxSubtotal += amount;
  }

  const loadingHelp = parcel.loadingHelp === true;
  if (loadingHelp) {
    const loadingFee = money(nonNegative(rule.loadingFee));
    if (loadingFee > 0) {
      lineItems.push({ code: 'loading_fee', label: 'Loading assistance', amount: loadingFee });
      preTaxSubtotal += loadingFee;
    }
    const helperFee = money(nonNegative(rule.helperFee));
    if (helperFee > 0) {
      lineItems.push({ code: 'helper_fee', label: 'Helper assistance', amount: helperFee });
      preTaxSubtotal += helperFee;
    }
  }
  const fragile = parcel.fragile === true;
  if (fragile) {
    const fragileFee = money(nonNegative(rule.fragileFee));
    if (fragileFee > 0) {
      lineItems.push({ code: 'fragile_fee', label: 'Fragile handling', amount: fragileFee });
      preTaxSubtotal += fragileFee;
    }
  }
  const coldChain = parcel.coldChain === true;
  if (coldChain) {
    const coldChainFee = money(nonNegative(rule.coldChainFee));
    if (coldChainFee > 0) {
      lineItems.push({ code: 'cold_chain_fee', label: 'Cold-chain handling', amount: coldChainFee });
      preTaxSubtotal += coldChainFee;
    }
  }
  const nightSlot = isNightPickup(input.pickupSlotAt, env);
  if (nightSlot) {
    const nightFee = money(nonNegative(rule.nightFee));
    if (nightFee > 0) {
      lineItems.push({ code: 'night_fee', label: 'Night slot fee', amount: nightFee });
      preTaxSubtotal += nightFee;
    }
  }
  const platformFee = money(nonNegative(rule.platformFee));
  if (platformFee > 0) {
    lineItems.push({ code: 'platform_fee', label: 'Platform fee', amount: platformFee });
    preTaxSubtotal += platformFee;
  }

  const subtotal = money(preTaxSubtotal);
  const taxPct = Math.min(100, nonNegative(rule.taxPct));
  const tax = money((subtotal * taxPct) / 100);
  if (tax > 0) {
    lineItems.push({ code: 'gst', label: `GST (${taxPct}%)`, amount: tax });
  }
  const total = money(subtotal + tax);
  const commissionPct = Math.min(100, nonNegative(rule.commissionPct));
  const riderPayoutPreview = money(subtotal * (1 - commissionPct / 100));
  const declaredValue =
    parcel.declaredValue !== undefined && parcel.declaredValue !== null && Number.isFinite(Number(parcel.declaredValue))
      ? money(Math.max(0, Number(parcel.declaredValue)))
      : undefined;

  return {
    lineItems,
    subtotal,
    taxPct,
    tax,
    total,
    riderPayoutPreview,
    cancellationSchedule: normalizeCancellationPolicy(rule.cancellationPolicy),
    insurance: insuranceDisclosure(declaredValue),
    applied: {
      distanceKm: money(distanceKm),
      minKm,
      billableKm: money(billableKm),
      ...(weightSlab ? { weightSlab } : {}),
      ...(volumeSlab ? { volumeSlab } : {}),
      nightSlot,
      loadingHelp,
      fragile,
      coldChain,
    },
  };
}
