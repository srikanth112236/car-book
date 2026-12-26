/**
 * Pure transparent fare-breakdown view helpers (tuned Kwiqdo rules).
 *
 * Every money/rate value comes from the server `fareBreakdown` object attached
 * to quotes, rides, payments and receipts (integer paise, basis points).
 * Helpers only normalize and format display copy; they never calculate fares,
 * commission or eligibility.
 */

export const KWIQDO_NO_PASS_MONTHLY_CAP_PAISE = 14_900;
export const KWIQDO_PASS_MONTHLY_CAP_PAISE = 34_900;
export const KWIQDO_PLATFORM_FEE_PAISE = 300;

export interface FareBreakdownDistanceSlabView {
  fromKm: number;
  toKm: number | null;
  perKmPaise: number;
  billable: boolean;
  label: string;
  amountPaise: number;
}

export interface FareBreakdownCommissionSlabView {
  slab: number;
  fromRide: number;
  toRide: number | null;
  rateBps: number;
  ratePercent: number;
  label: string;
  current: boolean;
}

export interface FareBreakdownView {
  currency: string;
  vehicleCategory: string;
  vehicleLabel: string;
  baseFarePaise: number;
  distanceFarePaise: number;
  timeFarePaise: number;
  nightFarePaise: number;
  waitingFarePaise: number;
  pickupCompensationPaise: number;
  extraStopFarePaise: number;
  fareSubtotalPaise: number;
  taxPaise: number;
  passThroughPaise: number;
  totalChargePaise: number;
  payableTotalPaise: number;
  platformFee: {
    feePaise: number;
    chargePaise: number;
    waived: boolean;
    label: string;
  };
  distance: {
    roadKm: number | null;
    includedKm: number;
    chargeableKm: number | null;
    perKmPaise: number;
    perKmRupees: number;
    amountPaise: number;
    label: string;
  };
  distanceSlabs: FareBreakdownDistanceSlabView[];
  discount: {
    appliedPaise: number;
    ruleLabel?: string;
    passActive: boolean;
    monthlyCapPaise: number;
    monthlyUsedPaise: number;
    monthlyRemainingPaise: number;
    capLabel: string;
  };
  commission: {
    vehicleCategory: string;
    currentSlab: number | null;
    slabNumber?: number;
    rateBps?: number;
    ratePercent?: number;
    commissionBasePaise?: number;
    commissionPaise?: number;
    riderFareNetPaise?: number;
    qualifyingFareFloorPaise: number;
    qualifyingFareFloorLabel: string;
    slabs: FareBreakdownCommissionSlabView[];
    commissionBaseRule?: string;
  };
  payment: {
    channel: string;
    targetOnlinePct: number;
    targetCashUpiDirectPct: number;
  };
  infraReserve: {
    reservePct: number;
    reservePaise: number;
    distributablePaise: number;
    basisPaise: number;
  };
  disclosure?: Record<string, unknown>;
}

export type FareBreakdownLineTone = 'normal' | 'credit' | 'fee';

export interface FareBreakdownLineView {
  key: string;
  label: string;
  amountPaise: number;
  tone: FareBreakdownLineTone;
}

function obj(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

function num(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function nonNeg(value: unknown): number {
  const parsed = num(value);
  return parsed !== undefined && parsed >= 0 ? Math.round(parsed) : 0;
}

function firstNum(...values: unknown[]): number | undefined {
  for (const value of values) {
    const parsed = num(value);
    if (parsed !== undefined && parsed >= 0) return parsed;
  }
  return undefined;
}

/** Server disclosure/labels sometimes use ASCII "Rs"; render the rupee glyph. */
function prettyLabel(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\bRs\.?\s*/g, '₹');
}

/** Format integer paise using Indian grouping: 14900 -> "₹149", 7250 -> "₹72.50". */
export function formatFareAmount(paise: unknown): string {
  const safe = Math.round(num(paise) ?? 0);
  const hasFraction = Math.abs(safe) % 100 !== 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: hasFraction ? 2 : 0,
  }).format(safe / 100);
}

