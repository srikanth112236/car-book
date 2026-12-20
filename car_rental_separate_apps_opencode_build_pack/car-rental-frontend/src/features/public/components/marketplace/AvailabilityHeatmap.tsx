import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const keyOf = (d: Date) => d.toISOString().slice(0, 10);

/** Two-month availability heat-map used on the public listing detail page. */
export function AvailabilityHeatmap({ unavailable }: { unavailable: string[] }) {
  const blocked = useMemo(() => new Set(unavailable), [unavailable]);
  const currentMonth = useMemo(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }, []);
  const [cursor, setCursor] = useState(currentMonth);
  const months = [cursor, new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)];
  const todayKey = keyOf(new Date());
  const atCurrentMonth = cursor.getTime() <= currentMonth.getTime();
  const rangeLabel = `${MONTHS[cursor.getMonth()]} – ${MONTHS[months[1].getMonth()]} ${months[1].getFullYear()}`;

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">{rangeLabel}</div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Previous availability month"
            disabled={atCurrentMonth}
            onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
            className="mk-tap flex h-8 w-8 items-center justify-center rounded-full border border-[#e2dcd0] bg-white text-[#3d4944] transition hover:border-[#0f5e4f]/40 hover:text-[#0f5e4f] disabled:opacity-35"
          >
            <ChevronLeft size={15} aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Next availability month"
            onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
            className="mk-tap flex h-8 w-8 items-center justify-center rounded-full border border-[#e2dcd0] bg-white text-[#3d4944] transition hover:border-[#0f5e4f]/40 hover:text-[#0f5e4f]"
          >
            <ChevronRight size={15} aria-hidden />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        {months.map((month) => {
          const first = new Date(month);
          const offset = (first.getDay() + 6) % 7;
          const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
          return (
            <div key={keyOf(month)}>
              <div className="mb-1.5 text-center text-xs font-bold tracking-tight text-[#12201c]">{MONTHS[month.getMonth()]} {month.getFullYear()}</div>
              <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-[#9aa39f]">
                {DOW.map((d) => <span key={d}>{d}</span>)}
              </div>
              <div className="mt-1 grid grid-cols-7 gap-1">
                {Array.from({ length: offset }).map((_, i) => <span key={`pad-${i}`} />)}
                {Array.from({ length: days }).map((_, i) => {
                  const date = new Date(month.getFullYear(), month.getMonth(), i + 1);
                  const key = keyOf(date);
                  const past = key < todayKey;
                  const isBlocked = blocked.has(key);
                  const statusText = isBlocked ? 'unavailable' : past ? 'past' : 'available';
                  return (
                    <span
                      key={key}
                      title={`${key} ${statusText}`}
                      className={`flex h-8 items-center justify-center rounded-lg text-[11px] font-semibold ${
                        past
                          ? 'text-[#c8cec9]'
                          : isBlocked
                            ? 'bg-[#fbe9e9] text-[#b05656] line-through'
                            : 'bg-[#e7f1ed] text-[#0b4b40]'
                      }`}
                    >
                      {i + 1}
                      <span className="sr-only"> {statusText}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-3.5 flex flex-wrap gap-4 border-t border-[#eee8dc] pt-3 text-[10px] font-medium text-[#77807b]">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-[#c5e0d6]" aria-hidden /> Available</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-[#f2caca]" aria-hidden /> Booked / blocked</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-[#e3e0d8]" aria-hidden /> Past</span>
      </div>
    </div>
  );
}
