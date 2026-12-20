import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Building2, CalendarDays, CarFront, Clock, Globe, History, Map as MapIcon, MapPin, Search, Tag, X } from 'lucide-react';
import { mkMoney } from '@/lib/marketplace-money';
import { getMoneyLocale } from '@/lib/money';
import type { SuggestionGroup } from '../../types/marketplace';

/** Small, dependency-free marketplace UI kit. No native <select>/<input type=date>. */

const GROUP_ICONS: Record<string, React.ComponentType<any>> = {
  vehicle: CarFront,
  category: Tag,
  place: MapPin,
  recent: History,
  booking: Clock,
  country: Globe,
  state: MapIcon,
  city: Building2,
  pincode: MapPin,
  locality: MapPin,
  outskirt: MapPin,
};

function GroupIcon({ kind, size = 14 }: { kind: string; size?: number }) {
  const Icon = GROUP_ICONS[kind] ?? Tag;
  return <Icon size={size} strokeWidth={1.9} aria-hidden />;
}
const RECENT_KEY = 'mk-recent-searches';

function readRecent(): SuggestionGroup[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
  } catch {
    return [];
  }
}

function writeRecent(item: SuggestionGroup) {
  try {
    const current = readRecent().filter((r) => !(r.kind === item.kind && r.value === item.value && r.label === item.label));
    const next = [
      {
        kind: item.kind,
        label: item.label,
        value: item.value,
        hint: item.hint,
        icon: item.icon,
        city: item.city,
        state: item.state,
        country: item.country,
      },
      ...current,
    ].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}

export function Chip({
  active,
  onClick,
  children,
  icon,
  onRemove,
  ariaLabel,
}: {
  active?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  icon?: React.ReactNode;
  onRemove?: () => void;
  ariaLabel?: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full border text-xs font-semibold transition-colors ${
        active
          ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white shadow-[0_6px_16px_-10px_rgba(15,94,79,0.8)]'
          : 'border-[#dfd8cc] bg-white text-[#4b5752] hover:border-[#0f5e4f]/45 hover:text-[#12201c]'
      }`}
    >
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          aria-pressed={Boolean(active)}
          aria-label={ariaLabel}
          className="mk-tap inline-flex items-center gap-1.5 rounded-full px-3 py-1.5"
        >
          {icon && <span aria-hidden className="inline-flex items-center">{icon}</span>}
          {children}
        </button>
      ) : (
        <span className={`inline-flex items-center gap-1.5 py-1.5 ${onRemove ? 'pl-3 pr-1' : 'px-3'}`}>
          {icon && <span aria-hidden className="inline-flex items-center">{icon}</span>}
          {children}
        </span>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${typeof children === 'string' ? children : 'filter'}`}
          onClick={onRemove}
          className={`mk-tap rounded-full py-1.5 pl-1 pr-2.5 text-[11px] ${active ? 'text-white/75 hover:text-white' : 'text-[#8b948f] hover:text-[#12201c]'}`}
        >
          <X size={12} aria-hidden />
        </button>
      )}
    </span>
  );
}

