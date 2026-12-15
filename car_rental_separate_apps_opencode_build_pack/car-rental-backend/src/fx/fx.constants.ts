/**
 * Display-only FX. INR is the pivot because the payment provider charges INR
 * and the platform's rate snapshots are maintained per 1 INR.
 * These values are indicative fallbacks only; production should publish daily
 * rates through the SuperAdmin FX console.
 */
export const FX_PIVOT_CURRENCY = 'INR';

export const SUPPORTED_DISPLAY_CURRENCIES = [
  'INR',
  'USD',
  'EUR',
  'GBP',
  'AED',
  'SGD',
  'AUD',
  'CAD',
] as const;

export type DisplayCurrency = (typeof SUPPORTED_DISPLAY_CURRENCIES)[number];

export const PAYMENT_CURRENCIES = ['INR'] as const;

export const FX_FALLBACK_RATES: Record<string, number> = {
  INR: 1,
  USD: 0.012,
  EUR: 0.011,
  GBP: 0.0095,
  AED: 0.044,
  SGD: 0.016,
  AUD: 0.018,
  CAD: 0.0165,
};

export const FX_DISCLAIMER =
  'Indicative display conversion only. Invoices, ledger entries and online payments use the tenant settlement currency; online charging is currently INR-only.';

export function normalizeDisplayCurrency(value: unknown): DisplayCurrency | null {
  const currency = String(value ?? '').trim().toUpperCase();
  return (SUPPORTED_DISPLAY_CURRENCIES as readonly string[]).includes(currency)
    ? (currency as DisplayCurrency)
    : null;
}

export function fallbackRates(): Record<string, number> {
  const env = String(process.env.FX_DEFAULT_RATES || '').trim();
  if (env) {
    try {
      const parsed = JSON.parse(env);
      const merged: Record<string, number> = { ...FX_FALLBACK_RATES };
      for (const [rawCurrency, rawRate] of Object.entries(parsed || {})) {
        const currency = normalizeDisplayCurrency(rawCurrency);
        const rate = Number(rawRate);
        if (currency && Number.isFinite(rate) && rate > 0) merged[currency] = rate;
      }
      merged.INR = 1;
      return merged;
    } catch {
      /* use built-in indicative fallbacks */
    }
  }
  return { ...FX_FALLBACK_RATES };
}

export function roundFx(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}
