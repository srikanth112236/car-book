import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Package, Route, Truck, Weight } from 'lucide-react';
import {
  DELIVERY_ITEM_TYPES,
  DELIVERY_MAX_RADIUS_KM,
  type DeliveryItemType,
  type MarketplaceSearchPatch,
  type MarketplaceSearchState,
} from '../../lib/search-state';

const ITEM_LABELS: Record<DeliveryItemType, string> = {
  documents: 'Documents',
  small_parcel: 'Small parcel',
  medium_parcel: 'Medium parcel',
  large_parcel: 'Large parcel',
  food_safe: 'Food-safe',
  fragile: 'Fragile',
  cold_chain: 'Cold-chain',
  other: 'Other',
};

const WEIGHT_PRESETS: Array<{ kg: number; label: string }> = [
  { kg: 0.5, label: '≤ 0.5 kg' },
  { kg: 1, label: '1 kg' },
  { kg: 2, label: '2 kg' },
  { kg: 5, label: '5 kg' },
  { kg: 10, label: '10 kg' },
];

const RADIUS_PRESETS = [5, 10, 20, DELIVERY_MAX_RADIUS_KM];

function PinField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value?: string;
  onChange: (next: string | undefined) => void;
}) {
  const complete = Boolean(value && /^[1-9][0-9]{5}$/.test(value));
  const invalid = Boolean(value && value.length === 6 && !complete);
  return (
    <label htmlFor={id} className="block min-w-0">
      <span className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]">
        <MapPin size={11} aria-hidden className="text-[#0f5e4f]" />
        {label}
      </span>
      <input
        id={id}
        inputMode="numeric"
        autoComplete="postal-code"
        maxLength={6}
        value={value ?? ''}
        aria-invalid={invalid || undefined}
        aria-describedby={`${id}-hint`}
        placeholder="6-digit PIN"
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, '').slice(0, 6);
          onChange(digits || undefined);
        }}
        className={`h-11 w-full rounded-xl border bg-white px-3 text-sm font-semibold tracking-[0.08em] text-[#12201c] outline-none transition placeholder:font-normal placeholder:tracking-normal placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15 ${
          invalid ? 'border-red-300' : 'border-[#ddd6c8]'
        }`}
      />
      <span id={`${id}-hint`} className={`mt-1 block text-[10px] ${invalid ? 'text-red-600' : 'text-[#8b948f]'}`}>
        {invalid ? 'Enter a valid 6-digit Indian PIN (starts 1–9).' : complete ? 'PIN captured in the URL contract.' : 'Pickup/drop PIN saves with the search.'}
      </span>
    </label>
  );
}

function Pill({
  active,
  children,
  onClick,
  ariaLabel,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={ariaLabel}
      onClick={onClick}
      className={`mk-tap inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
        active
          ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white shadow-[0_8px_18px_-12px_rgba(15,94,79,0.9)]'
          : 'border-[#ddd6c8] bg-white text-[#3d4944] hover:border-[#0f5e4f]/45 hover:text-[#0f5e4f]'
      }`}
    >
      {children}
    </button>
  );
}

export interface DeliverySearchPanelProps {
  state: MarketplaceSearchState;
  updateState: (patch: MarketplaceSearchPatch) => void;
}

/**
 * Chunk 1.2 UI shell for the 5th marketplace search mode: Local delivery <=40 km.
 * Honest shell: delivery booking/serviceability/rider matching is Track 2, so
 * this panel only edits canonical URL search state + saved-search criteria and
 * never shows fake delivery results.
 */
