import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

interface Block {
  _id: string;
  startAt: string;
  endAt: string;
  type: string;
  reason?: string;
}

export function VehicleBlocksPanel({ vehicleId }: { vehicleId: string }) {
  const toast = useToast();
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ startAt: '', endAt: '', type: 'manual', reason: '' });

  const load = async () => {
    try {
      const rows = await api<Block[]>(`/vehicles/${vehicleId}/blocks`);
      setBlocks(rows ?? []);
    } catch {
      setBlocks([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [vehicleId]);

  const create = async () => {
    if (!form.startAt || !form.endAt) {
      toast('Start and end time are required', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/vehicles/${vehicleId}/blocks`, {
        method: 'POST',
        body: {
          startAt: new Date(form.startAt).toISOString(),
          endAt: new Date(form.endAt).toISOString(),
          type: form.type,
          reason: form.reason || undefined,
        },
      });
      setForm({ startAt: '', endAt: '', type: 'manual', reason: '' });
      await load();
      toast('Availability blocked', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not block availability', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    try {
      await api(`/blocks/${id}`, { method: 'DELETE' });
      await load();
      toast('Block removed', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not remove block', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const now = Date.now();
  const upcoming = blocks.filter((b) => new Date(b.endAt).getTime() >= now);
  const past = blocks.filter((b) => new Date(b.endAt).getTime() < now);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Upcoming blocks ({upcoming.length})</CardTitle>
        <ul className="mt-3 space-y-2">
          {upcoming.map((b) => (
            <li key={b._id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={b.type === 'maintenance' ? 'warn' : b.type === 'breakdown' ? 'danger' : 'neutral'}>
                  {b.type}
                </Badge>
                <span className="font-semibold text-slate-700">
                  {new Date(b.startAt).toLocaleString()} → {new Date(b.endAt).toLocaleString()}
                </span>
              </div>
              {b.reason && <p className="mt-1 text-xs text-ink-soft">{b.reason}</p>}
              <Button size="sm" variant="secondary" className="mt-2" loading={busy} onClick={() => void remove(b._id)}>
                Remove block
              </Button>
            </li>
          ))}
          {upcoming.length === 0 && !loading && <li className="text-sm text-ink-mute">No upcoming blocks.</li>}
        </ul>
        {past.length > 0 && (
          <p className="mt-3 text-xs text-ink-mute">{past.length} past block(s) retained for audit.</p>
        )}
      </Card>

      <Card>
        <CardTitle>Block availability</CardTitle>
        <div className="mt-3 space-y-2">
          <div>
            <label className="field-label">Start</label>
            <Input type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} />
          </div>
          <div>
            <label className="field-label">End</label>
            <Input type="datetime-local" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} />
          </div>
          <Select
            value={form.type}
            onChange={(v) => setForm({ ...form, type: v })}
            options={[
              { value: 'manual', label: 'Manual hold' },
              { value: 'maintenance', label: 'Maintenance' },
              { value: 'hold', label: 'Reserved / hold' },
              { value: 'breakdown', label: 'Breakdown' },
            ]}
          />
          <Input placeholder="Reason (optional)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          <Button size="sm" loading={busy} onClick={() => void create()}>
            Block availability
          </Button>
          <p className="text-[11px] text-slate-400">
            Blocked windows are excluded from availability and booking checks; a forced assignment cannot bypass them.
          </p>
        </div>
      </Card>
    </div>
  );
}
