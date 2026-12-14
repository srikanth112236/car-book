import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Badge } from '@/shared/components/ui/Badge';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { fmtDateTime } from '@/lib/format';

interface TimelineEvent {
  at: string;
  type: string;
  title: string;
  detail?: string | null;
  actor?: string | null;
  role?: string | null;
}

interface TimelineResponse {
  bookingNumber: string;
  status: string;
  customer?: { name?: string; phone?: string } | null;
  driver?: { name?: string; phone?: string } | null;
  vehicle?: { name?: string; registrationNumber?: string } | null;
  events: TimelineEvent[];
}

function toneFor(type: string): 'ok' | 'warn' | 'danger' | 'info' | 'brand' | 'neutral' {
  if (type.includes('cancel') || type.includes('reject') || type.includes('sos')) return 'danger';
  if (type.includes('payment') || type.includes('invoice')) return 'info';
  if (type.includes('approved') || type.includes('completed') || type.includes('confirmed')) return 'ok';
  if (type.includes('inspection') || type.includes('damage')) return 'warn';
  if (type.startsWith('lead') || type.startsWith('quote')) return 'brand';
  return 'neutral';
}

export function BookingTimelineDrawer({
  bookingId,
  open,
  onClose,
}: {
  bookingId: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['booking', 'timeline', bookingId],
    queryFn: () => api<TimelineResponse>(`/bookings/${bookingId}/timeline`),
    enabled: open && Boolean(bookingId),
  });

  return (
    <Drawer open={open} onClose={onClose} title={data ? `Timeline · ${data.bookingNumber}` : 'Booking timeline'} className="max-w-xl">
      {isLoading && <p className="text-sm text-ink-soft">Loading the full story…</p>}
      {error && <ErrorState error={error} />}
      {data && (
        <div className="space-y-5">
          <div className="rounded-xl border border-line bg-surface-soft/60 p-3 text-xs text-ink-soft">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">{data.status}</Badge>
              {data.customer?.name && <span>👤 {data.customer.name}</span>}
              {data.driver?.name && <span>🚗 {data.driver.name}</span>}
              {data.vehicle?.registrationNumber && <span>🔖 {data.vehicle.registrationNumber}</span>}
            </div>
          </div>
          <ol className="relative space-y-4 border-l border-line pl-5">
            {data.events.map((event, index) => (
              <li key={`${event.at}-${index}`} className="relative">
                <span className="absolute -left-[1.65rem] top-1 h-2.5 w-2.5 rounded-full border-2 border-surface bg-brand-500" />
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={toneFor(event.type)}>{event.title}</Badge>
                  <span className="text-[11px] font-medium text-ink-mute">{fmtDateTime(event.at)}</span>
                </div>
                {event.detail && <p className="mt-1 text-sm text-ink-soft">{event.detail}</p>}
                {(event.actor || event.role) && (
                  <p className="mt-1 text-[11px] text-ink-mute">
                    {event.actor ? `by ${event.actor}` : 'system'}
                    {event.role ? ` · ${event.role}` : ''}
                  </p>
                )}
              </li>
            ))}
            {!data.events.length && <li className="text-sm text-ink-soft">No timeline events yet.</li>}
          </ol>
        </div>
      )}
    </Drawer>
  );
}
