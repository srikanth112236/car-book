import { useEffect, useRef, useState } from 'react';
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';

function useOutsideClose(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open, onClose]);
  return ref;
}

/* ---------- Custom Select (replaces native <select>) ---------- */
export function StudioSelect<T extends string>({
  value,
  options,
  onChange,
  placeholder = 'Select...',
}: {
  value: T;
  options: Array<{ value: T; label: string; hint?: string }>;
  onChange: (next: T) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  const current = options.find((o) => o.value === value);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-full items-center justify-between rounded-lg border border-neutral-200 bg-white px-2.5 text-left text-xs font-medium text-neutral-900 shadow-sm transition hover:border-neutral-300 focus:border-neutral-900 focus:outline-none"
      >
        <span className="truncate">{current?.label || placeholder}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-neutral-400 transition ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-40 mt-1 max-h-56 overflow-y-auto rounded-xl border border-neutral-200 bg-white p-1 shadow-lg">
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                  active
                    ? 'bg-neutral-900 font-medium text-white'
                    : 'text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------- Custom Color Swatches (replaces <input type="color">) ---------- */
const BRAND_SWATCHES = [
  '#0F766E',
  '#059669',
  '#2563EB',
  '#0E7490',
  '#DC2626',
  '#EA580C',
  '#D97706',
  '#7C3AED',
  '#0F172A',
];

export function StudioColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (hex: string) => void;
}) {
  const normalized = (value || '#0F766E').toUpperCase();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {BRAND_SWATCHES.map((hex) => {
        const active = normalized === hex.toUpperCase();
        return (
          <button
            key={hex}
            type="button"
            onClick={() => onChange(hex)}
            title={hex}
            className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
              active ? 'scale-110 border-neutral-900 ring-2 ring-neutral-900/15' : 'border-black/10 hover:scale-105'
            }`}
            style={{ backgroundColor: hex }}
          >
            {active && <Check className="h-3.5 w-3.5 text-white" />}
          </button>
        );
      })}
      <input
        value={normalized}
        onChange={(e) => onChange(e.target.value)}
        maxLength={7}
        placeholder="#0F766E"
        className="ml-1 h-7 w-20 rounded-md border border-neutral-200 bg-white px-2 font-mono text-[11px] uppercase text-neutral-700 focus:border-neutral-900 focus:outline-none"
      />
    </div>
  );
}

/* ---------- Custom Time Picker (replaces <input type="time">) ---------- */
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = ['00', '15', '30', '45'];

export function StudioTimePicker({
  value,
  onChange,
  placeholder = 'Any time',
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  const [curH, curM] = (value || '').split(':');

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-full items-center justify-between rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-900 shadow-sm transition hover:border-neutral-300"
      >
        <span className="flex items-center gap-1.5 truncate">
          <Clock className="h-3.5 w-3.5 text-neutral-400" />
          <span className={value ? 'tabular-nums text-neutral-900' : 'text-neutral-400'}>
            {value || placeholder}
          </span>
        </span>
        {value ? (
          <span
            role="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            className="rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X className="h-3 w-3" />
          </span>
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-neutral-400" />
        )}
      </button>

      {open && (
        <div className="absolute left-0 z-40 mt-1 w-60 rounded-xl border border-neutral-200 bg-white p-2.5 shadow-lg">
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
            Hour
          </div>
          <div className="grid grid-cols-6 gap-1">
            {HOURS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => onChange(`${h}:${curM || '00'}`)}
                className={`rounded py-1 text-[11px] tabular-nums transition ${
                  curH === h
                    ? 'bg-neutral-900 font-semibold text-white'
                    : 'bg-neutral-50 text-neutral-700 hover:bg-neutral-200'
                }`}
              >
                {h}
              </button>
            ))}
          </div>
          <div className="mt-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
            Minute
          </div>
          <div className="grid grid-cols-4 gap-1">
            {MINUTES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  onChange(`${curH || '09'}:${m}`);
                  setOpen(false);
                }}
                className={`rounded py-1 text-[11px] tabular-nums transition ${
                  curM === m
                    ? 'bg-neutral-900 font-semibold text-white'
                    : 'bg-neutral-50 text-neutral-700 hover:bg-neutral-200'
                }`}
              >
                :{m}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Custom Date+Time Calendar Picker (replaces datetime-local) ---------- */
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const QUICK_TIMES = ['09:00', '12:00', '17:00', '20:00', '23:59'];

export function StudioDateTimePicker({
  value,
  onChange,
  placeholder = 'Pick date & time',
}: {
  value?: string | null;
  onChange: (iso: string | null) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  const parsed = value ? new Date(value) : null;
  const validDate = parsed && Number.isFinite(parsed.getTime()) ? parsed : null;

  const [viewMonth, setViewMonth] = useState(() => {
    const base = validDate || new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });

  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const selectedTime = validDate
    ? `${String(validDate.getHours()).padStart(2, '0')}:${String(validDate.getMinutes()).padStart(2, '0')}`
    : '18:00';

  const pickDate = (day: number, timeStr = selectedTime) => {
    const [hh, mm] = timeStr.split(':').map(Number);
    const next = new Date(year, month, day, hh || 0, mm || 0, 0, 0);
    onChange(next.toISOString());
  };

  const label = validDate
    ? validDate.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-full items-center justify-between rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-900 shadow-sm transition hover:border-neutral-300"
      >
        <span className="flex items-center gap-1.5 truncate">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
          <span className={label ? 'tabular-nums text-neutral-900' : 'text-neutral-400'}>
            {label || placeholder}
          </span>
        </span>
        {validDate ? (
          <span
            role="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange(null);
            }}
            className="rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X className="h-3 w-3" />
          </span>
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
        )}
      </button>

      {open && (
        <div className="absolute left-0 z-40 mt-1 w-64 rounded-xl border border-neutral-200 bg-white p-3 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setViewMonth(new Date(year, month - 1, 1))}
              className="rounded-md p-1 text-neutral-600 hover:bg-neutral-100"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-semibold text-neutral-900">
              {viewMonth.toLocaleString(undefined, { month: 'long', year: 'numeric' })}
            </span>
            <button
              type="button"
              onClick={() => setViewMonth(new Date(year, month + 1, 1))}
              className="rounded-md p-1 text-neutral-600 hover:bg-neutral-100"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-medium text-neutral-400">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-1">
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {Array.from({ length: firstDow }).map((_, i) => (
              <div key={`empty-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1;
              const isSelected =
                validDate &&
                validDate.getFullYear() === year &&
                validDate.getMonth() === month &&
                validDate.getDate() === day;
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => pickDate(day)}
                  className={`rounded-md py-1.5 text-[11px] tabular-nums transition ${
                    isSelected
                      ? 'bg-neutral-900 font-semibold text-white'
                      : 'text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 border-t border-neutral-100 pt-2">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
              Quick time
            </div>
            <div className="flex flex-wrap gap-1">
              {QUICK_TIMES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    const day = validDate ? validDate.getDate() : new Date().getDate();
                    pickDate(day, t);
                    setOpen(false);
                  }}
                  className={`rounded px-2 py-0.5 text-[10px] tabular-nums transition ${
                    selectedTime === t
                      ? 'bg-neutral-900 font-semibold text-white'
                      : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
