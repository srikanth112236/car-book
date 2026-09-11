import { Injectable } from '@nestjs/common';

export interface PricingInput {
  packageBasePrice: number;
  includedKm: number;
  includedHours: number;
  extraKmRate: number;
  extraHourRate: number;
  estimatedKm: number;
  estimatedHours: number;
  driverCharge?: number;
  /** Per-day driver billing (from the plan). Applied only when withDriver. */
  driverPerDay?: number;
  driverDays?: number;
  withDriver?: boolean;
  toll?: number;
  parking?: number;
  airportFee?: number;
  nightCharge?: number;
  customCharges?: { label: string; amount: number }[];
  discount?: number;
  taxRate?: number; // e.g. 0.18
}

export interface PricingResult {
  lineItems: { label: string; amount: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
}

@Injectable()
export class PricingService {
  calculate(input: PricingInput): PricingResult {
    // Phase 3 integrity: clamp every client-controlled money input >= 0.
    // Client `total` is NEVER trusted — always recomputed server-side.
    const clamp0 = (n: any) => (Number.isFinite(Number(n)) ? Math.max(0, Number(n)) : 0);
    const base = clamp0(input.packageBasePrice);
    const extraKmRate = clamp0(input.extraKmRate);
    const extraHourRate = clamp0(input.extraHourRate);
    const estimatedKm = clamp0(input.estimatedKm);
    const estimatedHours = clamp0(input.estimatedHours);
    const driverCharge = clamp0(input.driverCharge);
    const driverPerDay = clamp0(input.driverPerDay);
    const toll = clamp0(input.toll);
    const parking = clamp0(input.parking);
    const airportFee = clamp0(input.airportFee);
    const nightCharge = clamp0(input.nightCharge);
    const rawTaxRate = Number(input.taxRate ?? 0);
    const taxRate = !Number.isFinite(rawTaxRate) ? 0 : Math.min(0.28, Math.max(0, rawTaxRate));
    const rawDiscount = clamp0(input.discount);

    const lineItems: { label: string; amount: number }[] = [];
    lineItems.push({ label: 'Base fare', amount: round2(base) });

    const extraKm = Math.max(0, estimatedKm - clamp0(input.includedKm));
    if (extraKm > 0) lineItems.push({ label: `Extra KM (${extraKm} x ${extraKmRate})`, amount: round2(extraKm * extraKmRate) });

    const extraHours = Math.max(0, estimatedHours - clamp0(input.includedHours));
    if (extraHours > 0) lineItems.push({ label: `Extra hours (${extraHours} x ${extraHourRate})`, amount: round2(extraHours * extraHourRate) });

    if (driverCharge > 0) lineItems.push({ label: 'Driver charge', amount: round2(driverCharge) });

    const driverDays = Math.max(0, Math.floor(clamp0(input.driverDays)));
    if (input.withDriver !== false && driverDays > 0 && driverPerDay > 0) {
      lineItems.push({
        label: `Driver (${driverDays} day${driverDays === 1 ? '' : 's'} x ${driverPerDay})`,
        amount: round2(driverDays * driverPerDay),
      });
    }
    if (toll > 0) lineItems.push({ label: 'Toll', amount: round2(toll) });
    if (parking > 0) lineItems.push({ label: 'Parking', amount: round2(parking) });
    if (airportFee > 0) lineItems.push({ label: 'Airport fee', amount: round2(airportFee) });
    if (nightCharge > 0) lineItems.push({ label: 'Night charge', amount: round2(nightCharge) });
    for (const c of input.customCharges ?? []) {
      const amt = clamp0((c as any)?.amount);
      const label = String((c as any)?.label ?? 'Custom charge').slice(0, 120);
      if (amt > 0) lineItems.push({ label, amount: round2(amt) });
    }

    const subtotal = round2(lineItems.reduce((s, l) => s + l.amount, 0));
    const discount = round2(Math.min(rawDiscount, subtotal));
    const taxable = round2(subtotal - discount);
    const tax = round2(taxRate * taxable);
    const total = round2(taxable + tax);
    return { lineItems, subtotal, discount, tax: round2(tax), total: round2(total) };
  }
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
