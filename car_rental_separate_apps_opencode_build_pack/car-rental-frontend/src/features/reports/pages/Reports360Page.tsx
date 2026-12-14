import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useAllVehicles } from '@/features/fleet/hooks/useFleet';
import { assetClassLabel } from '@/features/fleet/fleet-copy';
import { inr, fmtDate } from '@/lib/format';

const DOC_LABELS: Record<string, string> = {
  rc: 'Registration certificate',
  insurance: 'Insurance',
  puc: 'Pollution certificate',
  fitness: 'Fitness certificate',
  fc: 'Fitness certificate',
  permit: 'Permit',
  permit_contract: 'Contract permit',
  road_tax: 'Road tax',
  tax: 'Road tax',
  speed_governor: 'Speed governor',
  gps: 'GPS tracker',
  invoice: 'Purchase invoice',
};

const docLabel = (value?: string) => DOC_LABELS[String(value || '').toLowerCase()] ?? String(value || 'Document');

type Tab = 'asset' | 'operator';

export function Reports360Page() {
  const can = useCan();
  const { activeBranchId } = useBranchStore();
  const [tab, setTab] = useState<Tab>('asset');
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');

  const { data: paged } = useAllVehicles(activeBranchId);
  const vehicles = useMemo(() => paged?.data ?? [], [paged]);
  const { data: drivers = [] } = useQuery({
    queryKey: ['drivers', '360', activeBranchId],
    queryFn: () =>
      api<any[]>(
        `/drivers${activeBranchId && activeBranchId !== 'all' ? `?branchId=${encodeURIComponent(activeBranchId)}` : ''}`,
      ),
    enabled: can('drivers.view'),
  });

  const asset = useQuery({
    queryKey: ['reports', 'asset-360', vehicleId],
    queryFn: () => api<{ success: boolean; data: any }>(`/reports/asset-360?vehicleId=${encodeURIComponent(vehicleId)}`),
    enabled: Boolean(vehicleId) && can('reports.view'),
  });
  const operator = useQuery({
    queryKey: ['reports', 'operator-360', driverId],
    queryFn: () => api<{ success: boolean; data: any }>(`/reports/operator-360?driverId=${encodeURIComponent(driverId)}`),
    enabled: Boolean(driverId) && can('reports.view'),
  });

  if (!can('reports.view')) return <AccessDenied permission="reports.view" />;

  const a = asset.data?.data;
  const o = operator.data?.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Asset & Operator 360"
        description="One screen per asset or operator: P&L, compliance, fuel, maintenance, incidents, trips and upcoming work."
      />
      <div className="flex gap-1 rounded-xl border border-line bg-white p-1">
        {[
          { key: 'asset' as Tab, label: 'Asset 360' },
          { key: 'operator' as Tab, label: 'Operator 360' },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={
              tab === t.key
                ? 'rounded-lg bg-brand-600 px-3 py-2 text-xs font-bold text-white'
                : 'rounded-lg px-3 py-2 text-xs font-semibold text-ink-soft hover:bg-brand-50'
            }
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'asset' && (
        <>
          <Card>
            <label className="field-label">Asset</label>
            <Select
              value={vehicleId}
              onChange={setVehicleId}
              placeholder="Choose an asset"
              options={vehicles.map((v) => ({
                value: v._id,
                label: `${v.registrationNumber}${v.model ? ` · ${v.model}` : ''}`,
              }))}
            />
          </Card>
          {!vehicleId && <Card><p className="text-sm text-ink-mute">Choose an asset to open its 360 view.</p></Card>}
          {asset.isLoading && <Card><p className="text-sm text-ink-mute">Loading asset 360…</p></Card>}
          {a && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Metric label="Revenue" value={inr(a.pnl.revenue)} sub={`${a.pnl.bookings} bookings`} />
                <Metric label="Operating cost" value={inr(a.pnl.operatingExpenses)} sub={`${a.pnl.costBreakdown?.maintenance ?? 0} servicing`} />
                <Metric label="Asset cost" value={inr(a.pnl.assetCost)} sub={a.pnl.financeType ?? 'owned'} />
                <Metric label="Net profit" value={inr(a.pnl.netProfit)} sub={a.pnl.marginPct != null ? `${a.pnl.marginPct}% margin` : 'No revenue'} />
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <Card>
                  <CardTitle>{a.vehicle.registrationNumber} · papers and safety</CardTitle>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge tone={a.compliance.allowed ? 'ok' : 'danger'}>
                      {a.compliance.allowed ? 'Can go out' : 'Cannot go out yet'}
                    </Badge>
                    <Badge tone="neutral">{assetClassLabel(a.compliance.assetClass)}</Badge>
                    <Badge tone={a.compliance.enforced ? 'warn' : 'neutral'}>
                      {a.compliance.enforced ? 'Rules enforced' : 'Standard rules'}
                    </Badge>
                  </div>
                  <p className="mt-2 text-xs text-ink-soft">
                    Papers still needed: {(a.compliance.missing || []).map(docLabel).join(', ') || 'none'} · Expired:{' '}
                    {(a.compliance.expired || []).map(docLabel).join(', ') || 'none'} · Expiring soon:{' '}
                    {(a.compliance.expiring || []).map(docLabel).join(', ') || 'none'}
                  </p>
                  <p className="mt-3 text-sm text-ink-soft">
                    Fuel: {a.fuel?.kmPerLitre != null ? `${a.fuel.kmPerLitre} km/l` : '—'} · Maintenance total:{' '}
                    {inr(a.maintenance?.totalOperating ?? 0)} · Tyres: {a.tyres?.length ?? 0} · Incidents:{' '}
                    {a.incidents?.length ?? 0}
                  </p>
                </Card>

                <Card>
                  <CardTitle>Upcoming bookings</CardTitle>
                  <ul className="mt-3 space-y-2 text-sm">
                    {(a.upcomingBookings ?? []).map((b: any) => (
                      <li key={b._id} className="rounded-lg border border-line p-2">
                        <span className="font-semibold">{b.bookingNumber}</span> · {b.status}
                        <span className="ml-2 text-xs text-ink-mute">{b.scheduledAt ? fmtDate(b.scheduledAt) : '—'}</span>
                      </li>
                    ))}
                    {(a.upcomingBookings ?? []).length === 0 && <li className="text-sm text-ink-mute">No upcoming bookings.</li>}
                  </ul>
                </Card>

                <Card>
                  <CardTitle>Recent work orders</CardTitle>
                  <ul className="mt-3 space-y-2 text-sm">
                    {(a.workOrders ?? []).map((w: any) => (
                      <li key={w._id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2">
                        <span className="font-semibold">{w.title}</span>
                        <Badge tone={w.status === 'Completed' ? 'ok' : 'warn'}>{w.status}</Badge>
                        <span className="ml-auto text-xs text-ink-mute">{inr(w.cost ?? 0)}</span>
                      </li>
                    ))}
                    {(a.workOrders ?? []).length === 0 && <li className="text-sm text-ink-mute">No work orders.</li>}
                  </ul>
                </Card>

                <Card>
                  <CardTitle>Tyres & incidents</CardTitle>
                  <ul className="mt-3 space-y-2 text-sm">
                    {(a.tyres ?? []).map((t: any) => (
                      <li key={t._id} className="flex items-center gap-2 rounded-lg border border-line p-2">
                        <Badge tone="neutral">{t.position}</Badge>
                        <span className="font-semibold">{t.serial}</span>
                        <span className="ml-auto text-xs text-ink-mute">{t.status}</span>
                      </li>
                    ))}
                    {(a.incidents ?? []).map((i: any) => (
                      <li key={i._id} className="flex items-center gap-2 rounded-lg border border-line p-2">
                        <span className="font-semibold">{i.ticketNumber}</span>
                        <Badge tone={i.status === 'Resolved' ? 'ok' : 'danger'}>{i.status}</Badge>
                        <span className="ml-auto text-xs text-ink-mute">{i.severity}</span>
                      </li>
                    ))}
                    {(a.tyres ?? []).length === 0 && (a.incidents ?? []).length === 0 && (
                      <li className="text-sm text-ink-mute">No tyres or incidents.</li>
                    )}
                  </ul>
                </Card>
              </div>
            </>
          )}
        </>
      )}

      {tab === 'operator' && (
        <>
          <Card>
            <label className="field-label">Operator / driver</label>
            <Select
              value={driverId}
              onChange={setDriverId}
              placeholder="Choose an operator"
              options={(drivers as any[]).map((d) => ({ value: d._id, label: `${d.name}${d.phone ? ` · ${d.phone}` : ''}` }))}
            />
          </Card>
          {!driverId && <Card><p className="text-sm text-ink-mute">Choose an operator to open their 360 view.</p></Card>}
          {operator.isLoading && <Card><p className="text-sm text-ink-mute">Loading operator 360…</p></Card>}
          {o && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Metric label="Bookings" value={String(o.performance.bookings)} sub={`${o.performance.rides} completed rides`} />
                <Metric label="Revenue" value={inr(o.performance.revenue)} sub="Bookings excluding cancellations" />
                <Metric label="Toll / parking" value={inr(o.performance.toll + o.performance.parking)} sub="Handled extras" />
                <Metric label="Status" value={o.driver.status} sub={o.driver.preferredShift ?? 'Shift not set'} />
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <Card>
                  <CardTitle>{o.driver.name} · qualification</CardTitle>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(o.eligibility ?? []).map((e: any) => (
                      <Badge key={e.assetClass} tone={e.allowed ? 'ok' : 'danger'}>
                        {e.assetClass}: {e.allowed ? 'eligible' : e.reasons?.[0] ?? 'blocked'}
                      </Badge>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-ink-soft">
                    Licence {o.driver.licenseNumber} · expiry {fmtDate(o.driver.licenseExpiry)} · badge expiring{' '}
                    {fmtDate(o.driver.badgeExpiry)} · medical {fmtDate(o.driver.medicalExpiry)}
                  </p>
                </Card>

                <Card>
                  <CardTitle>Upcoming trips</CardTitle>
                  <ul className="mt-3 space-y-2 text-sm">
                    {(o.upcomingBookings ?? []).map((b: any) => (
                      <li key={b._id} className="flex items-center gap-2 rounded-lg border border-line p-2">
                        <span className="font-semibold">{b.bookingNumber}</span>
                        <Badge tone="neutral">{b.status}</Badge>
                        <span className="ml-auto text-xs text-ink-mute">{b.scheduledAt ? fmtDate(b.scheduledAt) : '—'}</span>
                      </li>
                    ))}
                    {(o.upcomingBookings ?? []).length === 0 && <li className="text-sm text-ink-mute">No upcoming trips.</li>}
                  </ul>
                </Card>

                <Card className="xl:col-span-2">
                  <CardTitle>Recent bookings</CardTitle>
                  <ul className="mt-3 space-y-2 text-sm">
                    {(o.recentBookings ?? []).map((b: any) => (
                      <li key={b._id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2">
                        <span className="font-semibold">{b.bookingNumber}</span>
                        <Badge tone={b.status === 'Completed' ? 'ok' : 'neutral'}>{b.status}</Badge>
                        <span className="ml-auto text-xs text-ink-mute">{inr(b.pricingSnapshot?.total ?? 0)}</span>
                      </li>
                    ))}
                    {(o.recentBookings ?? []).length === 0 && <li className="text-sm text-ink-mute">No bookings.</li>}
                  </ul>
                </Card>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card p-4">
      <p className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">{label}</p>
      <p className="mt-1 text-2xl font-black text-ink">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-ink-soft">{sub}</p>}
    </div>
  );
}
