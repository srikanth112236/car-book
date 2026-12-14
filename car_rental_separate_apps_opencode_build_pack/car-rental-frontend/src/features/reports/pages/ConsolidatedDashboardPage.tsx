import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { inr } from '@/lib/format';

interface Consolidated {
  branches: any[];
  branchTotals: any;
  assetClasses: any[];
  compliance: any;
  fuel: any;
  maintenance: any;
  gst: any;
  fleet: any;
}

export function ConsolidatedDashboardPage() {
  const can = useCan();
  const { activeBranchId, activeBranchName } = useBranchStore();
  const q = activeBranchId && activeBranchId !== 'all' ? `?branchId=${encodeURIComponent(activeBranchId)}` : '';
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['reports', 'consolidated', activeBranchId],
    queryFn: () => api<{ success: boolean; data: Consolidated; meta: any }>(`/reports/consolidated${q}`),
    enabled: can('reports.view'),
  });

  if (!can('reports.view')) return <AccessDenied permission="reports.view" />;

  const c = data?.data;
  const totals = c?.branchTotals ?? {};
  const consolidated = activeBranchId === 'all' || !activeBranchId;
  const branchRows = c?.branches ?? [];
  const compliance = c?.compliance ?? {};
  const fuel = c?.fuel ?? {};
  const maintenance = c?.maintenance ?? {};
  const gst = c?.gst ?? {};
  const fleet = c?.fleet ?? {};

  const stat = (label: string, value: string, sub?: string) => (
    <div className="card p-4">
      <p className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">{label}</p>
      <p className="mt-1 text-2xl font-black text-ink">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-ink-soft">{sub}</p>}
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={consolidated ? 'Consolidated Owner Dashboard' : `Branch Dashboard — ${activeBranchName}`}
        description={
          consolidated
            ? 'One workspace, all branches. Branch rows sum to the consolidated totals.'
            : 'Branch-scoped revenue, cost, utilisation and compliance.'
        }
        actions={
          <Badge tone={consolidated ? 'info' : 'neutral'}>
            {data?.meta?.scope === 'consolidated' ? 'All branches' : 'Single branch'}
          </Badge>
        }
      />

      {isLoading ? (
        <Card><p className="text-sm text-ink-mute">Loading consolidated view…</p></Card>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {stat('Revenue', inr(totals.revenue), `${totals.bookings ?? 0} bookings`)}
            {stat('Operating cost', inr(totals.operatingExpenses), `Maintenance ${inr(maintenance.maintenance ?? 0)}`)}
            {stat('Asset cost', inr(totals.assetCost), 'Depreciation / EMI / lease')}
            {stat('Net profit', inr(totals.netProfit), totals.marginPct != null ? `${totals.marginPct}% margin` : 'No revenue')}
            {stat('Assets', String(totals.vehicles ?? fleet.total ?? 0), `${fleet.activeBookings ?? 0} active bookings`)}
            {stat('Compliance blocked', String(compliance.blocked ?? 0), `${compliance.expiring ?? 0} expiring in 30 days`)}
            {stat('Fuel efficiency', fuel.avgKmPerLitre != null ? `${fuel.avgKmPerLitre} km/l` : '—', `${Number(fuel.litres ?? 0).toLocaleString()} L logged`)}
            {stat('GST collected', inr(gst.total ?? 0), `${gst.invoices ?? 0} invoices`)}
          </div>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Branch P&amp;L</CardTitle>
              <span className="text-xs text-ink-mute">
                Branch totals equal the consolidated {inr(totals.netProfit)} net profit.
              </span>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-slate-50 text-[10px] uppercase tracking-wide text-ink-mute">
                    <th className="p-2">Branch</th>
                    <th className="p-2">Revenue</th>
                    <th className="p-2">Operating</th>
                    <th className="p-2">Asset cost</th>
                    <th className="p-2">Net profit</th>
                    <th className="p-2">Margin</th>
                    <th className="p-2">Assets</th>
                    <th className="p-2">Utilisation</th>
                  </tr>
                </thead>
                <tbody>
                  {branchRows.map((row) => (
                    <tr key={row.branchId ?? 'unassigned'} className="border-b border-line/60">
                      <td className="p-2 font-semibold">
                        {row.branchName}
                        {row.city ? <span className="block text-[11px] font-normal text-ink-mute">{row.city}</span> : null}
                      </td>
                      <td className="p-2">{inr(row.revenue)}</td>
                      <td className="p-2">{inr(row.operatingExpenses)}</td>
                      <td className="p-2">{inr(row.assetCost)}</td>
                      <td className={`p-2 font-bold ${row.netProfit < 0 ? 'text-danger' : 'text-ok'}`}>{inr(row.netProfit)}</td>
                      <td className="p-2">{row.marginPct ?? '—'}%</td>
                      <td className="p-2">{row.vehicles}</td>
                      <td className="p-2">{row.utilisationPct}%</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-black">
                    <td className="p-2">Consolidated total</td>
                    <td className="p-2">{inr(totals.revenue)}</td>
                    <td className="p-2">{inr(totals.operatingExpenses)}</td>
                    <td className="p-2">{inr(totals.assetCost)}</td>
                    <td className={`p-2 ${totals.netProfit < 0 ? 'text-danger' : 'text-ok'}`}>{inr(totals.netProfit)}</td>
                    <td className="p-2">{totals.marginPct ?? '—'}%</td>
                    <td className="p-2">{totals.vehicles}</td>
                    <td className="p-2">—</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card>
              <CardTitle>Asset class utilisation</CardTitle>
              <ul className="mt-3 space-y-2 text-sm">
                {(c?.assetClasses ?? []).map((row) => (
                  <li key={row.assetClass} className="rounded-lg border border-line p-3">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold capitalize">{row.assetClass}</span>
                      <Badge tone={row.utilizationPct > 70 ? 'ok' : 'neutral'}>{row.utilizationPct}%</Badge>
                      <span className="ml-auto text-xs text-ink-mute">
                        {row.available} available · {row.onTrip} busy · {row.maintenance} maintenance
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
                      <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.min(100, row.utilizationPct)}%` }} />
                    </div>
                  </li>
                ))}
                {(c?.assetClasses ?? []).length === 0 && <li className="text-sm text-ink-mute">No assets.</li>}
              </ul>
            </Card>

            <Card>
              <CardTitle>Operating health</CardTitle>
              <ul className="mt-3 space-y-2 text-sm text-ink-soft">
                <li className="flex justify-between gap-2"><span>Maintenance cost</span><strong>{inr(maintenance.maintenance ?? 0)}</strong></li>
                <li className="flex justify-between gap-2"><span>Fuel cost</span><strong>{inr(maintenance.fuel ?? 0)}</strong></li>
                <li className="flex justify-between gap-2"><span>Tyre cost</span><strong>{inr(maintenance.tyres ?? 0)}</strong></li>
                <li className="flex justify-between gap-2"><span>Breakdown cost</span><strong>{inr(maintenance.breakdown ?? 0)}</strong></li>
                <li className="flex justify-between gap-2"><span>Work orders</span><strong>{maintenance.workOrders ?? 0}</strong></li>
                <li className="flex justify-between gap-2"><span>Compliance clear</span><strong>{compliance.ok ?? 0}</strong></li>
                <li className="flex justify-between gap-2"><span>Fuel litres</span><strong>{Number(fuel.litres ?? 0).toLocaleString()}</strong></li>
                <li className="flex justify-between gap-2"><span>GST collected</span><strong>{inr(gst.total ?? 0)}</strong></li>
              </ul>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
