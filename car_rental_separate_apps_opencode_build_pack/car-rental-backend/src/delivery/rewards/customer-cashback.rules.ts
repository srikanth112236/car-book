import { createHash } from 'node:crypto';

/**
 * Pure customer monthly cashback rules.
 *
 * Locked v2 matrix (per customer, per IST calendar month):
 * - Unlock after >= 10 completed, payment-settled rides in the month.
 * - Cashback is applied only on rides 11-15 (up to 5 installments).
 * - Pass + >= 10 rides each >= Rs 130 -> Rs 250 (5 x Rs 50)
 * - No Pass + >= 10 rides each >= Rs 130 -> Rs 150 (5 x Rs 30)
 * - Pass + >= 10 rides (any fare) -> Rs 150 fallback (5 x Rs 30)
 * - No Pass + >= 10 rides (any fare) -> Rs 100 (5 x Rs 20)
 * - Unused installments expire at IST month-end when settleRemainderAtMonthEnd is off (default).
 */

export interface CustomerCashbackTier {
  ruleId?: string;
  code: string;
  title: string;
  description?: string;
  requiresPass: boolean;
  minRideFarePaise: number;
  minRides: number;
  rewardValuePaise: number;
  maxRides: number;
  installmentPaise?: number;
  active?: boolean;
  displayOrder?: number;
}

export interface CustomerCashbackRideFact {
  rideId?: string;
  farePaise: number;
  passActive: boolean;
}

export interface CustomerCashbackForRidesResolution extends CustomerCashbackResolution {
  passRideCount: number;
  passValueRideCount: number;
  totalRideCount: number;
  totalValueRideCount: number;
  tierProgress: Record<
    string,
    {
      eligible: boolean;
      qualifyingRides: number;
      ridesNeeded: number;
    }
  >;
}

export interface CustomerCashbackRedemption {
  rideId: string;
  amountPaise: number;
  status: 'reserved' | 'redeemed' | 'reversed';
  reservedAt?: Date | string;
  redeemedAt?: Date | string;
  reversedAt?: Date | string;
  reversedReason?: string;
}

export const DEFAULT_CUSTOMER_CASHBACK_TIERS: readonly CustomerCashbackTier[] = [
  {
    code: 'CASHBACK_PASS_VALUE',
    title: '₹250 cashback with Pass',
    description: 'Pass active + 10 rides each worth ₹130 or more. Applied on rides 11–15.',
    requiresPass: true,
    minRideFarePaise: 13_000,
    minRides: 10,
    rewardValuePaise: 25_000,
    maxRides: 5,
    installmentPaise: 5_000,
    displayOrder: 1,
  },
  {
    code: 'CASHBACK_PASS_ANY',
    title: '₹150 cashback with Pass',
    description: 'Pass active + 10 rides (any fare). Applied on rides 11–15.',
    requiresPass: true,
    minRideFarePaise: 0,
    minRides: 10,
    rewardValuePaise: 15_000,
    maxRides: 5,
    installmentPaise: 3_000,
    displayOrder: 2,
  },
  {
    code: 'CASHBACK_NOPASS_VALUE',
    title: '₹150 cashback on ₹130+ rides',
    description: '10 rides each worth ₹130 or more, no Pass needed. Applied on rides 11–15.',
    requiresPass: false,
    minRideFarePaise: 13_000,
    minRides: 10,
    rewardValuePaise: 15_000,
    maxRides: 5,
    installmentPaise: 3_000,
    displayOrder: 3,
  },
  {
    code: 'CASHBACK_NOPASS_ANY',
    title: '₹100 cashback on any rides',
    description: '10 rides (any fare), no Pass needed. Applied on rides 11–15.',
    requiresPass: false,
    minRideFarePaise: 0,
    minRides: 10,
    rewardValuePaise: 10_000,
    maxRides: 5,
    installmentPaise: 2_000,
    displayOrder: 4,
  },
];

