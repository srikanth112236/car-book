/**
 * Pure customer booking-split view rules (Kwiqdo 70/30 and 100% online).
 *
 * Normalizes the split fields exposed by quotes, rides, payment status and
 * receipts into compact rider-facing lines while preserving legacy behavior:
 * rides without a `bookingPaymentMode` return null (no split card).
 *
 * All amounts are integer paise from the server; nothing is computed client
 * side beyond display netting of already-applied discounts.
 */

export type CustomerSplitMode = 'split_70_30' | 'online_100';

export interface CustomerPaymentSplitView {
  bookingPaymentMode: CustomerSplitMode;
  modeBadge: string;
  title: string;
  totalFarePaise: number;
  totalChargePaise: number;
  discountAppliedPaise: number;
  companyCollectPaise: number;
  pilotDirectPaise: number;
  pilotWalletCreditPaise: number;
  onlinePayablePaise: number;
  directPayablePaise: number;
  companyShareStatus: 'pending' | 'confirmed';
  paid: boolean;
  statusLabel: string;
  onlineLabel: string;
  directLabel: string;
  onlineLine: string;
  directLine: string;
  chip: string;
  disclosure: string;
}

export interface CustomerPaymentSplitInput {
  bookingPaymentMode?: string | null;
  split?: Record<string, any> | null;
  quoteSplit?: Record<string, any> | null;
  fareBreakdown?: Record<string, any> | null;
  companyCollectPaise?: number | null;
  pilotDirectPaise?: number | null;
  pilotWalletCreditPaise?: number | null;
  companyShareStatus?: string | null;
  paymentStatus?: string | null;
  status?: string | null;
  totalChargePaise?: number | null;
  totalPaise?: number | null;
  totalPayablePaise?: number | null;
  lockedFarePaise?: number | null;
  amountDuePaise?: number | null;
  discountAppliedPaise?: number | null;
  cashbackAppliedPaise?: number | null;
  amountPaidPaise?: number | null;
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.trunc(num) : 0;
}

function obj(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

/** Format integer paise as Indian rupees: 3090 -> "₹30.90", 10300 -> "₹103". */
export function formatSplitAmount(paise: unknown): string {
  const safe = Math.round(Number(paise) || 0);
  const hasFraction = Math.abs(safe) % 100 !== 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: hasFraction ? 2 : 0,
  }).format(safe / 100);
}

export function resolveCustomerPaymentSplit(
  input: CustomerPaymentSplitInput | null | undefined,
): CustomerPaymentSplitView | null {
  if (!input || typeof input !== 'object') return null;
  const split = obj(input.split);
  const quoteSplit = obj(input.quoteSplit);
  const breakdownSplit = obj(obj(input.fareBreakdown).split);
  const rawMode = String(
    input.bookingPaymentMode ??
      split.bookingPaymentMode ??
      quoteSplit.bookingPaymentMode ??
      breakdownSplit.bookingPaymentMode ??
      '',
  )
    .trim()
    .toLowerCase();
  if (rawMode !== 'split_70_30' && rawMode !== 'online_100') return null;

  const primary = Object.keys(split).length
    ? split
    : Object.keys(quoteSplit).length
      ? quoteSplit
      : breakdownSplit;

  const companyCollectPaise = nonNegInt(
    primary.companyCollectPaise ?? input.companyCollectPaise,
  );
  const rawDirect = primary.pilotDirectPaise ?? input.pilotDirectPaise;
  const pilotWalletCreditPaise = nonNegInt(
    primary.pilotWalletCreditPaise ?? input.pilotWalletCreditPaise,
  );
  const totalChargePaise =
    nonNegInt(
      primary.totalFarePaise ??
        input.totalChargePaise ??
        input.totalPaise ??
        input.lockedFarePaise,
    ) ||
    (companyCollectPaise + nonNegInt(rawDirect) > 0
      ? companyCollectPaise + nonNegInt(rawDirect)
      : nonNegInt(input.totalPayablePaise ?? input.amountDuePaise));
  const pilotDirectPaise =
    rawDirect !== undefined && rawDirect !== null
      ? nonNegInt(rawDirect)
      : Math.max(0, totalChargePaise - companyCollectPaise);
  const discountAppliedPaise = Math.min(
    totalChargePaise,
    nonNegInt(input.discountAppliedPaise) + nonNegInt(input.cashbackAppliedPaise),
  );
  const statusText = String(input.status ?? input.paymentStatus ?? '')
    .trim()
    .toLowerCase();
  const paid = statusText === 'paid' || nonNegInt(input.amountPaidPaise) >= totalChargePaise && totalChargePaise > 0;
  const shareConfirmed =
    paid || String(primary.companyShareStatus ?? input.companyShareStatus ?? '').trim().toLowerCase() === 'confirmed';

  const onlineBase = rawMode === 'split_70_30' ? companyCollectPaise : totalChargePaise;
  const onlinePayablePaise = Math.max(0, onlineBase - discountAppliedPaise);
  const directPayablePaise = rawMode === 'split_70_30' ? pilotDirectPaise : 0;

  if (rawMode === 'online_100') {
    const onlineLine = `${formatSplitAmount(onlinePayablePaise)} paid online`;
    return {
      bookingPaymentMode: rawMode,
      modeBadge: '100% ONLINE',
      title: '100% online booking',
      totalFarePaise: totalChargePaise,
      totalChargePaise,
      discountAppliedPaise,
      companyCollectPaise: totalChargePaise,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise,
      onlinePayablePaise,
      directPayablePaise: 0,
      companyShareStatus: shareConfirmed ? 'confirmed' : 'pending',
      paid,
      statusLabel: paid ? 'Paid online' : 'Pay online after drop',
      onlineLabel: paid ? 'Paid online' : 'Pay online',
      directLabel: 'Cash to pilot',
      onlineLine,
      directLine: '₹0 cash to pilot',
      chip: `100% online · ${onlineLine} · ₹0 cash to pilot`,
      disclosure:
        'Pay the full fare in the app. There is nothing to hand over to the pilot at drop-off.',
    };
  }

  const onlineLine = `${formatSplitAmount(onlinePayablePaise)} to Kwiqdo`;
  const directLine = `${formatSplitAmount(directPayablePaise)} Cash/UPI to pilot`;
  return {
    bookingPaymentMode: rawMode,
    modeBadge: 'Fare summary',
    title: 'Fare summary',
    totalFarePaise: totalChargePaise,
    totalChargePaise,
    discountAppliedPaise,
    companyCollectPaise,
    pilotDirectPaise,
    pilotWalletCreditPaise,
    onlinePayablePaise,
    directPayablePaise,
    companyShareStatus: shareConfirmed ? 'confirmed' : 'pending',
    paid,
    statusLabel: shareConfirmed ? 'Online share secured' : '₹0 upfront · pay after drop',
    onlineLabel: 'Online to Kwiqdo',
    directLabel: 'Cash / UPI to pilot',
    onlineLine,
    directLine,
    chip: `${onlineLine} · ${directLine}`,
    disclosure:
      'Pay the online share in the app. Pay the direct share only to your pilot at drop-off (Cash / pilot UPI).',
  };
}
