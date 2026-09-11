import { cn } from '@/lib/cn';
import { BOOKING_FLOW, SELF_DRIVE_FLOW } from '@/features/bookings/types';

export function BookingStatusTimeline({ status, withDriver = true }: { status: string; withDriver?: boolean }) {
  const flow = withDriver ? BOOKING_FLOW : SELF_DRIVE_FLOW;
  const idx = flow.indexOf(status);
  const terminal = ['Cancelled', 'No Show', 'Refunded'].includes(status);

  return (
    <ol className="flex flex-wrap items-center gap-1" aria-label={`Booking status: ${status}`}>
      {flow.map((s, i) => {
        const done = idx >= 0 && i <= idx;
        return (
          <li key={s} className="flex items-center gap-1">
            <span
              aria-current={s === status ? 'step' : undefined}
              title={s}
              className={cn(
                'flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-bold',
                terminal
                  ? 'bg-danger/15 text-danger'
                  : done
                    ? 'bg-brand-600 text-white'
                    : 'bg-ink-mute/20 text-ink-mute',
              )}
            >
              {done && !terminal ? '✓' : i + 1}
            </span>
            <span className={cn('hidden text-xs lg:block', s === status ? 'font-bold text-ink' : 'text-ink-mute')}>
              {s}
            </span>
            {i < flow.length - 1 && <span aria-hidden="true" className="mx-0.5 h-px w-3 bg-line" />}
          </li>
        );
      })}
      {terminal && <li className="ml-1 text-sm font-bold text-danger">{status}</li>}
    </ol>
  );
}