export interface CustomerCashbackResolution {
  passActive: boolean;
  rideCount: number;
  valueRideCount: number;
  eligibleTier: CustomerCashbackTier | null;
  eligibleTiers: CustomerCashbackTier[];
  nextTier: CustomerCashbackTier | null;
  totalCashbackPaise: number;
  installmentsPaise: number[];
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

export function normalizeCustomerCashbackTiers(input: unknown): CustomerCashbackTier[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error('cashback tiers must be a non-empty array');
  }
  const seen = new Set<string>();
  return input.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw new Error(`tier[${index}] must be an object`);
    const src = raw as Record<string, unknown>;
    const code = String(src.code ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,48}$/.test(code)) {
      throw new Error(`tier[${index}].code must be 2-48 uppercase letters/digits/_/-`);
    }
    if (seen.has(code)) throw new Error(`Duplicate cashback tier code '${code}'`);
    seen.add(code);
    const minRides = nonNegInt(src.minRides);
    if (minRides < 1) throw new Error(`tier[${index}].minRides must be >= 1`);
    const maxRides = nonNegInt(src.maxRides ?? src.maxRedemptionRides);
    if (maxRides < 1) throw new Error(`tier[${index}].maxRides must be >= 1`);
    const rewardValuePaise = nonNegInt(src.rewardValuePaise ?? src.totalPaise);
    if (rewardValuePaise < 1) throw new Error(`tier[${index}].rewardValuePaise must be > 0`);
    const minRideFarePaise = nonNegInt(src.minRideFarePaise);
    const installmentPaiseRaw = src.installmentPaise;
    const installmentPaise =
      installmentPaiseRaw !== undefined && installmentPaiseRaw !== null && installmentPaiseRaw !== ''
        ? nonNegInt(installmentPaiseRaw)
        : undefined;
    if (installmentPaise !== undefined && installmentPaise < 1) {
      throw new Error(`tier[${index}].installmentPaise must be > 0 when provided`);
    }
    return {
      code,
      title: String(src.title ?? code).trim().slice(0, 120),
      ...(src.description ? { description: String(src.description).slice(0, 300) } : {}),
      requiresPass: src.requiresPass === true || src.passRequired === true,
      minRideFarePaise,
      minRides,
      rewardValuePaise,
      maxRides,
      ...(installmentPaise !== undefined ? { installmentPaise } : {}),
      ...(src.active !== undefined ? { active: src.active !== false } : {}),
      displayOrder: Number.isFinite(Number(src.displayOrder)) ? Number(src.displayOrder) : index + 1,
    };
  });
}

export function buildCashbackInstallments(totalPaise: number, maxRides: number): number[] {
  const total = nonNegInt(totalPaise);
  const rides = nonNegInt(maxRides);
  if (total <= 0 || rides <= 0) return [];
  const base = Math.floor(total / rides);
  const remainder = total - base * rides;
  const out: number[] = [];
  for (let i = 0; i < rides; i += 1) {
    out.push(base + (i < remainder ? 1 : 0));
  }
  return out;
}

/** Installment schedule for a tier (explicit installmentPaise wins when consistent). */
export function buildCashbackInstallmentsForTier(tier: CustomerCashbackTier | null | undefined): number[] {
  if (!tier) return [];
  const total = nonNegInt(tier.rewardValuePaise);
  const rides = nonNegInt(tier.maxRides);
  if (total <= 0 || rides <= 0) return [];
  const fixed = tier.installmentPaise !== undefined ? nonNegInt(tier.installmentPaise) : 0;
  if (fixed > 0 && fixed * rides === total) {
    return Array.from({ length: rides }, () => fixed);
  }
  return buildCashbackInstallments(total, rides);
}

/**
 * Redemption window for a tier: unlock after `minRides` completed rides and
 * apply installments strictly on the next `maxRides` rides (e.g. 11-15).
 */
export function cashbackRedemptionWindow(tier: CustomerCashbackTier | null | undefined): {
  unlockAfterRides: number;
  firstRedeemRide: number;
  lastRedeemRide: number;
  maxRedeemRides: number;
} {
  const unlockAfterRides = Math.max(1, nonNegInt(tier?.minRides) || 10);
  const maxRedeemRides = Math.max(1, nonNegInt(tier?.maxRides) || 5);
  return {
    unlockAfterRides,
    firstRedeemRide: unlockAfterRides + 1,
    lastRedeemRide: unlockAfterRides + maxRedeemRides,
    maxRedeemRides,
  };
}

