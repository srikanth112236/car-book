import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, apiUrl } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';
import {
  formatDateInZone,
  formatMoney as formatMoneyValue,
  formatMoneyIn as formatMoneyInValue,
  setMoneyDisplay,
  setMoneyLocale,
  setMoneyTimezone,
} from '@/lib/money';
import { translate, supportedLocale, type SupportedLocale } from '@/lib/i18n';
import { DomI18nTranslator } from '@/shared/providers/DomI18nTranslator';
import { fetchStorefront, tenantSlugFromPathname } from '@/features/public/api/storefront';

type ResolvedLocale = {
  locale: string;
  /** Settlement/ledger currency. */
  currency: string;
  displayCurrency: string;
  timezone: string;
  paymentCurrency?: string;
};

type FxRateTable = {
  base: string;
  rates: Record<string, number>;
  asOf: string | null;
  sources?: Record<string, string>;
  fallbackCurrencies?: string[];
  indicative?: boolean;
  disclaimer?: string;
};

type LocaleContextValue = ResolvedLocale & {
  locale: string;
  displayCurrency: string;
  settlementCurrency: string;
  currency: string;
  fxRate: number;
  fxAsOf: string | null;
  fxSource: string;
  fxIndicative: boolean;
  fxDisclaimer: string;
  supportedLocales: typeof LOCALE_CODES;
  supportedCurrencies: string[];
  setLocale: (locale: SupportedLocale) => void;
  setDisplayCurrency: (currency: string) => void;
  resetPreferences: () => void;
  formatMoney: (
    amount: number | string | undefined | null,
    options?: { currency?: string; baseCurrency?: string; rate?: number },
  ) => string;
  formatMoneyIn: (
    amount: number | string | undefined | null,
    sourceCurrency: string,
    options?: { maximumFractionDigits?: number },
  ) => string;
  formatDate: (iso: string | Date | undefined | null, options?: Intl.DateTimeFormatOptions) => string;
  t: (key: string, vars?: Record<string, string | number>) => string;
};

const LOCALE_CODES = ['en-IN', 'en-US', 'en-GB', 'hi-IN'] as const;
const DEFAULT_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'];
const LOCALE_KEY = 'wh-ui-locale';
const CURRENCY_KEY = 'wh-ui-display-currency';

const DEFAULT: LocaleContextValue = {
  locale: 'en-IN',
  currency: 'INR',
  displayCurrency: 'INR',
  settlementCurrency: 'INR',
  timezone: 'Asia/Kolkata',
  paymentCurrency: 'INR',
  fxRate: 1,
  fxAsOf: null,
  fxSource: 'identity',
  fxIndicative: false,
  fxDisclaimer:
    'Indicative display conversion only. Invoices, ledger entries and online payments use the tenant settlement currency; online charging is currently INR-only.',
  supportedLocales: LOCALE_CODES,
  supportedCurrencies: DEFAULT_CURRENCIES,
  setLocale: () => undefined,
  setDisplayCurrency: () => undefined,
  resetPreferences: () => undefined,
  formatMoney: (amount, options) => formatMoneyValue(amount, options),
  formatMoneyIn: (amount, source, options) => formatMoneyInValue(amount, source, options),
  formatDate: (iso, options) => formatDateInZone(iso, 'Asia/Kolkata', 'en-IN', options),
  t: (key, vars) => translate(key, 'en-IN', vars),
};

const LocaleContext = createContext<LocaleContextValue>(DEFAULT);

const PUBLIC_COMPANY_ID = String(
  import.meta.env.VITE_LEAD_COMPANY_ID || import.meta.env.VITE_PUBLIC_COMPANY_ID || 'comp_demo_seed01',
).trim();

function readPreference(key: string): string {
  try {
    return String(localStorage.getItem(key) || '');
  } catch {
    return '';
  }
}

