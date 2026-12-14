/**
 * Active display currency/locale. Set once by LocaleProvider from the backend
 * resolver (tenant → branch), then every money helper formats consistently.
 */
let activeLocale = 'en-IN';
let activeCurrency = 'INR';

export function setMoneyLocale(locale?: string, currency?: string): void {
  if (locale) activeLocale = locale;
  if (currency) activeCurrency = String(currency).toUpperCase();
}

export function getMoneyLocale(): { locale: string; currency: string } {
  return { locale: activeLocale, currency: activeCurrency };
}

export function formatMoney(
  amount: number | string | undefined | null,
  options?: { currency?: string; locale?: string; maximumFractionDigits?: number },
): string {
  const value = Number(amount ?? 0);
  const locale = options?.locale || activeLocale;
  const currency = String(options?.currency || activeCurrency).toUpperCase();
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: options?.maximumFractionDigits ?? 2,
    }).format(Number.isFinite(value) ? value : 0);
  } catch {
    return `${currency} ${(Number.isFinite(value) ? value : 0).toFixed(2)}`;
  }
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
