import { useLocale } from '@/shared/providers/LocaleProvider';
import { LOCALE_OPTIONS } from '@/lib/i18n';
import { cn } from '@/lib/cn';

export function LocaleCurrencyControls({
  compact = false,
  className,
  tone = 'light',
}: {
  compact?: boolean;
  className?: string;
  tone?: 'light' | 'dark' | 'public';
}) {
  const {
    locale,
    displayCurrency,
    settlementCurrency,
    supportedCurrencies,
    fxIndicative,
    fxRate,
    fxAsOf,
    setLocale,
    setDisplayCurrency,
  } = useLocale();

  const selectClass = cn(
    'h-9 rounded-lg border px-2 text-xs font-semibold outline-none transition',
    tone === 'dark'
      ? 'border-slate-700 bg-slate-900 text-slate-100'
      : tone === 'public'
        ? 'border-black/15 bg-white/70 text-[var(--pub-ink)] backdrop-blur'
        : 'border-line bg-surface text-ink-soft',
  );

  return (
    <div
      className={cn('flex items-center gap-1.5', className)}
      data-testid="locale-currency-controls"
    >
      <select
        aria-label="Language"
        title="Language"
        value={locale}
        onChange={(event) => setLocale(event.target.value as any)}
        className={selectClass}
        data-testid="locale-select"
      >
        {LOCALE_OPTIONS.map((option) => (
          <option key={option.code} value={option.code}>
            {compact ? option.nativeLabel : option.label}
          </option>
        ))}
      </select>
      <select
        aria-label="Display currency"
        title={`Display-only FX. Settlement currency: ${settlementCurrency}`}
        value={displayCurrency}
        onChange={(event) => setDisplayCurrency(event.target.value)}
        className={selectClass}
        data-testid="currency-select"
      >
        {supportedCurrencies.map((currency) => (
          <option key={currency} value={currency}>
            {currency}
          </option>
        ))}
      </select>
      {fxIndicative && (
        <span
          className={cn(
            'inline-flex h-7 items-center rounded-full px-2 text-[10px] font-extrabold',
            tone === 'dark'
              ? 'bg-amber-400/20 text-amber-200'
              : 'bg-amber-100 text-amber-800',
          )}
          title={`Indicative FX only. 1 ${settlementCurrency} ≈ ${fxRate} ${displayCurrency}${
            fxAsOf ? ` · ${new Date(fxAsOf).toLocaleDateString()}` : ''
          }`}
          data-testid="fx-indicative"
        >
          FX
        </span>
      )}
    </div>
  );
}
