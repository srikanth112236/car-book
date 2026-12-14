import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, apiUrl } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';
import { formatDateInZone, formatMoney, setMoneyLocale } from '@/lib/money';
import { translate } from '@/lib/i18n';

type ResolvedLocale = {
  locale: string;
  currency: string;
  timezone: string;
  paymentCurrency?: string;
};

type LocaleContextValue = ResolvedLocale & {
  formatMoney: (amount: number | string | undefined | null, options?: { currency?: string }) => string;
  formatDate: (iso: string | Date | undefined | null, options?: Intl.DateTimeFormatOptions) => string;
  t: (key: string, vars?: Record<string, string | number>) => string;
};

const DEFAULT: LocaleContextValue = {
  locale: 'en-IN',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  paymentCurrency: 'INR',
  formatMoney: (amount) => formatMoney(amount),
  formatDate: (iso, options) => formatDateInZone(iso, 'Asia/Kolkata', 'en-IN', options),
  t: (key, vars) => translate(key, 'en-IN', vars),
};

const LocaleContext = createContext<LocaleContextValue>(DEFAULT);

const PUBLIC_COMPANY_ID = String(
  import.meta.env.VITE_LEAD_COMPANY_ID || import.meta.env.VITE_PUBLIC_COMPANY_ID || 'comp_demo_seed01',
).trim();

/**
 * Loads the effective tenant/branch locale once and feeds the money/date
 * helpers. It never blocks rendering: defaults (INR / en-IN / Asia/Kolkata)
 * apply until the resolver answers, and failures keep those defaults.
 */
export function LocaleProvider({ children }: { children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const activeBranchId = useBranchStore((s) => s.activeBranchId);
  const [resolved, setResolved] = useState<ResolvedLocale>({
    locale: 'en-IN',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    paymentCurrency: 'INR',
  });

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        let data: any;
        if (user) {
          const branch = activeBranchId && activeBranchId !== 'all' ? `?branchId=${encodeURIComponent(activeBranchId)}` : '';
          data = await api<any>(`/settings/locale${branch}`);
        } else {
          const response = await fetch(
            `${apiUrl}/public/locale?companyId=${encodeURIComponent(PUBLIC_COMPANY_ID)}`,
          );
          if (!response.ok) return;
          data = await response.json();
        }
        if (cancelled || !data?.locale || !data?.currency) return;
        setMoneyLocale(data.locale, data.currency);
        document.documentElement.lang = data.locale;
        setResolved({
          locale: data.locale,
          currency: data.currency,
          timezone: data.timezone || 'Asia/Kolkata',
          paymentCurrency: data.paymentCurrency || data.currency,
        });
      } catch {
        /* keep defaults */
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [user, user?.companyId, user?.activeBranchId, activeBranchId]);

  const value = useMemo<LocaleContextValue>(
    () => ({
      ...resolved,
      formatMoney: (amount, options) =>
        formatMoney(amount, {
          currency: options?.currency || resolved.currency,
          locale: resolved.locale,
        }),
      formatDate: (iso, options) =>
        formatDateInZone(iso, resolved.timezone, resolved.locale, options),
      t: (key, vars) => translate(key, resolved.locale, vars),
    }),
    [resolved],
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}