export function fareVehicleCategoryLabel(category: unknown): string {
  switch (String(category ?? '').trim().toLowerCase()) {
    case 'bike':
      return 'Bike';
    case 'auto':
      return 'Auto';
    case 'cab':
      return 'Cab';
    default:
      return 'Ride';
  }
}

function normalizeDistanceSlabs(raw: Record<string, any>): FareBreakdownDistanceSlabView[] {
  const source: unknown[] = Array.isArray(raw.distanceSlabs)
    ? raw.distanceSlabs
    : Array.isArray(obj(raw.distance).slabs)
      ? obj(raw.distance).slabs
      : [];
  const list = source
    .filter((slab): slab is Record<string, any> => Boolean(slab) && typeof slab === 'object')
    .map((slab, index): FareBreakdownDistanceSlabView => {
      const fromKm = nonNeg(slab.fromKm);
      const toRaw = num(slab.toKm);
      const toKm = toRaw !== null && toRaw !== undefined ? toRaw : null;
      const perKmPaise = nonNeg(slab.perKmPaise);
      const billable = slab.billable === true || perKmPaise > 0;
      return {
        fromKm,
        toKm,
        perKmPaise,
        billable,
        label:
          typeof slab.label === 'string' && slab.label.trim()
            ? prettyLabel(slab.label)
            : `${fromKm}–${toKm === null ? '∞' : toKm} km${billable ? ` @ ${formatFareAmount(perKmPaise)}/km` : ' included'}`,
        amountPaise: nonNeg(slab.amountPaise),
      };
    });
  // Keep stable order by range start if server omitted ordering.
  return list.sort((a, b) => a.fromKm - b.fromKm || (a.toKm ?? Infinity) - (b.toKm ?? Infinity));
}

function normalizeCommissionSlabs(
  raw: Record<string, any>,
  currentSlab: number | null,
): FareBreakdownCommissionSlabView[] {
  const source: unknown[] = Array.isArray(obj(raw.commission).slabs) ? obj(raw.commission).slabs : [];
  return source
    .filter((slab): slab is Record<string, any> => Boolean(slab) && typeof slab === 'object')
    .map((slab, index): FareBreakdownCommissionSlabView => {
      const slabNo = Math.max(1, Math.floor(num(slab.slab) ?? index + 1));
      const fromRide = Math.max(1, Math.floor(num(slab.fromRide) ?? 1));
      const toRaw = num(slab.toRide);
      const toRide = slab.toRide === null || toRaw === undefined ? null : Math.floor(toRaw);
      const rateBps = nonNeg(slab.rateBps);
      const ratePercent =
        num(slab.ratePercent) !== undefined ? Math.round(num(slab.ratePercent)! * 10) / 10 : rateBps / 100;
      return {
        slab: slabNo,
        fromRide,
        toRide,
        rateBps,
        ratePercent,
        label:
          typeof slab.label === 'string' && slab.label.trim()
            ? prettyLabel(slab.label)
            : `${fromRide}–${toRide === null ? '+' : toRide} rides @ ${ratePercent}%`,
        current: currentSlab !== null && slabNo === currentSlab,
      };
    });
}

