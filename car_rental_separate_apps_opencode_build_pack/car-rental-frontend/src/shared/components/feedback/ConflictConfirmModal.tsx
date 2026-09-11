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
  actionLabel = 'Assign anyway',
  context,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  confirming: boolean;
  conflicts: Conflict[];
  actionLabel?: string;
  context?: string;
}) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      title="Schedule conflict"
      message={
        context ??
        'This clashes with existing trips below. Assign anyway only if you have confirmed by phone — the override is recorded with your name.'
      }
      confirmLabel={actionLabel}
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
