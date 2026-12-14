import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';

interface Incident {
  _id: string;
  ticketNumber: string;
  reportedAt: string;
  type: string;
  severity: string;
  status: string;
  description: string;
  location?: string;
  vendorName?: string;
  downtimeStart?: string;
  downtimeEnd?: string;
  cost?: number;
  resolution?: string;
}

export function VehicleIncidents({ vehicle }: { vehicle: any }) {
  const toast = useToast();
  const [rows, setRows] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    type: 'breakdown',
    severity: 'medium',
    description: '',
    location: '',
    vendorName: '',
    cost: '',
    downtimeEnd: '',
  });

  const load = async () => {
    try {
      const data = await api<Incident[]>(`/incidents?vehicleId=${vehicle._id}`);
      setRows(data ?? []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [vehicle._id]);

  const create = async () => {
    if (!form.description.trim()) {
      toast('Incident description is required', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/incidents', {
        method: 'POST',
        body: {
          vehicleId: vehicle._id,
          type: form.type,
          severity: form.severity,
          description: form.description.trim(),
          location: form.location || undefined,
          vendorName: form.vendorName || undefined,
          cost: form.cost ? Number(form.cost) : 0,
          downtimeEnd: form.downtimeEnd ? new Date(form.downtimeEnd).toISOString() : undefined,
        },
      });
      setForm({
        type: 'breakdown',
        severity: 'medium',
        description: '',
        location: '',
        vendorName: '',
        cost: '',
        downtimeEnd: '',
      });
      await load();
      toast('Breakdown ticket created and vehicle blocked', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not create incident', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (incident: Incident) => {
    setBusy(true);
    try {
      await api(`/incidents/${incident._id}/resolve`, {
        method: 'POST',
        body: { resolution: incident.resolution || 'Resolved from fleet console' },
      });
      await load();
      toast('Incident resolved and downtime released', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not resolve incident', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Breakdown tickets ({rows.length})</CardTitle>
        {loading ? (
          <p className="mt-3 text-sm text-ink-mute">Loading…</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {rows.map((row) => (
              <li key={row._id} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{row.ticketNumber}</span>
                  <Badge tone={['Resolved', 'Closed'].includes(row.status) ? 'ok' : 'danger'}>
                    {row.status}
                  </Badge>
                  <Badge tone={row.severity === 'critical' ? 'danger' : row.severity === 'high' ? 'warn' : 'neutral'}>
                    {row.severity}
                  </Badge>
                  <span className="ml-auto text-xs text-ink-mute">
                    {new Date(row.reportedAt).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-sm text-ink-soft">{row.description}</p>
                <p className="mt-1 text-xs text-ink-mute">
                  {[row.type, row.location, row.vendorName, row.cost ? `₹${row.cost}` : ''].filter(Boolean).join(' · ')}
                </p>
                {!['Resolved', 'Closed'].includes(row.status) && (
                  <Button size="sm" variant="secondary" className="mt-2" loading={busy} onClick={() => void resolve(row)}>
                    Resolve & release downtime
                  </Button>
                )}
              </li>
            ))}
            {rows.length === 0 && <li className="text-sm text-ink-mute">No incidents recorded.</li>}
          </ul>
        )}
      </Card>

      <Card>
        <CardTitle>Report breakdown</CardTitle>
        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Select
              value={form.type}
              onChange={(v) => setForm({ ...form, type: v })}
              options={[
                { value: 'breakdown', label: 'Breakdown' },
                { value: 'accident', label: 'Accident' },
                { value: 'tyre', label: 'Tyre' },
                { value: 'electrical', label: 'Electrical' },
                { value: 'other', label: 'Other' },
              ]}
            />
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
          </div>
          <Textarea
            rows={3}
            placeholder="What happened? *"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
          <Input placeholder="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          <Input placeholder="Vendor / tow operator" value={form.vendorName} onChange={(e) => setForm({ ...form, vendorName: e.target.value })} />
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="number"
              placeholder="Estimated cost (₹)"
              value={form.cost}
              onChange={(e) => setForm({ ...form, cost: e.target.value })}
            />
            <Input
              type="datetime-local"
              value={form.downtimeEnd}
              onChange={(e) => setForm({ ...form, downtimeEnd: e.target.value })}
            />
          </div>
          <Button size="sm" loading={busy} onClick={() => void create()}>
            Create ticket
          </Button>
          <p className="text-[11px] text-ink-mute">
            Creates a vehicle availability block immediately; resolving the ticket releases the block and posts cost to P&amp;L.
          </p>
        </div>
      </Card>
    </div>
  );
}