/** Normalize a server `fareBreakdown` object (or legacy flat fare snapshot). */
export function normalizeFareBreakdown(raw: unknown): FareBreakdownView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, any>;
  const hasMarker =
    r.baseFarePaise !== undefined ||
    r.basePaise !== undefined ||
    r.distanceFarePaise !== undefined ||
    r.distancePaise !== undefined ||
    r.fareSubtotalPaise !== undefined ||
    r.totalChargePaise !== undefined ||
    r.distance !== undefined ||
    r.platformFee !== undefined;
  if (!hasMarker) return null;

  const distance = obj(r.distance);
  const discountRaw = obj(r.discount);
  const platformFeeRaw = obj(r.platformFee);
  const commissionRaw = obj(r.commission);
  const paymentRaw = obj(r.payment);
  const reserveRaw = obj(r.infraReserve);

  const vehicleCategory = String(
    commissionRaw.vehicleCategory ?? r.vehicleCategory ?? 'cab',
  ).trim().toLowerCase();
  const vehicleLabel = fareVehicleCategoryLabel(vehicleCategory);

  const baseFarePaise = nonNeg(firstNum(r.baseFarePaise, r.basePaise));
  const distanceFarePaise = nonNeg(firstNum(r.distanceFarePaise, r.distancePaise));
  const timeFarePaise = nonNeg(firstNum(r.timeFarePaise, r.timePaise));
  const nightFarePaise = nonNeg(r.nightFarePaise);
  const waitingFarePaise = nonNeg(firstNum(r.waitingFarePaise, r.waitingPaise));
  const pickupCompensationPaise = nonNeg(r.pickupCompensationPaise);
  const extraStopFarePaise = nonNeg(r.extraStopFarePaise);
  const fareSubtotalPaise =
    firstNum(r.fareSubtotalPaise, r.fareSubtotal?.amountPaise) ??
    baseFarePaise +
      distanceFarePaise +
      timeFarePaise +
      nightFarePaise +
      waitingFarePaise +
      pickupCompensationPaise +
      extraStopFarePaise;
  const taxPaise = nonNeg(firstNum(r.taxPaise, r.tax?.amountPaise));
  const passThroughPaise = nonNeg(firstNum(r.passThroughPaise, r.passThrough?.amountPaise));

  const feePaise = nonNeg(firstNum(platformFeeRaw.feePaise, r.platformFeePaise));
  const passWaived = platformFeeRaw.waived === true || r.platformFeeWaived === true;
  const platformFeeChargePaise = nonNeg(
    firstNum(
      platformFeeRaw.chargePaise,
      r.platformFeeChargePaise,
      passWaived ? 0 : feePaise,
    ),
  );
  const platformFeeWaived = passWaived || (feePaise > 0 && platformFeeChargePaise === 0);
  const platformFeeLabel =
    (typeof platformFeeRaw.label === 'string' && platformFeeRaw.label.trim() && prettyLabel(platformFeeRaw.label)) ||
    (platformFeeWaived
      ? 'Platform fee: Waived (Pass)'
      : feePaise > 0
        ? `Platform fee: ${formatFareAmount(feePaise)}`
        : 'Platform fee: ₹0');

  const totalChargePaise = nonNeg(
    firstNum(r.totalChargePaise, r.total?.amountPaise, r.totalPaise) ??
      fareSubtotalPaise + platformFeeChargePaise + taxPaise + passThroughPaise,
  );

  const passActive = discountRaw.passActive === true || r.passApplied === true;
  const discountAppliedPaise = nonNeg(firstNum(discountRaw.appliedPaise, r.discountAppliedPaise));
  const monthlyCapFallback = passActive
    ? KWIQDO_PASS_MONTHLY_CAP_PAISE
    : KWIQDO_NO_PASS_MONTHLY_CAP_PAISE;
  const monthlyCapPaise = nonNeg(
    firstNum(
      discountRaw.monthlyCapPaise,
      r.discountMonthlyCapPaise,
      monthlyCapFallback,
    ),
  );
  const monthlyUsedPaise = nonNeg(
    firstNum(discountRaw.monthlyUsedPaise, r.discountMonthlyUsedPaise, 0),
  );
  const monthlyRemainingPaise = nonNeg(
    firstNum(
      discountRaw.monthlyRemainingPaise,
      r.discountMonthlyRemainingPaise,
      Math.max(0, monthlyCapPaise - monthlyUsedPaise),
    ),
  );
  const capLabel =
    (typeof discountRaw.capLabel === 'string' && discountRaw.capLabel.trim() && prettyLabel(discountRaw.capLabel)) ||
    (passActive
      ? `₹${Math.round(KWIQDO_PASS_MONTHLY_CAP_PAISE / 100)} monthly cap (Pass)`
      : `₹${Math.round(KWIQDO_NO_PASS_MONTHLY_CAP_PAISE / 100)} monthly cap (No Pass)`);

  const payableRaw = firstNum(r.payableTotalPaise);
  const payableTotalPaise = nonNeg(
    payableRaw !== undefined ? payableRaw : Math.max(0, totalChargePaise - discountAppliedPaise),
  );

  const roadKm = firstNum(distance.roadKm, r.distanceKm);
  const includedKm = nonNeg(firstNum(distance.includedKm, 0));
  const chargeableKmRaw = firstNum(distance.chargeableKm);
  const chargeableKm =
    chargeableKmRaw !== undefined
      ? chargeableKmRaw
      : roadKm !== undefined
        ? Math.max(0, Math.round((roadKm - includedKm) * 100) / 100)
        : null;
  const perKmPaise = nonNeg(
    firstNum(distance.perKmPaise, r.perKmPaise, distance.perKmRupees !== undefined ? Number(distance.perKmRupees) * 100 : undefined),
  );
  const distanceAmountPaise = nonNeg(firstNum(distance.amountPaise, distanceFarePaise));
  const distanceLabel =
    (typeof distance.label === 'string' && distance.label.trim() && prettyLabel(distance.label)) ||
    (perKmPaise > 0
      ? `${includedKm} km included, ${chargeableKm ?? 0} km @ ${formatFareAmount(perKmPaise)}/km`
      : 'Distance fare');

  const currentSlabRaw = firstNum(commissionRaw.currentSlab, commissionRaw.slabNumber);
  const currentSlab = currentSlabRaw !== undefined ? Math.floor(currentSlabRaw) : null;
  const commissionRateBps = firstNum(commissionRaw.rateBps);
  const commissionRatePct =
    num(commissionRaw.ratePercent) !== undefined
      ? Math.round(num(commissionRaw.ratePercent)! * 10) / 10
      : commissionRateBps !== undefined
        ? commissionRateBps / 100
        : undefined;
  const qualifyingFloor = nonNeg(
    firstNum(commissionRaw.qualifyingFareFloorPaise, r.qualifyingFareFloorPaise),
  );
  const commissionSlabs = normalizeCommissionSlabs(r, currentSlab);

  const reserveBps = nonNeg(firstNum(reserveRaw.reserveBps, 3000));
  const reservePct = nonNeg(firstNum(reserveRaw.reservePct, reserveBps / 100));
  const reservePaise = nonNeg(
    firstNum(
      reserveRaw.reservePaise,
      Math.round((totalChargePaise * (reserveBps > 0 ? reserveBps : 3000)) / 10_000),
    ),
  );
  const distributablePaise = nonNeg(
    firstNum(
      reserveRaw.distributablePaise,
      Math.max(0, totalChargePaise - reservePaise),
    ),
  );

  const channel = String(paymentRaw.channel ?? 'online').trim().toLowerCase();

  return {
    currency: String(r.currency ?? 'INR'),
    vehicleCategory,
    vehicleLabel,
    baseFarePaise,
    distanceFarePaise,
    timeFarePaise,
    nightFarePaise,
    waitingFarePaise,
    pickupCompensationPaise,
    extraStopFarePaise,
    fareSubtotalPaise: Math.round(fareSubtotalPaise),
    taxPaise,
    passThroughPaise,
    totalChargePaise,
    payableTotalPaise,
    platformFee: {
      feePaise,
      chargePaise: platformFeeChargePaise,
      waived: platformFeeWaived,
      label: platformFeeLabel,
    },
    distance: {
      roadKm: roadKm ?? null,
      includedKm,
      chargeableKm,
      perKmPaise,
      perKmRupees: Math.round(perKmPaise) / 100,
      amountPaise: distanceAmountPaise,
      label: distanceLabel,
    },
    distanceSlabs: normalizeDistanceSlabs(r),
    discount: {
      appliedPaise: discountAppliedPaise,
      ...(typeof discountRaw.ruleLabel === 'string' && discountRaw.ruleLabel.trim()
        ? { ruleLabel: discountRaw.ruleLabel.trim() }
        : typeof r.discountRuleLabel === 'string' && r.discountRuleLabel.trim()
          ? { ruleLabel: r.discountRuleLabel.trim() }
          : {}),
      passActive,
      monthlyCapPaise,
      monthlyUsedPaise,
      monthlyRemainingPaise,
      capLabel,
    },
    commission: {
      vehicleCategory,
      currentSlab,
      ...(firstNum(commissionRaw.slabNumber) !== undefined
        ? { slabNumber: Math.floor(firstNum(commissionRaw.slabNumber)!) }
        : {}),
      ...(commissionRateBps !== undefined ? { rateBps: commissionRateBps } : {}),
      ...(commissionRatePct !== undefined ? { ratePercent: commissionRatePct } : {}),
      ...(firstNum(commissionRaw.commissionBasePaise) !== undefined
        ? { commissionBasePaise: nonNeg(firstNum(commissionRaw.commissionBasePaise)) }
        : {}),
      ...(firstNum(commissionRaw.commissionPaise) !== undefined
        ? { commissionPaise: nonNeg(firstNum(commissionRaw.commissionPaise)) }
        : {}),
      ...(firstNum(commissionRaw.riderFareNetPaise) !== undefined
        ? { riderFareNetPaise: nonNeg(firstNum(commissionRaw.riderFareNetPaise)) }
        : {}),
      qualifyingFareFloorPaise: qualifyingFloor,
      qualifyingFareFloorLabel:
        qualifyingFloor > 0 ? `${formatFareAmount(qualifyingFloor)}+ qualifying fare` : 'Qualifying fare applies',
      slabs: commissionSlabs,
      ...(typeof commissionRaw.commissionBaseRule === 'string' && commissionRaw.commissionBaseRule.trim()
        ? { commissionBaseRule: commissionRaw.commissionBaseRule.trim() }
        : {}),
    },
    payment: {
      channel,
      targetOnlinePct: nonNeg(firstNum(paymentRaw.targetOnlinePct, 40)),
      targetCashUpiDirectPct: nonNeg(firstNum(paymentRaw.targetCashUpiDirectPct, 60)),
    },
    infraReserve: {
      reservePct,
      reservePaise,
      distributablePaise,
      basisPaise: nonNeg(firstNum(reserveRaw.basisPaise, totalChargePaise)),
    },
    ...(r.disclosure && typeof r.disclosure === 'object'
      ? { disclosure: { ...(r.disclosure as Record<string, unknown>) } }
      : {}),
  };
}

