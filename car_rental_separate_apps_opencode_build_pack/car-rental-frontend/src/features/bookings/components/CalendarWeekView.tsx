import { BookingChip, bookingDay } from './CalendarShared';
import type { Booking } from '@/features/bookings/types';

function weekStart(anchor: Date) {
  const d = new Date(anchor);
  d.setDate(d.getDate() - d.getDay());
  d.setHours(0, 0, 0, 0);
  return d;
}

export function CalendarWeekView({ bookings, anchor }: { bookings: Booking[]; anchor: Date }) {
  const start = weekStart(anchor);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    return d;
  });

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-7">
      {days.map((d) => {
        const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        const list = bookings.filter((b) => bookingDay(b) === key);
        const isToday = new Date().toDateString() === d.toDateString();
        return (
          <section
            key={key}
            aria-label={d.toDateString()}
            className={
              isToday
                ? 'rounded-xl border-2 border-brand-500 bg-surface p-2'
                : 'rounded-xl border border-line bg-surface p-2'
            }
          >
            <h3 className="px-1 py-1 text-xs font-bold text-ink">
              {d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
            </h3>
            <div className="max-h-64 space-y-1.5 overflow-y-auto">
              {list.map((b) => (
                <BookingChip key={b._id} booking={b} />
              ))}
              {list.length === 0 && <p className="px-1 py-2 text-xs text-ink-mute">—</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
