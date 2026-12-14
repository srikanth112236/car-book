import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

interface FuelLog {
  _id: string;
  date: string;
  litres: number;
  amount: number;
  odometer: number;
  engineHours?: number;
  station?: string;
  fullTank?: boolean;
  receiptRef?: string;
}

interface Efficiency {
  logs: number;
  kmPerLitre: number | null;
  totalDistanceKm: number;
  totalLitres: number;
  entries: { distanceKm: number; litres: number; kmPerLitre: number; odometer: number }[];
}

function today() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function VehicleFuelLogs({ vehicle }: { vehicle: any }) {
  const toast = useToast();
  const [logs, setLogs] = useState<FuelLog[]>([]);
  const [eff, setEff] = useState<Efficiency | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    date: today(),
    litres: '',
    amount: '',
    odometer: String(vehicle.currentKm || ''),
    station: '',
    receiptRef: '',
    fullTank: true,
  });

  const load = async () => {
    try {
      const [rows, efficiency] = await Promise.all([
        api<FuelLog[]>(`/fuel-logs?vehicleId=${vehicle._id}`),
        api<Efficiency>(`/fuel-logs/efficiency?vehicleId=${vehicle._id}`),
      ]);
      setLogs(rows ?? []);
      setEff(efficiency);
    } catch {
      setLogs([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [vehicle._id]);

  const create = async () => {
    if (!form.litres || Number(form.litres) <= 0) {
      toast('Litres must be greater than zero', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/fuel-logs', {
        method: 'POST',
        body: {
          vehicleId: vehicle._id,
          date: new Date(`${form.date}T12:00:00`).toISOString(),
          litres: Number(form.litres),
          amount: form.amount ? Number(form.amount) : 0,
          odometer: form.odometer ? Number(form.odometer) : 0,
          station: form.station || undefined,
          receiptRef: form.receiptRef || undefined,
          fullTank: form.fullTank,
        },
      });
      setForm({
        date: today(),
        litres: '',
        amount: '',
        odometer: String(vehicle.currentKm || ''),
        station: '',
        receiptRef: '',
        fullTank: true,
      });
      await load();
      toast('Fuel entry added and posted to expenses', 'ok');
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
        <CardTitle>Fuel log ({logs.length})</CardTitle>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          <Badge tone={eff?.kmPerLitre ? 'ok' : 'neutral'}>
            {eff?.kmPerLitre ? `${eff.kmPerLitre} km/l` : 'Efficiency pending'}
          </Badge>
          <Badge tone="neutral">{Number(eff?.totalDistanceKm || 0).toLocaleString()} km tracked</Badge>
          <Badge tone="neutral">{Number(eff?.totalLitres || 0).toLocaleString()} litres</Badge>
        </div>
        {loading ? (
          <p className="mt-3 text-sm text-ink-mute">Loading…</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {logs.map((log) => (
              <li key={log._id} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{new Date(log.date).toLocaleDateString()}</span>
                  <span>{log.litres} L</span>
                  <span className="text-ink-mute">₹{Number(log.amount || 0).toLocaleString('en-IN')}</span>
                  <span className="ml-auto text-xs text-ink-mute">{log.odometer || 0} km</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-2 text-xs text-ink-soft">
                  {log.station && <span>{log.station}</span>}
                  {log.receiptRef && <span>Receipt {log.receiptRef}</span>}
                  <span>{log.fullTank === false ? 'Partial fill' : 'Full tank'}</span>
                </div>
                <Button size="sm" variant="secondary" className="mt-2" loading={busy} onClick={() => void remove(log._id)}>
                  Delete
                </Button>
              </li>
            ))}
            {logs.length === 0 && <li className="text-sm text-ink-mute">No fuel entries yet.</li>}
          </ul>
        )}
        {eff?.entries?.length ? (
          <p className="mt-3 text-[11px] text-ink-mute">
            Last interval: {eff.entries[eff.entries.length - 1].distanceKm} km on{' '}
            {eff.entries[eff.entries.length - 1].litres} L.
          </p>
        ) : null}
      </Card>

      <Card>
        <CardTitle>Add fuel entry</CardTitle>
        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="field-label">Date</label>
              <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div>
              <label className="field-label">Litres *</label>
              <Input type="number" value={form.litres} onChange={(e) => setForm({ ...form, litres: e.target.value })} />
            </div>
            <div>
              <label className="field-label">Amount (₹)</label>
              <Input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
            <div>
              <label className="field-label">Odometer / hours</label>
              <Input type="number" value={form.odometer} onChange={(e) => setForm({ ...form, odometer: e.target.value })} />
            </div>
          </div>
          <Input placeholder="Station / pump" value={form.station} onChange={(e) => setForm({ ...form, station: e.target.value })} />
          <Input placeholder="Receipt / invoice ref" value={form.receiptRef} onChange={(e) => setForm({ ...form, receiptRef: e.target.value })} />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.fullTank}
              onChange={(e) => setForm({ ...form, fullTank: e.target.checked })}
            />
            Full tank (used for km/l)
          </label>
          <Button size="sm" loading={busy} onClick={() => void create()}>
            Add fuel entry
          </Button>
          <p className="text-[11px] text-ink-mute">
            Fuel cost is automatically posted to the expense ledger as <code>fuel_tolls</code> for P&amp;L.
          </p>
        </div>
      </Card>
    </div>
  );
}