/** Itemized fare lines in display order (fees shown even when waived). */
export function fareBreakdownLines(bd: FareBreakdownView | null | undefined): FareBreakdownLineView[] {
  if (!bd) return [];
  const rows: FareBreakdownLineView[] = [];
  const push = (key: string, label: string, amountPaise: number, tone: FareBreakdownLineTone = 'normal', force = false) => {
    if (!force && amountPaise <= 0) return;
    rows.push({ key, label, amountPaise, tone });
  };
  push('base', 'Base fare', bd.baseFarePaise);
  push('distance', bd.distance.perKmPaise > 0 ? `Distance fare (${formatFareAmount(bd.distance.perKmPaise)}/km)` : 'Distance fare', bd.distanceFarePaise);
  push('time', 'Time fare', bd.timeFarePaise);
  push('night', 'Night fare', bd.nightFarePaise);
  push('waiting', 'Waiting charge', bd.waitingFarePaise);
  push('pickup', 'Pickup compensation', bd.pickupCompensationPaise);
  push('extraStop', 'Extra stop fare', bd.extraStopFarePaise);
  push('platformFee', bd.platformFee.label, bd.platformFee.chargePaise, 'fee', true);
  push('tax', 'GST / Tax', bd.taxPaise);
  push('passThrough', 'Tolls / pass-through', bd.passThroughPaise);
  return rows;
}

