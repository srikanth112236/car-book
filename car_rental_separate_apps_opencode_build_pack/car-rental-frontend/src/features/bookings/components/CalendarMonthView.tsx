import { cn } from '@/lib/cn';
import { BookingChip, bookingDay } from './CalendarShared';
import type { Booking } from '@/features/bookings/types';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function CalendarMonthView({ bookings, anchor }: { bookings: Booking[]; anchor: Date }) {
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const first = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: first }, () => null),
    ...Array.from({ length: days }, (_, i) => new Date(year, month, i + 1)),
  ];

  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <div className="grid min-w-160 grid-cols-7 gap-px bg-line">
        {WEEKDAYS.map((d) => (
          <div key={d} className="bg-[#f7f9f8] px-2 py-2 text-center text-xs font-bold text-ink-soft">
            {d}
          </div>
        ))}
        {cells.map((date, i) => {
          if (!date) return <div key={`e${i}`} className="min-h-24 bg-surface" />;
          const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
          const list = bookings.filter((b) => bookingDay(b) === key);
          const isToday = new Date().toDateString() === date.toDateString();
          return (
            <div key={key} className={cn('min-h-24 bg-surface p-1.5', isToday && 'bg-brand-50/60')}>
              <span className={cn('text-xs font-bold', isToday ? 'text-brand-700' : 'text-ink-soft')}>
                {date.getDate()}
              </span>
              <div className="mt-1 max-h-20 space-y-1 overflow-y-auto">
                {list.slice(0, 4).map((b) => (
                  <BookingChip key={b._id} booking={b} />
                ))}
                {list.length > 4 && <p className="px-1 text-xs font-semibold text-ink-mute">+{list.length - 4} more</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
