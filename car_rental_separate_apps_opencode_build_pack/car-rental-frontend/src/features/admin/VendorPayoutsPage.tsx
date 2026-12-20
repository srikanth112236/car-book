import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';

export const VendorPayoutsPage: React.FC = () => {
  const [settlements, setSettlements] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const user = useAuthStore((s) => s.user);
  const companyId = user?.companyId || '';

  const fetchSettlements = async () => {
    if (!companyId) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError('');
      const res = await api.get(`/superadmin/tenant-payouts/${companyId}`);
      // Real settlement records only: an empty ledger is the truthful empty state.
      setSettlements(Array.isArray(res.data) ? res.data : []);
    } catch (e: any) {
      setSettlements([]);
      setError(e?.message || 'Could not load settlements');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettlements();
  }, []);

  const totalGross = settlements.reduce((acc, s) => acc + (s.grossAmount || 0), 0);
  const totalPlatformFees = settlements.reduce((acc, s) => acc + (s.platformFee || 0), 0);
  const totalNetPaid = settlements.reduce((acc, s) => acc + (s.netPayout || 0), 0);

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <span>💸</span> Vendor Settlement & Bank Payout Ledger
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Track automated Razorpay Route splits, platform commission fee deductions, and direct bank transfer receipts.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Gross Rental Bookings</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">₹{totalGross.toLocaleString('en-IN')}</div>
          <div className="text-xs text-slate-400 mt-1">Processed via Razorpay Route</div>
        </div>
        <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Platform Fee</div>
          <div className="text-2xl font-bold text-amber-600 mt-1">₹{totalPlatformFees.toLocaleString('en-IN')}</div>
          <div className="text-xs text-slate-400 mt-1">Commission deducted from settlements</div>
        </div>
        <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Net Transferred to Bank</div>
          <div className="text-2xl font-bold text-emerald-600 mt-1">₹{totalNetPaid.toLocaleString('en-IN')}</div>
          <div className="text-xs text-slate-400 mt-1">Per processed settlements only</div>
        </div>
        <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Payout Method</div>
          <div className="text-sm font-bold text-slate-900 mt-1">Configured per seller</div>
          <div className="text-xs text-slate-400 mt-1">Bank or UPI · platform approval required</div>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
      )}

      {/* Settlement History Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 font-semibold text-slate-900 text-sm">
          Bank Payout Settlement Records
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3.5">Settlement ID</th>
                <th className="p-3.5">Gross Revenue</th>
                <th className="p-3.5">Platform Fee</th>
                <th className="p-3.5">Net Payout</th>
                <th className="p-3.5">Razorpay Transfer ID</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5">Settled At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-400">Loading payout settlements...</td></tr>
              ) : settlements.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-400">
                  No settlement records yet. Settlements appear here once payout batches are generated.
                </td></tr>
              ) : settlements.map((item) => (
                <tr key={item._id} className="hover:bg-slate-50 transition-colors">
                  <td className="p-3.5 font-mono font-semibold text-slate-900">{item.settlementId}</td>
                  <td className="p-3.5 font-medium text-slate-900">₹{item.grossAmount?.toLocaleString('en-IN')}</td>
                  <td className="p-3.5 text-amber-700">₹{item.platformFee?.toLocaleString('en-IN')}</td>
                  <td className="p-3.5 font-bold text-emerald-700">₹{item.netPayout?.toLocaleString('en-IN')}</td>
                  <td className="p-3.5 font-mono text-xs text-blue-600">{item.razorpayRouteTransferId || '—'}</td>
                  <td className="p-3.5">
                    <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize ${item.status === 'processed' ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-amber-100 text-amber-800 border border-amber-200'}`}>
                      {item.status}
                    </span>
                  </td>
                  <td className="p-3.5 text-xs text-slate-500">
                    {item.processedAt ? new Date(item.processedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Pending Clearance'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
