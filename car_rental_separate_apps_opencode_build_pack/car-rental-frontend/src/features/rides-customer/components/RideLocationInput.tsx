import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, LocateFixed, MapPin, Search, X } from 'lucide-react';
import { ridesCustomerApi, RidesApiError } from '../api/rides-customer.api';
import {
  buildDeviceLocation,
  buildPincodeLocation,
  locationAccuracyLabel,
  pincodeSuggestionHint,
} from '../lib/rides-customer-view';
import type { RideLocation, RidePincodeSuggestion } from '../types';

type Kind = 'pickup' | 'drop';
type Feedback = { tone: 'info' | 'error' | 'success'; text: string };

export interface RideLocationInputProps {
  kind: Kind;
  label: string;
  value: RideLocation | null;
  onChange: (next: RideLocation | null) => void;
  disabled?: boolean;
  error?: string;
}

function geoErrorMessage(error: GeolocationPositionError | undefined): string {
  switch (error?.code) {
    case 1:
      return 'Location permission was denied. Search a pincode or area manually instead.';
    case 2:
      return 'Your device could not determine a location right now. Search a pincode or retry.';
    case 3:
      return 'Location lookup timed out. Search a pincode or retry.';
    default:
      return error?.message || 'Unable to read device location. Search a pincode manually instead.';
  }
}

function validPin(value: string): boolean {
  return /^[1-9][0-9]{5}$/.test(value);
}

/**
 * Pickup/drop search with real pincode suggestions and browser geolocation.
 *
 * Coordinates come only from (a) the public pincode-centroid lookup after an
 * explicit suggestion/PIN selection, or (b) the browser's geolocation API.
 * Nothing is fabricated when a lookup fails; errors are shown inline.
 */
