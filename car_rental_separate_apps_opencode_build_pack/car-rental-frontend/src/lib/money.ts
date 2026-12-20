/**
 * Active display locale/currency. LocaleProvider resolves the tenant/branch
 * settlement currency, then applies a display-only FX rate. Ledger amounts
 * always remain in the settlement currency; this module only renders them.
 */
let activeLocale = 'en-IN';
let activeSettlementCurrency = 'INR';
let activeDisplayCurrency = 'INR';
let activeRate = 1;
let activeRateAsOf: string | null = null;
let activeRateSource = 'identity';
let activeIndicative = false;
let activeTimezone = 'Asia/Kolkata';

export interface MoneyDisplayConfig {
  displayCurrency: string;
  rate: number;
  rateAsOf?: string | null;
  rateSource?: string;
  indicative?: boolean;
}

export function setMoneyLocale(locale?: string, currency?: string): void {
  if (locale) activeLocale = locale;
  if (currency) {
    const code = String(currency).toUpperCase();
    activeSettlementCurrency = code;
    activeDisplayCurrency = code;
    activeRate = 1;
    activeRateAsOf = null;
    activeRateSource = 'identity';
    activeIndicative = false;
  }
}

export function setMoneyTimezone(timezone?: string): void {
  if (timezone) activeTimezone = String(timezone);
}

export function setMoneyDisplay(config: MoneyDisplayConfig): void {
  const display = String(config.displayCurrency || activeSettlementCurrency).toUpperCase();
  const rate = Number(config.rate);
  activeDisplayCurrency = display;
  activeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  activeRateAsOf = config.rateAsOf || null;
  activeRateSource = config.rateSource || (display === activeSettlementCurrency ? 'identity' : 'fallback');
  activeIndicative =
    config.indicative === true || (display !== activeSettlementCurrency && activeRateSource !== 'identity');
}

export function getMoneyLocale(): {
  locale: string;
  currency: string;
  settlementCurrency: string;
  displayCurrency: string;
  rate: number;
  rateAsOf: string | null;
  rateSource: string;
  indicative: boolean;
  timezone: string;
} {
  return {
    locale: activeLocale,
    currency: activeDisplayCurrency,
    settlementCurrency: activeSettlementCurrency,
    displayCurrency: activeDisplayCurrency,
    rate: activeRate,
    rateAsOf: activeRateAsOf,
    rateSource: activeRateSource,
    indicative: activeIndicative,
    timezone: activeTimezone,
  };
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function convertDisplayAmount(amount: number, rate: number): number {
  const numeric = Number(amount);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  return roundMoney(safe * (Number.isFinite(rate) && rate > 0 ? rate : 1));
}

/**
 * Rewrite legacy hard-coded ₹/Rs./INR text nodes into the active display
 * currency. This covers the long tail of pre-i18n screens without touching
 * form input values. Amounts written with k/L/Cr shorthand are left alone.
 */
export function convertCurrencyText(
  text: string,
  options?: {
    locale?: string;
    baseCurrency?: string;
    displayCurrency?: string;
    rate?: number;
  },
): string {
  const base = String(options?.baseCurrency || activeSettlementCurrency).toUpperCase();
  const display = String(options?.displayCurrency || activeDisplayCurrency).toUpperCase();
  if (!text || base === display) return text;
  const rate = Number(options?.rate ?? activeRate);
  if (!Number.isFinite(rate) || rate <= 0) return text;
  return text.replace(
    /(?:₹|Rs\.?|INR)\s*([0-9][0-9,]*(?:\.[0-9]+)?)(?![0-9.,]*\s*(?:k|K|L|l|Cr|CR|cr)\b)/g,
    (_match, raw: string) => {
      const amount = Number(String(raw).replace(/,/g, ''));
      if (!Number.isFinite(amount)) return _match;
      return formatMoney(amount, {
        baseCurrency: base,
        currency: display,
        locale: options?.locale || activeLocale,
        rate,
      });
    },
  );
}

export function formatMoney(
  amount: number | string | undefined | null,
  options?: {
    currency?: string;
    locale?: string;
    maximumFractionDigits?: number;
    baseCurrency?: string;
    rate?: number;
  },
): string {
  const numeric = Number(amount ?? 0);
  const locale = options?.locale || activeLocale;
  const sourceCurrency = String(options?.baseCurrency || activeSettlementCurrency).toUpperCase();
  const targetCurrency = String(options?.currency || activeDisplayCurrency).toUpperCase();
  const rate =
    options?.rate ??
    (sourceCurrency === activeSettlementCurrency && targetCurrency === activeDisplayCurrency
      ? activeRate
      : 1);
  const value = sourceCurrency === targetCurrency
    ? (Number.isFinite(numeric) ? numeric : 0)
    : convertDisplayAmount(Number.isFinite(numeric) ? numeric : 0, rate);
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: targetCurrency,
      minimumFractionDigits: 0,
      maximumFractionDigits: options?.maximumFractionDigits ?? 2,
    }).format(value);
  } catch {
    return `${targetCurrency} ${value.toFixed(2)}`;
  }
}

/** Format an amount whose storage currency is not the active settlement currency. */
export function formatMoneyIn(
  amount: number | string | undefined | null,
  sourceCurrency: string,
  options?: { locale?: string; maximumFractionDigits?: number },
): string {
  return formatMoney(amount, {
    ...options,
    baseCurrency: sourceCurrency,
    currency: activeDisplayCurrency,
  });
}

/** Short alias used by new surfaces; `inr()` in format.ts delegates here. */
export function money(amount: number | string | undefined | null, currency?: string): string {
  return formatMoney(amount, currency ? { currency } : undefined);
}

export function formatDateInZone(
  iso: string | Date | undefined | null,
  timezone: string,
  locale = activeLocale,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
): string {
  if (!iso) return '';
  const date = iso instanceof Date ? iso : new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale, { timeZone: timezone, ...options }).format(date);
  } catch {
    return date.toLocaleString(locale);
  }
}
