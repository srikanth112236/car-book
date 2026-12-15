import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { inr } from '@/lib/format';

export function LeadConversionWidget({ rate, loading }: { rate: number; loading: boolean }) {
  if (loading) return <Skeleton className="h-32 w-full" />;
  return (
    <Card>
      <CardTitle>Lead conversion</CardTitle>
      <p className="mt-2 text-3xl font-bold">{Math.round(rate * 100)}%</p>
      <p className="text-sm text-ink-soft">New → Confirmed</p>
      <Link to="/admin/reports/lead-conversion" className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">
        Open funnel →
      </Link>
    </Card>
  );
}

export function FleetUtilizationWidget({
  total,
  available,
  loading,
}: {
  total: number;
  available: number;
  loading: boolean;
}) {
  if (loading) return <Skeleton className="h-32 w-full" />;
  const pct = total ? Math.round((available / total) * 100) : 0;
  return (
    <Card>
      <CardTitle>Fleet readiness</CardTitle>
      <p className="mt-2 text-3xl font-bold">
        {available}<span className="text-base font-medium text-ink-soft"> / {total}</span>
      </p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink-mute/20" role="img" aria-label={`${pct}% available`}>
        <div className="h-full bg-brand-600" style={{ width: `${pct}%` }} />
      </div>
      <Link to="/admin/reports/fleet-utilization" className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">
        Utilization →
      </Link>
    </Card>
  );
}

export function UpcomingBookingsWidget({ count, loading }: { count: number; loading: boolean }) {
  const can = useCan();
  if (loading) return <Skeleton className="h-32 w-full" />;
  return (
    <Card>
      <CardTitle>Upcoming trips</CardTitle>
      <p className="mt-2 text-3xl font-bold">{count}</p>
      <p className="text-sm text-ink-soft">Pending + confirmed</p>
      {can('bookings.view') && (
        <Link to="/admin/calendar" className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">
          Open schedule →
        </Link>
      )}
    </Card>
  );
}

export function PendingActionsWidget({ followupsDue, loading }: { followupsDue: number; loading: boolean }) {
  const { data } = useQuery({
    queryKey: ['dashboard', 'revenue-balance'],
    queryFn: () =>
      api<{ success: boolean; data: { paymentSummary?: { balance: number } }[] }>('/bookings?page=1&limit=200').then((r) =>
        r.data.reduce((s, b) => s + (b.paymentSummary?.balance ?? 0), 0),
      ),
  });
  if (loading) return <Skeleton className="h-32 w-full" />;
  return (
    <Card>
      <CardTitle>Needs attention</CardTitle>
      <ul className="mt-2 space-y-1.5 text-sm">
        <li className="flex justify-between"><span>Follow-ups due</span><strong>{followupsDue}</strong></li>
        <li className="flex justify-between"><span>Uncollected</span><strong>{inr(data ?? 0)}</strong></li>
      </ul>
      <Link to="/admin/followups" className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">
        Work the queue →
      </Link>
    </Card>
  );
}

export function CustomerHealthWidget({ loading }: { loading: boolean }) {
  const can = useCan();
  const { data } = useQuery({
    queryKey: ['dashboard', 'customer-health'],
    queryFn: () =>
      api<{ total: number; healthy: number; watch: number; atRisk: number; churned: number }>(
        '/customers/success/summary',
      ),
    staleTime: 60_000,
  });
  if (loading) return <Skeleton className="h-32 w-full" />;
  return (
    <Card>
      <CardTitle>Customer health</CardTitle>
      <p className="mt-2 text-3xl font-bold text-red-600">{data?.atRisk ?? 0}</p>
      <p className="text-sm text-ink-soft">
        at risk · {data?.watch ?? 0} watch · {data?.churned ?? 0} churned
      </p>
      {can('customers.view') && (
        <Link to="/admin/customers/success" className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">
          Open success queue →
        </Link>
      )}
    </Card>
  );
}

export function AssetClassReadinessWidget() {
  const can = useCan();
  const { activeBranchId } = useBranchStore();
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', 'asset-class-readiness', activeBranchId],
    queryFn: () =>
      api<any>(
        `/asset-classes/readiness${activeBranchId && activeBranchId !== 'all' ? `?branchId=${encodeURIComponent(activeBranchId)}` : ''}`,
      ),
    enabled: can('vehicles.view'),
    staleTime: 60_000,
  });
  if (!can('vehicles.view') || isLoading || !data?.classes?.length) return null;
  const rows: any[] = data.classes;
  const shown = rows.slice(0, 6);
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>Asset class readiness</CardTitle>
          <p className="mt-1 text-sm text-ink-soft">
            {data.ready} of {data.total} classes ready · {data.configured} configured
          </p>
        </div>
        <Link to="/admin/asset-classes" className="text-sm font-semibold text-brand-700 hover:underline">
          Manage classes →
        </Link>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((row) => (
          <Link
            key={row.code}
            to={`/admin/asset-classes/${encodeURIComponent(row.code)}`}
            className="rounded-lg border border-line px-3 py-2 transition hover:border-brand-500"
          >
            <div className="flex items-center justify-between gap-2 text-sm font-semibold">
              <span>{row.label}</span>
              <span>{row.score}%</span>
            </div>
            <div className="mt-1 text-xs text-ink-mute">
              {row.vehicles} vehicle(s) · {row.documentCoverage}% docs scanned
            </div>
            <div className="mt-1.5">
              <Badge tone={row.ready ? 'ok' : row.configured ? 'warn' : 'danger'}>
                {row.ready ? 'Ready' : row.configured ? 'Needs vehicles/docs' : 'Setup needed'}
              </Badge>
            </div>
          </Link>
        ))}
      </div>
    </Card>
  );
}

export function DashboardActions() {
  const can = useCan();
  return (
    <div className="flex flex-wrap gap-2">
      {can('bookings.create') && (
        <Link to="/admin/bookings/new">
          <Button>New booking</Button>
        </Link>
      )}
      {can('leads.create') && (
        <Link to="/admin/leads">
          <Button variant="secondary">New lead</Button>
        </Link>
      )}
    </div>
  );
}
