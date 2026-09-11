import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import type { Driver } from '@/features/drivers/types';

interface Perf {
  driverId: string;
  driverName: string;
  rides: number;
  toll: number;
  parking: number;
}

export function DriverPerformance({ driver }: { driver: Driver }) {
  const can = useCan();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['reports', 'driver-performance', driver._id],
    queryFn: () =>
      api<{ success: boolean; data: Perf[] }>(`/reports/driver-performance?driverId=${driver._id}`).then((r) => r.data),
    enabled: can('reports.view'),
  });

  if (!can('reports.view')) return <p className="text-sm text-ink-mute">Performance needs the reports permission.</p>;
  if (isLoading) return <Skeleton className="h-32 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  const row = data?.[0];
  return (
    <Card>
      <CardTitle>Performance</CardTitle>
      {!row ? (
        <p className="mt-3 text-sm text-ink-mute">No completed rides recorded yet.</p>
      ) : (
        <dl className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="rounded-md bg-[#f7f9f8] p-3 text-center">
            <dt className="text-xs text-ink-mute">Completed rides</dt>
            <dd className="text-2xl font-bold">{row.rides}</dd>
          </div>
          <div className="rounded-md bg-[#f7f9f8] p-3 text-center">
            <dt className="text-xs text-ink-mute">Toll handled</dt>
            <dd className="text-2xl font-bold">₹{row.toll}</dd>
          </div>
          <div className="rounded-md bg-[#f7f9f8] p-3 text-center">
            <dt className="text-xs text-ink-mute">Parking handled</dt>
            <dd className="text-2xl font-bold">₹{row.parking}</dd>
          </div>
        </dl>
      )}
    </Card>
  );
}
