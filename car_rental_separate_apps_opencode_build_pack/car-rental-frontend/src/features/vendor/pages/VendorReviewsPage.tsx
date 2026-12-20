import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

type Review = {
  _id: string;
  rating: number;
  comment?: string;
  status: string;
  sellerReply?: string;
  bookingId?: string;
  createdAt?: string;
};

const STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800',
  published: 'bg-emerald-100 text-emerald-800',
  rejected: 'bg-red-100 text-red-700',
};

export function VendorReviewsPage() {
  const [rows, setRows] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [replyFor, setReplyFor] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<Review[]>('/marketplace/trust/reviews')
      .then((data) => {
        if (!cancelled) setRows(Array.isArray(data) ? data : []);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load reviews');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const sendReply = async (row: Review) => {
    if (!reply.trim()) return;
    setError('');
    setMessage('');
    try {
      await api(`/marketplace/trust/reviews/${row._id}/reply`, { method: 'POST', body: { reply } });
      setMessage('Reply saved');
      setReply('');
      setReplyFor(null);
      setReloadKey((k) => k + 1);
    } catch (e: any) {
      setError(e?.message || 'Could not save the reply');
    }
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Customer Reviews</h1>
        <p className="text-sm text-slate-500 mt-1">
          Only verified bookings can review. Published reviews update your seller rating.
        </p>
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {message && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}

      <div className="space-y-3">
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading reviews...</div>
        ) : rows.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="text-sm font-semibold text-slate-900">No reviews yet</div>
            <div className="mt-1 text-xs text-slate-500">Reviews appear after customers complete marketplace bookings.</div>
          </div>
        ) : (
          rows.map((row) => (
            <div key={row._id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-amber-500">{'★'.repeat(row.rating)}<span className="text-slate-200">{'★'.repeat(5 - row.rating)}</span></span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[row.status] || 'bg-slate-100 text-slate-600'}`}>{row.status}</span>
                  <span className="text-xs text-slate-400">{row.createdAt ? new Date(row.createdAt).toLocaleDateString() : ''}</span>
                </div>
                {row.status === 'published' && !row.sellerReply && (
                  <button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700" onClick={() => setReplyFor(replyFor === row._id ? null : row._id)}>
                    Reply
                  </button>
                )}
              </div>
              {row.comment && <p className="mt-2 text-sm text-slate-600">{row.comment}</p>}
              {row.sellerReply && (
                <div className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
                  <span className="font-semibold">Your reply:</span> {row.sellerReply}
                </div>
              )}
              {replyFor === row._id && (
                <div className="mt-2">
                  <textarea className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Thank the customer or explain what happened..." />
                  <button className="mt-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white" onClick={() => sendReply(row)}>
                    Send reply
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
