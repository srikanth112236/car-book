import {
  FX_PIVOT_CURRENCY,
  fallbackRates,
  normalizeDisplayCurrency,
  roundFx,
} from './fx.constants';

export interface RateTable {
  base: string;
  rates: Record<string, number>;
  asOf: string | null;
  sources: Record<string, string>;
  fallbackCurrencies: string[];
  indicative: true;
  note: string;
  disclaimer: string;
}

export interface ConvertedAmount {
  amount: number;
  converted: number;
  rate: number;
  from: string;
  to: string;
  asOf: string | null;
  source: string;
  indicative: true;
  disclaimer: string;
}

export function buildRateTable(
  baseCurrency: string,
  rows: Array<{ quoteCurrency: string; ratePerInr: number; effectiveDate?: Date | string; source?: string }>,
  asOf?: string | null,
): RateTable {
  const base = normalizeDisplayCurrency(baseCurrency) || FX_PIVOT_CURRENCY;
  const fallback = fallbackRates();
  const quotePerInr: Record<string, number> = { ...fallback, INR: 1 };
  const sources: Record<string, string> = {};
  const fallbackCurrencies: string[] = [];

  for (const currency of Object.keys(quotePerInr)) {
    sources[currency] = currency === 'INR' ? 'pivot' : 'fallback';
  }
  for (const row of rows) {
    const currency = normalizeDisplayCurrency(row.quoteCurrency);
    if (!currency || currency === 'INR') continue;
    const rate = Number(row.ratePerInr);
    if (!Number.isFinite(rate) || rate <= 0) continue;
    quotePerInr[currency] = rate;
    sources[currency] = String(row.source || 'manual');
  }
  for (const currency of Object.keys(quotePerInr)) {
    if (currency !== 'INR' && sources[currency] === 'fallback') fallbackCurrencies.push(currency);
  }

  const basePerInr = quotePerInr[base] || fallback[base] || 1;
  const rates: Record<string, number> = {};
  for (const currency of Object.keys(quotePerInr)) {
    rates[currency] = roundFx(quotePerInr[currency] / basePerInr, 8);
  }
  rates[base] = 1;

  return {
    base,
    rates,
    asOf: asOf || null,
    sources,
    fallbackCurrencies,
    indicative: true,
    note: 'Rates are expressed as quote units per 1 base unit and are for display only.',
    disclaimer:
      'Indicative display conversion only. Invoices, ledger entries and online payments use the tenant settlement currency; online charging is currently INR-only.',
  };
}

export function convertWithTable(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  table: RateTable,
): ConvertedAmount {
  const from = normalizeDisplayCurrency(fromCurrency) || table.base;
  const to = normalizeDisplayCurrency(toCurrency) || table.base;
  const numeric = Number(amount);
  const safeAmount = Number.isFinite(numeric) ? numeric : 0;
  const fromRate = from === table.base ? 1 : Number(table.rates[from] || 0);
  const toRate = to === table.base ? 1 : Number(table.rates[to] || 0);
  const rate = fromRate > 0 && toRate > 0 ? toRate / fromRate : 1;
  return {
    amount: roundFx(safeAmount, 2),
    converted: roundFx(safeAmount * rate, 2),
    rate: roundFx(rate, 8),
    from,
    to,
    asOf: table.asOf,
    source: from === to ? 'identity' : table.sources[to] || 'fallback',
    indicative: true,
    disclaimer: table.disclaimer,
  };
}