export function Tile({
  active,
  onClick,
  icon,
  label,
  count,
}: {
  active?: boolean;
  onClick?: () => void;
  icon: React.ReactNode;
  label: string;
  count?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={Boolean(active)}
      className={`group mk-tap flex min-w-[92px] flex-col items-center gap-1 rounded-2xl border px-4 py-3 text-center transition-all duration-200 hover:-translate-y-0.5 ${
        active ? 'mk-tile-active border-teal-600 bg-teal-50 text-teal-800' : 'border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:shadow-md'
      }`}
    >
      <span className={`text-2xl transition-transform duration-200 ${active ? 'scale-110' : 'group-hover:scale-110'}`} aria-hidden>
        {icon}
      </span>
      <span className="text-xs font-semibold leading-tight">{label}</span>
      {count !== undefined && <span className="text-[10px] text-slate-400">{count} available</span>}
    </button>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel = 'Search mode',
  className = '',
}: {
  options: { value: T; label: string; icon?: React.ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className={`inline-flex flex-wrap gap-1 rounded-xl border border-[#e2dcd0] bg-[#f4f0e8] p-1 ${className}`}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`mk-tap flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all duration-200 ${
            value === option.value
              ? 'bg-white text-[#12201c] shadow-[0_2px_8px_-4px_rgba(18,32,28,0.35)] ring-1 ring-black/[0.04]'
              : 'text-[#6b746f] hover:text-[#12201c]'
          }`}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Combobox({
  value,
  onValueChange,
  onQueryChange,
  groups,
  placeholder,
  loading,
  ariaLabel,
}: {
  value: string;
  onValueChange: (value: string, item?: SuggestionGroup) => void;
  onQueryChange?: (query: string) => void;
  groups: { kind: string; label: string; items: SuggestionGroup[] }[];
  placeholder?: string;
  loading?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<SuggestionGroup[]>(() => readRecent());
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(false);
  const activeRef = useRef(-1);
  const listId = useId();
  const optionId = (index: number) => `${listId}-option-${index}`;
  const setOpenSafe = (next: boolean) => { openRef.current = next; setOpen(next); };
  const setActiveSafe = (next: number) => { activeRef.current = next; setActive(next); };

  const displayGroups = useMemo(() => {
    const showRecent = query.trim().length === 0 && recent.length > 0;
    return [
      ...(showRecent ? [{ kind: 'recent', label: 'Recent searches', items: recent }] : []),
      ...groups,
    ] as { kind: string; label: string; items: SuggestionGroup[] }[];
  }, [groups, query, recent]);

  const flat = useMemo(
    () => displayGroups.flatMap((g) => g.items.map((item) => ({ ...item, group: g.label }))),
    [displayGroups],
  );
  const flatRef = useRef(flat);
  flatRef.current = flat;

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpenSafe(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const choose = (item: SuggestionGroup) => {
    writeRecent(item);
    setRecent(readRecent());
    onValueChange(item.value, item);
    setQuery(item.label);
    setOpenSafe(false);
    setActiveSafe(-1);
  };

  const handleKey = (e: React.KeyboardEvent) => {
    const items = flatRef.current;
    const current = activeRef.current;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpenSafe(true);
      setActiveSafe(Math.min(items.length - 1, current + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveSafe(Math.max(-1, current - 1));
    } else if (e.key === 'Enter' && openRef.current && current >= 0 && items[current]) {
      e.preventDefault();
      choose(items[current]);
    } else if (e.key === 'Escape') {
      setOpenSafe(false);
    }
  };

  const showPanel = open && (flat.length > 0 || loading);
  return (
    <div
      ref={boxRef}
      className="relative w-full"
      onBlur={(e) => {
        if (!boxRef.current?.contains(e.relatedTarget as Node | null)) setOpenSafe(false);
      }}
    >
      <div className="flex items-center gap-2.5 rounded-xl border border-[#ddd6c8] bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(18,32,28,0.04)] transition focus-within:border-[#0f5e4f] focus-within:ring-4 focus-within:ring-[#0f5e4f]/10">
        <Search size={16} aria-hidden className="shrink-0 text-[#8b948f]" />
        <input
          ref={inputRef}
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={listId}
          aria-activedescendant={showPanel && active >= 0 && flat[active] ? optionId(active) : undefined}
          aria-autocomplete="list"
          className="w-full bg-transparent text-sm text-[#12201c] outline-none placeholder:text-[#8f9893]"
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpenSafe(true);
            setActiveSafe(-1);
            onQueryChange?.(e.target.value);
          }}
          onFocus={() => {
            setRecent(readRecent());
            setOpenSafe(true);
          }}
          onKeyDown={handleKey}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            className="mk-tap text-[#8b948f] transition hover:text-[#12201c]"
            onClick={() => {
              setQuery('');
              onValueChange('');
              onQueryChange?.('');
              inputRef.current?.focus();
            }}
          >
            <X size={15} aria-hidden />
          </button>
        )}
      </div>

      {showPanel && (
        <div
          id={listId}
          role="listbox"
          aria-label="Search suggestions"
          className="absolute z-30 mt-2 max-h-[22rem] w-full overflow-y-auto rounded-2xl border border-[#e3ddd2] bg-[#fffdf9] py-1.5 shadow-[0_24px_60px_-24px_rgba(18,32,28,0.35)]"
        >
          {loading && (
            <div role="status" aria-label="Loading suggestions" className="space-y-1 px-3 py-1.5">
              <span className="sr-only">Loading suggestions…</span>
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-2.5 py-1.5" aria-hidden>
                  <div className="mk-shimmer h-7 w-7 shrink-0 rounded-lg" />
                  <div className="flex-1 space-y-1.5">
                    <div className="mk-shimmer h-3 rounded" style={{ width: `${55 + i * 11}%` }} />
                    <div className="mk-shimmer h-2 w-1/3 rounded" />
                  </div>
                  <div className="mk-shimmer h-3 w-14 rounded" />
                </div>
              ))}
            </div>
          )}
          {displayGroups.map((group) =>
            group.items.length === 0 ? null : (
              <div key={group.kind}>
                <div className="flex items-center gap-1.5 px-3 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8b948f]">
                  <GroupIcon kind={group.kind} size={12} />
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const index = flat.findIndex((f) => f.kind === item.kind && f.value === item.value && f.label === item.label);
                  return (
                    <button
                      key={`${item.kind}:${item.value}:${item.label}`}
                      id={optionId(index)}
                      type="button"
                      role="option"
                      aria-selected={index === active}
                      tabIndex={-1}
                      onMouseEnter={() => setActiveSafe(index)}
                      onClick={() => choose(item)}
                      className={`mk-tap flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm transition-colors ${
                        index === active ? 'bg-[#edf4f1] text-[#0b4b40]' : 'text-[#38433f] hover:bg-[#f7f4ee]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#f4f0e8] text-[#4b5752]">
                          <GroupIcon kind={item.kind} size={14} />
                        </span>
                        {item.kind === 'place' || item.kind === 'city' ? (
                          <span className="rounded-full bg-sky-50 px-2 py-0.5 text-sm font-medium text-sky-800">{item.label}</span>
                        ) : (
                          <span className="truncate">{item.label}</span>
                        )}
                      </span>
                      {item.hint && (
                        <span aria-hidden title={item.hint} className="shrink-0 text-[10px] text-[#8f9893]">
                          {item.hint}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ),
          )}
          <div className="mt-1 flex items-center justify-between border-t border-[#ece6da] px-3 pt-2 pb-1 text-[10px] text-[#8f9893]">
            <span><kbd className="rounded border border-slate-200 px-1">↑</kbd> <kbd className="rounded border border-slate-200 px-1">↓</kbd> navigate</span>
            <span><kbd className="rounded border border-slate-200 px-1">Enter</kbd> select</span>
            <span><kbd className="rounded border border-slate-200 px-1">Esc</kbd> close</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function RangeSlider({
  min,
  max,
  value,
  onChange,
  step = 100,
  histogram,
  unitSuffix,
}: {
  min: number;
  max: number;
  value: [number, number];
  onChange: (value: [number, number]) => void;
  step?: number;
  histogram?: { min: number; max: number; count: number }[];
  /** Optional displayed unit suffix ("hr", "day", ...); values remain numbers. */
  unitSuffix?: string;
}) {
  const [low, high] = value;
  const pct = (n: number) => (max === min ? 0 : ((n - min) / (max - min)) * 100);
  const maxCount = Math.max(1, ...(histogram ?? []).map((b) => b.count));
  const suffix = unitSuffix ? <span className="text-[10px] font-medium text-[#8b948f]">/{unitSuffix}</span> : null;
  return (
    <div className="w-full">
      <div className="flex items-baseline justify-between text-[11px] font-semibold text-[#5f6a65]">
        <span className="tabular-nums">{mkMoney(low)}{suffix}</span>
        <span className="font-medium text-[#8b948f]">to</span>
        <span className="tabular-nums">{mkMoney(high)}{suffix}</span>
      </div>
      {histogram && histogram.length > 0 && (
        <div className="mt-1 flex h-6 items-end gap-1" aria-hidden>
          {histogram.map((band, i) => (
            <span
              key={i}
              title={`${band.count} listings`}
              className={`flex-1 rounded-t transition-colors ${band.max >= low && band.min <= high ? 'bg-[#8fc4b5]' : 'bg-[#e9e3d8]'}`}
              style={{ height: `${Math.max(8, Math.round((band.count / maxCount) * 24))}px` }}
            />
          ))}
        </div>
      )}
      <div className="relative mt-2 h-5">
        <div className="absolute top-2 h-1 w-full rounded-full bg-[#ece6da]" />
        <div className="absolute top-2 h-1 rounded-full bg-[#0f5e4f]" style={{ left: `${pct(low)}%`, right: `${100 - pct(high)}%` }} />
        <input
          aria-label="Minimum price"
          type="range"
          min={min}
          max={max}
          step={step}
          value={low}
          onChange={(e) => onChange([Math.min(Number(e.target.value), high - step), high])}
          className="pointer-events-none absolute inset-0 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-teal-600 [&::-webkit-slider-thumb]:bg-white"
        />
        <input
          aria-label="Maximum price"
          type="range"
          min={min}
          max={max}
          step={step}
          value={high}
          onChange={(e) => onChange([low, Math.max(Number(e.target.value), low + step)])}
          className="pointer-events-none absolute inset-0 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-teal-600 [&::-webkit-slider-thumb]:bg-white"
        />
      </div>
    </div>
  );
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const toKey = (d: Date) => d.toISOString().slice(0, 10);

/** Custom two-month range calendar. Never renders a native date input. */
export function CalendarPopover({
  from,
  to,
  onChange,
  blockedDates = [],
}: {
  from?: string;
  to?: string;
  onChange: (range: { from?: string; to?: string }) => void;
  blockedDates?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const blocked = useMemo(() => new Set(blockedDates), [blockedDates]);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const months = useMemo(() => [cursor, new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)], [cursor]);

  const pick = (key: string) => {
    if (!from || (from && to)) {
      onChange({ from: key, to: undefined });
    } else if (key < from) {
      onChange({ from: key, to: from });
    } else {
      onChange({ from, to: key });
    }
  };

  const label = from ? `${from}${to ? ` → ${to}` : ' → pick return'}` : 'Pick dates';

  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="mk-tap flex w-full items-center justify-between gap-2 rounded-xl border border-[#ddd6c8] bg-white px-3.5 py-2.5 text-left text-sm text-[#25332e] shadow-[0_1px_2px_rgba(18,32,28,0.04)] transition hover:border-[#0f5e4f]/45"
      >
        <span className="flex items-center gap-2">
          <CalendarDays size={15} aria-hidden className="text-[#0f5e4f]" />
          <span className={from ? 'font-semibold' : 'text-[#8f9893]'}>{label}</span>
        </span>
        <span aria-hidden className="text-slate-400">▾</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose rental dates"
          className="absolute z-30 mt-2 w-[min(92vw,560px)] rounded-2xl border border-[#e2dcd0] bg-[#fffdf9] p-4 shadow-[0_28px_70px_-30px_rgba(18,32,28,0.45)]"
        >
          <div className="flex items-center justify-between">
            <button type="button" aria-label="Previous month" className="mk-tap rounded-lg px-2 py-1 text-sm hover:bg-slate-100" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
              ‹
            </button>
            <div className="grid flex-1 grid-cols-1 gap-6 px-2 sm:grid-cols-2">
              {months.map((month) => {
                const first = new Date(month);
                const offset = (first.getDay() + 6) % 7;
                const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
                return (
                  <div key={toKey(month)}>
                    <div className="mb-2 text-center text-xs font-bold tracking-tight text-[#12201c]">
                      {MONTHS[month.getMonth()]} {month.getFullYear()}
                    </div>
                    <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-[#9aa39f]">
                      {DOW.map((d) => (
                        <span key={d}>{d}</span>
                      ))}
                    </div>
                    <div className="mt-1 grid grid-cols-7 gap-1">
                      {Array.from({ length: offset }).map((_, i) => (
                        <span key={`pad-${i}`} />
                      ))}
                      {Array.from({ length: days }).map((_, i) => {
                        const date = new Date(month.getFullYear(), month.getMonth(), i + 1);
                        const key = toKey(date);
                        const isBlocked = blocked.has(key);
                        const inRange = from && to && key >= from && key <= to;
                        const isEdge = key === from || key === to;
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={isBlocked}
                            aria-label={`${i + 1} ${MONTHS[month.getMonth()]} ${month.getFullYear()}${isBlocked ? ', unavailable' : ''}`}
                            aria-pressed={isEdge}
                            onClick={() => pick(key)}
                            className={`mk-tap mk-cal-day h-8 rounded-lg text-xs transition ${
                              isEdge
                                ? 'bg-[#0f5e4f] font-semibold text-white'
                                : inRange
                                  ? 'bg-[#e7f1ed] text-[#0b4b40]'
                                  : isBlocked
                                    ? 'cursor-not-allowed text-[#c3c8c4] line-through'
                                    : 'text-[#44504b] hover:bg-[#f4f0e8]'
                            }`}
                          >
                            {i + 1}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            <button type="button" aria-label="Next month" className="mk-tap rounded-lg px-2 py-1 text-sm hover:bg-slate-100" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
              ›
            </button>
          </div>
          <div className="mt-3 flex justify-between border-t border-slate-100 pt-3 text-xs">
            <button type="button" className="mk-tap text-[#77807b]" onClick={() => onChange({ from: undefined, to: undefined })}>
              Clear dates
            </button>
            <button type="button" className="mk-tap font-semibold text-[#0f5e4f]" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Animated number counter for live price changes. */
export function CountUp({ value, duration = 420, prefix = '₹' }: { value: number; duration?: number; prefix?: string }) {
  const [display, setDisplay] = useState(value);
  const previous = useRef(value);
  useEffect(() => {
    const start = previous.current;
    const end = value;
    if (start === end) return;
    const started = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(start + (end - start) * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else previous.current = end;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  const config = getMoneyLocale();
  const isMoney = prefix === '₹';
  if (isMoney) {
    const ready = config.displayCurrency === 'INR' && config.settlementCurrency === 'INR' ? Math.round(display) : display;
    return <span className="tabular-nums">{mkMoney(ready)}</span>;
  }
  return (
    <span className="tabular-nums">
      {prefix}
      {Math.round(display).toLocaleString(config.locale)}
    </span>
  );
}

/** Accessible accordion for "what's included" sections. */
export function Accordion({ items }: { items: { title: string; body: React.ReactNode; icon?: string }[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const baseId = useId();
  return (
    <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      {items.map((item, index) => {
        const open = openIndex === index;
        const panelId = `${baseId}-panel-${index}`;
        return (
          <div key={item.title}>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpenIndex(open ? null : index)}
              className="mk-tap flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              <span className="flex items-center gap-2">
                {item.icon && <span aria-hidden>{item.icon}</span>}
                {item.title}
              </span>
              <span aria-hidden className={`text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}>⌄</span>
            </button>
            {open && (
              <div id={panelId} role="region" aria-label={item.title} className="px-4 pb-4 text-xs leading-relaxed text-slate-600">
                {item.body}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
