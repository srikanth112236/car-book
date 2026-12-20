import {
  DELIVERY_VEHICLE_CLASSES,
  RIDER_PLAN_DURATION_TYPES,
  RIDER_PLAN_HOURS,
  type RiderPlanDurationType,
} from '../contracts/common.dto';
import type { RiderPlanDto } from '../contracts/rider.dto';

export const RIDER_PLAN_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,39}$/;
export const RIDER_PLAN_LAUNCH_CLASSES = ['2W', '3W'];
export const RIDER_PLAN_DEFAULT_QUOTA = 50;
export const RIDER_PLAN_DEFAULT_PRIORITY_WEIGHT = 5;
export const RIDER_PLAN_MAX_ZONES = 50;

export const RIDER_PLAN_DURATION_ORDER: Record<RiderPlanDurationType, number> = {
  daily: 0,
  weekly: 1,
  monthly: 2,
};

export function roundRiderMoney(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function normalizeRiderPlanCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function isValidRiderPlanCode(code: string): boolean {
  return RIDER_PLAN_CODE_RE.test(code);
}

export function resolveRiderPlanDurationHours(durationType: string): number {
  return RIDER_PLAN_HOURS[String(durationType ?? '').trim().toLowerCase() as RiderPlanDurationType] ?? 0;
}

/** D4/D5 rolling plan totals: base price + GST, rounded to paise (INR rupees). */
export function computeRiderPlanTotals(
  price: number,
  gstPct: number,
): { baseAmount: number; taxAmount: number; totalAmount: number } {
  const base = roundRiderMoney(Number.isFinite(Number(price)) ? Number(price) : 0);
  const gst = Number.isFinite(Number(gstPct)) ? Number(gstPct) : 0;
  const taxAmount = roundRiderMoney((base * gst) / 100);
  return {
    baseAmount: base,
    taxAmount,
    totalAmount: roundRiderMoney(base + taxAmount),
  };
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function iso(value: unknown): string | undefined {
  const date = parseDate(value);
  return date ? date.toISOString() : undefined;
}

export function isRiderPlanAvailableAt(plan: Record<string, any>, now: Date = new Date()): boolean {
  if (!plan || plan.active === false) return false;
  const activeFrom = parseDate(plan.activeFrom);
  if (activeFrom && activeFrom.getTime() > now.getTime()) return false;
  const activeTo = parseDate(plan.activeTo);
  if (activeTo && activeTo.getTime() <= now.getTime()) return false;
  return true;
}

export function compareRiderPlansForCatalog(a: Record<string, any>, b: Record<string, any>): number {
  const da = RIDER_PLAN_DURATION_ORDER[String(a?.durationType ?? '').toLowerCase() as RiderPlanDurationType] ?? 99;
  const db = RIDER_PLAN_DURATION_ORDER[String(b?.durationType ?? '').toLowerCase() as RiderPlanDurationType] ?? 99;
  if (da !== db) return da - db;
  const pa = Number(a?.price ?? 0);
  const pb = Number(b?.price ?? 0);
  if (pa !== pb) return pa - pb;
  return String(a?.code ?? '').localeCompare(String(b?.code ?? ''));
}

export function toRiderPlanDto(doc: any): RiderPlanDto {
  const src = typeof doc?.toObject === 'function' ? doc.toObject() : doc ?? {};
  const durationType = String(src.durationType ?? 'daily') as RiderPlanDurationType;
  const price = roundRiderMoney(Number(src.price ?? 0));
  const gstPct = roundRiderMoney(Number(src.gstPct ?? 0));
  const totals = computeRiderPlanTotals(price, gstPct);
  const activeFrom = iso(src.activeFrom);
  const activeTo = iso(src.activeTo);
  const createdAt = iso(src.createdAt);
  const updatedAt = iso(src.updatedAt);
  const vehicleClasses = Array.isArray(src.vehicleClasses)
    ? src.vehicleClasses.map((entry: any) => String(entry))
    : [...RIDER_PLAN_LAUNCH_CLASSES];
  return {
    ...(src.planId ? { planId: String(src.planId) } : {}),
    ...(src.companyId ? { companyId: String(src.companyId) } : {}),
    code: String(src.code ?? ''),
    name: String(src.name ?? ''),
    durationType,
    durationHours: Number(src.durationHours ?? resolveRiderPlanDurationHours(durationType) ?? 0),
    price,
    gstPct,
    taxAmount: totals.taxAmount,
    totalPrice: totals.totalAmount,
    vehicleClasses: vehicleClasses as RiderPlanDto['vehicleClasses'],
    zoneIds: Array.isArray(src.zoneIds) ? src.zoneIds.map(String) : [],
    jobQuotaFairUse: Number(src.jobQuotaFairUse ?? RIDER_PLAN_DEFAULT_QUOTA),
    ...(src.commissionRate !== undefined && src.commissionRate !== null
      ? { commissionRate: roundRiderMoney(Number(src.commissionRate)) }
      : {}),
    priorityDispatchWeight: Number(src.priorityDispatchWeight ?? RIDER_PLAN_DEFAULT_PRIORITY_WEIGHT),
    autoRenewAllowed: src.autoRenewAllowed === true,
    gracePeriodHours: Number(src.gracePeriodHours ?? 0),
    ...(src.refundPolicy ? { refundPolicy: String(src.refundPolicy) } : {}),
    ...(activeFrom ? { activeFrom } : {}),
    ...(activeTo ? { activeTo } : {}),
    ...(src.active !== undefined ? { active: src.active !== false } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export { RIDER_PLAN_DURATION_TYPES, DELIVERY_VEHICLE_CLASSES };
