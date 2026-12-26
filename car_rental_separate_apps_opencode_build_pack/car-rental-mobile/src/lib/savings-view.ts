/**
 * Pure customer savings & cashback view helpers (Phase 7).
 *
 * All money values come from server snapshots in integer paise. These helpers
 * only format labels and derive progress bars — they never calculate fares,
 * eligibility or cashback amounts.
 */

export interface CashbackTierView {
  code: string;
  title: string;
  description?: string;
  requiresPass?: boolean;
  minRideFarePaise?: number;
  minRides?: number;
  rewardValuePaise?: number;
  maxRides?: number;
  eligible?: boolean;
  current?: boolean;
  qualifyingRides?: number;
  ridesNeeded?: number;
}

export interface CashbackRedemptionView {
  rideId: string;
  amountPaise: number;
  status: string;
  reservedAt?: string;
  redeemedAt?: string;
  reversedAt?: string;
  reversedReason?: string;
}

export interface CustomerCashbackWalletView {
  walletId?: string;
  monthKey?: string;
  tierCode?: string;
  grantId?: string;
  passActive?: boolean;
  maxRides?: number;
  totalCashbackPaise?: number;
  installmentsPaise?: number[];
  ridesRemaining?: number;
  usedPaise?: number;
  settledPaise?: number;
  status?: string;
  unlockedAt?: string;
  expiresAt?: string;
  settledAt?: string;
  note?: string;
  installmentsUsed?: number;
  nextInstallmentPaise?: number;
  redemptions?: CashbackRedemptionView[];
}

export interface CustomerDiscountEntryView {
  discountId: string;
  rideId: string;
  status: string;
  passActive: boolean;
  rideOrdinal: number;
  farePaise: number;
  rateBps: number;
  appliedPaise: number;
  ruleLabel: string;
  monthKey: string;
  reservedAt?: string;
  appliedAt?: string;
  reversedAt?: string;
  reversedReason?: string;
}

export interface CustomerDiscountSnapshotView {
  asOf?: string;
  monthKey?: string;
  monthStart?: string;
  monthEnd?: string;
  passActive?: boolean;
  programActive?: boolean;
  completedRides?: number;
  nextRideOrdinal?: number;
  nextRideEligible?: boolean;
  nextEligibleRideOrdinal?: number;
  nextRideRuleLabel?: string;
  rateBps?: number;
  perRideCapPaise?: number;
  monthlyCapPaise?: number;
  monthlyUsedPaise?: number;
  monthlyReservedPaise?: number;
  monthlyRemainingPaise?: number;
  funding?: string;
  base?: string;
  recentEntries?: CustomerDiscountEntryView[];
  generatedAt?: string;
}

export interface CustomerDiscountHistoryView {
  items?: CustomerDiscountEntryView[];
  total?: number;
  page?: number;
  limit?: number;
  appliedTotalPaise?: number;
  reversedTotalPaise?: number;
  asOf?: string;
}

export interface CustomerRewardsView {
  asOf?: string;
  monthKey?: string;
  monthStart?: string;
  monthEnd?: string;
  passActive?: boolean;
  ridesCount?: number;
  valueRideCount?: number;
  passRideCount?: number;
  passValueRideCount?: number;
  currentTier?: CashbackTierView;
  nextTier?: CashbackTierView;
  tiers?: CashbackTierView[];
  totalPotentialCashbackPaise?: number;
  nextRideCashbackPaise?: number;
  wallet?: CustomerCashbackWalletView;
  earnedTotalPaise?: number;
  usedTotalPaise?: number;
  settledTotalPaise?: number;
  savedTotalPaise?: number;
  discount?: CustomerDiscountSnapshotView;
  generatedAt?: string;
}

export interface CashbackHistoryView {
  items?: CustomerCashbackWalletView[];
  total?: number;
  page?: number;
  limit?: number;
  usedTotalPaise?: number;
  settledTotalPaise?: number;
  savedTotalPaise?: number;
  asOf?: string;
}

export interface SavingsLineView {
  code?: string;
  label?: string;
  amountPaise?: number;
  source?: string;
  walletId?: string;
  monthKey?: string;
  installmentIndex?: number;
  discountId?: string;
  ruleLabel?: string;
}

export interface SavingsNotificationLike {
  event?: string;
  type?: string;
  notificationType?: string;
  category?: string;
}

export const CUSTOMER_CASHBACK_HEADLINE =
  'Take 10 rides to unlock up to ₹250 cashback (applied on rides 11–15)';
export const CUSTOMER_CASHBACK_EXPIRY_NOTE =
  'Cashback applies automatically on rides 11–15 after 10 qualifying rides. Unused cashback expires at the end of the month.';

