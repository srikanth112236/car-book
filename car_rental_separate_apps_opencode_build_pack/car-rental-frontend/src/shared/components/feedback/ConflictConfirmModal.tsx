import { Link } from 'react-router-dom';
import { ConfirmDialog } from '@/shared/components/feedback/ConfirmDialog';
import { Badge } from '@/shared/components/ui/Badge';

export interface Conflict {
  resource: string;
  message: string;
  bookingId?: string;
  bookingNumber?: string;
  status?: string;
  scheduledAt?: string;
  trip?: Record<string, string | undefined>;
}

export function hasBookingClash(conflicts: Conflict[] = []) {
  return conflicts.some((c) => Boolean(c.bookingId || c.bookingNumber));
}

/**
 * Single reusable availability-conflict confirmation, used by the wizard,
 * the booking assign bar and the dispatch assign drawer.
 * "Assign anyway" sends force:true — the backend audits the override.
 */
export function ConflictConfirmModal({
  open,
  onClose,
  onConfirm,
  confirming,
  conflicts,
  actionLabel,
  title,
  context,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  confirming: boolean;
  conflicts: Conflict[];
  actionLabel?: string;
  title?: string;
  context?: string;
}) {
  const doubleBooking = hasBookingClash(conflicts);
  const resolvedTitle = title ?? (doubleBooking ? 'Schedule conflict' : 'Availability restriction');
  const resolvedAction = actionLabel ?? (doubleBooking ? 'Assign anyway' : 'Override & assign');
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      title={resolvedTitle}
      message={
        context ??
        (doubleBooking
          ? 'This clashes with existing trips below. Assign anyway only if you have confirmed by phone — the override is recorded with your name.'
          : 'This vehicle or driver is not available for the requested window due to the restrictions below. Override only after confirming with the team — your name is recorded on the override.')
      }
      confirmLabel={resolvedAction}
      danger
      confirming={confirming}
      onConfirm={onConfirm}
    >
      <ul className="space-y-2">
        {conflicts.map((c, i) => (
          <li key={i} className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="danger">{c.resource}</Badge>
              {c.bookingNumber && c.bookingId ? (
                <Link
                  to={`/admin/bookings/${c.bookingId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold text-brand-700 hover:underline"
                >
                  {c.bookingNumber}
                </Link>
              ) : (
                <span className="font-semibold">{c.message}</span>
              )}
              {c.status && <Badge tone="neutral">{c.status}</Badge>}
            </div>
            {c.bookingNumber && (
              <p className="mt-1 text-ink-soft">
                {c.message}
                {c.scheduledAt ? ` · ${new Date(c.scheduledAt).toLocaleString()}` : ''}
                {c.trip ? ` · ${[c.trip.pickup, c.trip.drop].filter(Boolean).join(' → ')}` : ''}
              </p>
            )}
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}
