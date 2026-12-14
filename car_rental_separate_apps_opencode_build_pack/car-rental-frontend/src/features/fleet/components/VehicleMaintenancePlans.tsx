import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

interface Plan {
  _id: string;
  name: string;
  type: string;
  intervalKm?: number;
  intervalHours?: number;
  intervalDays?: number;
  nextDueKm?: number;
  nextDueHours?: number;
  nextDueAt?: string;
  lastServiceAt?: string;
  isDue?: boolean;
  dueReasons?: string[];
  active?: boolean;
}

export function VehicleMaintenancePlans({ vehicle }: { vehicle: any }) {
  const toast = useToast();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: '',
    type: 'service',
    intervalKm: '',
    intervalHours: '',
    intervalDays: '',
    notes: '',
  });

  const load = async () => {
    try {
      const rows = await api<Plan[]>(`/maintenance-plans?vehicleId=${vehicle._id}`);
      setPlans(rows ?? []);
    } catch {
      setPlans([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [vehicle._id]);

  const create = async () => {
    if (!form.name.trim()) return;
    setBusy(true);
    try {
      await api('/maintenance-plans', {
        method: 'POST',
        body: {
          vehicleId: vehicle._id,
          name: form.name.trim(),
          type: form.type,
          intervalKm: form.intervalKm ? Number(form.intervalKm) : 0,
          intervalHours: form.intervalHours ? Number(form.intervalHours) : 0,
          intervalDays: form.intervalDays ? Number(form.intervalDays) : 0,
          notes: form.notes || undefined,
        },
      });
      setForm({ name: '', type: 'service', intervalKm: '', intervalHours: '', intervalDays: '', notes: '' });
      await load();
      toast('Preventive plan created', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not create plan', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const markServiced = async (plan: Plan) => {
    setBusy(true);
    try {
      await api(`/maintenance-plans/${plan._id}`, {
        method: 'PATCH',
        body: {
          lastServiceKm: Number(vehicle.currentKm || 0),
          lastServiceHours: Number(vehicle.engineHours || 0),
          lastServiceAt: new Date().toISOString(),
        },
      });
      await load();
      toast('Plan marked serviced', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not update plan', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this preventive plan?')) return;
    setBusy(true);
    try {
      await api(`/maintenance-plans/${id}`, { method: 'DELETE' });
      await load();
      toast('Plan deleted', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not delete plan', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Preventive plans ({plans.length})</CardTitle>
        {loading ? (
          <p className="mt-3 text-sm text-ink-mute">Loading…</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {plans.map((plan) => (
              <li key={plan._id} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{plan.name}</span>
                  <Badge tone={plan.isDue ? 'danger' : 'ok'}>{plan.isDue ? 'DUE' : 'On schedule'}</Badge>
                  <span className="ml-auto text-xs text-ink-mute">{plan.type}</span>
                </div>
                <div className="mt-1 grid grid-cols-1 gap-x-4 text-xs text-ink-soft sm:grid-cols-2">
                  <span>Every {plan.intervalKm || 0} km</span>
                  <span>Every {plan.intervalHours || 0} engine hours</span>
                  <span>Every {plan.intervalDays || 0} days</span>
                  <span>
                    Next: {plan.nextDueKm ? `${plan.nextDueKm} km` : '—'}
                    {plan.nextDueAt ? ` · ${new Date(plan.nextDueAt).toLocaleDateString()}` : ''}
                  </span>
                </div>
                {plan.isDue && plan.dueReasons?.length ? (
                  <p className="mt-1 text-xs font-semibold text-danger">Due by {plan.dueReasons.join(', ')}</p>
                ) : null}
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void markServiced(plan)}>
                    Mark serviced
                  </Button>
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void remove(plan._id)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
            {plans.length === 0 && (
              <li className="text-sm text-ink-mute">
                No preventive plans yet. Add engine-oil, tyre, inspection and permit cycles here.
              </li>
            )}
          </ul>
        )}
      </Card>

      <Card>
        <CardTitle>New preventive plan</CardTitle>
        <div className="mt-3 space-y-2">
          <Input
            placeholder="Name (e.g. 10,000 km service)"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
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
          <div className="grid grid-cols-3 gap-2">
            <Input
              type="number"
              placeholder="Km interval"
              value={form.intervalKm}
              onChange={(e) => setForm({ ...form, intervalKm: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Hour interval"
              value={form.intervalHours}
              onChange={(e) => setForm({ ...form, intervalHours: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Day interval"
              value={form.intervalDays}
              onChange={(e) => setForm({ ...form, intervalDays: e.target.value })}
            />
          </div>
          <Input
            placeholder="Notes (optional)"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
          <Button size="sm" loading={busy} onClick={() => void create()}>
            Create plan
          </Button>
          <p className="text-[11px] text-ink-mute">
            Completing a work order linked to this plan automatically advances the next due values.
          </p>
        </div>
      </Card>
    </div>
  );
}