export function DeliverySearchPanel({ state, updateState }: DeliverySearchPanelProps) {
  const deliveryQuery = new URLSearchParams();
  if (state.pickupPincode) deliveryQuery.set('pickupPincode', state.pickupPincode);
  if (state.dropPincode) deliveryQuery.set('dropPincode', state.dropPincode);
  if (state.weightKg) deliveryQuery.set('weightKg', String(state.weightKg));
  if (state.itemType) deliveryQuery.set('itemType', state.itemType);
  const deliveryQueryString = deliveryQuery.toString();

  const toggleFlag = (flag: 'sameDay' | 'loadingHelp') => {
    const flags = { ...(state.flags ?? {}) };
    if (flags[flag]) delete flags[flag];
    else flags[flag] = true;
    updateState({ flags: Object.keys(flags).length > 0 ? flags : undefined });
  };

  return (
    <section aria-labelledby="delivery-shell-title" className="mt-7 rounded-[24px] border border-[#e2dcd0] bg-[#fffdf9] p-5 shadow-[0_18px_45px_-34px_rgba(18,32,28,0.4)] md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#edf4f1] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#0f5e4f]">
            <Truck size={12} aria-hidden />
            Local delivery
          </span>
          <h2 id="delivery-shell-title" className="mk-display mt-2 text-xl font-bold tracking-tight text-[#12201c] md:text-2xl">
            Local delivery ≤{DELIVERY_MAX_RADIUS_KM} km
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#6b746f]">
            Set your pickup/drop PIN, parcel size and radius. These criteria are stored in the URL (shareable, back-button safe) and can be saved for alerts.
          </p>
        </div>
        <span className="rounded-full border border-[#cfe0d9] bg-[#edf4f1] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#0f5e4f]">
          Live · open delivery desk
        </span>
      </div>

      <div role="note" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#cfe0d9] bg-[#edf4f1]/70 px-3.5 py-2.5 text-[11px] leading-relaxed text-[#255a4d]">
        <span>
          Local delivery booking is live: check serviceability, see an itemised quote and book with a tracking link. Rider matching and live tracking arrive in later tracks.
        </span>
        <Link
          to={`/delivery${deliveryQueryString ? `?${deliveryQueryString}` : ''}`}
          data-testid="open-delivery-desk"
          className="mk-tap inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0f5e4f] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0b4d41]"
        >
          Open delivery desk
        </Link>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <PinField
          id="delivery-pickup-pincode"
          label="Pickup pincode"
          value={state.pickupPincode}
          onChange={(next) => updateState({ pickupPincode: next })}
        />
        <PinField
          id="delivery-drop-pincode"
          label="Drop pincode"
          value={state.dropPincode}
          onChange={(next) => updateState({ dropPincode: next })}
        />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div role="group" aria-label="Delivery radius" className="min-w-0">
          <div className="mb-1.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]">
            <Route size={11} aria-hidden className="text-[#0f5e4f]" />
            Radius
          </div>
          <div className="flex flex-wrap gap-1.5">
            {RADIUS_PRESETS.map((km) => (
              <Pill
                key={km}
                active={state.radiusKm === km}
                ariaLabel={`Radius ${km} km`}
                onClick={() => updateState({ radiusKm: state.radiusKm === km ? undefined : km })}
              >
                ≤ {km} km
              </Pill>
            ))}
          </div>
        </div>

        <div role="group" aria-label="Parcel weight" className="min-w-0">
          <div className="mb-1.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]">
            <Weight size={11} aria-hidden className="text-[#0f5e4f]" />
            Parcel weight
          </div>
          <div className="flex flex-wrap gap-1.5">
            {WEIGHT_PRESETS.map(({ kg, label }) => (
              <Pill
                key={kg}
                active={state.weightKg === kg}
                ariaLabel={`Parcel weight ${label}`}
                onClick={() => updateState({ weightKg: state.weightKg === kg ? undefined : kg })}
              >
                {label}
              </Pill>
            ))}
          </div>
        </div>

        <div role="group" aria-label="Parcel options" className="min-w-0">
          <div className="mb-1.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]">
            <Package size={11} aria-hidden className="text-[#0f5e4f]" />
            Parcel options
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Pill active={!!state.flags?.sameDay} onClick={() => toggleFlag('sameDay')}>
              Same-day slot
            </Pill>
            <Pill active={!!state.flags?.loadingHelp} onClick={() => toggleFlag('loadingHelp')}>
              Loading help
            </Pill>
          </div>
        </div>
      </div>

      <div role="group" aria-label="Parcel type" className="mt-5">
        <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]">Parcel type</div>
        <div className="flex flex-wrap gap-1.5">
          {DELIVERY_ITEM_TYPES.map((type) => (
            <Pill
              key={type}
              active={state.itemType === type}
              ariaLabel={`Parcel type ${ITEM_LABELS[type]}`}
              onClick={() => updateState({ itemType: state.itemType === type ? undefined : type })}
            >
              {ITEM_LABELS[type]}
            </Pill>
          ))}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#eee8dc] bg-[#fbf9f4] px-3.5 py-2.5 text-[11px] text-[#6b746f]">
        <span>
          Saved criteria:{' '}
          <strong className="font-semibold text-[#12201c]">
            {[
              state.pickupPincode && `Pickup ${state.pickupPincode}`,
              state.dropPincode && `Drop ${state.dropPincode}`,
              state.radiusKm && `≤${state.radiusKm} km`,
              state.weightKg && `${state.weightKg} kg`,
              state.itemType && ITEM_LABELS[state.itemType],
              state.flags?.sameDay && 'Same-day',
              state.flags?.loadingHelp && 'Loading help',
            ]
              .filter(Boolean)
              .join(' · ') || 'none yet — pick a PIN or parcel option'}
          </strong>
        </span>
        <span className="text-[10px] text-[#8b948f]">URL params: mode=delivery · pickupPincode · dropPincode · radiusKm · weightKg · itemType · sameDay · loadingHelp</span>
      </div>
    </section>
  );
}
