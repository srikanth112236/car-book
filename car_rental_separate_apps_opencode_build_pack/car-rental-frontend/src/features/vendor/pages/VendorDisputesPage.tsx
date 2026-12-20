import { useEffect, useState } from 'react';
import { mkMoney } from '@/lib/marketplace-money';
import { api } from '@/lib/api-client';

type Dispute = {
  _id: string;
  caseId: string;
  bookingId?: string;
  type: string;
  status: string;
  claimedAmount: number;
  deductionAmount?: number;
  refundAmount?: number;
  description?: string;
  resolution?: string;
  slaDueAt?: string;
  createdAt?: string;
  timeline?: { at: string; by: string; action: string; note?: string }[];
};

const STATUS_BADGE: Record<string, string> = {
  open: 'bg-amber-100 text-amber-800',
  evidence: 'bg-amber-100 text-amber-800',
  response: 'bg-blue-100 text-blue-800',
  resolved: 'bg-emerald-100 text-emerald-800',
  appealed: 'bg-purple-100 text-purple-800',
  closed: 'bg-slate-100 text-slate-700',
};

const inr = (n: number) => mkMoney(n);

export function VendorDisputesPage() {
  const [rows, setRows] = useState<Dispute[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [accept, setAccept] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<Dispute[]>('/marketplace/trust/disputes')
      .then((data) => {
        if (!cancelled) setRows(Array.isArray(data) ? data : []);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load cases');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const respond = async (row: Dispute) => {
    if (!reply.trim()) return;
    setError('');
    setMessage('');
    try {
      await api(`/marketplace/trust/disputes/${row._id}/respond`, {
        method: 'POST',
        body: { message: reply, accept },
      });
      setMessage(`Response sent for ${row.caseId}`);
      setReply('');
      setAccept(false);
      setExpanded(null);
      setReloadKey((k) => k + 1);
    } catch (e: any) {
      setError(e?.message || 'Could not send the response');
    }
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Disputes & Damage</h1>
        <p className="text-sm text-slate-500 mt-1">
          Cases shared with customers and support, with one timeline. Respond with evidence or accept the claim.
        </p>
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {message && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}

      <div className="space-y-3">
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading cases...</div>
        ) : rows.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="text-sm font-semibold text-slate-900">No dispute cases</div>
            <div className="mt-1 text-xs text-slate-500">Cases raised by customers or support will appear here.</div>
          </div>
        ) : (
          rows.map((row) => {
            const overdue = row.slaDueAt && new Date(row.slaDueAt).getTime() < Date.now() && !['resolved', 'closed'].includes(row.status);
            return (
              <div key={row._id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900">{row.caseId}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_BADGE[row.status] || 'bg-slate-100 text-slate-600'}`}>
                        {row.status}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs capitalize text-slate-600">{row.type.replace(/_/g, ' ')}</span>
                      {overdue && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">SLA overdue</span>}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      Claimed {inr(row.claimedAmount)}
                      {row.deductionAmount ? ` · deduction ${inr(row.deductionAmount)}` : ''}
                      {row.refundAmount ? ` · refund ${inr(row.refundAmount)}` : ''}
                      {row.slaDueAt ? ` · due ${new Date(row.slaDueAt).toLocaleDateString()}` : ''}
                    </div>
                    {row.description && <div className="mt-1 max-w-2xl text-xs text-slate-600">{row.description}</div>}
                    {row.resolution && <div className="mt-1 text-xs font-medium text-emerald-700">Resolution: {row.resolution}</div>}
                  </div>
                  {!['resolved', 'closed'].includes(row.status) && (
                    <button
                      className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700"
                      onClick={() => setExpanded(expanded === row._id ? null : row._id)}
                    >
                      {expanded === row._id ? 'Close' : 'Respond'}
                    </button>
                  )}
                </div>

                {(row.timeline?.length ?? 0) > 0 && (
                  <ul className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-500">
                    {row.timeline!.slice(-4).map((t, i) => (
                      <li key={i}>
                        <span className="font-medium text-slate-700">{t.action}</span> by {String(t.by).split(':')[0]}
                        {t.note ? ` - ${t.note}` : ''}
                        <span className="ml-1 text-slate-400">{t.at ? new Date(t.at).toLocaleString() : ''}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {expanded === row._id && (
                  <div className="mt-3 border-t border-slate-100 pt-3">
                    <textarea
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      rows={3}
                      placeholder="Your response, with what evidence you have..."
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                    />
                    <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
                      <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
                      I accept the claim (resolves the case)
                    </label>
                    <button className="mt-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white" onClick={() => respond(row)}>
                      Send response
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