async function timedJson<T>(url: string, timeoutMs = 4_000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    return (await response.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Loads the effective tenant/branch locale and the display-only FX snapshot,
 * then feeds both the React context and legacy money helpers. Language and
 * display-currency changes persist per browser and reload once so every
 * already-rendered legacy surface picks up the new values consistently.
 */
export function LocaleProvider({ children }: { children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const activeBranchId = useBranchStore((s) => s.activeBranchId);
  const [preferenceLocale, setPreferenceLocale] = useState(() => readPreference(LOCALE_KEY));
  const [preferenceCurrency, setPreferenceCurrency] = useState(() => readPreference(CURRENCY_KEY));
  const [pathname, setPathname] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/',
  );
  const tenantSlug = tenantSlugFromPathname(pathname);
  const [ready, setReady] = useState(false);
  const [resolved, setResolved] = useState<ResolvedLocale>({
    locale: 'en-IN',
    currency: 'INR',
    displayCurrency: 'INR',
    timezone: 'Asia/Kolkata',
    paymentCurrency: 'INR',
  });
  const [fx, setFx] = useState<{
    table: FxRateTable | null;
    currencies: string[];
  }>({ table: null, currencies: DEFAULT_CURRENCIES });

  useEffect(() => {
    const syncPathname = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', syncPathname);
    window.addEventListener('wh:route-change', syncPathname);
    return () => {
      window.removeEventListener('popstate', syncPathname);
      window.removeEventListener('wh:route-change', syncPathname);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      let data: any = null;
      const storefront = tenantSlug ? await fetchStorefront(tenantSlug) : null;
      try {
        if (user && !tenantSlug) {
          const branch =
            activeBranchId && activeBranchId !== 'all'
              ? `?branchId=${encodeURIComponent(activeBranchId)}`
              : '';
          data = await api<any>(`/settings/locale${branch}`);
        } else {
          const companyId = storefront?.companyId || PUBLIC_COMPANY_ID;
          data = await timedJson<any>(
            `${apiUrl}/public/locale?companyId=${encodeURIComponent(companyId)}`,
          );
        }
      } catch {
        data = storefront
          ? {
              locale: storefront.locale,
              currency: storefront.currency,
              displayCurrency: storefront.displayCurrency,
              timezone: storefront.timezone,
            }
          : null;
      }
      const next: ResolvedLocale = {
        locale: supportedLocale(data?.locale || storefront?.locale || 'en-IN'),
        currency: String(data?.currency || storefront?.currency || 'INR').toUpperCase(),
        displayCurrency: String(
          data?.displayCurrency || storefront?.displayCurrency || data?.currency || storefront?.currency || 'INR',
        ).toUpperCase(),
        timezone: data?.timezone || storefront?.timezone || 'Asia/Kolkata',
        paymentCurrency: data?.paymentCurrency || 'INR',
      };
      let table: FxRateTable | null = null;
      let currencies = DEFAULT_CURRENCIES;
      try {
        const [currencyInfo, rates] = await Promise.all([
          timedJson<any>(`${apiUrl}/fx/currencies`),
          timedJson<FxRateTable>(`${apiUrl}/fx/rates?base=${encodeURIComponent(next.currency)}`),
        ]);
        if (Array.isArray(currencyInfo?.currencies)) {
          currencies = currencyInfo.currencies.map((row: any) => String(row.code)).filter(Boolean);
        }
        table = rates;
      } catch {
        table = null;
      }
      if (cancelled) return;
      const effectiveLocale = supportedLocale(preferenceLocale || next.locale);
      const requestedDisplay = String(preferenceCurrency || next.displayCurrency || next.currency).toUpperCase();
      const effectiveDisplay =
        requestedDisplay === next.currency ||
        table?.rates?.[requestedDisplay] !== undefined ||
        currencies.includes(requestedDisplay)
          ? requestedDisplay
          : next.currency;
      const rate =
        effectiveDisplay === next.currency
          ? 1
          : Number(table?.rates?.[effectiveDisplay] || 1);
      const source =
        effectiveDisplay === next.currency
          ? 'identity'
          : String(table?.sources?.[effectiveDisplay] || 'fallback');

      setMoneyLocale(effectiveLocale, next.currency);
      setMoneyTimezone(next.timezone);
      setMoneyDisplay({
        displayCurrency: effectiveDisplay,
        rate,
        rateAsOf: table?.asOf || null,
        rateSource: source,
        indicative: effectiveDisplay !== next.currency,
      });
      document.documentElement.lang = effectiveLocale;
      document.documentElement.dir = 'ltr';
      setResolved(next);
      setFx({ table, currencies });
      setReady(true);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [user, user?.companyId, user?.activeBranchId, activeBranchId, preferenceLocale, preferenceCurrency, tenantSlug]);

  const effectiveLocale = supportedLocale(preferenceLocale || resolved.locale);
  const effectiveDisplay = String(
    preferenceCurrency || resolved.displayCurrency || resolved.currency,
  ).toUpperCase();
  const fxRate =
    effectiveDisplay === resolved.currency ? 1 : Number(fx.table?.rates?.[effectiveDisplay] || 1);
  const fxSource =
    effectiveDisplay === resolved.currency
      ? 'identity'
      : String(fx.table?.sources?.[effectiveDisplay] || 'fallback');
  const fxIndicative = effectiveDisplay !== resolved.currency;

  const value = useMemo<LocaleContextValue>(
    () => ({
      ...resolved,
      locale: effectiveLocale,
      currency: effectiveDisplay,
      displayCurrency: effectiveDisplay,
      settlementCurrency: resolved.currency,
      fxRate,
      fxAsOf: fx.table?.asOf || null,
      fxSource,
      fxIndicative,
      fxDisclaimer: fx.table?.disclaimer || DEFAULT.fxDisclaimer,
      supportedLocales: LOCALE_CODES,
      supportedCurrencies: fx.currencies,
      setLocale: (locale) => {
        if (!LOCALE_CODES.includes(locale)) return;
        try {
          localStorage.setItem(LOCALE_KEY, locale);
        } catch {
          /* ignore storage failures */
        }
        setPreferenceLocale(locale);
        window.location.reload();
      },
      setDisplayCurrency: (currency) => {
        const code = String(currency || '').toUpperCase();
        if (!code || !fx.currencies.includes(code)) return;
        try {
          localStorage.setItem(CURRENCY_KEY, code);
        } catch {
          /* ignore storage failures */
        }
        setPreferenceCurrency(code);
        window.location.reload();
      },
      resetPreferences: () => {
        try {
          localStorage.removeItem(LOCALE_KEY);
          localStorage.removeItem(CURRENCY_KEY);
        } catch {
          /* ignore */
        }
        setPreferenceLocale('');
        setPreferenceCurrency('');
        window.location.reload();
      },
      formatMoney: (amount, options) =>
        formatMoneyValue(amount, {
          ...options,
          baseCurrency: options?.baseCurrency || resolved.currency,
          currency: options?.currency || effectiveDisplay,
          rate:
            options?.rate ??
            (options?.currency && options.currency !== effectiveDisplay
              ? 1
              : fxRate),
        }),
      formatMoneyIn: (amount, sourceCurrency, options) =>
        formatMoneyInValue(amount, sourceCurrency, options),
      formatDate: (iso, options) => formatDateInZone(iso, resolved.timezone, effectiveLocale, options),
      t: (key, vars) => translate(key, effectiveLocale, vars),
    }),
    [
      resolved,
      effectiveLocale,
      effectiveDisplay,
      fxRate,
      fxSource,
      fxIndicative,
      fx.table?.asOf,
      fx.table?.disclaimer,
      fx.currencies,
    ],
  );

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface text-sm font-semibold text-ink-soft">
        {translate('common.loading', effectiveLocale)}
      </div>
    );
  }

  return (
    <LocaleContext.Provider value={value}>
      <DomI18nTranslator
        locale={effectiveLocale}
        settlementCurrency={resolved.currency}
        displayCurrency={effectiveDisplay}
        fxRate={fxRate}
      >
        {children}
      </DomI18nTranslator>
    </LocaleContext.Provider>
  );
}

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}
