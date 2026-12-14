import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

/** Plain names for the updates we forward to connected software. */
const UPDATE_WORDS: Record<string, string> = {
  'booking.created': 'New booking',
  'booking.confirmed': 'Booking confirmed',
  'booking.cancelled': 'Booking cancelled',
  'booking.status_changed': 'Booking status changed',
  'booking.handover_updated': 'Vehicle handover updated',
  'lead.created': 'New enquiry',
  'lead.assigned': 'Enquiry assigned',
  'lead.status_changed': 'Enquiry status changed',
  'lead.stage_changed': 'Enquiry moved stage',
  'ticket.created': 'Support ticket raised',
  'ticket.comment_added': 'Support reply added',
  'ticket.status_changed': 'Support ticket updated',
  'payment.received': 'Payment received',
  'invoice.created': 'Invoice issued',
  'invoice.paid': 'Invoice paid',
  'subscription.created': 'Subscription started',
  'subscription.renewed': 'Subscription renewed',
  'subscription.cancelled': 'Subscription cancelled',
};

const STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral'; help: string }> = {
  published: { label: 'Delivered', tone: 'ok', help: 'The connected app received this update.' },
  pending: { label: 'Waiting to send', tone: 'neutral', help: 'We will send this shortly.' },
  failed: { label: 'Will try again', tone: 'warn', help: 'The first attempt did not arrive. We retry automatically.' },
  dead: { label: 'Could not deliver', tone: 'danger', help: 'We stopped after several attempts. You can try again.' },
};

function describeUpdate(type?: string) {
  if (!type) return 'Update';
  const key = String(type).toLowerCase();
  if (UPDATE_WORDS[key]) return UPDATE_WORDS[key];
  const words = String(type).replace(/[._-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function statusOf(value?: string) {
  return STATUS[String(value || '').toLowerCase()] ?? STATUS.pending;
}

export function OutboxPage() {
  const toast = useToast();
  const [events, setEvents] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [rows, statsResult] = await Promise.all([
        api<any[]>(`/outbox?limit=200${statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''}`),
        api<any>('/outbox/stats').catch(() => null),
      ]);
      setEvents(rows ?? []);
      setStats(statsResult);
    } catch (err: any) {
      toast(err?.message || 'We could not load the delivery history.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendWaitingNow = async () => {
    setBusy(true);
    try {
      const result = await api<any>('/outbox/process', { method: 'POST' });
      toast(
        `Checked ${result.processed ?? 0} update(s): ${result.published ?? 0} delivered, ${result.failed ?? 0} still waiting.`,
        'ok',
      );
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not send the waiting updates. Please try again.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const retryAllFailed = async () => {
    setBusy(true);
    try {
      const result = await api<any>('/outbox/replay-dead', { method: 'POST', body: {} });
      toast(`${result.replayed ?? 0} update(s) will be sent again.`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not retry those updates. Please try again.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const retryOne = async (event: any) => {
    setBusy(true);
    try {
      await api(`/outbox/${event._id}/replay`, { method: 'POST' });
      toast('We will send this update again.', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not retry this update.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <PageHeader
        title="Connected app updates"
        description="Automatic updates we send to the software you have connected. If one does not arrive, we retry it for you."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" loading={busy} onClick={() => void retryAllFailed()}>
              Try failed updates again
            </Button>
            <Button loading={busy} onClick={() => void sendWaitingNow()}>
              Send waiting updates now
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ['Waiting to send', stats?.pending ?? 0],
          ['Will try again', stats?.failed ?? 0],
          ['Could not deliver', stats?.dead ?? 0],
          ['Delivered', stats?.published ?? 0],
          ['Oldest problem', stats?.oldestDeadAt ? new Date(stats.oldestDeadAt).toLocaleDateString() : '—'],
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
            <div className="mt-1 text-xl font-bold text-ink">{value}</div>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Updates ({events.length})</CardTitle>
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-10 rounded-lg border border-line bg-surface px-3 text-sm"
              aria-label="Filter by delivery status"
            >
              <option value="">All updates</option>
              <option value="pending">Waiting to send</option>
              <option value="failed">Will try again</option>
              <option value="dead">Could not deliver</option>
              <option value="published">Delivered</option>
            </select>
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              Apply
            </Button>
          </div>
        </div>

        {loading ? (
          <p className="mt-3 text-sm text-ink-mute">Loading updates…</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
                <tr>
                  <th className="py-2 pr-3">Update</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {events.map((event) => {
                  const status = statusOf(event.status);
                  const at = event.createdAt || event.availableAt;
                  const canRetry = ['failed', 'dead', 'pending'].includes(String(event.status));
                  return (
                    <tr key={event._id || event.eventId}>
                      <td className="py-2 pr-3 font-medium text-ink">{describeUpdate(event.type)}</td>
                      <td className="py-2 pr-3">
                        <Badge tone={status.tone}>{status.label}</Badge>
                        <div className="mt-1 max-w-56 text-[11px] text-ink-mute">{status.help}</div>
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 text-xs text-ink-soft">
                        {at ? new Date(at).toLocaleString() : '—'}
                      </td>
                      <td className="py-2">
                        {canRetry ? (
                          <Button size="sm" variant="secondary" loading={busy} onClick={() => void retryOne(event)}>
                            Try again
                          </Button>
                        ) : (
                          <span className="text-xs text-ink-mute">No action needed</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {events.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-ink-mute">
                      No updates have been sent yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="rounded-xl border border-line bg-surface p-5">
        <h2 className="text-base font-bold text-ink">What this page means</h2>
        <ul className="mt-3 space-y-2 text-sm text-ink-soft">
          <li>Every time something important happens (a booking, a payment, an enquiry), we tell the software you connected.</li>
          <li>If the other system is offline, we keep the update and try again automatically.</li>
          <li>Use <strong className="text-ink">Try again</strong> only after the other system is back online.</li>
        </ul>
      </div>
    </div>
  );
}
