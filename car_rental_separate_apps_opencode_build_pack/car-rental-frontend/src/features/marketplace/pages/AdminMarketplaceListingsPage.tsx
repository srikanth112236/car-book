import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PanelListSkeleton } from '@/features/public/components/marketplace/MarketplaceSkeletons';

type Listing = {
  _id: string;
  listingId: string;
  sellerId: string;
  title: string;
  assetClass: string;
  status: string;
  moderationReason?: string;
  documents?: { type: string; expiry?: string }[];
  ratePlan?: Record<string, any>;
  trustFlags?: string[];
  instantBook?: boolean;
  oneWay?: { enabled?: boolean; flatFee?: number };
  createdAt?: string;
};

const STATUS_BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  pending_review: 'bg-amber-100 text-amber-800',
  live: 'bg-emerald-100 text-emerald-800',
  paused: 'bg-blue-100 text-blue-800',
  rejected: 'bg-red-100 text-red-700',
  suspended: 'bg-red-100 text-red-700',
};

type Tab = 'all' | 'queue';

export function AdminMarketplaceListingsPage() {
  const [tab, setTab] = useState<Tab>('queue');
  const [rows, setRows] = useState<Listing[]>([]);
  const [assetClass, setAssetClass] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const path =
      tab === 'queue'
        ? '/marketplace/listings/review-queue'
        : `/marketplace/listings${assetClass ? `?assetClass=${encodeURIComponent(assetClass)}` : ''}`;
    api<Listing[]>(path)
      .then((data) => {
        if (!cancelled) setRows(Array.isArray(data) ? data : []);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load marketplace listings');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, assetClass, reloadKey]);

  const moderate = async (listing: Listing, decision: 'approve' | 'reject' | 'suspend' | 'reinstate') => {
    let reason: string | undefined;
    if (decision === 'reject' || decision === 'suspend') {
      reason = window.prompt(`Reason for ${decision === 'reject' ? 'rejecting' : 'suspending'} "${listing.title}"?`) || undefined;
      if (decision === 'reject' && !reason) return;
    }
    setError('');
    setMessage('');
    try {
      await api(`/marketplace/listings/${listing._id}/moderate`, { method: 'POST', body: { decision, reason } });
      setMessage(`Listing ${decision}d: ${listing.title}`);
      reload();
    } catch (e: any) {
      setError(e?.message || `Could not ${decision} the listing`);
    }
  };

  const Actions = ({ row }: { row: Listing }) => (
    <div className="flex flex-wrap gap-2">
      {row.status === 'pending_review' && (
        <>
          <button className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => moderate(row, 'approve')}>
            Approve
          </button>
          <button className="rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => moderate(row, 'reject')}>
            Reject
          </button>
        </>
      )}
      {row.status === 'live' && (
        <button className="rounded-md border border-red-300 px-2 py-1 text-xs font-semibold text-red-700" onClick={() => moderate(row, 'suspend')}>
          Suspend
        </button>
      )}
      {row.status === 'suspended' && (
        <button className="rounded-md bg-teal-700 px-2 py-1 text-xs font-semibold text-white" onClick={() => moderate(row, 'reinstate')}>
          Reinstate
        </button>
      )}
    </div>
  );

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Marketplace Listings</h1>
          <p className="text-sm text-slate-500 mt-1">Supply moderation across every asset category.</p>
        </div>
        {tab === 'all' && (
          <input
            className="w-56 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            placeholder="Filter asset class (car, bus...)"
            value={assetClass}
            onChange={(e) => setAssetClass(e.target.value)}
          />
        )}
      </div>

      <div className="mb-4 flex gap-2">
        {(
          [
            ['queue', 'Review Queue'],
            ['all', 'All Listings'],
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === key ? 'bg-teal-700 text-white' : 'bg-white text-slate-600 border border-slate-200'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {message && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}

      {!loading && rows.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-900 ring-1 ring-amber-200">
            ⚡ Instant book: {rows.filter((r) => r.instantBook).length}
          </span>
          <span className="rounded-full bg-sky-50 px-2.5 py-1 font-semibold text-sky-800 ring-1 ring-sky-200">
            ➜ One-way: {rows.filter((r) => r.oneWay?.enabled).length}
          </span>
          <span className="text-slate-400">{rows.length} listing{rows.length === 1 ? '' : 's'} shown</span>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <PanelListSkeleton rows={4} label="Loading marketplace listings" />
        ) : rows.length === 0 ? (
          <div className="p-6">
            <div className="text-sm font-semibold text-slate-900">{tab === 'queue' ? 'Review queue is empty' : 'No listings yet'}</div>
            <div className="mt-1 text-xs text-slate-500">
              {tab === 'queue' ? 'Listings appear here when sellers submit them for review.' : 'Listings appear here once sellers create them.'}
            </div>
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Listing</th>
                <th className="px-4 py-3">Seller</th>
                <th className="px-4 py-3">Asset class</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => (
                <tr key={row._id}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{row.title}</div>
                    <div className="font-mono text-xs text-slate-400">{row.listingId}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {row.instantBook && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-amber-200">
                          ⚡ Instant book
                        </span>
                      )}
                      {row.oneWay?.enabled && (
                        <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-800 ring-1 ring-sky-200">
                          One-way{row.oneWay.flatFee ? ` · ₹${Number(row.oneWay.flatFee).toLocaleString('en-IN')}` : ''}
                        </span>
                      )}
                    </div>
                    {row.moderationReason && <div className="mt-1 text-xs text-red-600">{row.moderationReason}</div>}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-500">{row.sellerId}</td>
                  <td className="px-4 py-3 capitalize text-slate-600">{row.assetClass}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[row.status] || 'bg-slate-100 text-slate-600'}`}>
                      {row.status.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <Actions row={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
