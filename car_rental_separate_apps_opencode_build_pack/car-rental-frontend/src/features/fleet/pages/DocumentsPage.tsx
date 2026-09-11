import { Link } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useAllVehicles } from '@/features/fleet/hooks/useFleet';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { useBranchStore } from '@/app/branch-store';

export function DocumentsPage() {
  const can = useCan();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useAllVehicles(activeBranchId);

  if (!can('vehicles.view')) return <AccessDenied permission="vehicles.view" />;
  if (isLoading) return <Skeleton className="h-48 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  const vehicles = (data?.data ?? []).filter((v: any) => {
    if (activeBranchId === 'all') return true;
    if (v.branchId) return v.branchId.toLowerCase() === activeBranchId.toLowerCase();
    if (v.city) return v.city.toLowerCase() === activeCity.toLowerCase();
    return false;
  });

  const horizon = Date.now() + 30 * 86400000;
  const rows: { vehicleId: string; reg: string; type: string; expiry?: string; days: number }[] = [];
  for (const v of vehicles) {
    for (const d of v.documents ?? []) {
      if (!d.expiry) continue;
      const days = Math.ceil((new Date(d.expiry).getTime() - Date.now()) / 86400000);
      if (new Date(d.expiry).getTime() <= horizon) {
        rows.push({ vehicleId: v._id, reg: v.registrationNumber, type: d.type, expiry: d.expiry, days });
      }
    }
  }
  rows.sort((a, b) => a.days - b.days);

  return (
    <div className="space-y-5">
      <PageHeader title="Documents" description={`RC, insurance, permits and fitness expiring in the next 30 days — Active Hub: ${activeBranchName}`} />
      {rows.length === 0 ? (
        <EmptyState title="All clear" description="No vehicle documents expiring in the next 30 days." />
      ) : (
        <Card>
          <CardTitle>Expiring soon ({rows.length})</CardTitle>
          <ul className="mt-3 space-y-2">
            {rows.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-3 text-sm">
                <Link to={`/admin/vehicles/${r.vehicleId}`} className="font-semibold text-brand-700 hover:underline">
                  {r.reg}
                </Link>
                <span className="text-ink-soft">{r.type}</span>
                <span className="ml-auto">
                  <Badge tone={r.days < 0 ? 'danger' : 'warn'}>
                    {r.days < 0 ? `Expired ${-r.days}d ago` : `In ${r.days}d`}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
