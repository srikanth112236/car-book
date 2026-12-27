/**
 * Pure captain drop-off payment banner rules.
 *
 * Three color-coded variants derived from the ride's booking payment split
 * and payment state:
 *  - green  (`split_70_30`): highlight the pilot's direct Cash/UPI share,
 *           note the online company share secured and the wallet credit.
 *  - blue   (`online_100`): `₹0 CASH TO COLLECT` + net earnings to wallet.
 *  - amber  (`nsf_pending`): pending online amount + actions (Confirm
 *           Cash/UPI Paid, Retry Link, Log NSF Carry-Over).
 *
 * Legacy rides without a booking split return null (no banner), preserving
 * the original payment panel.
 */

import { formatInrPaise } from '../../../wheelhouse-shared';

export type DropOffBannerVariant = 'green' | 'blue' | 'amber';
export type DropOffBannerCode = 'split_70_30' | 'online_100' | 'nsf_pending';
export type DropOffBannerActionKey =
  | 'confirm_cash_upi'
  | 'retry_link'
  | 'log_nsf_carry_over';

export interface DropOffBannerAction {
  key: DropOffBannerActionKey;
  label: string;
}

export interface DropOffBannerModel {
  variant: DropOffBannerVariant;
  code: DropOffBannerCode;
  title: string;
  headlineAmountPaise: number;
  headline: string;
  subline: string;
  cashToCollectPaise: number;
  onlineSharePaise: number;
  walletCreditPaise: number;
  companyShareStatus: 'pending' | 'confirmed';
  pendingOnlinePaise?: number;
  actions: DropOffBannerAction[];
  disclosure: string;
}

export interface RidePaymentSplitViewInput {
  bookingPaymentMode?: string | null;
  split?: Record<string, any> | null;
  companyCollectPaise?: number | null;
  pilotDirectPaise?: number | null;
  pilotWalletCreditPaise?: number | null;
  companyShareStatus?: string | null;
  status?: string | null;
  paymentStatus?: string | null;
  amountDuePaise?: number | null;
  lockedFarePaise?: number | null;
  nsfRecovery?: Record<string, any> | null;
  nsfCarryOver?: Record<string, any> | null;
  paymentMode?: string | null;
}

export interface RideSplitView {
  bookingPaymentMode: 'split_70_30' | 'online_100';
  totalFarePaise: number;
  companyCollectPaise: number;
  pilotDirectPaise: number;
  pilotWalletCreditPaise: number;
  companyShareStatus: 'pending' | 'confirmed';
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.trunc(num) : 0;
}

/** Normalize split fields from flat DTO fields or the nested `split` object. */
export function resolveRideSplitView(
  input: RidePaymentSplitViewInput | null | undefined,
): RideSplitView | null {
  if (!input || typeof input !== 'object') return null;
  const split = input.split && typeof input.split === 'object' ? input.split : null;
  const rawMode = String(
    input.bookingPaymentMode ?? split?.bookingPaymentMode ?? '',
  )
    .trim()
    .toLowerCase();
  if (rawMode !== 'split_70_30' && rawMode !== 'online_100') return null;
  const companyCollectPaise = nonNegInt(
    split?.companyCollectPaise ?? input.companyCollectPaise,
  );
  const pilotDirectPaise = nonNegInt(split?.pilotDirectPaise ?? input.pilotDirectPaise);
  const pilotWalletCreditPaise = nonNegInt(
    split?.pilotWalletCreditPaise ?? input.pilotWalletCreditPaise,
  );
  const totalFarePaise =
    nonNegInt(split?.totalFarePaise) ||
    companyCollectPaise + pilotDirectPaise ||
    nonNegInt(input.lockedFarePaise) ||
    nonNegInt(input.amountDuePaise);
  const rawShareStatus = String(
    split?.companyShareStatus ?? input.companyShareStatus ?? '',
  )
    .trim()
    .toLowerCase();
  const paid = String(input.status ?? input.paymentStatus ?? '').trim().toLowerCase() === 'paid';
  return {
    bookingPaymentMode: rawMode,
    totalFarePaise,
    companyCollectPaise,
    pilotDirectPaise,
    pilotWalletCreditPaise,
    companyShareStatus:
      rawShareStatus === 'confirmed' || paid ? 'confirmed' : 'pending',
  };
}

function formatRupees(paise: number): string {
  const n = Math.max(0, Math.trunc(Number(paise) || 0));
  return formatInrPaise(n);
}

