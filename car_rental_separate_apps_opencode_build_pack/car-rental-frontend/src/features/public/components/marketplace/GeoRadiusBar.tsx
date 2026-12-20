import { useEffect, useRef, useState } from 'react';
import { LocateFixed, MapPin, X } from 'lucide-react';
import { publicApi } from '../../api/publicApi';
import type { SearchMode } from '../../types/marketplace';
import type { MarketplaceSearchPatch, MarketplaceSearchState } from '../../lib/search-state';
import {
  GEO_DEFAULT_RADIUS_KM,
  GEO_RADIUS_PRESETS,
  geoRadiusChipLabel,
  geolocationFailureMessage,
  isValidGeoRadius,
  isValidIndianPincode,
  normalizeManualPinInput,
  roundCoord,
} from '../../lib/geo-radius';

export interface GeoRadiusBarProps {
  state: MarketplaceSearchState;
  updateState: (patch: MarketplaceSearchPatch) => void;
  mode: SearchMode;
}

type Feedback = { kind: 'info' | 'success' | 'error'; text: string };

/**
 * Chunk 1.3: removable pincode/radius chip + "Near me" geolocation flow.
 * Every state change updates the canonical URL (and therefore the list API
 * query). Geolocation is strictly permission-gated; denial/unavailable/timeout
 * fall back to manual pincode entry with a clear accessible alert.
 */