export function RideLocationInput({
  kind,
  label,
  value,
  onChange,
  disabled = false,
  error,
}: RideLocationInputProps) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<RidePincodeSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [resolvingPin, setResolvingPin] = useState<string | null>(null);
  const [geoBusy, setGeoBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const listId = `ride-${kind}-suggestions`;
  const inputId = `ride-${kind}-search`;
  const busy = disabled || searching || resolvingPin !== null || geoBusy;

  useEffect(() => {
    const trimmed = query.trim();
    if (value || disabled || trimmed.length < 2) {
      setSuggestions([]);
      setSearching(false);
      setActiveIndex(-1);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      ridesCustomerApi
        .searchPincodes(trimmed, 8)
        .then((rows) => {
          if (cancelled) return;
          setSuggestions(rows);
          setActiveIndex(-1);
          setOpen(true);
        })
        .catch(() => {
          if (cancelled) return;
          setSuggestions([]);
          setOpen(false);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, value, disabled]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const focusInput = () => {
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const resolvePin = async (pin: string, row?: RidePincodeSuggestion) => {
    if (!validPin(pin) || busy) return;
    setResolvingPin(pin);
    setOpen(false);
    setFeedback({ tone: 'info', text: `Resolving pincode ${pin} centroid\u2026` });
    try {
      const resolved = await ridesCustomerApi.resolvePincode(pin);
      const location = buildPincodeLocation(row ?? { pincode: pin }, resolved);
      if (!location) {
        throw new Error('Pincode centroid coordinates were unavailable.');
      }
      setFeedback(null);
      setQuery('');
      onChange(location);
    } catch (err) {
      const message =
        err instanceof RidesApiError
          ? err.status === 404 || /unknown pincode/i.test(err.message)
            ? `PIN ${pin} was not found in the pincode directory. Search for another area or pincode.`
            : `Could not resolve PIN ${pin} right now. Check your connection and retry.`
          : err instanceof Error && err.message
            ? err.message
            : `Could not resolve PIN ${pin} right now.`;
      setFeedback({ tone: 'error', text: message });
      setOpen(true);
    } finally {
      setResolvingPin(null);
    }
  };

  const onUseMyLocation = () => {
    if (busy) return;
    setFeedback(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setFeedback({
        tone: 'error',
        text: 'Location is not supported in this browser. Search a pincode or area manually instead.',
      });
      focusInput();
      return;
    }
    setGeoBusy(true);
    setFeedback({ tone: 'info', text: 'Reading your device location\u2026' });
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const lat = Number(position.coords.latitude);
          const lng = Number(position.coords.longitude);
          let nearest: { pincode?: string; distanceKm?: number } | null = null;
          let lookupFailed = false;
          try {
            let nearby = await ridesCustomerApi.nearbyPincodes(lat, lng, 5, 1);
            if (!nearby.length) nearby = await ridesCustomerApi.nearbyPincodes(lat, lng, 25, 1);
            const first = nearby[0];
            if (first?.pincode) nearest = { pincode: first.pincode, distanceKm: first.distanceKm };
          } catch {
            lookupFailed = true;
          }
          const location = buildDeviceLocation({
            lat,
            lng,
            accuracyM: Number(position.coords.accuracy),
            nearest,
          });
          if (!location) {
            setFeedback({
              tone: 'error',
              text: 'Your device returned invalid coordinates. Search a pincode manually instead.',
            });
            focusInput();
            return;
          }
          setQuery('');
          setSuggestions([]);
          setOpen(false);
          onChange(location);
          if (lookupFailed || !nearest?.pincode) {
            setFeedback({
              tone: 'info',
              text:
                'Device location is set, but no nearby PIN was found. If the fare search says the area is not serviceable, search a pincode instead.',
            });
          } else {
            setFeedback(null);
          }
        } finally {
          setGeoBusy(false);
        }
      },
      (geoError) => {
        setGeoBusy(false);
        setFeedback({ tone: 'error', text: geoErrorMessage(geoError) });
        focusInput();
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  };

  const onChangeClick = () => {
    if (busy) return;
    setQuery('');
    setSuggestions([]);
    setFeedback(null);
    onChange(null);
    focusInput();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open && suggestions.length) setOpen(true);
      setActiveIndex((current) => Math.min(suggestions.length - 1, current + 1));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => Math.max(-1, current - 1));
      return;
    }
    if (event.key === 'Escape') {
      setOpen(false);
      setActiveIndex(-1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const trimmed = query.trim();
      if (open && activeIndex >= 0 && suggestions[activeIndex]) {
        void resolvePin(suggestions[activeIndex].pincode, suggestions[activeIndex]);
      } else if (validPin(trimmed)) {
        void resolvePin(trimmed);
      }
    }
  };

  if (value) {
    return (
      <div data-testid={`ride-${kind}-location`} className="min-w-0">
        <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-ink-mute">{label}</div>
        <div
          data-testid={`ride-${kind}-selected`}
          className="rounded-xl border border-brand-500/30 bg-brand-50/60 p-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white">
                <MapPin size={15} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="break-words text-sm font-bold text-ink">{value.addressLabel}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
                  {locationAccuracyLabel(value)}
                </p>
                <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-700">
                  {value.source === 'device_geolocation' ? 'Browser geolocation' : 'Pincode centroid'} ·{' '}
                  {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid={`ride-${kind}-change`}
              disabled={disabled}
              onClick={onChangeClick}
              className="min-h-11 shrink-0 rounded-lg border border-line bg-surface px-3 text-xs font-bold text-ink-soft transition hover:border-brand-500 hover:text-brand-700 disabled:opacity-45"
            >
              Change
            </button>
          </div>
        </div>
      </div>
    );
  }

  const trimmed = query.trim();
  const showManualPin = validPin(trimmed) && resolvingPin !== trimmed;
  const showPanel = open && (suggestions.length > 0 || searching || resolvingPin !== null);

  return (
    <div ref={boxRef} data-testid={`ride-${kind}-location`} className="relative min-w-0">
      <label htmlFor={inputId} className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.12em] text-ink-mute">
        {label}
      </label>
      <div
        className={`flex min-h-11 items-center gap-2 rounded-xl border bg-surface px-3 transition focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/15 ${
          error ? 'border-rose-300' : 'border-line'
        }`}
      >
        <Search size={16} aria-hidden className="shrink-0 text-ink-mute" />
        <input
          ref={inputRef}
          id={inputId}
          data-testid={`ride-${kind}-search`}
          role="combobox"
          aria-label={`${label} search`}
          aria-expanded={showPanel}
          aria-haspopup="listbox"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            open && activeIndex >= 0 && suggestions[activeIndex]
              ? `ride-${kind}-suggestion-${suggestions[activeIndex].pincode}`
              : undefined
          }
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${inputId}-error` : undefined}
          autoComplete="postal-code"
          disabled={disabled}
          value={query}
          placeholder="Search area, city or 6-digit pincode"
          onChange={(event) => {
            setQuery(event.target.value);
            setFeedback(null);
            setOpen(true);
          }}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className="min-h-11 w-full min-w-0 bg-transparent text-sm font-medium text-ink outline-none placeholder:font-normal placeholder:text-ink-mute disabled:cursor-not-allowed disabled:opacity-60"
        />
        {query ? (
          <button
            type="button"
            aria-label={`Clear ${label.toLowerCase()} search`}
            onClick={() => {
              setQuery('');
              setSuggestions([]);
              setFeedback(null);
              setOpen(false);
              focusInput();
            }}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-ink-mute transition hover:bg-brand-50 hover:text-ink"
          >
            <X size={15} aria-hidden />
          </button>
        ) : null}
        {searching || resolvingPin !== null ? (
          <Loader2 size={15} aria-hidden className="shrink-0 animate-spin text-brand-600 motion-reduce:animate-none" />
        ) : null}
      </div>

      {error ? (
        <p id={`${inputId}-error`} role="alert" className="mt-1.5 text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : (
        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-mute">
          Search a real pincode or area, or use your device location. Pincode results are approximate centroids.
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid={`ride-${kind}-use-location`}
          disabled={busy}
          onClick={onUseMyLocation}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-brand-500/30 bg-brand-50 px-3 text-xs font-bold text-brand-700 transition hover:border-brand-500 disabled:opacity-45"
        >
          {geoBusy ? <Loader2 size={14} aria-hidden className="animate-spin motion-reduce:animate-none" /> : <LocateFixed size={14} aria-hidden />}
          {geoBusy ? 'Locating\u2026' : 'Use my location'}
        </button>
        {showManualPin ? (
          <button
            type="button"
            data-testid={`ride-${kind}-use-pin`}
            disabled={busy}
            onClick={() => void resolvePin(trimmed)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink-soft transition hover:border-brand-500 hover:text-brand-700 disabled:opacity-45"
          >
            <MapPin size={14} aria-hidden /> Use PIN {trimmed}
          </button>
        ) : null}
      </div>

      {feedback ? (
        <p
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          data-testid={`ride-${kind}-location-feedback`}
          className={`mt-2 flex items-start gap-1.5 text-[11px] font-semibold leading-relaxed ${
            feedback.tone === 'error'
              ? 'text-rose-700'
              : feedback.tone === 'success'
                ? 'text-emerald-700'
                : 'text-ink-soft'
          }`}
        >
          {feedback.tone === 'error' ? (
            <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" />
          ) : feedback.tone === 'success' ? (
            <CheckCircle2 size={13} aria-hidden className="mt-0.5 shrink-0" />
          ) : null}
          <span>{feedback.text}</span>
        </p>
      ) : null}

      {showPanel ? (
        <div
          id={listId}
          role="listbox"
          aria-label={`${label} pincode suggestions`}
          data-testid={`ride-${kind}-suggestions`}
          className="absolute left-0 right-0 z-30 mt-2 max-h-72 overflow-y-auto rounded-2xl border border-line bg-surface py-1.5 shadow-pop"
        >
          {searching && suggestions.length === 0 ? (
            <div role="status" className="flex items-center gap-2 px-3 py-3 text-xs font-semibold text-ink-soft">
              <Loader2 size={14} aria-hidden className="animate-spin text-brand-600" />
              Searching pincodes and areas…
            </div>
          ) : null}
          {suggestions.map((row, index) => (
            <button
              key={`${row.pincode}-${index}`}
              id={`ride-${kind}-suggestion-${row.pincode}`}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              data-testid={`ride-${kind}-suggestion-${row.pincode}`}
              disabled={busy}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => void resolvePin(row.pincode, row)}
              className={`flex min-h-11 w-full items-start gap-2.5 px-3 py-2 text-left transition ${
                index === activeIndex ? 'bg-brand-50' : 'hover:bg-brand-50/70'
              } disabled:opacity-50`}
            >
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-100 text-brand-700">
                <MapPin size={14} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-mono text-sm font-bold tracking-wide text-ink">{row.pincode}</span>
                  <span className="text-xs font-semibold text-ink-soft">
                    {[row.city || row.district, row.state].filter(Boolean).join(', ') || 'India'}
                  </span>
                  <span className="rounded-full border border-line px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-ink-mute">
                    Approx. centroid
                  </span>
                </span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-mute">
                  {pincodeSuggestionHint(row)}
                </span>
              </span>
            </button>
          ))}
          {resolvingPin ? (
            <div role="status" className="flex items-center gap-2 border-t border-line/70 px-3 py-2 text-[11px] font-semibold text-ink-soft">
              <Loader2 size={13} aria-hidden className="animate-spin text-brand-600" />
              Resolving PIN {resolvingPin} centroid…
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
