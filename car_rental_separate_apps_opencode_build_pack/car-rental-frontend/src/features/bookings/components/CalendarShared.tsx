import { Link } from 'react-router-dom';
import { StatusBadge } from '@/shared/components/ui/Badge';
import type { Booking } from '@/features/bookings/types';

export function bookingDay(b: Booking): string | null {
  if (!b.scheduledAt) return null;
  const d = new Date(b.scheduledAt);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function BookingChip({ booking }: { booking: Booking }) {
  const time = booking.scheduledAt
    ? new Date(booking.scheduledAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : '';
  return (
    <Link
      to={`/admin/bookings/${booking._id}`}
      className="block truncate rounded-md bg-brand-50 px-2 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-100"
      title={`${booking.bookingNumber} · ${booking.status}`}
    >
      {time && <span className="mr-1 font-bold">{time}</span>}
      {booking.bookingNumber}
    </Link>
  );
}

export function DayList({ bookings, empty }: { bookings: Booking[]; empty: string }) {
  if (bookings.length === 0) return <p className="py-8 text-center text-sm text-ink-mute">{empty}</p>;
  return (
    <ul className="space-y-2">
      {bookings.map((b) => (
        <li key={b._id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-3">
          <span className="text-sm font-bold">
            {b.scheduledAt ? new Date(b.scheduledAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '—'}
          </span>
          <Link to={`/admin/bookings/${b._id}`} className="text-sm font-semibold text-brand-700 hover:underline">
            {b.bookingNumber}
          </Link>
          <span className="text-sm text-ink-soft">{b.bookingType}</span>
          <span className="ml-auto">
            <StatusBadge status={b.status} />
          </span>
        </li>
      ))}
    </ul>
  );
}