export function GeoRadiusBar({ state, updateState, mode }: GeoRadiusBarProps) {
  const targetKey: 'pickupPincode' | 'pincode' = mode === 'delivery' ? 'pickupPincode' : 'pincode';
  const targetPin = state[targetKey];
  const inputRef = useRef<HTMLInputElement>(null);
  const [pinDraft, setPinDraft] = useState(targetPin ?? '');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  useEffect(() => {
    setPinDraft(targetPin ?? '');
  }, [targetPin]);

  const hasGeo = state.lat !== undefined && state.lng !== undefined;
  const chipLabel = geoRadiusChipLabel({
    pincode: targetPin,
    lat: state.lat,
    lng: state.lng,
    radiusKm: state.radiusKm,
  });
  const effectiveRadius = isValidGeoRadius(state.radiusKm) ? state.radiusKm : GEO_DEFAULT_RADIUS_KM;

  const pinPatch = (pin: string | undefined): MarketplaceSearchPatch =>
    targetKey === 'pickupPincode' ? { pickupPincode: pin } : { pincode: pin };

  const clearLocationFilter = () => {
    updateState({
      lat: undefined,
      lng: undefined,
      radiusKm: undefined,
      ...pinPatch(undefined),
    });
    setPinDraft('');
    setFeedback(null);
  };

  const commitManualPin = (raw: string) => {
    const digits = normalizeManualPinInput(raw);
    setPinDraft(digits);
    if (!digits) {
      updateState(pinPatch(undefined));
      return;
    }
    if (digits.length !== 6) return;
    if (!isValidIndianPincode(digits)) {
      setFeedback({ kind: 'error', text: 'Enter a valid 6-digit Indian PIN starting 1–9.' });
      return;
    }
    setFeedback(null);
    if (mode === 'delivery') {
      updateState({ pickupPincode: digits, lat: undefined, lng: undefined });
    } else {
      updateState({ pincode: digits, lat: undefined, lng: undefined, radiusKm: undefined });
    }
  };

  const useMyLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setFeedback({ kind: 'error', text: 'Location is not supported in this browser. Enter a pincode manually to search near you.' });
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setFeedback({ kind: 'info', text: 'Locating you…' });
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = roundCoord(position.coords.latitude);
        const lng = roundCoord(position.coords.longitude);
        const radiusKm = effectiveRadius;
        try {
          const nearby = await publicApi.marketplaceNearbyPincodes({ lat, lng, radiusKm, limit: 1, strategy: 'geo' });
          const nearest = String(nearby?.items?.[0]?.pincode || '').trim();
          if (isValidIndianPincode(nearest)) {
            updateState({ lat, lng, radiusKm, ...pinPatch(nearest) });
            setFeedback({
              kind: 'success',
              text: `Located near PIN ${nearest} (straight-line centroid, approx.). Adjust radius or remove the chip to clear.`,
            });
          } else {
            updateState({ lat, lng, radiusKm });
            setFeedback({ kind: 'info', text: 'Location set, but no nearby PIN was found. Enter a pincode manually if needed.' });
          }
        } catch {
          updateState({ lat, lng, radiusKm });
          setFeedback({ kind: 'error', text: 'Location set, but nearest PIN lookup failed. Enter a pincode manually if needed.' });
        } finally {
          setBusy(false);
        }
      },
      (error) => {
        setBusy(false);
        setFeedback({ kind: 'error', text: geolocationFailureMessage(error) });
        window.requestAnimationFrame(() => inputRef.current?.focus());
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  };

  const showRadiusPresets = hasGeo && mode !== 'delivery';

  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-[#eee8dc] pt-3">
      <button
        type="button"
        onClick={useMyLocation}
        disabled={busy}
        aria-label="Use my location"
        className="mk-tap inline-flex h-9 items-center gap-1.5 rounded-full border border-[#cfe0d9] bg-[#eef5f2] px-3 text-[11px] font-bold text-[#0f5e4f] transition hover:border-[#0f5e4f]/60 disabled:opacity-60"
      >
        <LocateFixed size={13} aria-hidden />
        {busy ? 'Locating…' : 'Near me'}
      </button>

      <label className="inline-flex items-center gap-1.5 rounded-full border border-[#ddd6c8] bg-white px-2.5 py-1 focus-within:border-[#0f5e4f]">
        <MapPin size={12} aria-hidden className="text-[#0f5e4f]" />
        <span className="sr-only">{mode === 'delivery' ? 'Pickup pincode' : 'Pincode'}</span>
        <input
          ref={inputRef}
          id="geo-manual-pincode"
          aria-label={mode === 'delivery' ? 'Pickup pincode (manual)' : 'Pincode (manual)'}
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={6}
          value={pinDraft}
          placeholder={mode === 'delivery' ? 'Pickup PIN' : 'Pincode'}
          aria-invalid={pinDraft.length === 6 && !isValidIndianPincode(pinDraft) ? true : undefined}
          onChange={(event) => commitManualPin(event.target.value)}
          className="h-6 w-[5.5rem] bg-transparent text-[11px] font-semibold tracking-[0.06em] text-[#12201c] outline-none placeholder:font-normal placeholder:tracking-normal placeholder:text-[#9aa39f]"
        />
      </label>

      {chipLabel && (
        <span
          data-testid="geo-radius-chip"
          className="inline-flex items-center gap-1 rounded-full border border-[#0f5e4f]/30 bg-[#edf4f1] py-1 pl-2.5 pr-1 text-[11px] font-semibold text-[#0f5e4f]"
        >
          <MapPin size={11} aria-hidden />
          <span>{chipLabel}</span>
          <button
            type="button"
            onClick={clearLocationFilter}
            aria-label={`Remove location filter ${chipLabel}`}
            title="Remove location filter"
            className="mk-tap inline-flex h-5 w-5 items-center justify-center rounded-full text-[#0f5e4f] transition hover:bg-[#0f5e4f] hover:text-white"
          >
            <X size={11} aria-hidden />
          </button>
        </span>
      )}

      {showRadiusPresets && (
        <div role="group" aria-label="Search radius" className="inline-flex items-center gap-1">
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">Radius</span>
          {GEO_RADIUS_PRESETS.map((km) => {
            const active = effectiveRadius === km;
            return (
              <button
                key={km}
                type="button"
                aria-pressed={active}
                aria-label={`Radius ${km} km`}
                onClick={() => updateState({ radiusKm: km })}
                className={`mk-tap rounded-full border px-2 py-1 text-[10px] font-bold transition ${
                  active
                    ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white'
                    : 'border-[#ddd6c8] bg-white text-[#3d4944] hover:border-[#0f5e4f]/45 hover:text-[#0f5e4f]'
                }`}
              >
                +{km} km
              </button>
            );
          })}
        </div>
      )}

      {feedback && (
        <span
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`basis-full text-[11px] leading-relaxed md:basis-auto ${
            feedback.kind === 'error' ? 'text-red-700' : feedback.kind === 'success' ? 'text-[#0f5e4f]' : 'text-[#77807b]'
          }`}
        >
          {feedback.text}
        </span>
      )}
    </div>
  );
}
