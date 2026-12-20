import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { mkMoney } from '@/lib/marketplace-money';
import { PanelListSkeleton } from '@/features/public/components/marketplace/MarketplaceSkeletons';

type Tab = 'reviews' | 'disputes' | 'risk' | 'report';

type Review = { _id: string; rating: number; comment?: string; status: string; sellerId?: string; createdAt?: string };
type Dispute = {
  _id: string;
  caseId: string;
  sellerId: string;
  type: string;
  status: string;
  claimedAmount: number;
  description?: string;
  slaDueAt?: string;
  createdAt?: string;
};
type Report = {
  gmv: number;
  commission: number;
  takeRatePct: number;
  sellerPayable: number;
  openDisputes: number;
  marketplaceBookings: number;
  sellersByType: Record<string, number>;
  sellersByStatus: Record<string, number>;
  settlements: { count: number; pendingCount: number; pendingAmount: number; netTotal: number };
};

const inr = (n: number) => mkMoney(n);
const STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800',
  published: 'bg-emerald-100 text-emerald-800',
  rejected: 'bg-red-100 text-red-700',
  open: 'bg-amber-100 text-amber-800',
  evidence: 'bg-amber-100 text-amber-800',
  response: 'bg-blue-100 text-blue-800',
  resolved: 'bg-emerald-100 text-emerald-800',
  appealed: 'bg-purple-100 text-purple-800',
  closed: 'bg-slate-100 text-slate-700',
};

