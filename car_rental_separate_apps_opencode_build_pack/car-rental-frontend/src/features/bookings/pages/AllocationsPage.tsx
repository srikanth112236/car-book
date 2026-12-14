import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';

export function AllocationsPage() {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('all');

  const load = async () => {
    setLoading(true);
    try {
      const [allocations, vehiclePage] = await Promise.all([
        api<any[]>('/allocations?limit=500'),
        api<any>('/vehicles?limit=100').catch(() => null),
      ]);
      setRows(Array.isArray(allocations) ? allocations : []);
      setVehicles(Array.isArray(vehiclePage) ? vehiclePage : vehiclePage?.data || []);
    } catch (err: any) {
      toast(err?.message || 'Failed to load allocations', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const vehicleMap = useMemo(() => new Map(vehicles.map((vehicle) => [String(vehicle._id), vehicle])), [vehicles]);
  const filtered = rows.filter((row) => {
    if (source !== 'all' && row.source !== source) return false;
    if (!search.trim()) return true;
    const vehicle = vehicleMap.get(String(row.assetId));
    const haystack = `${row.assetId} ${vehicle?.registrationNumber || ''} ${row.source} ${row.sourceId}`.toLowerCase();
    return haystack.includes(search.toLowerCase());
  });

  const active = filtered.filter((row) => row.status === 'active');
  const conflicts = useMemo(() => {
    const groups = new Map<string, any[]>();
    for (const row of active) {
      const key = String(row.assetId);
      groups.set(key, [...(groups.get(key) || []), row]);
    }
    const result: any[] = [];
    for (const [assetId, items] of groups) {
      const sorted = [...items].sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
      for (let i = 1; i < sorted.length; i += 1) {
        if (new Date(sorted[i].startAt) < new Date(sorted[i - 1].endAt)) {
          result.push({ assetId, left: sorted[i - 1], right: sorted[i] });
        }
      }
    }
    return result;
  }, [active]);

  const runBackfill = async () => {
    setBusy(true);
    try {
      const result = await api<any>('/allocations/backfill', { method: 'POST', body: {} });
      toast(`Backfill complete: ${result.total ?? 0} allocation(s)`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Backfill failed', 'danger');
    } finally { setBusy(false); }
  };

  const reconcile = async () => {
    setBusy(true);
    try {
      const result = await api<any>('/allocations/reconcile', { method: 'POST', body: {} });
      toast(`Reconciled ${result.vehiclesChecked ?? 0} vehicle status(es)`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Reconciliation failed', 'danger');
    } finally { setBusy(false); }
  };

  const mismatches = active
    .map((row) => ({ row, vehicle: vehicleMap.get(String(row.assetId)) }))
    .filter(({ row, vehicle }) => vehicle && row.source === 'booking' && ['Ride Started', 'Ride In Progress'].includes(String(row.metadata?.status || '')) && vehicle.status !== 'On Trip');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Allocation Ledger"
        description="One availability truth for bookings, CaaS, maintenance, blocks and overrides. Derived vehicle status and conflicts."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" loading={busy} onClick={() => void runBackfill()}>Backfill ledger</Button>
            <Button loading={busy} onClick={() => void reconcile()}>Reconcile status</Button>
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ['Total', rows.length],
          ['Active', active.length],
          ['Bookings', active.filter((row) => row.source === 'booking').length],
          ['CaaS', active.filter((row) => row.source === 'caas').length],
          ['Maintenance/blocks', active.filter((row) => ['maintenance', 'block'].includes(row.source)).length],
        ].map(([label, value]) => (
          <Card key={String(label)} className="p-4">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
            <div className="mt-1 text-2xl font-black text-ink">{value}</div>
          </Card>
        ))}
      </div>

      <Card className={`p-4 ${conflicts.length ? 'border-danger/40 bg-danger/5' : 'border-ok/30 bg-ok/5'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>{conflicts.length ? `Overlapping allocations (${conflicts.length})` : 'No overlapping active allocations'}</CardTitle>
            <p className="text-xs text-ink-mute">Derived by intersecting active allocation windows for the same asset.</p>
          </div>
          <Link to="/admin/bookings/automation" className="text-xs font-bold text-brand-700">Open waitlist →</Link>
        </div>
        {conflicts.length > 0 && (
          <div className="mt-3 space-y-2">
            {conflicts.slice(0, 20).map((conflict, index) => (
              <div key={index} className="rounded-lg border border-danger/30 bg-white p-2 text-xs">
                <div className="font-mono font-bold">{vehicleMap.get(conflict.assetId)?.registrationNumber || conflict.assetId}</div>
                <div className="mt-1 text-ink-soft">
                  {conflict.left.source} {new Date(conflict.left.startAt).toLocaleString()} → {new Date(conflict.left.endAt).toLocaleString()}
                  {' '}overlaps {conflict.right.source} {new Date(conflict.right.startAt).toLocaleString()} → {new Date(conflict.right.endAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {mismatches.length > 0 && (
        <Card className="border-warning/40 bg-warning/5 p-4">
          <CardTitle>Derived status mismatch ({mismatches.length})</CardTitle>
          <div className="mt-2 space-y-1 text-xs text-ink-soft">
            {mismatches.slice(0, 10).map(({ row, vehicle }) => (
              <div key={row._id} className="flex justify-between gap-2 rounded border border-warning/30 bg-white p-2">
                <span className="font-mono font-bold">{vehicle?.registrationNumber || row.assetId}</span>
                <span>{vehicle?.status} → expected On Trip</span>
              </div>
            ))}
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void reconcile()}>Reconcile now</Button>
          </div>
        </Card>
      )}

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search vehicle, source or ID" containerClassName="max-w-sm" />
          <select value={source} onChange={(e) => setSource(e.target.value)} className="h-11 rounded-xl border border-line bg-white px-3 text-sm">
            <option value="all">All sources</option>
            <option value="booking">Booking</option>
            <option value="caas">CaaS</option>
            <option value="maintenance">Maintenance</option>
            <option value="block">Block</option>
          </select>
          <span className="text-xs text-ink-mute">{filtered.length} row(s)</span>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-slate-50 text-[10px] uppercase text-ink-mute">
              <tr>
                <th className="p-3">Asset</th>
                <th className="p-3">Source</th>
                <th className="p-3">Window</th>
                <th className="p-3">Status</th>
                <th className="p-3">Vehicle status</th>
                <th className="p-3">Metadata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr><td colSpan={6} className="p-6 text-center text-ink-mute">Loading allocation ledger...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={6} className="p-6 text-center text-ink-mute">No allocation rows.</td></tr>
              ) : filtered.map((row) => {
                const vehicle = vehicleMap.get(String(row.assetId));
                return (
                  <tr key={row._id}>
                    <td className="p-3"><div className="font-mono font-bold">{vehicle?.registrationNumber || row.assetId}</div><div className="text-ink-mute">{row.branchId || '—'}</div></td>
                    <td className="p-3"><Badge tone={row.source === 'booking' ? 'info' : row.source === 'caas' ? 'ok' : 'neutral'}>{row.source}</Badge><div className="mt-1 font-mono text-[10px] text-ink-mute">{row.sourceId}</div></td>
                    <td className="p-3">{new Date(row.startAt).toLocaleString()}<div className="text-ink-mute">→ {new Date(row.endAt).toLocaleString()}</div></td>
                    <td className="p-3"><Badge tone={row.status === 'active' ? 'ok' : 'neutral'}>{row.status}</Badge></td>
                    <td className="p-3">{vehicle?.status || '—'}</td>
                    <td className="p-3 font-mono text-[10px] text-ink-mute">{row.metadata?.status || row.metadata?.type || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
