import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

interface WorkOrder {
  _id: string;
  type: string;
  title: string;
  status: string;
  vendor?: string;
  cost?: number;
  scheduledAt?: string;
  completedAt?: string;
  notes?: string;
  planId?: string;
  downtimeStart?: string;
  downtimeEnd?: string;
  blockId?: string;
  expenseId?: string;
}

function localInput(offsetHours = 0) {
  const d = new Date(Date.now() + offsetHours * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function VehicleWorkOrders({ vehicleId }: { vehicleId: string }) {
  const toast = useToast();
  const [orders, setOrders] = useState<WorkOrder[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: '',
    type: 'service',
    vendor: '',
    cost: '',
    odometer: '',
    planId: '',
    downtimeStart: localInput(),
    downtimeEnd: localInput(4),
  });

  const load = async () => {
    try {
      const [rows, planRows] = await Promise.all([
        api<WorkOrder[]>(`/vehicles/${vehicleId}/work-orders`),
        api<any[]>(`/maintenance-plans?vehicleId=${vehicleId}`).catch(() => []),
      ]);
      setOrders(rows ?? []);
      setPlans(planRows ?? []);
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [vehicleId]);

  const create = async () => {
    if (!form.title.trim()) return;
    setBusy(true);
    try {
      await api(`/vehicles/${vehicleId}/work-orders`, {
        method: 'POST',
        body: {
          title: form.title.trim(),
          type: form.type,
          vendor: form.vendor || undefined,
          cost: form.cost ? Number(form.cost) : undefined,
          odometer: form.odometer ? Number(form.odometer) : undefined,
          planId: form.planId || undefined,
          downtimeStart: form.downtimeStart ? new Date(form.downtimeStart).toISOString() : undefined,
          downtimeEnd: form.downtimeEnd ? new Date(form.downtimeEnd).toISOString() : undefined,
        },
      });
      setForm({
        title: '',
        type: 'service',
        vendor: '',
        cost: '',
        odometer: '',
        planId: '',
        downtimeStart: localInput(),
        downtimeEnd: localInput(4),
      });
      await load();
      toast('Work order created and downtime blocked', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not create work order', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const complete = async (order: WorkOrder) => {
    const answer = window.prompt('Final cost (₹)', String(order.cost ?? 0));
    if (answer === null) return;
    setBusy(true);
    try {
      await api(`/work-orders/${order._id}/complete`, {
        method: 'POST',
        body: { cost: Number(answer) || 0 },
      });
      await load();
      toast('Work order completed; downtime released and cost posted', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not complete work order', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Work orders ({orders.length})</CardTitle>
        {loading ? (
          <p className="mt-3 text-sm text-ink-mute">Loading…</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {orders.map((o) => (
              <li key={o._id} className="rounded-md border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{o.title}</span>
                  <Badge tone={o.status === 'Completed' ? 'ok' : o.status === 'Cancelled' ? 'danger' : 'warn'}>
                    {o.status}
                  </Badge>
                  <span className="ml-auto text-xs text-ink-mute">
                    {o.cost ? `₹${o.cost.toLocaleString('en-IN')}` : ''}
                  </span>
                </div>
                <div className="mt-1 text-xs text-ink-soft">
                  {o.type}
                  {o.vendor ? ` · ${o.vendor}` : ''}
                  {o.scheduledAt ? ` · ${new Date(o.scheduledAt).toLocaleDateString()}` : ''}
                  {o.downtimeStart
                    ? ` · downtime ${new Date(o.downtimeStart).toLocaleString()} → ${
                        o.downtimeEnd ? new Date(o.downtimeEnd).toLocaleString() : 'open'
                      }`
                    : ''}
                </div>
                <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-ink-mute">
                  {o.blockId && <span>Availability blocked</span>}
                  {o.expenseId && <span>Expense posted</span>}
                  {o.planId && <span>Preventive plan linked</span>}
                </div>
                {o.status !== 'Completed' && o.status !== 'Cancelled' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="mt-2"
                    loading={busy}
                    onClick={() => void complete(o)}
                  >
                    Mark completed
                  </Button>
                )}
              </li>
            ))}
            {orders.length === 0 && <li className="text-sm text-ink-mute">No work orders yet.</li>}
          </ul>
        )}
      </Card>

      <Card>
        <CardTitle>New work order</CardTitle>
        <div className="mt-3 space-y-2">
          <Input
            placeholder="Title (e.g. 40,000 km service)"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <Select
            value={form.type}
            onChange={(value) => setForm({ ...form, type: value })}
            options={[
              { value: 'service', label: 'Service' },
              { value: 'repair', label: 'Repair' },
              { value: 'tyre', label: 'Tyre' },
              { value: 'fuel', label: 'Fuel' },
              { value: 'inspection', label: 'Inspection' },
              { value: 'other', label: 'Other' },
            ]}
          />
          <Select
            value={form.planId}
            onChange={(value) => setForm({ ...form, planId: value })}
            options={[
              { value: '', label: 'No preventive plan' },
              ...plans.map((p) => ({ value: p._id, label: p.name })),
            ]}
          />
          <Input
            placeholder="Vendor / workshop"
            value={form.vendor}
            onChange={(e) => setForm({ ...form, vendor: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="number"
              placeholder="Cost (₹)"
              value={form.cost}
              onChange={(e) => setForm({ ...form, cost: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Odometer / hours"
              value={form.odometer}
              onChange={(e) => setForm({ ...form, odometer: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="field-label">Downtime start</label>
              <Input
                type="datetime-local"
                value={form.downtimeStart}
                onChange={(e) => setForm({ ...form, downtimeStart: e.target.value })}
              />
            </div>
            <div>
              <label className="field-label">Downtime end</label>
              <Input
                type="datetime-local"
                value={form.downtimeEnd}
                onChange={(e) => setForm({ ...form, downtimeEnd: e.target.value })}
              />
            </div>
          </div>
          <Button size="sm" loading={busy} onClick={() => void create()}>
            Create work order
          </Button>
          <p className="text-[11px] text-ink-mute">
            Creating a work order blocks the downtime window. Completing it releases the block and posts the cost to the
            expense ledger.
          </p>
        </div>
      </Card>
    </div>
  );
}
