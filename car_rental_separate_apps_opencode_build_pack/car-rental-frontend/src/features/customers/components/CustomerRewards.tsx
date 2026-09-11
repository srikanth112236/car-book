import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { StatusBadge } from '@/shared/components/ui/Badge';

interface Balance {
  customerId: string;
  currentBalance: number;
  lifetimeEarned: number;
  lifetimeRedeemed: number;
  recent: { _id: string; type: string; points: number; balanceAfter: number; description?: string; createdAt: string }[];
}

export function CustomerRewards({ customerId }: { customerId: string }) {
  const can = useCan();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['customer', customerId, 'rewards'],
    queryFn: () => api<Balance>(`/rewards/balance/${customerId}`),
    enabled: can('rewards.view'),
  });

  if (!can('rewards.view')) return <p className="text-sm text-ink-mute">No access to rewards.</p>;
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Reward balance</CardTitle>
        <p className="mt-2 text-3xl font-bold text-ink">{data?.currentBalance ?? 0} pts</p>
        <p className="mt-1 text-sm text-ink-soft">
          Earned {data?.lifetimeEarned ?? 0} · Redeemed {data?.lifetimeRedeemed ?? 0}
        </p>
      </Card>
      <Card>
        <CardTitle>Recent ledger</CardTitle>
        <ul className="mt-3 space-y-2">
          {(data?.recent ?? []).map((t) => (
            <li key={t._id} className="flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge status={t.type.replace(/_/g, ' ')} />
              <span className="font-semibold">{t.points > 0 ? '+' : ''}{t.points}</span>
              {t.description && <span className="text-ink-mute">{t.description}</span>}
            </li>
          ))}
          {(data?.recent ?? []).length === 0 && <li className="text-sm text-ink-mute">No reward activity.</li>}
        </ul>
      </Card>
    </div>
  );
}