export function AdminMarketplaceTrustPage() {
  const [tab, setTab] = useState<Tab>('disputes');
  const [reviews, setReviews] = useState<Review[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [risk, setRisk] = useState<any>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const load = async () => {
      if (tab === 'reviews') setReviews((await api<Review[]>('/marketplace/trust/reviews?status=pending')) ?? []);
      if (tab === 'disputes') setDisputes((await api<Dispute[]>('/marketplace/trust/disputes')) ?? []);
      if (tab === 'risk') setRisk(await api('/marketplace/trust/risk'));
      if (tab === 'report') setReport(await api<Report>('/marketplace/settlements/report'));
    };
    load()
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load the trust console');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, reloadKey]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setError('');
    setMessage('');
    try {
      await fn();
      setMessage(label);
      reload();
    } catch (e: any) {
      setError(e?.message || `${label} failed`);
    }
  };

  const moderate = (review: Review, decision: 'publish' | 'reject') => {
    const reason = decision === 'reject' ? window.prompt('Reason for rejecting this review?') : undefined;
    if (decision === 'reject' && !reason) return;
    return act(`Review ${decision}ed`, () =>
      api(`/marketplace/trust/reviews/${review._id}/moderate`, { method: 'POST', body: { decision, reason } }),
    );
  };

  const decide = (dispute: Dispute) => {
    const decision = window.prompt('Decision: deduct, refund or reject', 'deduct');
    if (!decision || !['deduct', 'refund', 'reject'].includes(decision)) return;
    const amount = decision === 'reject' ? 0 : Number(window.prompt('Amount (₹)', '0') || 0);
    const resolution = window.prompt('Resolution note (required)');
    if (!resolution) return;
    return act(`Case ${dispute.caseId} resolved`, () =>
      api(`/marketplace/trust/disputes/${dispute._id}/decide`, {
        method: 'POST',
        body: {
          decision,
          deductionAmount: decision === 'deduct' ? amount : undefined,
          refundAmount: decision === 'refund' ? amount : undefined,
          resolution,
        },
      }),
    );
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Marketplace Trust Console</h1>
        <p className="text-sm text-slate-500 mt-1">Review moderation, dispute decisions, risk signals and the marketplace report.</p>
      </div>

      <div className="mb-4 flex gap-2">
        {(
          [
            ['disputes', 'Disputes'],
            ['reviews', 'Reviews'],
            ['risk', 'Risk'],
            ['report', 'Report'],
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === key ? 'bg-teal-700 text-white' : 'bg-white text-slate-600 border border-slate-200'}`}>
            {label}
          </button>
        ))}
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {message && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white">
          <PanelListSkeleton rows={4} label="Loading marketplace trust data" />
        </div>
      ) : tab === 'reviews' ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {reviews.length === 0 ? (
            <div className="p-6 text-xs text-slate-500">No reviews awaiting moderation.</div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {reviews.map((r) => (
                <li key={r._id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <div className="text-sm font-semibold text-amber-500">
                      {'★'.repeat(r.rating)}
                      <span className="text-slate-200">{'★'.repeat(5 - r.rating)}</span>
                      <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[r.status] || 'bg-slate-100 text-slate-600'}`}>{r.status}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">{r.sellerId} · {r.comment || 'No comment'}</div>
                  </div>
                  <div className="flex gap-2">
                    <button className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => moderate(r, 'publish')}>Publish</button>
                    <button className="rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => moderate(r, 'reject')}>Reject</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : tab === 'disputes' ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {disputes.length === 0 ? (
            <div className="p-6 text-xs text-slate-500">No dispute cases.</div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Case</th>
                  <th className="px-4 py-3">Seller</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Claimed</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">SLA</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {disputes.map((d) => {
                  const overdue = d.slaDueAt && new Date(d.slaDueAt).getTime() < Date.now() && !['resolved', 'closed'].includes(d.status);
                  return (
                    <tr key={d._id}>
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">{d.caseId}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{d.sellerId}</td>
                      <td className="px-4 py-3 capitalize text-slate-600">{d.type.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-3">{inr(d.claimedAmount)}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[d.status] || 'bg-slate-100 text-slate-600'}`}>{d.status}</span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {d.slaDueAt ? (
                          <span className={overdue ? 'font-semibold text-red-600' : 'text-slate-500'}>
                            {overdue ? 'Overdue · ' : ''}
                            {new Date(d.slaDueAt).toLocaleDateString()}
                          </span>
                        ) : '-'}
                      </td>
                      <td className="px-4 py-3">
                        {!['resolved', 'closed'].includes(d.status) && (
                          <button className="rounded-md bg-teal-700 px-2 py-1 text-xs font-semibold text-white" onClick={() => decide(d)}>
                            Decide
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : tab === 'risk' ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">Duplicate registrations</h2>
            {(risk?.duplicateRegistrations ?? []).length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">None detected.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-xs text-slate-600">
                {risk.duplicateRegistrations.map((d: any) => (
                  <li key={d._id}>
                    <span className="font-mono font-semibold">{d._id}</span> · {d.count} listings · sellers {d.sellers.join(', ')}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">Sellers with open disputes</h2>
            {(risk?.sellersWithOpenDisputes ?? []).length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">None.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-xs text-slate-600">
                {risk.sellersWithOpenDisputes.map((s: any) => (
                  <li key={s._id}>
                    <span className="font-mono font-semibold">{s._id}</span> · {s.openCases} open · claimed {inr(s.claimed)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
            <h2 className="text-sm font-semibold text-slate-900">Active rules</h2>
            <ul className="mt-2 list-disc pl-5 text-xs text-slate-600">
              {(risk?.rules ?? []).map((r: string) => <li key={r}>{r}</li>)}
            </ul>
          </div>
        </div>
      ) : (
        report && (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              ['GMV', inr(report.gmv)],
              ['Commission', inr(report.commission)],
              ['Take rate', `${report.takeRatePct}%`],
              ['Seller payable', inr(report.sellerPayable)],
              ['Marketplace bookings', String(report.marketplaceBookings)],
              ['Open disputes', String(report.openDisputes)],
              ['Pending settlements', `${report.settlements.pendingCount} · ${inr(report.settlements.pendingAmount)}`],
              ['Settled net', inr(report.settlements.netTotal)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-semibold uppercase text-slate-500">{label}</div>
                <div className="mt-1 text-xl font-bold text-slate-900">{value}</div>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}
