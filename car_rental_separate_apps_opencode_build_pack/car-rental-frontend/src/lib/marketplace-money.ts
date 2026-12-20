import { formatDateInZone, formatMoney, getMoneyLocale } from '@/lib/money';

const isDefaultInr = () => {
  const config = getMoneyLocale();
  return config.displayCurrency === 'INR' && config.settlementCurrency === 'INR';
};

/**
 * Marketplace money formatter. Keeps the existing no-decimal INR rendering
 * exactly as before, and uses the global display-currency/FX config when the
 * visitor switches currency (amounts stay stored/settled in INR).
 */
export function mkMoney(amount: number | string | null | undefined): string {
  if (isDefaultInr()) return `₹${Number(amount || 0).toLocaleString('en-IN')}`;
  return formatMoney(amount);
}

/** Same as mkMoney but preserves the compact no-comma INR form used by rate chips. */
export function mkMoneyPlain(amount: number | string | null | undefined): string {
  if (isDefaultInr()) return `₹${Number(amount || 0)}`;
  return formatMoney(amount);
}

/** Locale/timezone-aware timestamp formatter for marketplace surfaces. */
export function mkDateTime(
  iso: string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  fallback = '',
): string {
  if (!iso) return fallback;
  const config = getMoneyLocale();
  const formatted = formatDateInZone(iso, config.timezone, config.locale, options);
  return formatted || fallback;
}

export function marketplaceFxConfig() {
  const config = getMoneyLocale();
  return {
    indicative: config.indicative,
    displayCurrency: config.displayCurrency,
    settlementCurrency: config.settlementCurrency,
    locale: config.locale,
    timezone: config.timezone,
  };
}