/** Summary chip copy for the booking/payment summary card. */
export function fareBreakdownSummaryChip(bd: FareBreakdownView | null | undefined): string {
  if (!bd) return '';
  const parts: string[] = [];
  if (bd.platformFee.waived) parts.push('Platform fee waived (Pass)');
  else if (bd.platformFee.chargePaise > 0) parts.push(`Platform fee ${formatFareAmount(bd.platformFee.chargePaise)}`);
  if (bd.discount.appliedPaise > 0) parts.push(`Discount −${formatFareAmount(bd.discount.appliedPaise)}`);
  if (bd.platformFee.waived) parts.push('Pass active');
  return parts.join(' · ');
}

/** Discount + monthly cap line: applied, used/remaining of ₹149 or ₹349. */
export function fareBreakdownDiscountCopy(bd: FareBreakdownView | null | undefined): string {
  if (!bd) return '';
  const d = bd.discount;
  const parts: string[] = [];
  if (d.appliedPaise > 0) {
    parts.push(`${formatFareAmount(d.appliedPaise)} discount applied${d.ruleLabel ? ` (${d.ruleLabel})` : ''}`);
  } else {
    parts.push('No discount applied on this ride');
  }
  parts.push(`${formatFareAmount(d.monthlyRemainingPaise)} left of ${formatFareAmount(d.monthlyCapPaise)} monthly cap`);
  return parts.join(' · ');
}