export function resolveCustomerCashback(input: {
  tiers?: readonly CustomerCashbackTier[];
  passActive?: boolean;
  rideCount?: number;
  valueRideCount?: number;
}): CustomerCashbackResolution {
  const tiers = (input?.tiers && input.tiers.length > 0
    ? input.tiers
    : DEFAULT_CUSTOMER_CASHBACK_TIERS
  )
    .filter((tier) => tier.active !== false)
    .slice()
    .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999) || a.code.localeCompare(b.code));
  const passActive = input?.passActive === true;
  const rideCount = nonNegInt(input?.rideCount);
  const valueRideCount = nonNegInt(input?.valueRideCount);
  const passGroup = tiers.filter((tier) => tier.requiresPass === passActive);
  const isEligible = (tier: CustomerCashbackTier): boolean => {
    if (tier.minRideFarePaise > 0) {
      return valueRideCount >= tier.minRides && rideCount >= tier.minRides;
    }
    return rideCount >= tier.minRides;
  };
  const eligibleTiers = passGroup
    .filter(isEligible)
    .sort((a, b) => b.rewardValuePaise - a.rewardValuePaise || b.minRideFarePaise - a.minRideFarePaise);
  const eligibleTier = eligibleTiers[0] ?? null;
  const remainingTiers = passGroup.filter((tier) => !isEligible(tier));
  const nextTier =
    remainingTiers.sort(
      (a, b) =>
        b.rewardValuePaise - a.rewardValuePaise || a.minRides - b.minRides || b.minRideFarePaise - a.minRideFarePaise,
    )[0] ?? null;
  const totalCashbackPaise = eligibleTier?.rewardValuePaise ?? 0;
  return {
    passActive,
    rideCount,
    valueRideCount,
    eligibleTier,
    eligibleTiers,
    nextTier,
    totalCashbackPaise,
    installmentsPaise: buildCashbackInstallmentsForTier(eligibleTier),
  };
}

function sortedActiveTiers(input?: readonly CustomerCashbackTier[]): CustomerCashbackTier[] {
  return (input && input.length > 0 ? input : DEFAULT_CUSTOMER_CASHBACK_TIERS)
    .filter((tier) => tier.active !== false)
    .slice()
    .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999) || a.code.localeCompare(b.code));
}

function tierQualifies(tier: CustomerCashbackTier, rides: CustomerCashbackRideFact[]): boolean {
  if (rides.length < tier.minRides) return false;
  const qualifying = rides.filter((ride) => ride.farePaise >= Math.max(0, tier.minRideFarePaise));
  return qualifying.length >= tier.minRides;
}

/**
 * Resolve the monthly cashback tier from per-ride snapshots.
 *
 * Pass status is counted on the ride date: pass tiers use only rides whose
 * stored `passActive` flag was true, while non-pass fallback tiers use all
 * completed rides in the month. This lets a mid-month pass purchase count from
 * the rides taken while the pass was active, and keeps the stored snapshot
 * authoritative for historical months.
 */
