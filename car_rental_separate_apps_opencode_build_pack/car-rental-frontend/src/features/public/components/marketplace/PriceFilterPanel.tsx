import { useEffect, useState } from 'react';
import { Check, Info } from 'lucide-react';
import { mkMoney } from '@/lib/marketplace-money';
import { RangeSlider } from './ui-kit';
import type { MarketplaceFilters } from '../../types/marketplace';
import type { MarketplaceSearchPatch, MarketplaceSearchState } from '../../lib/search-state';
import {
  DEFAULT_PRICE_POLICY,
  PRICE_UNITS,
  PRICE_UNIT_SUFFIX,
  priceUnitStep,
  type PriceBasisMeta,
  type PriceUnit,
} from '../../lib/price-estimate';

export interface PriceFilterFacets {
  price?: { min?: number; max?: number };
  priceBands?: { min: number; max: number; count: number }[];
  priceBasis?: PriceBasisMeta;
}

export interface PriceFilterPanelProps {
  state: MarketplaceSearchState;
  updateState: (patch: MarketplaceSearchPatch) => void;
  filters: MarketplaceFilters;
  facets: PriceFilterFacets | null;
  setMany: (values: Record<string, string | number | boolean | undefined>) => void;
}

/**
 * Chunk 1.5: all-in transparent price histogram + unit switch (/hr /day /wk
 * /mo /trip) + "Include GST + Fuel/Driver Bata" toggle. Bounds/histogram come
 * from the API (`facets.price`, `facets.priceBands`, `facets.priceBasis`) so
 * slider values always match the filtered/sorted listing results.
 */
export function PriceFilterPanel({ state, updateState, filters, facets, setMany }: PriceFilterPanelProps) {
  const unit: PriceUnit = state.priceUnit ?? 'day';
  const allIn = Boolean(state.flags?.allIn);
  const priceMin = facets?.price?.min ?? 0;
  const step = facets?.priceBasis?.step ?? priceUnitStep(unit);
  const apiMax = facets?.price?.max ?? 0;
  // Hourly/weekly unit bounds can be below 1000; only fall back when facets are empty.
  const priceMax = apiMax > 0 ? Math.max(apiMax, priceMin + step) : 10000;
  const appliedMin = filters.minPrice ?? priceMin;
  const appliedMax = filters.maxPrice ?? priceMax;
  const [priceRange, setPriceRange] = useState<[number, number]>([appliedMin, appliedMax]);

  useEffect(() => {
    setPriceRange([filters.minPrice ?? priceMin, filters.maxPrice ?? priceMax]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facets?.price?.min, facets?.price?.max, filters.minPrice, filters.maxPrice, unit, allIn]);

  const priceDirty = Boolean(facets && (priceRange[0] !== appliedMin || priceRange[1] !== appliedMax));
  const applyPrice = () => {
    if (priceDirty) setMany({ minPrice: priceRange[0], maxPrice: priceRange[1] });
  };

  const changeUnit = (next: PriceUnit) => {
    if (next === unit) return;
    updateState({ priceUnit: next === 'day' ? undefined : next, price: undefined });
  };

  const toggleAllIn = () => {
    const flags = { ...(state.flags ?? {}) };
    if (flags.allIn) delete flags.allIn;
    else flags.allIn = true;
    updateState({ flags: Object.keys(flags).length ? flags : undefined, price: undefined });
  };

  const policy = facets?.priceBasis?.policy ?? DEFAULT_PRICE_POLICY;
  const suffix = PRICE_UNIT_SUFFIX[unit];

  return (
    <div data-testid="price-panel" className="w-full space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Price unit" className="inline-flex flex-wrap items-center gap-1">
          <span className="mr-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">Price unit</span>
          {PRICE_UNITS.map((value) => {
            const active = unit === value;
            return (
              <button
                key={value}
                type="button"
                data-testid={`price-unit-${value}`}
                aria-pressed={active}
                aria-label={`Price per ${PRICE_UNIT_SUFFIX[value]}`}
                onClick={() => changeUnit(value)}
                className={`mk-tap rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                  active
                    ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white shadow-[0_8px_18px_-12px_rgba(15,94,79,0.9)]'
                    : 'border-[#ddd6c8] bg-white text-[#3d4944] hover:border-[#0f5e4f]/45 hover:text-[#0f5e4f]'
                }`}
              >
                /{PRICE_UNIT_SUFFIX[value]}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          data-testid="price-allin-toggle"
          aria-pressed={allIn}
          onClick={toggleAllIn}
          className={`mk-tap inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
            allIn
              ? 'border-[#0f5e4f] bg-[#edf4f1] text-[#0f5e4f]'
              : 'border-[#ddd6c8] bg-white text-[#3d4944] hover:border-[#0f5e4f]/45 hover:text-[#0f5e4f]'
          }`}
        >
          {allIn ? <Check size={12} aria-hidden /> : <Info size={12} aria-hidden />}
          Include GST + Fuel/Driver Bata
        </button>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8b948f]">
        <span>
          Prices in INR /{suffix} · {allIn ? 'All-in estimate (GST + fuel + driver bata)' : 'Base rental'}
        </span>
        {facets?.priceBasis?.estimated !== false && (
          <span className="normal-case tracking-normal text-[#9aa39f]">approx. · no hidden charges</span>
        )}
      </div>

      <div data-testid="price-slider">
        <RangeSlider
          min={priceMin}
          max={priceMax}
          value={priceRange}
          onChange={setPriceRange}
          step={step}
          histogram={facets?.priceBands}
          unitSuffix={suffix}
        />
      </div>

      {allIn && (
        <p data-testid="price-assumptions" className="rounded-lg border border-[#e5dfd3] bg-white/80 px-2.5 py-1.5 text-[10px] leading-relaxed text-[#6b746f]">
          Estimate only: GST {policy.gstPct}% + fuel ≈{policy.fuelPct}% + driver bata ₹{policy.bataPerDay}/day (with-driver listings only). Final payable amount is confirmed by the signed booking quote.
        </p>
      )}

      <button
        type="button"
        data-testid="price-apply-button"
        disabled={!priceDirty}
        className="mk-tap min-h-[38px] w-full rounded-xl bg-[#12201c] px-4 text-xs font-bold text-white shadow-[0_10px_22px_-16px_rgba(18,32,28,0.9)] transition hover:bg-[#0f5e4f] disabled:bg-[#efeae0] disabled:text-[#8f9893] disabled:shadow-none md:w-auto"
        onClick={applyPrice}
      >
        {priceDirty ? 'Apply price' : 'Price applied'}
      </button>
    </div>
  );
}