export function fareBreakdownDiscountPct(bd: FareBreakdownView | null | undefined): number {
  if (!bd || bd.discount.monthlyCapPaise <= 0) return 0;
  const pct = Math.round((bd.discount.monthlyUsedPaise / bd.discount.monthlyCapPaise) * 100);
  return Math.max(0, Math.min(100, pct));
}

/** Vehicle-aware commission ladder headline. */
export function fareBreakdownCommissionHeadline(bd: FareBreakdownView | null | undefined): string {
  if (!bd) return '';
  const c = bd.commission;
  const ladder =
    c.slabs.length > 0
      ? c.slabs.map((s) => `${s.ratePercent}%`).join(' → ')
      : '15% → 12% → 10%';
  const rate =
    c.ratePercent !== undefined && c.ratePercent !== null
      ? ` · current ${c.ratePercent}%${c.currentSlab ? ` (slab #${c.currentSlab})` : ''}`
      : '';
  return `${bd.vehicleLabel} · ${c.qualifyingFareFloorLabel} · commission ${ladder}${rate}`;
}

export function fareBreakdownCommissionSlabLabel(slab: FareBreakdownCommissionSlabView): string {
  const range = slab.toRide === null ? `${slab.fromRide}+` : `${slab.fromRide}–${slab.toRide}`;
  return `${range} rides · ${slab.ratePercent}%${slab.current ? ' · current' : ''}`;
}

export function fareBreakdownPaymentChannelLabel(bd: FareBreakdownView | null | undefined): string {
  if (!bd) return '';
  return bd.payment.channel === 'online' ? 'Online' : 'Cash / UPI direct';
}

export function fareBreakdownReserveCopy(bd: FareBreakdownView | null | undefined): string {
  if (!bd) return '';
  const r = bd.infraReserve;
  return `${r.reservePct}% server/infra reserve (${formatFareAmount(r.reservePaise)}) on ${formatFareAmount(r.basisPaise)} · ${formatFareAmount(r.distributablePaise)} distributable`;
}

export function fareBreakdownDisclosureCopy(bd: FareBreakdownView | null | undefined): string[] {
  const disclosure = obj(bd?.disclosure);
  const order = ['fare', 'commission', 'platformFee', 'discount', 'reserve'] as const;
  const lines: string[] = [];
  for (const key of order) {
    const value = disclosure[key];
    if (typeof value === 'string' && value.trim()) lines.push(prettyLabel(value));
  }
  return lines;
}

/** True when the breakdown has enough data to render distance/comms slab detail. */
export function fareBreakdownHasSlabs(bd: FareBreakdownView | null | undefined): boolean {
  if (!bd) return false;
  return bd.distanceSlabs.length > 0 || bd.commission.slabs.length > 0;
}
