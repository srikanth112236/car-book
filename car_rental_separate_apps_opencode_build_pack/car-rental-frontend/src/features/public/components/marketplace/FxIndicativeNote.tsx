import { useLocale } from '@/shared/providers/LocaleProvider';

/**
 * Honest disclosure shown whenever the visitor switches to a display-only
 * currency. Settlement, invoices and payments remain in the tenant currency.
 */
export function FxIndicativeNote({ className = '' }: { className?: string }) {
  const { fxIndicative, displayCurrency, settlementCurrency } = useLocale();
  if (!fxIndicative) return null;
  return (
    <p
      data-testid="fx-indicative-note"
      className={`rounded-lg border border-[#ecd2a5] bg-[#fff8e9] px-2.5 py-2 text-[10px] leading-relaxed text-[#7a4c08] ${className}`}
    >
      Indicative display conversion in {displayCurrency}. Settlement and payment are in {settlementCurrency}.
    </p>
  );
}
