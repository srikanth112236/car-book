import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api-client';
import { FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { useAllVehicles } from '@/features/fleet/hooks/useFleet';
import { useBranchStore } from '@/app/branch-store';
import { useCan } from '@/app/permissions';

type TabKey = 'overview' | 'work-orders' | 'fuel' | 'tyres' | 'incidents' | 'vendors' | 'parts' | 'purchase-orders' | 'allocations';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'work-orders', label: 'Repairs & service' },
  { key: 'fuel', label: 'Fuel' },
  { key: 'tyres', label: 'Tyres' },
  { key: 'incidents', label: 'Breakdowns' },
  { key: 'vendors', label: 'Suppliers' },
  { key: 'parts', label: 'Spare parts' },
  { key: 'purchase-orders', label: 'Purchase orders' },
  { key: 'allocations', label: 'Who is using what' },
];

function localInput(offsetHours = 0) {
  const d = new Date(Date.now() + offsetHours * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function today() {
  return localInput().slice(0, 10);
}

function VehicleSelect({
  value,
  onChange,
  vehicles,
  placeholder = 'Select vehicle',
}: {
  value: string;
  onChange: (v: string) => void;
  vehicles: any[];
  placeholder?: string;
}) {
  return (
    <Select
      value={value}
      onChange={onChange}
      options={vehicles.map((v) => ({
        value: v._id,
        label: `${v.registrationNumber}${v.model ? ` · ${v.model}` : ''}`,
      }))}
      placeholder={placeholder}
    />
  );
}

export function FleetOpsPage() {
  const can = useCan();
  const { activeBranchId } = useBranchStore();
  const [tab, setTab] = useState<TabKey>('overview');
  const { data: paged } = useAllVehicles(activeBranchId);
  const vehicles = useMemo(() => paged?.data ?? [], [paged]);
  const writable = can('vehicles.manage');

  return (
    <div className="space-y-5">
      <FleetPageHeader
        title="Fleet operations"
        description="Keep every vehicle serviced, fuelled and repaired, and track what the fleet costs to run."
        help={{
          title: 'Fleet operations — what each tab is for',
          intro:
            'This is the day-to-day workshop side of your fleet. Work through the tabs left to right when you set things up for the first time.',
          sections: [
            { heading: 'Overview', body: 'What needs action today: repairs open, services due and breakdowns.' },
            { heading: 'Repairs & service', body: 'Jobs for the workshop or an outside garage, with cost and time off the road.' },
            { heading: 'Fuel', body: 'Every fill-up with litres, amount and odometer so you can see cost per km.' },
            { heading: 'Tyres', body: 'Which tyre is on which wheel, how much tread is left, and when to rotate.' },
            { heading: 'Breakdowns', body: 'Report a breakdown, arrange a tow, record the repair and close the case.' },
            { heading: 'Suppliers and purchase orders', body: 'Garages, parts sellers and the orders you place with them.' },
            { heading: 'Who is using what', body: 'A single timeline of which vehicle is with which booking or subscription.' },
          ],
        }}
      />
      <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-white p-1">
        {TABS.map((t) => (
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

      {tab === 'overview' && <OverviewTab vehicles={vehicles} branchId={activeBranchId} />}
      {tab === 'work-orders' && <WorkOrdersTab vehicles={vehicles} writable={writable} />}
      {tab === 'fuel' && <FuelTab vehicles={vehicles} writable={writable} />}
      {tab === 'tyres' && <TyresTab vehicles={vehicles} writable={writable} />}
      {tab === 'incidents' && <IncidentsTab vehicles={vehicles} writable={writable} />}
      {tab === 'vendors' && <VendorsTab branchId={activeBranchId} writable={writable} />}
      {tab === 'parts' && <PartsTab branchId={activeBranchId} writable={writable} />}
      {tab === 'purchase-orders' && <PurchaseOrdersTab branchId={activeBranchId} writable={writable} />}
      {tab === 'allocations' && <AllocationsTab writable={writable} vehicles={vehicles} />}
    </div>
  );
}

function OverviewTab({ vehicles, branchId }: { vehicles: any[]; branchId?: string }) {
  const [summary, setSummary] = useState<any>(null);
  const [due, setDue] = useState<any[]>([]);
  const [incidents, setIncidents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const q = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
        const [s, d, i] = await Promise.all([
          api<any>(`/fleet-ops/summary${q}`).catch(() => null),
          api<any[]>(`/maintenance-plans/due${q}`).catch(() => []),
          api<any[]>(`/incidents?status=Open${q ? `&branchId=${encodeURIComponent(branchId!)}` : ''}`).catch(() => []),
        ]);
        setSummary(s);
        setDue(d ?? []);
        setIncidents((i ?? []).filter((x: any) => !['Resolved', 'Closed'].includes(x.status)));
      } finally {
        setLoading(false);
      }
    })();
  }, [branchId]);

  const metrics = [
    ['Repairs open', summary?.openWorkOrders ?? 0, 'warn'],
    ['Services due', due.length, due.length ? 'danger' : 'ok'],
    ['Breakdowns open', incidents.length, incidents.length ? 'danger' : 'ok'],
    ['Tyres on vehicles', summary?.tyresFitted ?? 0, 'neutral'],
    ['Fuel cost, last 30 days', `₹${Number(summary?.fuelLast30d?.amount ?? 0).toLocaleString('en-IN')}`, 'neutral'],
    ['Fuel used, last 30 days', `${Number(summary?.fuelLast30d?.litres ?? 0).toFixed(1)} L`, 'neutral'],
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {metrics.map(([label, value, tone]) => (
          <Card key={String(label)}>
            <p className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">{label}</p>
            <p className="mt-1 text-2xl font-black text-ink">{value}</p>
            <Badge tone={tone as any}>{tone === 'danger' ? 'Do this first' : tone === 'warn' ? 'In progress' : 'Tracked'}</Badge>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Services due</CardTitle>
          {loading ? (
            <p className="mt-3 text-sm text-ink-mute">Loading…</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {due.map((plan) => (
                <li key={plan._id} className="rounded-lg border border-line p-3 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{plan.name}</span>
                    <Badge tone="danger">Due</Badge>
                    <span className="ml-auto text-xs text-ink-mute">{plan.vehicleRegistration}</span>
                  </div>
                  <p className="mt-1 text-xs text-ink-mute">
                    Due because of { (plan.dueReasons || []).map((reason: string) => ({ km: 'distance', date: 'the date', hours: 'engine hours' }[reason] ?? reason)).join(', ') || 'schedule' } · currently at {plan.currentKm} km / {plan.currentEngineHours} hrs
                  </p>
                </li>
              ))}
              {due.length === 0 && <li className="text-sm text-ink-mute">No due plans. Fleet is on schedule.</li>}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Breakdowns open</CardTitle>
          {loading ? (
            <p className="mt-3 text-sm text-ink-mute">Loading…</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {incidents.map((incident) => (
                <li key={incident._id} className="rounded-lg border border-line p-3 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-bold">{incident.ticketNumber}</span>
                    <Badge tone={incident.severity === 'critical' ? 'danger' : 'warn'}>
                      {incident.severity === 'critical' ? 'Urgent' : incident.severity === 'high' ? 'Serious' : 'Needs a look'}
                    </Badge>
                    <span className="ml-auto text-xs text-ink-mute">{incident.status === 'Open' ? 'Being handled' : incident.status}</span>
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">{incident.description}</p>
                </li>
              ))}
              {incidents.length === 0 && <li className="text-sm text-ink-mute">No open breakdown tickets.</li>}
            </ul>
          )}
        </Card>
      </div>
      <p className="text-xs text-ink-mute">{vehicles.length} assets in the active branch scope.</p>
    </div>
  );
}

function WorkOrdersTab({ vehicles, writable }: { vehicles: any[]; writable: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    vehicleId: '',
    title: '',
    type: 'service',
    vendor: '',
    cost: '',
    downtimeStart: localInput(),
    downtimeEnd: localInput(4),
  });

  const load = async () => {
    try {
      setRows((await api<any[]>('/work-orders')) ?? []);
    } catch {
      setRows([]);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    if (!form.vehicleId || !form.title.trim()) {
      toast('Vehicle and title are required', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/vehicles/${form.vehicleId}/work-orders`, {
        method: 'POST',
        body: {
          title: form.title.trim(),
          type: form.type,
          vendor: form.vendor || undefined,
          cost: form.cost ? Number(form.cost) : undefined,
          downtimeStart: new Date(form.downtimeStart).toISOString(),
          downtimeEnd: new Date(form.downtimeEnd).toISOString(),
        },
      });
      setForm({ ...form, title: '', vendor: '', cost: '' });
      await load();
      toast('Work order created', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not create work order', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const complete = async (row: any) => {
    const answer = window.prompt('Final cost (₹)', String(row.cost ?? 0));
    if (answer === null) return;
    setBusy(true);
    try {
      await api(`/work-orders/${row._id}/complete`, { method: 'POST', body: { cost: Number(answer) || 0 } });
      await load();
      toast('Work order completed and cost posted', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not complete work order', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const decide = async (row: any, approve: boolean) => {
    setBusy(true);
    try {
      const reason = approve ? undefined : window.prompt('Rejection reason', 'Cost / scope rejected') || 'Rejected';
      await api(`/work-orders/${row._id}/${approve ? 'approve' : 'reject'}`, {
        method: 'POST',
        body: approve ? {} : { reason },
      });
      toast(`Work order ${approve ? 'approved' : 'rejected'}`, 'ok');
      await load();
    } catch (e: any) {
      toast(e?.message || 'Could not update approval', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const generateDue = async () => {
    setBusy(true);
    try {
      const result = await api<any>('/maintenance-plans/generate-due', { method: 'POST', body: {} });
      toast(`Generated ${result.generated ?? 0} work order(s), skipped ${result.skipped ?? 0}`, 'ok');
      await load();
    } catch (e: any) {
      toast(e?.message || 'Could not generate due work orders', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>All work orders ({rows.length})</CardTitle>
          {writable && <Button size="sm" variant="secondary" loading={busy} onClick={() => void generateDue()}>Generate due plans</Button>}
        </div>
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row._id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{row.title}</span>
                <Badge tone={row.status === 'Completed' ? 'ok' : row.status === 'Cancelled' ? 'danger' : 'warn'}>
                  {row.status}
                </Badge>
                <span className="ml-auto text-xs text-ink-mute">{row.vehicleRegistration}</span>
              </div>
              <p className="mt-1 text-xs text-ink-soft">
                {({ service: 'Service', repair: 'Repair', inspection: 'Inspection', accident: 'Accident repair' } as Record<string, string>)[row.type] ?? 'Job'} · {row.vendor || 'No supplier yet'} · ₹{Number(row.cost || 0).toLocaleString('en-IN')} · approval {({ approved: 'approved', pending: 'waiting', rejected: 'not approved' } as Record<string, string>)[row.approvalStatus] ?? 'not needed'}
              </p>
              {!['Completed', 'Cancelled'].includes(row.status) && writable && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {row.approvalStatus === 'pending' && (
                    <>
                      <Button size="sm" loading={busy} onClick={() => void decide(row, true)}>Approve</Button>
                      <Button size="sm" variant="secondary" loading={busy} onClick={() => void decide(row, false)}>Reject</Button>
                    </>
                  )}
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void complete(row)}>
                    Complete
                  </Button>
                </div>
              )}
            </li>
          ))}
          {rows.length === 0 && <li className="text-sm text-ink-mute">No work orders.</li>}
        </ul>
      </Card>

      {writable && (
        <Card>
          <CardTitle>New work order</CardTitle>
          <div className="mt-3 space-y-2">
            <VehicleSelect value={form.vehicleId} onChange={(v) => setForm({ ...form, vehicleId: v })} vehicles={vehicles} />
            <Input placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <Select
              value={form.type}
              onChange={(v) => setForm({ ...form, type: v })}
              options={[
                { value: 'service', label: 'Service' },
                { value: 'repair', label: 'Repair' },
                { value: 'tyre', label: 'Tyre' },
                { value: 'inspection', label: 'Inspection' },
                { value: 'other', label: 'Other' },
              ]}
            />
            <Input placeholder="Vendor" value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} />
            <Input type="number" placeholder="Cost (₹)" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <Input type="datetime-local" value={form.downtimeStart} onChange={(e) => setForm({ ...form, downtimeStart: e.target.value })} />
              <Input type="datetime-local" value={form.downtimeEnd} onChange={(e) => setForm({ ...form, downtimeEnd: e.target.value })} />
            </div>
            <Button size="sm" loading={busy} onClick={() => void create()}>
              Create work order
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function FuelTab({ vehicles, writable }: { vehicles: any[]; writable: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    vehicleId: '',
    date: today(),
    litres: '',
    amount: '',
    odometer: '',
    station: '',
  });

  const load = async () => {
    try {
      setRows((await api<any[]>('/fuel-logs')) ?? []);
    } catch {
      setRows([]);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    if (!form.vehicleId || Number(form.litres) <= 0) {
      toast('Vehicle and litres are required', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/fuel-logs', {
        method: 'POST',
        body: {
          vehicleId: form.vehicleId,
          date: new Date(`${form.date}T12:00:00`).toISOString(),
          litres: Number(form.litres),
          amount: form.amount ? Number(form.amount) : 0,
          odometer: form.odometer ? Number(form.odometer) : 0,
          station: form.station || undefined,
        },
      });
      setForm({ ...form, litres: '', amount: '', odometer: '', station: '' });
      await load();
      toast('Fuel entry added', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not add fuel entry', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this fuel entry? Its linked expense will also be removed.')) return;
    setBusy(true);
    try {
      await api(`/fuel-logs/${id}`, { method: 'DELETE' });
      await load();
      toast('Fuel entry deleted', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not delete fuel entry', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Fuel entries ({rows.length})</CardTitle>
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row._id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{new Date(row.date).toLocaleDateString()}</span>
                <span>{row.litres} L</span>
                <span className="ml-auto text-xs text-ink-mute">₹{Number(row.amount || 0).toLocaleString('en-IN')}</span>
              </div>
              <p className="mt-1 text-xs text-ink-mute">
                {row.station || 'Station not set'} · {row.odometer || 0} km
              </p>
              {writable && (
                <Button size="sm" variant="secondary" className="mt-2" loading={busy} onClick={() => void remove(row._id)}>
                  Delete
                </Button>
              )}
            </li>
          ))}
          {rows.length === 0 && <li className="text-sm text-ink-mute">No fuel entries.</li>}
        </ul>
      </Card>
      {writable && (
        <Card>
          <CardTitle>Add fuel entry</CardTitle>
          <div className="mt-3 space-y-2">
            <VehicleSelect value={form.vehicleId} onChange={(v) => setForm({ ...form, vehicleId: v })} vehicles={vehicles} />
            <div className="grid grid-cols-2 gap-2">
              <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              <Input type="number" placeholder="Litres" value={form.litres} onChange={(e) => setForm({ ...form, litres: e.target.value })} />
              <Input type="number" placeholder="Amount (₹)" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
              <Input type="number" placeholder="Odometer" value={form.odometer} onChange={(e) => setForm({ ...form, odometer: e.target.value })} />
            </div>
            <Input placeholder="Station" value={form.station} onChange={(e) => setForm({ ...form, station: e.target.value })} />
            <Button size="sm" loading={busy} onClick={() => void create()}>
              Add fuel entry
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function TyresTab({ vehicles, writable }: { vehicles: any[]; writable: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ vehicleId: '', serial: '', position: 'FL', cost: '', treadMm: '' });

  const load = async () => {
    try {
      setRows((await api<any[]>('/tyres')) ?? []);
    } catch {
      setRows([]);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    if (!form.vehicleId || !form.serial.trim()) {
      toast('Vehicle and tyre serial are required', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/tyres', {
        method: 'POST',
        body: {
          vehicleId: form.vehicleId,
          serial: form.serial.trim(),
          position: form.position,
          cost: form.cost ? Number(form.cost) : 0,
          treadMm: form.treadMm ? Number(form.treadMm) : 0,
        },
      });
      setForm({ ...form, serial: '', cost: '', treadMm: '' });
      await load();
      toast('Tyre added', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not add tyre', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this tyre? Its linked expense will also be removed.')) return;
    setBusy(true);
    try {
      await api(`/tyres/${id}`, { method: 'DELETE' });
      await load();
      toast('Tyre deleted', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not delete tyre', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Tyres ({rows.length})</CardTitle>
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row._id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex items-center gap-2">
                <Badge tone="neutral">{row.position}</Badge>
                <span className="font-semibold">{row.serial}</span>
                <Badge tone={row.status === 'Fitted' ? 'ok' : 'warn'}>{row.status}</Badge>
                <span className="ml-auto text-xs text-ink-mute">₹{Number(row.cost || 0).toLocaleString('en-IN')}</span>
              </div>
              <p className="mt-1 text-xs text-ink-mute">
                {[row.brand, row.size, row.treadMm ? `${row.treadMm} mm` : ''].filter(Boolean).join(' · ')}
              </p>
              {writable && (
                <Button size="sm" variant="secondary" className="mt-2" loading={busy} onClick={() => void remove(row._id)}>
                  Delete
                </Button>
              )}
            </li>
          ))}
          {rows.length === 0 && <li className="text-sm text-ink-mute">No tyres.</li>}
        </ul>
      </Card>
      {writable && (
        <Card>
          <CardTitle>Add tyre</CardTitle>
          <div className="mt-3 space-y-2">
            <VehicleSelect value={form.vehicleId} onChange={(v) => setForm({ ...form, vehicleId: v })} vehicles={vehicles} />
            <Input placeholder="Serial" value={form.serial} onChange={(e) => setForm({ ...form, serial: e.target.value })} />
            <Select
              value={form.position}
              onChange={(v) => setForm({ ...form, position: v })}
              options={['FL', 'FR', 'RL', 'RR', 'RL2', 'RR2', 'SPARE', 'OTHER'].map((p) => ({ value: p, label: p }))}
            />
            <div className="grid grid-cols-2 gap-2">
              <Input type="number" placeholder="Cost (₹)" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
              <Input type="number" placeholder="Tread mm" value={form.treadMm} onChange={(e) => setForm({ ...form, treadMm: e.target.value })} />
            </div>
            <Button size="sm" loading={busy} onClick={() => void create()}>
              Add tyre
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function AllocationsTab({ writable, vehicles }: { writable: boolean; vehicles: any[] }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setRows((await api<any[]>('/allocations?limit=300')) ?? []);
    } catch {
      setRows([]);
    }
  };
  useEffect(() => { void load(); }, []);

  const backfill = async () => {
    setBusy(true);
    try {
      const result = await api<any>('/allocations/backfill', { method: 'POST' });
      toast(`Backfilled ${result.total} allocations`, 'ok');
      await load();
    } catch (e: any) {
      toast(e?.message || 'Backfill failed', 'danger');
    } finally { setBusy(false); }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Who is using what ({rows.length})</CardTitle>
        {writable && <Button size="sm" loading={busy} onClick={() => void backfill()}>Fill in past usage</Button>}
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
            <tr><th className="py-2 pr-3">Vehicle</th><th className="py-2 pr-3">Used for</th><th className="py-2 pr-3">From</th><th className="py-2 pr-3">Until</th><th className="py-2">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => {
              const vehicle = vehicles.find((v: any) => String(v._id) === String(row.assetId));
              return (
                <tr key={row._id}>
                  <td className="py-2 pr-3 font-semibold text-ink">{vehicle?.registrationNumber || 'Vehicle'}</td>
                  <td className="py-2 pr-3 text-ink-soft">
                    {row.source === 'caas' || row.source === 'subscription' ? 'Subscription' : row.source === 'booking' ? 'Booking' : 'Other use'}
                  </td>
                  <td className="py-2 pr-3 text-xs text-ink-soft">{new Date(row.startAt).toLocaleString()}</td>
                  <td className="py-2 pr-3 text-xs text-ink-soft">{new Date(row.endAt).toLocaleString()}</td>
                  <td className="py-2">
                    <Badge tone={row.status === 'active' ? 'ok' : 'neutral'}>{row.status === 'active' ? 'In use' : 'Finished'}</Badge>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-ink-mute">No usage recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function IncidentsTab({ vehicles, writable }: { vehicles: any[]; writable: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ vehicleId: '', severity: 'medium', description: '', cost: '' });

  const load = async () => {
    try {
      setRows((await api<any[]>('/incidents')) ?? []);
    } catch {
      setRows([]);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    if (!form.vehicleId || !form.description.trim()) {
      toast('Vehicle and description are required', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/incidents', {
        method: 'POST',
        body: {
          vehicleId: form.vehicleId,
          severity: form.severity,
          description: form.description.trim(),
          cost: form.cost ? Number(form.cost) : 0,
        },
      });
      setForm({ ...form, description: '', cost: '' });
      await load();
      toast('Breakdown ticket created', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not create incident', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const escalate = async (row: any) => {
    const reason = window.prompt('Escalation reason', 'SLA breach / senior dispatch required') || '';
    setBusy(true);
    try {
      await api(`/incidents/${row._id}/escalate`, { method: 'POST', body: { reason } });
      await load();
      toast('Incident escalated', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not escalate incident', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const assignTow = async (row: any) => {
    const vendorId = window.prompt('Towing vendor ID (leave blank to assign internal dispatch)', '') || '';
    const notes = window.prompt('Tow dispatch note', 'Tow dispatched to incident location') || '';
    setBusy(true);
    try {
      await api(`/incidents/${row._id}/tow`, { method: 'POST', body: { vendorId: vendorId || undefined, notes } });
      await load();
      toast('Tow dispatch assigned', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not assign tow', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (row: any) => {
    setBusy(true);
    try {
      await api(`/incidents/${row._id}/resolve`, { method: 'POST', body: { resolution: 'Resolved from fleet operations' } });
      await load();
      toast('Incident resolved', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not resolve incident', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Incidents ({rows.length})</CardTitle>
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row._id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">{row.ticketNumber}</span>
                <Badge tone={['Resolved', 'Closed'].includes(row.status) ? 'ok' : 'danger'}>{row.status}</Badge>
                <Badge tone={row.severity === 'critical' ? 'danger' : 'warn'}>{row.severity}</Badge>
                <span className="ml-auto text-xs text-ink-mute">{new Date(row.reportedAt).toLocaleDateString()}</span>
              </div>
              <p className="mt-1 text-xs text-ink-soft">{row.description}</p>
              {!['Resolved', 'Closed'].includes(row.status) && writable && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void escalate(row)}>
                    Escalate
                  </Button>
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void assignTow(row)}>
                    Assign tow
                  </Button>
                  <Button size="sm" loading={busy} onClick={() => void resolve(row)}>
                    Resolve
                  </Button>
                </div>
              )}
            </li>
          ))}
          {rows.length === 0 && <li className="text-sm text-ink-mute">No incidents.</li>}
        </ul>
      </Card>
      {writable && (
        <Card>
          <CardTitle>Report incident</CardTitle>
          <div className="mt-3 space-y-2">
            <VehicleSelect value={form.vehicleId} onChange={(v) => setForm({ ...form, vehicleId: v })} vehicles={vehicles} />
            <Select
              value={form.severity}
              onChange={(v) => setForm({ ...form, severity: v })}
              options={[
                { value: 'low', label: 'Low' },
                { value: 'medium', label: 'Medium' },
                { value: 'high', label: 'High' },
                { value: 'critical', label: 'Critical' },
              ]}
            />
            <Textarea rows={3} placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            <Input type="number" placeholder="Cost (₹)" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
            <Button size="sm" loading={busy} onClick={() => void create()}>
              Create ticket
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function VendorsTab({ branchId, writable }: { branchId?: string; writable: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [scorecards, setScorecards] = useState<Record<string, any>>({});
  const [form, setForm] = useState({ name: '', type: 'workshop', phone: '', gstin: '' });

  const load = async () => {
    try {
      const q = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
      setRows((await api<any[]>(`/vendors${q}`)) ?? []);
    } catch {
      setRows([]);
    }
  };
  useEffect(() => {
    void load();
  }, [branchId]);

  const create = async () => {
    if (!form.name.trim()) return;
    setBusy(true);
    try {
      await api('/vendors', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          type: form.type,
          phone: form.phone || undefined,
          gstin: form.gstin || undefined,
          branchId: branchId && branchId !== 'all' ? branchId : undefined,
        },
      });
      setForm({ name: '', type: 'workshop', phone: '', gstin: '' });
      await load();
      toast('Vendor saved', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not save vendor', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this vendor?')) return;
    setBusy(true);
    try {
      await api(`/vendors/${id}`, { method: 'DELETE' });
      await load();
      toast('Vendor deleted', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not delete vendor', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const loadScorecard = async (id: string) => {
    try {
      const scorecard = await api<any>(`/vendors/${id}/scorecard`);
      setScorecards((current) => ({ ...current, [id]: scorecard }));
    } catch (e: any) {
      toast(e?.message || 'Could not load vendor scorecard', 'danger');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Vendors ({rows.length})</CardTitle>
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row._id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{row.name}</span>
                <Badge tone={row.active === false ? 'danger' : 'ok'}>{row.active === false ? 'Inactive' : row.type}</Badge>
              </div>
              <p className="mt-1 text-xs text-ink-mute">
                {[row.phone, row.gstin, row.contactName].filter(Boolean).join(' · ')}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => void loadScorecard(row._id)}>
                  Scorecard
                </Button>
                {writable && (
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void remove(row._id)}>
                    Delete
                  </Button>
                )}
              </div>
              {scorecards[row._id] && (
                <div className="mt-2 rounded-lg bg-slate-50 p-2 text-[11px] text-ink-soft">
                  Score <strong>{scorecards[row._id].metrics?.score ?? 0}</strong>/100 · On-time{' '}
                  {scorecards[row._id].metrics?.onTimeRate ?? 0}% · Avg lead{' '}
                  {scorecards[row._id].metrics?.avgLeadDays ?? 0}d · Spend ₹
                  {Number(scorecards[row._id].totals?.spend ?? 0).toLocaleString('en-IN')} ·{' '}
                  {scorecards[row._id].totals?.open ?? 0} open PO(s)
                </div>
              )}
            </li>
          ))}
          {rows.length === 0 && <li className="text-sm text-ink-mute">No vendors.</li>}
        </ul>
      </Card>
      {writable && (
        <Card>
          <CardTitle>Add vendor</CardTitle>
          <div className="mt-3 space-y-2">
            <Input placeholder="Vendor name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Select
              value={form.type}
              onChange={(v) => setForm({ ...form, type: v })}
              options={[
                { value: 'workshop', label: 'Workshop' },
                { value: 'parts', label: 'Parts' },
                { value: 'fuel', label: 'Fuel' },
                { value: 'towing', label: 'Towing' },
                { value: 'insurance', label: 'Insurance' },
                { value: 'other', label: 'Other' },
              ]}
            />
            <Input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <Input placeholder="GSTIN" value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} />
            <Button size="sm" loading={busy} onClick={() => void create()}>
              Save vendor
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function PurchaseOrdersTab({ branchId, writable }: { branchId?: string; writable: boolean }) {
  const toast = useToast();
  const [orders, setOrders] = useState<any[]>([]);
  const [vendors, setVendors] = useState<any[]>([]);
  const [parts, setParts] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [vendorId, setVendorId] = useState('');
  const [expectedAt, setExpectedAt] = useState('');
  const [notes, setNotes] = useState('');
  const [line, setLine] = useState({ partId: '', description: '', quantity: '1', unitCost: '0', taxRate: '18' });
  const [lines, setLines] = useState<any[]>([]);

  const query = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';

  const load = async () => {
    try {
      const [o, v, p] = await Promise.all([
        api<any[]>(`/purchase-orders${query}`),
        api<any[]>(`/vendors${query}`),
        api<any[]>(`/parts${query}`),
      ]);
      setOrders(o ?? []);
      setVendors(v ?? []);
      setParts(p ?? []);
      if (!vendorId && v?.[0]?._id) setVendorId(v[0]._id);
    } catch (e: any) {
      toast(e?.message || 'Could not load purchase orders', 'danger');
    }
  };

  useEffect(() => {
    void load();
  }, [branchId]);

  const addLine = () => {
    const quantity = Number(line.quantity) || 0;
    const unitCost = Number(line.unitCost) || 0;
    if (quantity <= 0) {
      toast('Quantity must be greater than zero', 'danger');
      return;
    }
    const part = parts.find((p) => p._id === line.partId);
    setLines((current) => [
      ...current,
      {
        partId: line.partId || undefined,
        description: line.description || part?.name || 'Item',
        quantity,
        unitCost,
        taxRate: Number(line.taxRate) || 0,
      },
    ]);
    setLine({ partId: '', description: '', quantity: '1', unitCost: '0', taxRate: '18' });
  };

  const create = async () => {
    if (!vendorId) {
      toast('Select a vendor', 'danger');
      return;
    }
    if (lines.length === 0) {
      toast('Add at least one line item', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/purchase-orders', {
        method: 'POST',
        body: {
          vendorId,
          items: lines,
          expectedAt: expectedAt || undefined,
          notes: notes || undefined,
        },
      });
      toast('Purchase order created', 'ok');
      setLines([]);
      setNotes('');
      setExpectedAt('');
      await load();
    } catch (e: any) {
      toast(e?.message || 'Could not create purchase order', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const move = async (order: any, status: string) => {
    setBusy(true);
    try {
      await api(`/purchase-orders/${order._id}`, { method: 'PATCH', body: { status } });
      toast(`Purchase order ${status}`, 'ok');
      await load();
    } catch (e: any) {
      toast(e?.message || 'Could not update purchase order', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const matchInvoice = async (order: any) => {
    const invoiceNumber = window.prompt('Vendor invoice number', order.vendorInvoiceNumber || '');
    if (!invoiceNumber) return;
    const invoiceDate = window.prompt('Invoice date (YYYY-MM-DD)', order.vendorInvoiceDate ? String(order.vendorInvoiceDate).slice(0, 10) : today());
    if (invoiceDate === null) return;
    const amount = window.prompt('Vendor invoice amount (₹)', String(order.vendorInvoiceAmount || order.total || 0));
    if (amount === null) return;
    const notes = window.prompt('Matching note / variance reason', order.invoiceMatchNotes || '') || '';
    setBusy(true);
    try {
      const result = await api<any>(`/purchase-orders/${order._id}/invoice`, {
        method: 'POST',
        body: { invoiceNumber, invoiceDate, invoiceAmount: Number(amount) || 0, notes },
      });
      toast(`Invoice ${result.status} · variance ₹${Number(result.variance || 0).toLocaleString('en-IN')}`, result.status === 'matched' ? 'ok' : 'danger');
      await load();
    } catch (e: any) {
      toast(e?.message || 'Could not match invoice', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const lineTotal = lines.reduce((sum, row) => sum + row.quantity * row.unitCost * (1 + (row.taxRate || 0) / 100), 0);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Purchase orders ({orders.length})</CardTitle>
        <ul className="mt-3 space-y-2">
          {orders.map((order) => (
            <li key={order._id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-bold text-brand-700">{order.poNumber}</span>
                  <span className="ml-2 font-semibold">{order.vendorName}</span>
                </div>
                <Badge tone={order.status === 'received' ? 'ok' : order.status === 'cancelled' ? 'danger' : 'neutral'}>
                  {order.status}
                </Badge>
              </div>
              <div className="mt-1 text-xs text-ink-mute">
                ₹{Number(order.total || 0).toLocaleString('en-IN')} · {order.items?.length || 0} line(s)
                {order.expectedAt ? ` · expected ${new Date(order.expectedAt).toLocaleDateString()}` : ''}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                <Badge tone={order.invoiceMatchStatus === 'matched' ? 'ok' : order.invoiceMatchStatus === 'variance' ? 'danger' : 'neutral'}>
                  {order.invoiceMatchStatus === 'matched' ? 'Invoice matches' : order.invoiceMatchStatus === 'variance' ? 'Invoice does not match' : 'Invoice not checked'}
                </Badge>
                {order.vendorInvoiceNumber && <span className="text-ink-soft">{order.vendorInvoiceNumber} · ₹{Number(order.vendorInvoiceAmount || 0).toLocaleString('en-IN')}</span>}
              </div>
              {writable && !['received', 'cancelled'].includes(order.status) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {order.status === 'draft' && (
                    <Button size="sm" variant="secondary" loading={busy} onClick={() => void move(order, 'submitted')}>
                      Submit
                    </Button>
                  )}
                  {['draft', 'submitted'].includes(order.status) && (
                    <Button size="sm" loading={busy} onClick={() => void move(order, 'approved')}>
                      Approve
                    </Button>
                  )}
                  {order.status === 'approved' && (
                    <Button size="sm" loading={busy} onClick={() => void move(order, 'received')}>
                      Receive
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void matchInvoice(order)}>
                    Match invoice
                  </Button>
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void move(order, 'cancelled')}>
                    Cancel
                  </Button>
                </div>
              )}
            </li>
          ))}
          {orders.length === 0 && <li className="text-sm text-ink-mute">No purchase orders.</li>}
        </ul>
      </Card>

      {writable && (
        <Card>
          <CardTitle>New purchase order</CardTitle>
          <div className="mt-3 space-y-2">
            <Select
              value={vendorId}
              onChange={setVendorId}
              options={vendors.map((v) => ({ value: v._id, label: v.name }))}
              placeholder="Select vendor"
            />
            <Input type="date" value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
            <div className="rounded-lg border border-line p-2">
              <div className="grid grid-cols-2 gap-2">
                <Select
                  value={line.partId}
                  onChange={(value) => {
                    const part = parts.find((p) => p._id === value);
                    setLine({
                      ...line,
                      partId: value,
                      description: part?.name || line.description,
                      unitCost: String(part?.unitCost ?? line.unitCost),
                    });
                  }}
                  options={parts.map((p) => ({ value: p._id, label: p.name }))}
                  placeholder="Part (optional)"
                />
                <Input
                  placeholder="Description"
                  value={line.description}
                  onChange={(e) => setLine({ ...line, description: e.target.value })}
                />
                <Input
                  type="number"
                  placeholder="Qty"
                  value={line.quantity}
                  onChange={(e) => setLine({ ...line, quantity: e.target.value })}
                />
                <Input
                  type="number"
                  placeholder="Unit cost"
                  value={line.unitCost}
                  onChange={(e) => setLine({ ...line, unitCost: e.target.value })}
                />
                <Input
                  type="number"
                  placeholder="Tax %"
                  value={line.taxRate}
                  onChange={(e) => setLine({ ...line, taxRate: e.target.value })}
                />
                <Button size="sm" variant="secondary" onClick={addLine}>
                  Add line
                </Button>
              </div>
            </div>
            {lines.length > 0 && (
              <ul className="space-y-1 text-xs text-ink-soft">
                {lines.map((row, index) => (
                  <li key={`${row.description}-${index}`} className="flex justify-between rounded bg-slate-50 px-2 py-1">
                    <span>
                      {row.description} × {row.quantity}
                    </span>
                    <span>₹{(row.quantity * row.unitCost).toLocaleString('en-IN')}</span>
                  </li>
                ))}
                <li className="flex justify-between font-bold text-ink">
                  <span>Total incl. tax</span>
                  <span>₹{lineTotal.toLocaleString('en-IN')}</span>
                </li>
              </ul>
            )}
            <Textarea
              rows={2}
              placeholder="Notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <Button size="sm" loading={busy} onClick={() => void create()}>
              Create purchase order
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function PartsTab({ branchId, writable }: { branchId?: string; writable: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', partNumber: '', stockQty: '', reorderLevel: '', unitCost: '' });

  const load = async () => {
    try {
      const q = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
      setRows((await api<any[]>(`/parts${q}`)) ?? []);
    } catch {
      setRows([]);
    }
  };
  useEffect(() => {
    void load();
  }, [branchId]);

  const create = async () => {
    if (!form.name.trim()) return;
    setBusy(true);
    try {
      await api('/parts', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          partNumber: form.partNumber || undefined,
          stockQty: form.stockQty ? Number(form.stockQty) : 0,
          reorderLevel: form.reorderLevel ? Number(form.reorderLevel) : 0,
          unitCost: form.unitCost ? Number(form.unitCost) : 0,
          branchId: branchId && branchId !== 'all' ? branchId : undefined,
        },
      });
      setForm({ name: '', partNumber: '', stockQty: '', reorderLevel: '', unitCost: '' });
      await load();
      toast('Part saved', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not save part', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this part?')) return;
    setBusy(true);
    try {
      await api(`/parts/${id}`, { method: 'DELETE' });
      await load();
      toast('Part deleted', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not delete part', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Parts ({rows.length})</CardTitle>
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row._id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{row.name}</span>
                <Badge tone={Number(row.stockQty) <= Number(row.reorderLevel) ? 'danger' : 'ok'}>
                  {Number(row.stockQty)} in stock
                </Badge>
                <span className="ml-auto text-xs text-ink-mute">₹{Number(row.unitCost || 0).toLocaleString('en-IN')}</span>
              </div>
              <p className="mt-1 text-xs text-ink-mute">
                {[row.partNumber, row.category, row.unit].filter(Boolean).join(' · ')}
              </p>
              {writable && (
                <Button size="sm" variant="secondary" className="mt-2" loading={busy} onClick={() => void remove(row._id)}>
                  Delete
                </Button>
              )}
            </li>
          ))}
          {rows.length === 0 && <li className="text-sm text-ink-mute">No parts.</li>}
        </ul>
      </Card>
      {writable && (
        <Card>
          <CardTitle>Add part</CardTitle>
          <div className="mt-3 space-y-2">
            <Input placeholder="Part name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Input placeholder="Part number" value={form.partNumber} onChange={(e) => setForm({ ...form, partNumber: e.target.value })} />
            <div className="grid grid-cols-3 gap-2">
              <Input type="number" placeholder="Stock" value={form.stockQty} onChange={(e) => setForm({ ...form, stockQty: e.target.value })} />
              <Input type="number" placeholder="Reorder at" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} />
              <Input type="number" placeholder="Unit cost" value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: e.target.value })} />
            </div>
            <Button size="sm" loading={busy} onClick={() => void create()}>
              Save part
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
