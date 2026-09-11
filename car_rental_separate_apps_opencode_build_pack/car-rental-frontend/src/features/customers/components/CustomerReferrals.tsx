import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

interface Referral {
  _id: string;
  code: string;
  status: string;
  referredCustomerId?: string;
  createdAt: string;
}

export function CustomerReferrals({ customerId }: { customerId: string }) {
  const can = useCan();
  const { data, isLoading } = useQuery({
    queryKey: ['referrals', 'mine'],
    queryFn: () => api<Referral[]>('/referrals'),
    enabled: can('referrals.view'),
  });
  const mine = (data ?? []).filter((r) => r.referredCustomerId === customerId);

  if (!can('referrals.view')) return <p className="text-sm text-ink-mute">No access to referrals.</p>;
  if (isLoading) return <Skeleton className="h-24 w-full" />;

  return (
    <Card>
      <CardTitle>Referrals</CardTitle>
      {mine.length === 0 ? (
        <p className="mt-3 text-sm text-ink-mute">This customer was not referred, or has no referral activity.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {mine.map((r) => (
            <li key={r._id} className="flex flex-wrap items-center gap-2 text-sm">
              <code className="font-mono">{r.code}</code>
              <StatusBadge status={r.status} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
