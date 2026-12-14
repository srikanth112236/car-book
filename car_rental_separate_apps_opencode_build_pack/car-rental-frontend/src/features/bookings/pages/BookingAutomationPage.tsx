import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

export function BookingAutomationPage() {
  const toast = useToast();
  const [waitlist, setWaitlist] = useState<any[]>([]);
  const [series, setSeries] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [wlForm, setWlForm] = useState({ customerName: '', phone: '', fromAt: '', toAt: '', notes: '' });
  const [seriesForm, setSeriesForm] = useState({
    name: '',
    frequency: 'weekly',
    count: '12',
    startAt: '',
    template: '{"bookingType":"self_drive","trip":{"pickup":"","drop":""},"withDriver":false}',
  });

  const load = async () => {
    const [w, r] = await Promise.all([
      api<any[]>('/waitlist').catch(() => []),
      api<any[]>('/recurring-bookings').catch(() => []),
    ]);
    setWaitlist(w ?? []);
    setSeries(r ?? []);
  };
  useEffect(() => { void load(); }, []);

  const addWaitlist = async () => {
    if (!wlForm.customerName || !wlForm.fromAt || !wlForm.toAt) {
      toast('Customer name and window are required', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/waitlist', { method: 'POST', body: wlForm });
      toast('Waitlist entry added', 'ok');
      setWlForm({ customerName: '', phone: '', fromAt: '', toAt: '', notes: '' });
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to add waitlist entry', 'danger');
    } finally { setBusy(false); }
  };

  const convert = async (entry: any) => {
    const bookingId = window.prompt('Booking ID to link this waitlist entry to', '');
    if (!bookingId) return;
    setBusy(true);
    try {
      await api(`/waitlist/${entry._id}/convert`, { method: 'POST', body: { bookingId } });
      toast('Waitlist entry converted', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to convert entry', 'danger');
    } finally { setBusy(false); }
  };

  const createSeries = async () => {
    if (!seriesForm.name || !seriesForm.startAt) {
      toast('Series name and start date are required', 'danger');
      return;
    }
    let template: any;
    try {
      template = JSON.parse(seriesForm.template);
    } catch {
      toast('Template must be valid JSON', 'danger');
      return;
    }
    setBusy(true);
    try {
      const result = await api<any>('/recurring-bookings', {
        method: 'POST',
        body: {
          name: seriesForm.name,
          frequency: seriesForm.frequency,
          count: Number(seriesForm.count) || 12,
          startAt: seriesForm.startAt,
          template,
          generateNow: true,
        },
      });
      toast(`Series created: ${result.generated?.length ?? 0} booking(s), ${result.conflicts?.length ?? 0} conflict(s)`, 'ok');
      setSeriesForm({ ...seriesForm, name: '', startAt: '' });
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to create series', 'danger');
    } finally { setBusy(false); }
  };

  const generateSeries = async (row: any) => {
    setBusy(true);
    try {
      const result = await api<any>(`/recurring-bookings/${row._id}/generate`, { method: 'POST' });
      toast(`Generated ${result.generated?.length ?? 0}, conflicts ${result.conflicts?.length ?? 0}`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to generate series', 'danger');
    } finally { setBusy(false); }
  };

  const cancelSeries = async (row: any) => {
    if (!window.confirm('Cancel this recurring series?')) return;
    setBusy(true);
    try {
      await api(`/recurring-bookings/${row._id}`, { method: 'DELETE' });
      toast('Series cancelled', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to cancel series', 'danger');
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <PageHeader title="Booking Automation" description="Waitlist conversion, overbooking policy and recurring booking series." />

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Waitlist ({waitlist.length})</CardTitle>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Input placeholder="Customer name" value={wlForm.customerName} onChange={(e) => setWlForm({ ...wlForm, customerName: e.target.value })} />
            <Input placeholder="Phone" value={wlForm.phone} onChange={(e) => setWlForm({ ...wlForm, phone: e.target.value })} />
            <Input type="datetime-local" value={wlForm.fromAt} onChange={(e) => setWlForm({ ...wlForm, fromAt: e.target.value })} />
            <Input type="datetime-local" value={wlForm.toAt} onChange={(e) => setWlForm({ ...wlForm, toAt: e.target.value })} />
          </div>
          <Textarea className="mt-2" rows={2} placeholder="Notes" value={wlForm.notes} onChange={(e) => setWlForm({ ...wlForm, notes: e.target.value })} />
          <Button className="mt-2" size="sm" loading={busy} onClick={() => void addWaitlist()}>Add to waitlist</Button>
          <ul className="mt-4 space-y-2 text-xs">
            {waitlist.map((entry) => (
              <li key={entry._id} className="rounded-lg border border-line p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{entry.customerName} {entry.phone ? `· ${entry.phone}` : ''}</span>
                  <Badge tone={entry.status === 'converted' ? 'ok' : entry.status === 'offered' ? 'warn' : 'neutral'}>{entry.status}</Badge>
                </div>
                <div className="text-ink-mute mt-1">{new Date(entry.fromAt).toLocaleString()} → {new Date(entry.toAt).toLocaleString()}</div>
                {entry.status !== 'converted' && entry.status !== 'cancelled' && (
                  <Button className="mt-2" size="sm" variant="secondary" loading={busy} onClick={() => void convert(entry)}>Convert to booking</Button>
                )}
              </li>
            ))}
            {waitlist.length === 0 && <li className="text-ink-mute">No waitlist entries.</li>}
          </ul>
        </Card>

        <Card>
          <CardTitle>Recurring series ({series.length})</CardTitle>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Input placeholder="Series name" value={seriesForm.name} onChange={(e) => setSeriesForm({ ...seriesForm, name: e.target.value })} />
            <select value={seriesForm.frequency} onChange={(e) => setSeriesForm({ ...seriesForm, frequency: e.target.value })} className="h-11 rounded-xl border border-line bg-white px-3 text-sm">
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
            <Input type="number" min={1} max={52} value={seriesForm.count} onChange={(e) => setSeriesForm({ ...seriesForm, count: e.target.value })} />
            <Input type="datetime-local" value={seriesForm.startAt} onChange={(e) => setSeriesForm({ ...seriesForm, startAt: e.target.value })} />
          </div>
          <Textarea className="mt-2" rows={5} value={seriesForm.template} onChange={(e) => setSeriesForm({ ...seriesForm, template: e.target.value })} />
          <Button className="mt-2" size="sm" loading={busy} onClick={() => void createSeries()}>Create & materialise series</Button>
          <ul className="mt-4 space-y-2 text-xs">
            {series.map((row) => (
              <li key={row._id} className="rounded-lg border border-line p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{row.name}</span>
                  <Badge tone={row.status === 'active' ? 'ok' : 'neutral'}>{row.status}</Badge>
                </div>
                <div className="text-ink-mute mt-1">{row.frequency} · {row.generatedCount}/{row.count} generated {row.lastError ? `· ${row.lastError}` : ''}</div>
                <div className="mt-2 flex gap-2">
                  {row.status === 'active' && <Button size="sm" variant="secondary" loading={busy} onClick={() => void generateSeries(row)}>Generate next</Button>}
                  {row.status !== 'cancelled' && <Button size="sm" variant="secondary" loading={busy} onClick={() => void cancelSeries(row)}>Cancel</Button>}
                </div>
              </li>
            ))}
            {series.length === 0 && <li className="text-ink-mute">No recurring series.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}
