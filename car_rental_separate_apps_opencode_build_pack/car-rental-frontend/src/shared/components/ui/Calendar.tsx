import { useState } from 'react';
import { cn } from '@/lib/cn';
import { Icon } from './Icon';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Custom month calendar — no native date input. Keyboard: arrows move, Enter picks. */
export function Calendar({
  value,
  onPick,
  min,
}: {
  value?: Date;
  onPick: (date: Date) => void;
  min?: Date;
}) {
  const seed = value ?? new Date();
  const [viewYear, setViewYear] = useState(seed.getFullYear());
  const [viewMonth, setViewMonth] = useState(seed.getMonth());
  const [focus, setFocus] = useState<Date>(seed);
  const today = new Date();

  const first = new Date(viewYear, viewMonth, 1).getDay();
  const days = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: first }, () => null),
    ...Array.from({ length: days }, (_, i) => new Date(viewYear, viewMonth, i + 1)),
  ];

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const onGridKey = (e: React.KeyboardEvent) => {
    const delta =
      e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? 7 : e.key === 'ArrowUp' ? -7 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = new Date(focus);
    next.setDate(next.getDate() + delta);
    setFocus(next);
    if (next.getMonth() !== viewMonth || next.getFullYear() !== viewYear) {
      setViewMonth(next.getMonth());
      setViewYear(next.getFullYear());
    }
  };

  return (
    <div className="w-72 p-3" onKeyDown={onGridKey}>
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => shiftMonth(-1)}
          className="flex h-10 w-10 items-center justify-center rounded-md text-ink-soft hover:bg-brand-50 hover:text-brand-700"
        >
          <Icon name="chevron" className="h-4 w-4 rotate-180" />
        </button>
        <div className="flex items-center gap-1.5">
          <select
            value={viewMonth}
            onChange={(e) => setViewMonth(Number(e.target.value))}
            className="rounded border border-line bg-surface px-1.5 py-1 text-xs font-bold text-ink focus:outline-hidden focus:border-brand-500"
            aria-label="Select month"
          >
            {MONTHS.map((m, idx) => (
              <option key={m} value={idx}>
                {m}
              </option>
            ))}
          </select>
          <select
            value={viewYear}
            onChange={(e) => setViewYear(Number(e.target.value))}
            className="rounded border border-line bg-surface px-1.5 py-1 text-xs font-bold text-ink focus:outline-hidden focus:border-brand-500"
            aria-label="Select year"
          >
            {Array.from({ length: 20 }, (_, i) => 2020 + i).map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => shiftMonth(1)}
          className="flex h-10 w-10 items-center justify-center rounded-md text-ink-soft hover:bg-brand-50 hover:text-brand-700"
        >
          <Icon name="chevron" className="h-4 w-4" />
        </button>
      </div>
      <div role="grid" aria-label="Choose a date" className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((d) => (
          <span key={d} className="py-1 text-center text-xs font-semibold text-ink-mute">
            {d}
          </span>
        ))}
        {cells.map((date, i) =>
          date ? (
            <button
              key={i}
              type="button"
              role="gridcell"
              aria-label={date.toDateString()}
              aria-current={sameDay(date, today) ? 'date' : undefined}
              tabIndex={sameDay(date, focus) ? 0 : -1}
              disabled={min ? date < new Date(min.toDateString()) : false}
              onClick={() => {
                setFocus(date);
                onPick(date);
              }}
              onFocus={() => setFocus(date)}
              className={cn(
                'flex h-10 w-10 items-center justify-center rounded-full text-sm transition-colors',
                'hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent',
                value && sameDay(date, value)
                  ? 'bg-brand-600 font-bold text-white hover:bg-brand-700'
                  : sameDay(date, today)
                    ? 'font-bold text-brand-700 underline underline-offset-4'
                    : 'text-ink',
              )}
            >
              {date.getDate()}
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
    </div>
  );
}
