import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { useToast } from '@/shared/components/feedback/Toast';
import { fmtDateTime } from '@/lib/format';

export function PortalSupportPage() {
  const toast = useToast();
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<any>(null);
  const [reply, setReply] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [category, setCategory] = useState('General');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setTickets(await portalApi.supportTickets());
    } catch (err: any) {
      toast(err?.message || 'Could not load support tickets', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const openTicket = async (ticket: any) => {
    try {
      setSelected(await portalApi.supportTicket(ticket._id));
      setReply('');
    } catch (err: any) {
      toast(err?.message || 'Could not load ticket', 'danger');
    }
  };

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !description.trim()) return;
    setSaving(true);
    try {
      await portalApi.createSupportTicket({ subject: subject.trim(), description: description.trim(), priority, category });
      toast('Support ticket created', 'ok');
      setSubject('');
      setDescription('');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not create ticket', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !reply.trim()) return;
    setSaving(true);
    try {
      const updated = await portalApi.addSupportMessage(selected._id, reply.trim());
      setSelected(updated.ticket || updated);
      setReply('');
      toast('Reply sent to support', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not send reply', 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-extrabold text-ink tracking-tight sm:text-2xl">Support & Help</h1>
        <p className="text-xs text-ink-soft">Raise a ticket, track SLA status and reply without leaving your portal.</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <Card className="p-5 space-y-3">
          <CardTitle>Raise a support ticket</CardTitle>
          <form onSubmit={createTicket} className="space-y-3">
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" required />
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe the issue" rows={4} required />
            <div className="grid grid-cols-2 gap-2">
              <select value={priority} onChange={(e) => setPriority(e.target.value)} className="rounded-lg border border-line p-2 text-xs">
                {['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="rounded-lg border border-line p-2 text-xs">
                {['General', 'Booking', 'Payment', 'Contract', 'Vehicle', 'Other'].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
            <Button type="submit" loading={saving} className="w-full font-bold">Create ticket</Button>
          </form>
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <CardTitle>My tickets</CardTitle>
            <span className="text-xs text-ink-mute">{tickets.length} total</span>
          </div>
          {loading ? (
            <div className="p-6 text-center text-xs text-ink-mute">Loading tickets...</div>
          ) : tickets.length === 0 ? (
            <EmptyState title="No support tickets" description="Create a ticket and our support team will respond." />
          ) : (
            <div className="space-y-2">
              {tickets.map((ticket) => (
                <button
                  key={ticket._id}
                  type="button"
                  onClick={() => void openTicket(ticket)}
                  className={`w-full rounded-xl border p-3 text-left transition ${selected?._id === ticket._id ? 'border-brand-500 bg-brand-50/50' : 'border-line bg-surface hover:border-brand-300'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-ink">{ticket.ticketId}</span>
                    <StatusBadge status={ticket.status} />
                  </div>
                  <div className="mt-1 text-sm font-semibold text-ink">{ticket.subject}</div>
                  <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-ink-mute">
                    <span>{ticket.category}</span>
                    <span>· {ticket.priority}</span>
                    <span>· {ticket.comments?.length || 0} messages</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>

      {selected && (
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-3">
            <div>
              <div className="font-mono text-sm font-bold">{selected.ticketId}</div>
              <h2 className="text-base font-bold">{selected.subject}</h2>
              <p className="text-xs text-ink-mute">{selected.category} · {selected.priority} · {selected.tenantName}</p>
            </div>
            <Badge tone={selected.status === 'resolved' ? 'ok' : 'warn'}>{selected.status}</Badge>
          </div>
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {(selected.comments || []).map((comment: any, index: number) => (
              <div key={index} className="rounded-lg border border-line bg-surface p-2 text-xs">
                <div className="flex justify-between gap-2 text-[11px] text-ink-mute">
                  <span className="font-semibold text-ink-soft">{comment.senderName} · {comment.senderRole}</span>
                  <span>{fmtDateTime(comment.createdAt)}</span>
                </div>
                <div className="mt-1 whitespace-pre-wrap text-ink">{comment.text}</div>
              </div>
            ))}
          </div>
          <form onSubmit={sendReply} className="space-y-2">
            <Textarea value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to support..." rows={3} />
            <div className="flex justify-end">
              <Button type="submit" loading={saving} disabled={!reply.trim()} className="font-bold">Send reply</Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}

export function PortalPrivacyPage() {
  const toast = useToast();
  const [requests, setRequests] = useState<any[]>([]);
  const [notes, setNotes] = useState('');
  const [type, setType] = useState<'erasure' | 'rectification'>('erasure');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = async () => {
    try {
      setRequests(await portalApi.privacyRequests());
    } catch (err: any) {
      toast(err?.message || 'Could not load privacy requests', 'danger');
    }
  };

  useEffect(() => { void load(); }, []);

  const exportData = async () => {
    setExporting(true);
    try {
      const data = await portalApi.privacyExport();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `customer-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast('Data export downloaded', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not export data', 'danger');
    } finally {
      setExporting(false);
    }
  };

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await portalApi.privacyRequest(type, notes.trim() || undefined);
      toast('Privacy request submitted', 'ok');
      setNotes('');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not submit privacy request', 'danger');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-extrabold text-ink tracking-tight sm:text-2xl">Privacy & My Data</h1>
        <p className="text-xs text-ink-soft">Export your data, request correction or request erasure under DPDP.</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5 space-y-3">
          <CardTitle>Data export</CardTitle>
          <p className="text-xs text-ink-soft">Download a JSON copy of your profile, bookings, invoices and rewards.</p>
          <Button onClick={() => void exportData()} loading={exporting} className="font-bold">Download my data</Button>
        </Card>

        <Card className="p-5 space-y-3">
          <CardTitle>Correction or erasure request</CardTitle>
          <form onSubmit={submitRequest} className="space-y-3">
            <select value={type} onChange={(e) => setType(e.target.value as 'erasure' | 'rectification')} className="w-full rounded-lg border border-line p-2 text-xs">
              <option value="erasure">Erasure request</option>
              <option value="rectification">Correction request</option>
            </select>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Tell us what should be corrected or erased" rows={4} />
            <Button type="submit" loading={loading} className="w-full font-bold">Submit privacy request</Button>
          </form>
        </Card>
      </div>

      <Card className="p-5 space-y-3">
        <CardTitle>My privacy requests</CardTitle>
        {requests.length === 0 ? (
          <div className="text-xs text-ink-mute">No privacy requests recorded.</div>
        ) : (
          <div className="space-y-2">
            {requests.map((request) => (
              <div key={request._id} className="rounded-lg border border-line p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold uppercase">{request.type}</span>
                  <Badge tone={request.status === 'completed' ? 'ok' : 'warn'}>{request.status}</Badge>
                </div>
                {request.notes && <p className="mt-1 text-ink-soft">{request.notes}</p>}
                <p className="mt-1 text-[11px] text-ink-mute">Submitted {fmtDateTime(request.createdAt)}</p>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="p-5 text-xs text-ink-soft">
        <CardTitle>Retention note</CardTitle>
        <p className="mt-2">Tax, invoice and legal records may be retained where required by law even after an erasure request. You will be contacted if a request cannot be fully completed.</p>
        <Link to="/customer/profile" className="mt-3 inline-block font-bold text-brand-700">Back to profile →</Link>
      </Card>
    </div>
  );
}

export function PortalPaymentMethodsPage() {
  const toast = useToast();
  const [methods, setMethods] = useState<any[]>([]);
  const [type, setType] = useState<'upi' | 'card' | 'bank'>('upi');
  const [label, setLabel] = useState('');
  const [last4, setLast4] = useState('');
  const [upiId, setUpiId] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      setMethods(await portalApi.paymentMethods());
    } catch (err: any) {
      toast(err?.message || 'Could not load payment methods', 'danger');
    }
  };

  useEffect(() => { void load(); }, []);

  const addMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await portalApi.addPaymentMethod({ type, label: label.trim(), last4: last4.trim() || undefined, upiId: upiId.trim() || undefined });
      toast('Payment method saved', 'ok');
      setLabel('');
      setLast4('');
      setUpiId('');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not save payment method', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (method: any) => {
    if (!window.confirm(`Remove ${method.label}?`)) return;
    try {
      await portalApi.removePaymentMethod(method.id);
      toast('Payment method removed', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not remove payment method', 'danger');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-extrabold text-ink tracking-tight sm:text-2xl">Saved Payment Methods</h1>
        <p className="text-xs text-ink-soft">Save labels for faster settlement. Full card numbers and CVV are never stored.</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5 space-y-3">
          <CardTitle>Add a method</CardTitle>
          <form onSubmit={addMethod} className="space-y-3">
            <select value={type} onChange={(e) => setType(e.target.value as 'upi' | 'card' | 'bank')} className="w-full rounded-lg border border-line p-2 text-xs">
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="bank">Bank</option>
            </select>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label, e.g. Personal UPI" required />
            {type === 'upi' ? (
              <Input value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="partner@upi" required />
            ) : (
              <Input value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="Last 4 digits" maxLength={4} required />
            )}
            <Button type="submit" loading={saving} className="w-full font-bold">Save method</Button>
          </form>
        </Card>

        <Card className="p-5 space-y-3">
          <CardTitle>My saved methods</CardTitle>
          {methods.length === 0 ? (
            <div className="text-xs text-ink-mute">No saved payment methods.</div>
          ) : (
            <div className="space-y-2">
              {methods.map((method) => (
                <div key={method.id} className="flex items-center justify-between gap-3 rounded-lg border border-line p-3 text-xs">
                  <div>
                    <div className="font-bold text-ink">{method.label}</div>
                    <div className="text-ink-mute">{method.type.toUpperCase()}{method.last4 ? ` · •••• ${method.last4}` : method.upiId ? ` · ${method.upiId}` : ''}</div>
                  </div>
                  <button type="button" onClick={() => void remove(method)} className="rounded border border-danger/30 px-2 py-1 font-bold text-danger">Remove</button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
