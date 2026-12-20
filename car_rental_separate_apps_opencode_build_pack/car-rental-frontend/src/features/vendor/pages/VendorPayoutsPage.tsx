import { useEffect, useState } from 'react';
import { mkMoney } from '@/lib/marketplace-money';
import { api } from '@/lib/api-client';

type LedgerEntry = {
  _id: string;
  entryId: string;
  bookingNumber?: string;
  type: string;
  direction: string;
  amount: number;
  settlementId?: string;
  createdAt?: string;
};

type Settlement = {
  _id: string;
  settlementId: string;
  grossAmount: number;
  platformFee: number;
  netPayout: number;
  status: string;
  razorpayRouteTransferId?: string;
  periodFrom?: string;
  periodTo?: string;
  createdAt?: string;
};

type Earnings = {
  seller: { sellerId: string; displayName: string; status: string; payoutMethod: string };
  openBalance: number;
  settledNet: number;
  entries: LedgerEntry[];
  settlements: Settlement[];
  monthTotals: Record<string, number>;
};

const inr = (n: number) => mkMoney(n);

const STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800',
  approved: 'bg-blue-100 text-blue-800',
  processed: 'bg-emerald-100 text-emerald-800',
  failed: 'bg-red-100 text-red-700',
  rejected: 'bg-red-100 text-red-700',
};

export function VendorPayoutsPage() {
  const [data, setData] = useState<Earnings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api<Earnings>('/marketplace/sellers/me/earnings')
      .then((row) => {
        if (!cancelled) setData(row);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load your earnings');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) return <div className="p-6 text-sm text-slate-500">Loading earnings...</div>;

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Payouts & Statement</h1>
        <p className="text-sm text-slate-500 mt-1">
          Commission basis, settlement batches and your monthly statement. Settlements are paid out only after platform approval.
        </p>
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}

      {!data ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">No earnings data yet.</div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Open balance</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{inr(data.openBalance)}</div>
              <div className="text-xs text-slate-400 mt-1">Not yet included in a settlement</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Settled net</div>
              <div className="mt-1 text-2xl font-bold text-emerald-600">{inr(data.settledNet)}</div>
              <div className="text-xs text-slate-400 mt-1">Already batched into settlements</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Payout method</div>
              <div className="mt-1 text-sm font-bold text-slate-900">{data.seller.payoutMethod.toUpperCase()}</div>
              <div className="text-xs text-slate-400 mt-1">Changes need platform approval</div>
            </div>
          </div>

          <div className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 p-4 text-sm font-semibold text-slate-900">Settlement batches</div>
            {data.settlements.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">No settlement batches yet.</div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Settlement</th>
                    <th className="px-4 py-2">Gross</th>
                    <th className="px-4 py-2">Fee</th>
                    <th className="px-4 py-2">Net payout</th>
                    <th className="px-4 py-2">Status</th>
                    <th className="px-4 py-2">Transfer ref</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.settlements.map((s) => (
                    <tr key={s._id}>
                      <td className="px-4 py-2 font-mono text-xs font-semibold text-slate-900">{s.settlementId}</td>
                      <td className="px-4 py-2">{inr(s.grossAmount)}</td>
                      <td className="px-4 py-2 text-amber-700">{inr(s.platformFee)}</td>
                      <td className="px-4 py-2 font-semibold text-emerald-700">{inr(s.netPayout)}</td>
                      <td className="px-4 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[s.status] || 'bg-slate-100 text-slate-600'}`}>{s.status}</span>
                      </td>
                      <td className="px-4 py-2 font-mono text-xs text-slate-500">{s.razorpayRouteTransferId || 'Pending provider transfer'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 p-4 text-sm font-semibold text-slate-900">Ledger entries</div>
            {data.entries.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">
                No ledger entries yet. Entries are posted when marketplace bookings complete or are refunded.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.entries.map((entry) => (
                  <li key={entry._id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                    <div>
                      <span className="font-medium capitalize text-slate-800">{entry.type}</span>
                      <span className="ml-2 text-xs text-slate-400">{entry.bookingNumber || '-'}</span>
                      {entry.settlementId && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">settled</span>}
                    </div>
                    <div className="text-right">
                      <div className={entry.direction === 'credit' ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>
                        {entry.direction === 'credit' ? '+' : '-'}
                        {inr(entry.amount)}
                      </div>
                      <div className="text-[10px] text-slate-400">{entry.createdAt ? new Date(entry.createdAt).toLocaleDateString() : ''}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
