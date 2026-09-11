import { useEligibleDrivers } from '@/features/drivers/hooks/useDrivers';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import type { Driver } from '@/features/drivers/types';

/** Eligible drivers with availability, branch, assignment and rating. */
export function EligibleDriversList({
  branchId,
  onPick,
  picking,
}: {
  branchId?: string;
  onPick: (driver: Driver) => void;
  picking?: boolean;
}) {
  const { data, isLoading, error, refetch } = useEligibleDrivers(branchId);

  if (isLoading) return <Skeleton className="h-32 w-full" />;
  if (error) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-danger">Couldn&apos;t load eligible drivers.</p>
        <Button variant="secondary" size="sm" onClick={() => void refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  if ((data ?? []).length === 0) {
    return <p className="text-sm text-ink-mute">No eligible drivers right now.</p>;
  }

  return (
    <ul className="space-y-2">
      {data!.map((d) => (
        <li key={d._id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold">{d.name}</p>
            <p className="text-xs text-ink-mute">
              ★ {Number(d.rating ?? 0).toFixed(1)} · {d.status}
              {d.branchIds?.length ? ` · ${d.branchIds.length} branch${d.branchIds.length === 1 ? '' : 'es'}` : ' · all branches'}
            </p>
          </div>
          <Badge tone={d.availability ? 'ok' : 'neutral'}>{d.availability ? 'Free' : 'Busy'}</Badge>
          <Button variant="secondary" size="sm" disabled={picking} onClick={() => onPick(d)}>
            Assign
          </Button>
        </li>
      ))}
    </ul>
  );
}