export const CUSTOMER_DISCOUNT_HEADLINE =
  'No Pass: 5% off rides 1, 3, 5 (₹149/mo cap) · With Pass: 10% off every ride (₹349/mo cap)';
export const CUSTOMER_DISCOUNT_EXPIRY_NOTE =
  'Discounts are platform-funded and applied to fare before tax/fees. Reserved at booking, committed on completion, reversed on cancel/refund; unused monthly cap expires at month end.';

export interface DiscountProgressView {
  pct: number;
  appliedThisMonthPaise: number;
  monthlyCapPaise: number;
  monthlyRemainingPaise: number;
  monthlyReservedPaise: number;
  completedRides: number;
  nextRideOrdinal: number;
  nextRideEligible: boolean;
  nextEligibleRideOrdinal: number | null;
  passActive: boolean;
  headline: string;
  subline: string;
  nextRideLabel: string;
}

/** Progress for the v3 instant ride-discount monthly cap (server snapshot only). */
export function discountProgress(
  discount: CustomerDiscountSnapshotView | null | undefined,
): DiscountProgressView {
  const applied = Math.max(0, Math.round(num(discount?.monthlyUsedPaise)));
  const cap = Math.max(0, Math.round(num(discount?.monthlyCapPaise)));
  const remaining = Math.max(0, Math.round(num(discount?.monthlyRemainingPaise)));
  const reserved = Math.max(0, Math.round(num(discount?.monthlyReservedPaise)));
  const completedRides = Math.max(0, Math.floor(num(discount?.completedRides)));
  const nextRideOrdinal = Math.max(1, Math.floor(num(discount?.nextRideOrdinal, completedRides + 1)));
  const nextRideEligible = discount?.nextRideEligible === true;
  const nextEligibleRaw = Math.floor(num(discount?.nextEligibleRideOrdinal));
  const nextEligibleRideOrdinal = nextEligibleRaw >= 1 ? nextEligibleRaw : null;
  const passActive = discount?.passActive === true;
  const pct = cap > 0 ? clampSavingsPct((applied / cap) * 100) : 0;
  const nextRideLabel = nextRideEligible
    ? `Ride #${nextRideOrdinal} gets ${discount?.nextRideRuleLabel || (passActive ? '10% off' : '5% off')}`
    : discount?.nextRideRuleLabel || CUSTOMER_DISCOUNT_HEADLINE;
  return {
    pct,
    appliedThisMonthPaise: applied,
    monthlyCapPaise: cap,
    monthlyRemainingPaise: remaining,
    monthlyReservedPaise: reserved,
    completedRides,
    nextRideOrdinal,
    nextRideEligible,
    nextEligibleRideOrdinal,
    passActive,
    headline: `${formatSavingsAmount(applied)} saved with instant discounts this month`,
    subline: `${formatSavingsAmount(remaining)} of ${formatSavingsAmount(cap)} monthly cap left`,
    nextRideLabel,
  };
}

export function discountStatusLabel(status: unknown): string {
  const value = String(status ?? '').trim().toLowerCase();
  if (value === 'applied') return 'Applied';
  if (value === 'reserved') return 'Reserved';
  if (value === 'reversed') return 'Reversed';
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : 'Recorded';
}

