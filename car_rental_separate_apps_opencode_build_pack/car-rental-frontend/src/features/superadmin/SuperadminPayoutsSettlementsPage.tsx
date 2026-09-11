import { useState, useEffect } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

export function SuperadminPayoutsSettlementsPage() {
  const toast = useToast();
  const [settlements, setSettlements] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchSettlements = async () => {
    setLoading(true);
    try {
      const res = await api<any[]>('/superadmin/payouts-settlements');
      setSettlements(res);
    } catch (err: any) {
      toast(err?.message || 'Failed to load settlements', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettlements();
  }, []);

  const handleApprovePartnerPayout = async (id: string) => {
    try {
      const res = await api<any>(`/superadmin/partner-payouts/${id}/approve`, { method: 'POST' });
      toast(res?.message || 'Payout request approved and transferred via Razorpay Route!', 'ok');
      fetchSettlements();
    } catch (err: any) {
      toast(err?.message || 'Failed to approve payout request', 'danger');
    }
  };

  const handleRejectPartnerPayout = async (id: string) => {
    try {
      const res = await api<any>(`/superadmin/partner-payouts/${id}/reject`, { method: 'POST' });
      toast(res?.message || 'Payout request rejected and hold released.', 'ok');
      fetchSettlements();
    } catch (err: any) {
      toast(err?.message || 'Failed to reject payout request', 'danger');
    }
  };

  const handleProcessSettlement = async (id: string) => {
    try {
      const res = await api<any>(`/superadmin/payouts-settlements/${id}/process`, { method: 'POST' });
      toast(res?.message || 'Vendor settlement processed via Razorpay Route!', 'ok');
      fetchSettlements();
    } catch (err: any) {
      toast(err?.message || 'Failed to process settlement', 'danger');
    }
  };

  const totalGross = settlements.reduce((acc, s) => acc + (s.grossAmount || 0), 0);
  const totalPlatformFee = settlements.reduce((acc, s) => acc + (s.platformFee || 0), 0);
  const totalNetPayout = settlements.reduce((acc, s) => acc + (s.netPayout || 0), 0);
  const pendingRequestsCount = settlements.filter((s) => s.status === 'pending').length;

  return (
    <div className="space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen p-6 text-slate-900">
      <PageHeader
        title="Razorpay Route & Partner Payout Approval Hub"
        description="Multi-stage secure workflow for SuperAdmin approval of partner withdrawal requests and automated vendor commission splits."
        actions={
          <Button variant="secondary" onClick={fetchSettlements} loading={loading}>
            🔄 Refresh Settlements
          </Button>
        }
      />

      {/* Pending Banner if requests are waiting */}
      {pendingRequestsCount > 0 && (
        <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex items-center justify-between gap-4 text-xs text-amber-900 font-medium">
          <div className="flex items-center gap-2">
            <span className="text-base">⚠️</span>
            <span>
              <strong>{pendingRequestsCount} Pending Partner Payout Request(s)</strong> awaiting SuperAdmin review before Razorpay Route release.
            </span>
          </div>
          <span className="font-bold uppercase tracking-wider text-[10px] bg-amber-200 text-amber-900 px-2.5 py-1 rounded-md">
            Approval Required
          </span>
        </div>
      )}

      {/* KPI Cards Header */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Gross Settlement Volume</span>
          <div className="text-2xl font-black text-slate-900">₹{totalGross.toLocaleString()}</div>
          <span className="text-[11px] font-bold text-teal-700">Processed Platform Volume</span>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-emerald-800 uppercase tracking-wider">Platform Commission Fee (2%)</span>
          <div className="text-2xl font-black text-emerald-950">₹{totalPlatformFee.toLocaleString()}</div>
          <span className="text-[11px] font-bold text-emerald-700">✓ Net Platform Earnings</span>
        </div>

        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-5 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-indigo-900 uppercase tracking-wider">Net Payouts & Settlements</span>
          <div className="text-2xl font-black text-indigo-950">₹{totalNetPayout.toLocaleString()}</div>
          <span className="text-[11px] font-bold text-indigo-700">Transferred via Razorpay Route</span>
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-slate-500">Loading payout settlement transfers...</div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-100 font-bold text-slate-900 text-sm flex justify-between items-center">
            <span>Real-time Settlement Queue & Approval Ledger</span>
            <span className="text-xs text-slate-500">Pending Requests First</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-800">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 border-b border-slate-200 font-bold">
                <tr>
                  <th className="py-3 px-4">Settlement ID</th>
                  <th className="py-3 px-4">Partner / Tenant</th>
                  <th className="py-3 px-4">Gross Amount (₹)</th>
                  <th className="py-3 px-4">Platform Fee (₹)</th>
                  <th className="py-3 px-4">Net Payout (₹)</th>
                  <th className="py-3 px-4">Razorpay Transfer ID</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">SuperAdmin Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {settlements.map((s) => {
                  const isPending = s.status === 'pending';
                  const isRejected = s.status === 'rejected';

                  return (
                    <tr key={s._id} className={`transition ${isPending ? 'bg-amber-50/60 hover:bg-amber-50' : 'hover:bg-slate-50/80'}`}>
                      <td className="py-3.5 px-4 font-mono font-bold text-indigo-700">{s.settlementId}</td>
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900">{s.tenantName}</div>
                        <div className="text-[10px] text-slate-500 font-mono">{s.companyId}</div>
                      </td>
                      <td className="py-3.5 px-4 font-bold font-mono text-slate-900">₹{(s.grossAmount ?? 0).toLocaleString()}</td>
                      <td className="py-3.5 px-4 font-bold font-mono text-emerald-700">₹{(s.platformFee ?? 0).toLocaleString()}</td>
                      <td className="py-3.5 px-4 font-extrabold font-mono text-indigo-900">₹{(s.netPayout ?? 0).toLocaleString()}</td>
                      <td className="py-3.5 px-4 font-mono text-slate-600">{s.razorpayRouteTransferId || '—'}</td>
                      <td className="py-3.5 px-4">
                        {isPending ? (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold border uppercase bg-amber-100 text-amber-900 border-amber-300">
                            ⏳ PENDING APPROVAL
                          </span>
                        ) : isRejected ? (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold border uppercase bg-rose-100 text-rose-800 border-rose-300">
                            ❌ REJECTED
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold border uppercase bg-emerald-50 text-emerald-800 border-emerald-200">
                            ✓ PROCESSED
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {isPending ? (
                          <div className="flex justify-end gap-2">
                            <button
                              onClick={() => handleApprovePartnerPayout(s._id || s.settlementId)}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-lg text-[10px] shadow transition"
                            >
                              ⚡ Accept & Transfer
                            </button>
                            <button
                              onClick={() => handleRejectPartnerPayout(s._id || s.settlementId)}
                              className="bg-rose-600 hover:bg-rose-700 text-white font-bold px-2.5 py-1.5 rounded-lg text-[10px] shadow transition"
                            >
                              ❌ Reject
                            </button>
                          </div>
                        ) : s.status !== 'processed' && !isRejected ? (
                          <button
                            onClick={() => handleProcessSettlement(s._id)}
                            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-3 py-1.5 rounded-lg text-[10px] shadow transition"
                          >
                            ⚡ Trigger Razorpay Route
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400 font-mono">Record Finalized</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