export function resolveCustomerCashbackForRides(input: {
  tiers?: readonly CustomerCashbackTier[];
  rides?: readonly CustomerCashbackRideFact[];
}): CustomerCashbackForRidesResolution {
  const tiers = sortedActiveTiers(input?.tiers);
  const allRides = (Array.isArray(input?.rides) ? input!.rides : [])
    .map((ride) => ({
      rideId: ride?.rideId ? String(ride.rideId) : undefined,
      farePaise: nonNegInt(ride?.farePaise),
      passActive: ride?.passActive === true,
    }))
    .filter((ride) => ride.farePaise > 0);
  const passRides = allRides.filter((ride) => ride.passActive);
  const valueThreshold = Math.max(
    0,
    ...tiers.map((tier) => Math.max(0, tier.minRideFarePaise)),
  ) || 13_000;
  const countValue = (rides: CustomerCashbackRideFact[]) =>
    rides.filter((ride) => ride.farePaise >= valueThreshold).length;

  const evaluateGroup = (requiresPass: boolean, rides: CustomerCashbackRideFact[]) => {
    const groupTiers = tiers.filter((tier) => tier.requiresPass === requiresPass);
    const eligibleTiers = groupTiers
      .filter((tier) => tierQualifies(tier, rides))
      .sort(
        (a, b) =>
          b.rewardValuePaise - a.rewardValuePaise ||
          b.minRideFarePaise - a.minRideFarePaise ||
          (a.displayOrder ?? 999) - (b.displayOrder ?? 999),
      );
    const eligibleTier = eligibleTiers[0] ?? null;
    const remaining = groupTiers.filter((tier) => !eligibleTier || tier.code !== eligibleTier.code);
    const nextTier = eligibleTier
      ? null
      : remaining
          .slice()
          .sort(
            (a, b) =>
              b.rewardValuePaise - a.rewardValuePaise ||
              a.minRides - b.minRides ||
              b.minRideFarePaise - a.minRideFarePaise,
          )[0] ?? null;
    return { eligibleTier, eligibleTiers, nextTier, rides };
  };

  const passGroup = evaluateGroup(true, passRides);
  const noPassGroup = evaluateGroup(false, allRides);
  const chosenPass = Boolean(passGroup.eligibleTier);
  const chosen = chosenPass
    ? passGroup
    : noPassGroup.eligibleTier
      ? noPassGroup
      : passRides.length > 0
        ? passGroup
        : noPassGroup;
  const eligibleTier = chosen.eligibleTier;
  const totalCashbackPaise = eligibleTier?.rewardValuePaise ?? 0;
  const tierProgress: CustomerCashbackForRidesResolution['tierProgress'] = {};
  for (const tier of tiers) {
    const list = tier.requiresPass ? passRides : allRides;
    const qualifyingRides = list.filter(
      (ride) => ride.farePaise >= Math.max(0, tier.minRideFarePaise),
    ).length;
    tierProgress[tier.code] = {
      eligible: tierQualifies(tier, list),
      qualifyingRides,
      ridesNeeded: Math.max(0, tier.minRides - Math.min(list.length, qualifyingRides)),
    };
  }
  return {
    passActive: chosenPass,
    rideCount: chosen.rides.length,
    valueRideCount: countValue(chosen.rides),
    eligibleTier,
    eligibleTiers: chosen.eligibleTiers,
    nextTier: chosen.nextTier,
    totalCashbackPaise,
    installmentsPaise: buildCashbackInstallmentsForTier(eligibleTier),
    passRideCount: passRides.length,
    passValueRideCount: countValue(passRides),
    totalRideCount: allRides.length,
    totalValueRideCount: countValue(allRides),
    tierProgress,
  };
}

/** Deterministic wallet id per company + customer + IST month. */
export function buildCustomerCashbackWalletId(
  companyId: string,
  customerId: string,
  monthKey: string,
): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'customer_cashback_wallet_v1',
        String(companyId ?? '').trim(),
        String(customerId ?? '').trim(),
        String(monthKey ?? '').trim(),
      ]),
    )
    .digest('hex');
  return `ccw_${digest.slice(0, 24)}`;
}

export function normalizeCashbackRedemptions(input: unknown): CustomerCashbackRedemption[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null;
      const src = raw as Record<string, any>;
      const rideId = String(src.rideId ?? '').trim();
      const amountPaise = nonNegInt(src.amountPaise);
      const statusRaw = String(src.status ?? '').trim().toLowerCase();
      const status =
        statusRaw === 'redeemed' || statusRaw === 'reversed' ? statusRaw : 'reserved';
      if (!rideId || amountPaise <= 0) return null;
      return {
        rideId,
        amountPaise,
        status,
        ...(src.reservedAt ? { reservedAt: src.reservedAt } : {}),
        ...(src.redeemedAt ? { redeemedAt: src.redeemedAt } : {}),
        ...(src.reversedAt ? { reversedAt: src.reversedAt } : {}),
        ...(src.reversedReason ? { reversedReason: String(src.reversedReason) } : {}),
      } as CustomerCashbackRedemption;
    })
    .filter((entry): entry is CustomerCashbackRedemption => entry !== null);
}

