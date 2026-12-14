export const DEFAULT_LOCALE = 'en-IN';
export const DEFAULT_CURRENCY = 'INR';
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

/** Locales the UI ships translations for (fallback: en-IN). */
export const SUPPORTED_LOCALES = ['en-IN', 'en-US', 'en-GB', 'hi-IN'] as const;

/** Currencies a tenant/branch may configure for display and storage. */
export const SUPPORTED_CURRENCIES = ['INR', 'USD'] as const;

/**
 * Currencies the online payment provider can actually charge. Razorpay is
 * configured for INR; display in another currency must not create an order.
 */
export const PAYMENT_CURRENCIES = ['INR'] as const;

export function normalizeLocale(value: unknown): string | null {
  const locale = String(value ?? '').trim();
  return (SUPPORTED_LOCALES as readonly string[]).includes(locale) ? locale : null;
}

export function normalizeCurrency(value: unknown): string | null {
  const currency = String(value ?? '').trim().toUpperCase();
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(currency) ? currency : null;
}

export function isPaymentCurrencySupported(currency: unknown): boolean {
  return (PAYMENT_CURRENCIES as readonly string[]).includes(String(currency ?? '').toUpperCase());
}