export function discountEntriesFrom(
  snapshotEntries: CustomerDiscountEntryView[] | undefined | null,
  historyEntries: CustomerDiscountEntryView[] | undefined | null,
): CustomerDiscountEntryView[] {
  const source =
    Array.isArray(snapshotEntries) && snapshotEntries.length > 0
      ? snapshotEntries
      : Array.isArray(historyEntries)
        ? historyEntries
        : [];
  const seen = new Set<string>();
  const rows: CustomerDiscountEntryView[] = [];
  for (const entry of source) {
    const key = entry.discountId || `${entry.rideId}:${entry.reservedAt || entry.appliedAt || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(entry);
  }
  return rows.sort((a, b) =>
    String(b.appliedAt || b.reservedAt || b.reversedAt || '').localeCompare(
      String(a.appliedAt || a.reservedAt || a.reversedAt || ''),
    ),
  );
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function clampSavingsPct(value: unknown): number {
  return Math.max(0, Math.min(100, Math.round(num(value))));
}

/** Format integer paise with Indian grouping: 25000 -> "₹250", 9950 -> "₹99.50". */
export function formatSavingsAmount(paise: unknown): string {
  const safe = Math.round(num(paise));
  const hasFraction = Math.abs(safe) % 100 !== 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: hasFraction ? 2 : 0,
  }).format(safe / 100);
}

export function tierRequirementLabel(tier: CashbackTierView | null | undefined): string {
  const minFare = Math.max(0, Math.round(num(tier?.minRideFarePaise)));
  if (minFare > 0) return `${formatSavingsAmount(minFare)}+ rides`;
  return 'rides (any fare)';
}

export function tierProgressPct(tier: CashbackTierView | null | undefined): number {
  const minRides = Math.max(1, Math.floor(num(tier?.minRides, 1)));
  const qualifying = Math.max(0, Math.floor(num(tier?.qualifyingRides)));
  return clampSavingsPct((Math.min(minRides, qualifying) / minRides) * 100);
}

export function tierUnlockCopy(tier: CashbackTierView | null | undefined): string {
  if (!tier) return 'Take 10 rides to unlock up to ₹250 cashback (applied on rides 11–15)';
  const reward = formatSavingsAmount(tier.rewardValuePaise ?? 0);
  const ridesNeeded = Math.max(0, Math.floor(num(tier.ridesNeeded)));
  const requirement = tierRequirementLabel(tier);
  if (ridesNeeded > 0) {
    return `${ridesNeeded} more ${requirement} to unlock ${reward} cashback`;
  }
  if (tier.eligible || tier.current) {
    return `${reward} cashback unlocked`;
  }
  const minRides = Math.max(1, Math.floor(num(tier.minRides, 1)));
  return `Complete ${minRides} ${requirement} to unlock ${reward} cashback`;
}

export interface MonthlyProgressView {
  pct: number;
  qualifyingRides: number;
  minRides: number;
  ridesNeeded: number;
  nextTier?: CashbackTierView;
  activeTier?: CashbackTierView;
  headline: string;
  subline: string;
}

/** Progress toward the next locked cashback tier (or the unlocked tier). */
export function monthlyProgress(snapshot: CustomerRewardsView | null | undefined): MonthlyProgressView {
  const activeTier = snapshot?.currentTier;
  const nextTier = snapshot?.nextTier;
  if (activeTier && !nextTier) {
    const reward = formatSavingsAmount(activeTier.rewardValuePaise ?? 0);
    return {
      pct: 100,
      qualifyingRides: Math.max(0, Math.floor(num(activeTier.qualifyingRides, num(activeTier.minRides)))),
      minRides: Math.max(1, Math.floor(num(activeTier.minRides, 1))),
      ridesNeeded: 0,
      activeTier,
      headline: `${activeTier.title} unlocked`,
      subline: `${reward} cashback is in your wallet`,
    };
  }
  if (nextTier) {
    const qualifyingRides = Math.max(0, Math.floor(num(nextTier.qualifyingRides)));
    const minRides = Math.max(1, Math.floor(num(nextTier.minRides, 1)));
    const ridesNeeded = Math.max(
      0,
      nextTier.ridesNeeded !== undefined
        ? Math.floor(num(nextTier.ridesNeeded))
        : minRides - qualifyingRides,
    );
    return {
      pct: tierProgressPct(nextTier),
      qualifyingRides,
      minRides,
      ridesNeeded,
      nextTier,
      ...(activeTier ? { activeTier } : {}),
      headline: tierUnlockCopy(nextTier),
      subline: `${qualifyingRides} / ${minRides} qualifying rides this month`,
    };
  }
  return {
    pct: 0,
    qualifyingRides: 0,
    minRides: 10,
    ridesNeeded: 10,
    headline: CUSTOMER_CASHBACK_HEADLINE,
    subline: 'Cashback applies on rides 11–15 once unlocked · resets each IST month',
  };
}

export interface WalletSummaryView {
  totalPaise: number;
  unlockedPaise: number;
  usedPaise: number;
  settledPaise: number;
  savedPaise: number;
  expiringPaise: number;
  expiresAt?: string;
  expiryLabel: string;
  ridesRemaining: number;
  maxRides: number;
  installmentsUsed: number;
  installmentsTotal: number;
  nextInstallmentPaise: number;
  statusLabel: string;
  remainingLabel: string;
  nextRideLabel: string;
}

/** Countdown label for a cashback wallet's unused balance expiry. */
export function cashbackExpiryLabel(expiresAt: unknown, nowMs: number = Date.now()): string {
  const raw = String(expiresAt ?? '').trim();
  if (!raw) return '';
  const target = new Date(raw).getTime();
  if (!Number.isFinite(target)) return '';
  const diff = target - nowMs;
  if (diff <= 0) return 'Expired';
  if (diff >= 86_400_000) {
    const days = Math.ceil(diff / 86_400_000);
    return `Expires in ${days} day${days === 1 ? '' : 's'}`;
  }
  return `Expires in ${Math.max(1, Math.ceil(diff / 3_600_000))}h`;
}

export function walletSummary(
  wallet: CustomerCashbackWalletView | null | undefined,
  nowMs: number = Date.now(),
): WalletSummaryView {
  const installments = Array.isArray(wallet?.installmentsPaise)
    ? wallet!.installmentsPaise!.map((value) => Math.max(0, Math.round(num(value))))
    : [];
  const totalPaise = Math.max(0, Math.round(num(wallet?.totalCashbackPaise)));
  const usedPaise = Math.max(0, Math.round(num(wallet?.usedPaise)));
  const settledPaise = Math.max(0, Math.round(num(wallet?.settledPaise)));
  const expiringPaise = Math.max(0, totalPaise - usedPaise - settledPaise);
  const maxRides = Math.max(1, Math.floor(num(wallet?.maxRides, 5)));
  const ridesRemaining = Math.max(0, Math.floor(num(wallet?.ridesRemaining)));
  const installmentsTotal = Math.max(
    installments.length,
    Math.floor(num(wallet?.maxRides, 5)),
  );
  const installmentsUsed = Math.max(
    0,
    wallet?.installmentsUsed !== undefined
      ? Math.floor(num(wallet.installmentsUsed))
      : installmentsTotal - ridesRemaining,
  );
  const nextInstallmentPaise = Math.max(
    0,
    Math.round(num(wallet?.nextInstallmentPaise, installments[installmentsUsed] ?? 0)),
  );
  const statusRaw = String(wallet?.status ?? '').toLowerCase();
  const statusLabel =
    statusRaw === 'active'
      ? 'Active'
      : statusRaw === 'exhausted'
        ? 'Fully used'
        : statusRaw === 'settled'
          ? 'Settled'
          : statusRaw === 'expired'
            ? 'Expired'
            : statusRaw === 'locked'
              ? 'Locked'
              : 'Not unlocked yet';
  return {
    totalPaise,
    unlockedPaise: totalPaise,
    usedPaise,
    settledPaise,
    savedPaise: usedPaise + settledPaise,
    expiringPaise,
    expiresAt: wallet?.expiresAt,
    expiryLabel: cashbackExpiryLabel(wallet?.expiresAt, nowMs),
    ridesRemaining,
    maxRides,
    installmentsUsed,
    installmentsTotal,
    nextInstallmentPaise,
    statusLabel,
    remainingLabel: `${ridesRemaining} of ${maxRides} cashback rides left`,
    nextRideLabel:
      nextInstallmentPaise > 0
        ? `${formatSavingsAmount(nextInstallmentPaise)} off your next ride`
        : ridesRemaining === 0
          ? 'All cashback installments used'
          : 'Cashback applies automatically on your next ride',
  };
}

/** Monthly total saved so far (used + historical settled), from server snapshot only. */
export function monthlySavedTotalPaise(snapshot: CustomerRewardsView | null | undefined): number {
  if (typeof snapshot?.savedTotalPaise === 'number') {
    return Math.max(0, Math.round(num(snapshot.savedTotalPaise)));
  }
  return Math.max(
    0,
    Math.round(num(snapshot?.usedTotalPaise)) + Math.round(num(snapshot?.settledTotalPaise)),
  );
}

/** Days until an IST month/period end, for honest reset countdowns. */
export function daysRemainingLabel(iso: unknown, nowMs: number = Date.now()): string {
  const target = new Date(String(iso ?? '')).getTime();
  if (!Number.isFinite(target)) return '';
  const days = Math.max(0, Math.ceil((target - nowMs) / 86_400_000));
  if (days <= 0) return 'Resets today';
  return `Resets in ${days} day${days === 1 ? '' : 's'}`;
}

export function savingsLineLabel(line: SavingsLineView | null | undefined): string {
  const explicit = String(line?.label ?? '').trim();
  if (explicit) return explicit;
  const code = String(line?.code ?? '').trim().toUpperCase();
  if (code === 'RIDE_DISCOUNT') return 'Ride discount';
  if (code === 'MONTHLY_CASHBACK') return 'Monthly cashback';
  if (code === 'PASS_FEE_WAIVER' || code === 'PLATFORM_FEE_WAIVER') return 'Pass platform fee waiver';
  if (!code) return 'Savings';
  return code
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function isSavingsPushEvent(data: SavingsNotificationLike | null | undefined): boolean {
  const event = String(
    data?.event ?? data?.type ?? data?.notificationType ?? data?.category ?? '',
  )
    .trim()
    .toLowerCase();
  if (!event) return false;
  return (
    event.startsWith('savings.') ||
    event.includes('cashback') ||
    event.includes('discount') ||
    event.includes('reward') ||
    event.includes('unlock')
  );
}
