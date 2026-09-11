import { BookingChip, bookingDay } from './CalendarShared';
import type { Booking } from '@/features/bookings/types';

export function CalendarDayView({ bookings, anchor }: { bookings: Booking[]; anchor: Date }) {
  const key = `${anchor.getFullYear()}-${anchor.getMonth()}-${anchor.getDate()}`;
  const day = bookings.filter((b) => bookingDay(b) === key);

  return (
    <div className="card p-4">
      <h2 className="text-base font-bold text-ink">
        {anchor.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
      </h2>
      {day.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-mute">Nothing scheduled this day.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {day
            .sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''))
            .map((b) => (
              <li key={b._id}>
                <BookingChip booking={b} />
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