/** Build the drop-off banner model for the current payment state, or null for legacy rides. */
export function buildDropOffBanner(
  input: RidePaymentSplitViewInput | null | undefined,
): DropOffBannerModel | null {
  const split = resolveRideSplitView(input);
  if (!split) return null;
  const statusText = String(input?.status ?? input?.paymentStatus ?? '')
    .trim()
    .toLowerCase();
  const paid = statusText === 'paid';
  const carryOver =
    Boolean(input?.nsfCarryOver && typeof input.nsfCarryOver === 'object') &&
    (input?.nsfCarryOver as any)?.logged === true;
  const nsfRecovery =
    input?.nsfRecovery && typeof input.nsfRecovery === 'object'
      ? (input.nsfRecovery as Record<string, any>)
      : null;
  const nsfSignal =
    Boolean(
      nsfRecovery &&
        (nsfRecovery.nsfDetected === true ||
          nsfRecovery.holdPilotSettlement === true ||
          nsfRecovery.carryOverLogged === true),
    ) ||
    statusText === 'failed' ||
    carryOver;
  const confirmed = split.companyShareStatus === 'confirmed';
  const nsfPending = !paid && !confirmed && nsfSignal;

  if (nsfPending) {
    const pendingOnlinePaise =
      nonNegInt((input?.nsfCarryOver as any)?.pendingOnlinePaise) ||
      split.companyCollectPaise ||
      nonNegInt(input?.amountDuePaise);
    return {
      variant: 'amber',
      code: 'nsf_pending',
      title: 'Online payment pending — NSF',
      headlineAmountPaise: pendingOnlinePaise,
      headline: `${formatRupees(pendingOnlinePaise)} pending online`,
      subline: carryOver
        ? 'NSF carry-over logged. Customer can retry the link, or collect Cash / UPI now.'
        : 'Customer’s online payment did not go through (insufficient funds). Collect Cash / UPI or retry the link.',
      cashToCollectPaise: split.pilotDirectPaise,
      onlineSharePaise: split.companyCollectPaise,
      walletCreditPaise: split.pilotWalletCreditPaise,
      companyShareStatus: split.companyShareStatus,
      pendingOnlinePaise,
      actions: [
        { key: 'confirm_cash_upi', label: 'Confirm Cash/UPI Paid' },
        { key: 'retry_link', label: 'Retry Link' },
        { key: 'log_nsf_carry_over', label: 'Log NSF Carry-Over' },
      ],
      disclosure:
        'Fare is locked. NSF never changes the fare; the online share stays pending until captured or Cash/UPI is confirmed.',
    };
  }

  if (split.bookingPaymentMode === 'split_70_30' && split.pilotDirectPaise > 0) {
    return {
      variant: 'green',
      code: 'split_70_30',
      title: 'Split payment (70% direct / 30% online)',
      headlineAmountPaise: split.pilotDirectPaise,
      headline: `Collect ${formatRupees(split.pilotDirectPaise)} Cash / UPI`,
      subline: `Customer pays ${formatRupees(split.companyCollectPaise)} (30% share) online to Kwiqdo · ${
        confirmed ? 'Confirmed' : 'Pending online confirmation'
      }`,
      cashToCollectPaise: split.pilotDirectPaise,
      onlineSharePaise: split.companyCollectPaise,
      walletCreditPaise: split.pilotWalletCreditPaise,
      companyShareStatus: split.companyShareStatus,
      actions: [],
      disclosure:
        'Fare is locked. Collect only your direct share from the customer; the platform share settles online.',
    };
  }

  const walletCredit =
    split.pilotWalletCreditPaise > 0
      ? split.pilotWalletCreditPaise
      : split.pilotDirectPaise;
  return {
    variant: 'blue',
    code: 'online_100',
    title: '100% platform payment',
    headlineAmountPaise: walletCredit,
    headline: '₹0 CASH TO COLLECT',
    subline: `Customer pays 100% to Kwiqdo · ${formatRupees(walletCredit)} ${
      confirmed ? 'credited' : 'will be credited'
    } to your Kwiqdo Wallet (net earnings)`,
    cashToCollectPaise: 0,
    onlineSharePaise: split.totalFarePaise,
    walletCreditPaise: walletCredit,
    companyShareStatus: split.companyShareStatus,
    actions: [],
    disclosure:
      'Nothing to collect directly from the customer. Full fare goes to Kwiqdo and your net earnings are credited to your Kwiqdo Wallet (detailed in Ledger).',
  };
}
