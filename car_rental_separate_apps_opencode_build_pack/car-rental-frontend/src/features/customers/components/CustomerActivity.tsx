import { Link } from 'react-router-dom';
import { useFollowUps } from '@/features/leads/hooks/useLeads';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

export function CustomerActivity({ customerId }: { customerId: string }) {
  const { data, isLoading } = useFollowUps();

  if (isLoading) return <Skeleton className="h-24 w-full" />;
  const mine = (data ?? []).filter((f) => f.customerId === customerId);

  return (
    <Card>
      <CardTitle>Open follow-ups</CardTitle>
      {mine.length === 0 ? (
        <p className="mt-3 text-sm text-ink-mute">Nothing pending for this customer.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {mine.map((f) => (
            <li key={f._id} className="flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge status={f.status} />
              <span>{new Date(f.dueAt).toLocaleString()}</span>
              {f.note && <span className="text-ink-soft">{f.note}</span>}
              <Link to={`/admin/leads/${f.leadId}`} className="font-medium text-brand-700 hover:underline">
                Open lead →
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
