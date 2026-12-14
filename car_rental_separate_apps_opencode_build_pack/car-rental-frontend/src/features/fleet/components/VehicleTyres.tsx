import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

interface Tyre {
  _id: string;
  serial: string;
  position: string;
  brand?: string;
  size?: string;
  installOdometer?: number;
  treadMm?: number;
  status: string;
  cost?: number;
  vendorName?: string;
  installDate?: string;
}

const POSITIONS = ['FL', 'FR', 'RL', 'RR', 'RL2', 'RR2', 'SPARE', 'OTHER'];
const STATUSES = ['Fitted', 'Spare', 'Retired', 'Retread'];

export function VehicleTyres({ vehicle }: { vehicle: any }) {
  const toast = useToast();
  const [tyres, setTyres] = useState<Tyre[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    serial: '',
    position: 'FL',
    brand: '',
    size: '',
    installOdometer: String(vehicle.currentKm || ''),
    treadMm: '',
    cost: '',
    vendorName: '',
  });

  const load = async () => {
    try {
      const rows = await api<Tyre[]>(`/tyres?vehicleId=${vehicle._id}`);
      setTyres(rows ?? []);
    } catch {
      setTyres([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [vehicle._id]);

  const create = async () => {
    if (!form.serial.trim()) {
      toast('Tyre serial is required', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/tyres', {
        method: 'POST',
        body: {
          vehicleId: vehicle._id,
          serial: form.serial.trim(),
          position: form.position,
          brand: form.brand || undefined,
          size: form.size || undefined,
          installOdometer: form.installOdometer ? Number(form.installOdometer) : 0,
          treadMm: form.treadMm ? Number(form.treadMm) : 0,
          cost: form.cost ? Number(form.cost) : 0,
          vendorName: form.vendorName || undefined,
        },
      });
      setForm({
        serial: '',
        position: 'FL',
        brand: '',
        size: '',
        installOdometer: String(vehicle.currentKm || ''),
        treadMm: '',
        cost: '',
        vendorName: '',
      });
      await load();
      toast('Tyre added', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not add tyre', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (tyre: Tyre, status: string) => {
    setBusy(true);
    try {
      await api(`/tyres/${tyre._id}`, { method: 'PATCH', body: { status } });
      await load();
      toast(`Tyre marked ${status}`, 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not update tyre', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this tyre record? Its linked expense will also be removed.')) return;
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
        <CardTitle>Tyres ({tyres.length})</CardTitle>
        {loading ? (
          <p className="mt-3 text-sm text-ink-mute">Loading…</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {tyres.map((tyre) => (
              <li key={tyre._id} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">{tyre.position}</Badge>
                  <span className="font-semibold">{tyre.serial}</span>
                  <Badge tone={tyre.status === 'Fitted' ? 'ok' : tyre.status === 'Retired' ? 'danger' : 'warn'}>
                    {tyre.status}
                  </Badge>
                  <span className="ml-auto text-xs text-ink-mute">
                    {tyre.cost ? `₹${Number(tyre.cost).toLocaleString('en-IN')}` : ''}
                  </span>
                </div>
                <div className="mt-1 text-xs text-ink-soft">
                  {[tyre.brand, tyre.size, tyre.treadMm ? `${tyre.treadMm} mm tread` : '', tyre.vendorName]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {STATUSES.filter((s) => s !== tyre.status).map((status) => (
                    <Button
                      key={status}
                      size="sm"
                      variant="secondary"
                      loading={busy}
                      onClick={() => void setStatus(tyre, status)}
                    >
                      {status}
                    </Button>
                  ))}
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void remove(tyre._id)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
            {tyres.length === 0 && <li className="text-sm text-ink-mute">No tyres recorded yet.</li>}
          </ul>
        )}
      </Card>

      <Card>
        <CardTitle>Add tyre</CardTitle>
        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Input placeholder="Serial *" value={form.serial} onChange={(e) => setForm({ ...form, serial: e.target.value })} />
            <Select
              value={form.position}
              onChange={(v) => setForm({ ...form, position: v })}
              options={POSITIONS.map((p) => ({ value: p, label: p }))}
            />
            <Input placeholder="Brand" value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />
            <Input placeholder="Size" value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })} />
            <Input
              type="number"
              placeholder="Install odometer"
              value={form.installOdometer}
              onChange={(e) => setForm({ ...form, installOdometer: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Tread mm"
              value={form.treadMm}
              onChange={(e) => setForm({ ...form, treadMm: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Cost (₹)"
              value={form.cost}
              onChange={(e) => setForm({ ...form, cost: e.target.value })}
            />
            <Input
              placeholder="Vendor"
              value={form.vendorName}
              onChange={(e) => setForm({ ...form, vendorName: e.target.value })}
            />
          </div>
          <Button size="sm" loading={busy} onClick={() => void create()}>
            Add tyre
          </Button>
          <p className="text-[11px] text-ink-mute">
            Tyre cost is posted to the expense ledger as category <code>tyres</code>.
          </p>
        </div>
      </Card>
    </div>
  );
}