export function activeCashbackRedemptions(
  redemptions: readonly CustomerCashbackRedemption[],
): CustomerCashbackRedemption[] {
  return redemptions.filter((entry) => entry.status === 'reserved' || entry.status === 'redeemed');
}

/** Next installment amount (0 when none available / wallet not active). */
export function nextCashbackInstallmentPaise(wallet: {
  status?: string;
  installmentsPaise?: number[];
  redemptions?: unknown;
  ridesRemaining?: number;
} | null | undefined): number {
  if (!wallet) return 0;
  if (String(wallet.status ?? '') !== 'active') return 0;
  const installments = Array.isArray(wallet.installmentsPaise)
    ? wallet.installmentsPaise.map((value) => nonNegInt(value))
    : [];
  if (!installments.length) return 0;
  const active = activeCashbackRedemptions(normalizeCashbackRedemptions(wallet.redemptions));
  if (active.length >= installments.length) return 0;
  if (wallet.ridesRemaining !== undefined && nonNegInt(wallet.ridesRemaining) <= 0) return 0;
  return installments[active.length] ?? 0;
}

/** Recompute used/remaining/status from redemption entries + installments. */
export function recomputeCashbackWalletState(input: {
  status?: string;
  totalCashbackPaise?: number;
  installmentsPaise?: number[];
  redemptions?: readonly CustomerCashbackRedemption[];
  settledPaise?: number;
}): {
  usedPaise: number;
  ridesRemaining: number;
  status: string;
  settledPaise: number;
  installmentsPaise: number[];
} {
  const redemptions = normalizeCashbackRedemptions(input.redemptions);
  const installments = Array.isArray(input.installmentsPaise)
    ? input.installmentsPaise.map((value) => nonNegInt(value))
    : [];
  const maxRides = installments.length;
  const active = activeCashbackRedemptions(redemptions);
  const usedPaise = redemptions
    .filter((entry) => entry.status === 'redeemed')
    .reduce((sum, entry) => sum + entry.amountPaise, 0);
  const currentStatus = String(input.status ?? 'active');
  const settledPaise = Math.max(0, nonNegInt(input.settledPaise));
  const terminal = currentStatus === 'settled' || currentStatus === 'expired';
  const ridesRemaining = terminal ? 0 : Math.max(0, maxRides - active.length);
  const status = terminal
    ? currentStatus
    : maxRides > 0 && active.length >= maxRides
      ? 'exhausted'
      : 'active';
  return { usedPaise, ridesRemaining, status, settledPaise, installmentsPaise: installments };
}

/**
 * Month-end wallet settlement. Unused installments are settled as a guaranteed
 * cashback amount when `settleRemainderAtMonthEnd` is on; otherwise they expire.
 */
export function settleCashbackWalletState(input: {
  totalCashbackPaise?: number;
  installmentsPaise?: number[];
  redemptions?: unknown;
  usedPaise?: number;
  settleRemainderAtMonthEnd?: boolean;
}): {
  status: 'settled' | 'exhausted' | 'expired';
  settledPaise: number;
  usedPaise: number;
  ridesRemaining: number;
  redemptions: CustomerCashbackRedemption[];
} {
  const redemptions = normalizeCashbackRedemptions(input.redemptions).map((entry) =>
    entry.status === 'reserved'
      ? { ...entry, status: 'reversed' as const, reversedReason: 'month_end_settlement' }
      : entry,
  );
  const total = nonNegInt(input.totalCashbackPaise);
  const used = redemptions
    .filter((entry) => entry.status === 'redeemed')
    .reduce((sum, entry) => sum + entry.amountPaise, 0);
  const remaining = Math.max(0, total - used);
  if (remaining <= 0) {
    return {
      status: 'exhausted',
      settledPaise: 0,
      usedPaise: used,
      ridesRemaining: 0,
      redemptions,
    };
  }
  const settle = input.settleRemainderAtMonthEnd === true;
  return {
    status: settle ? 'settled' : 'expired',
    settledPaise: settle ? remaining : 0,
    usedPaise: used,
    ridesRemaining: 0,
    redemptions,
  };
}
