import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Card } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import type { Driver } from '@/features/drivers/types';

type TimelineEvent = {
  kind: 'booking' | 'ride' | 'allowance' | 'incident' | 'review' | 'audit';
  at: string;
  title: string;
  detail?: string;
  status?: string;
  severity?: string;
  amount?: number;
  refId?: string;
};

const KIND_LABEL: Record<TimelineEvent['kind'], string> = {
  booking: 'Trip',
  ride: 'Ride',
  allowance: 'Allowance',
  incident: 'Incident',
  review: 'Review',
  audit: 'Change',
};

export function DriverTimeline({ driver }: { driver: Driver }) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['driver', driver._id, 'timeline'],
    queryFn: () =>
      api<{ events: TimelineEvent[] }>(`/drivers/${encodeURIComponent(driver._id)}/timeline`),
    refetchInterval: 60_000,
  });

  if (isLoading) return <Skeleton className="h-48 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  const events = data?.events ?? [];

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h3 className="text-sm font-black text-slate-900">Driver 360 timeline</h3>
          <p className="text-xs text-slate-500">
            Trips, rides, allowances, incidents, reviews and audited changes in one place.
          </p>
        </div>
        <Badge tone="neutral">{events.length} events</Badge>
      </div>
      {events.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-500">No driver activity recorded yet.</p>
      ) : (
        <ol className="mt-3 space-y-2">
          {events.map((event, index) => (
            <li
              key={`${event.kind}-${event.refId}-${index}`}
              className="flex gap-3 rounded-xl border border-slate-200 px-3 py-2"
            >
              <span className="mt-0.5 w-20 shrink-0 text-[10px] font-black uppercase tracking-wide text-slate-500">
                {KIND_LABEL[event.kind]}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="truncate text-xs font-bold text-slate-900">{event.title}</span>
                  <span className="text-[10px] text-slate-500">
                    {event.at ? new Date(event.at).toLocaleString('en-IN') : ''}
                  </span>
                </div>
                {event.detail && (
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">{event.detail}</p>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px]">
                  {event.status && <span className="font-semibold text-slate-600">{event.status}</span>}
                  {event.severity && <span className="text-rose-700">{event.severity}</span>}
                  {event.amount != null && (
                    <span className="font-bold text-emerald-700">₹{event.amount.toLocaleString('en-IN')}</span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
