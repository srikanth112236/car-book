import { useState, useEffect } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { api } from '@/lib/api-client';

export function SuperadminSubscriptionRosterPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeInvoice, setActiveInvoice] = useState<any>(null);
  const [invoiceLoading, setInvoiceLoading] = useState(false);

  const fetchRoster = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<any>('/superadmin/subscription-roster');
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load subscription roster');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateInvoice = async (tenantId: string) => {
    setInvoiceLoading(true);
    try {
      const res = await api<any>(`/superadmin/tenants/${tenantId}/saas-invoice`);
      setActiveInvoice(res);
    } catch (err: any) {
      alert(err?.message || 'Failed to generate B2B SaaS GST invoice');
    } finally {
      setInvoiceLoading(false);
    }
  };

  useEffect(() => {
    fetchRoster();
  }, []);

  const summary = data?.summary ?? {
    totalSubscribers: 0,
    activePaidTenants: 0,
    freeTrialTenants: 0,
    expiredTenants: 0,
    bestPerformingPlan: { name: 'Starter Plan', tenantCount: 0 },
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen p-6 text-slate-900">
      <PageHeader
        title="SaaS Subscription Roster & Plan Analytics"
        description="Monitor active paid subscribers, trial conversions, expired tenant accounts, and generate B2B GST Tax Invoices."
        actions={
          <Button variant="secondary" onClick={fetchRoster} loading={loading}>
            🔄 Refresh Roster
          </Button>
        }
      />

      {/* KPI Cards Header */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Subscribers</span>
          <div className="text-2xl font-black text-slate-900">{summary.totalSubscribers}</div>
          <span className="text-[11px] font-bold text-teal-700">Registered SaaS Tenants</span>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-emerald-800 uppercase tracking-wider">Active Paid Tenants</span>
          <div className="text-2xl font-black text-emerald-950">{summary.activePaidTenants}</div>
          <span className="text-[11px] font-bold text-emerald-700">✓ Generating Recurring Revenue</span>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-amber-900 uppercase tracking-wider">Free Trial Accounts</span>
          <div className="text-2xl font-black text-amber-950">{summary.freeTrialTenants}</div>
          <span className="text-[11px] font-bold text-amber-700">⏳ Pending Conversion</span>
        </div>

        <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-rose-800 uppercase tracking-wider">Expired / Suspended</span>
          <div className="text-2xl font-black text-rose-950">{summary.expiredTenants}</div>
          <span className="text-[11px] font-bold text-rose-700">⚠️ Account Action Required</span>
        </div>

        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-indigo-900 uppercase tracking-wider">Top Performing Plan</span>
          <div className="text-lg font-black text-indigo-950 truncate">{summary.bestPerformingPlan?.name}</div>
          <span className="text-[11px] font-bold text-indigo-700">⭐ {summary.bestPerformingPlan?.tenantCount} Active Tenants</span>
        </div>
      </div>

      {/* Roster Table */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-sm font-bold text-slate-900">Tenant Subscription Roster</h3>
          <span className="text-xs text-slate-500">Showing latest records first</span>
        </div>

        {error ? (
          <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold rounded-xl">
            {error}
          </div>
        ) : loading ? (
          <div className="py-12 text-center text-xs text-slate-500">Loading subscription roster...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                <tr>
                  <th className="py-3 px-4">Company / Tenant</th>
                  <th className="py-3 px-4">Admin Email</th>
                  <th className="py-3 px-4">Subscribed Plan</th>
                  <th className="py-3 px-4">Mode / Limits</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Created Date</th>
                  <th className="py-3 px-4 text-right">B2B GST Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {data?.roster?.map((item: any) => (
                  <tr key={item._id} className="hover:bg-slate-50/80 transition">
                    <td className="py-3.5 px-4 font-bold text-slate-900">{item.name}</td>
                    <td className="py-3.5 px-4 font-mono text-slate-600">{item.adminEmail}</td>
                    <td className="py-3.5 px-4">
                      <span className="font-bold text-teal-800 bg-teal-50 px-2.5 py-1 rounded-lg border border-teal-200">
                        {item.planName}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="capitalize">{item.locationAccessMode}</span> ({item.locationLimit} Hubs)
                    </td>
                    <td className="py-3.5 px-4">
                      {item.isPaid ? (
                        <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full font-bold text-[10px]">Active Paid</span>
                      ) : item.isTrial ? (
                        <span className="px-2.5 py-1 bg-amber-100 text-amber-900 rounded-full font-bold text-[10px]">Free Trial</span>
                      ) : (
                        <span className="px-2.5 py-1 bg-rose-100 text-rose-800 rounded-full font-bold text-[10px]">Expired</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-slate-500">{new Date(item.createdAt).toLocaleDateString()}</td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        onClick={() => handleGenerateInvoice(item._id)}
                        disabled={invoiceLoading}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-800 px-3 py-1.5 rounded-lg border border-slate-300 font-bold text-[11px] transition shadow-sm"
                      >
                        🧾 View GST Invoice
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* B2B SaaS GST Tax Invoice Modal */}
      {activeInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 text-slate-900 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-start border-b border-slate-100 pb-4">
              <div>
                <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full border border-indigo-200 uppercase">
                  B2B Tax Invoice (SAC Code 998313)
                </span>
                <h2 className="text-xl font-extrabold text-slate-900 mt-2">{activeInvoice.vendor.companyName}</h2>
                <p className="text-xs text-slate-500">{activeInvoice.vendor.address}</p>
                <div className="text-xs font-mono font-bold text-slate-700 mt-1">GSTIN: {activeInvoice.vendor.gstin}</div>
              </div>
              <div className="text-right">
                <div className="text-sm font-mono font-bold text-indigo-900">{activeInvoice.invoiceNumber}</div>
                <div className="text-xs text-slate-500">Date: {new Date(activeInvoice.issueDate).toLocaleDateString()}</div>
                <div className="mt-2">
                  <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full font-bold text-[10px]">
                    Status: {activeInvoice.paymentStatus}
                  </span>
                </div>
              </div>
            </div>

            {/* Bill To */}
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 flex justify-between text-xs">
              <div>
                <div className="font-bold text-slate-500 uppercase text-[10px]">Billed To Customer:</div>
                <div className="font-bold text-slate-900 text-sm mt-0.5">{activeInvoice.customer.companyName}</div>
                <div className="text-slate-600 font-mono">{activeInvoice.customer.adminEmail}</div>
              </div>
              <div className="text-right font-mono">
                <div className="text-slate-500">Customer GSTIN:</div>
                <div className="font-bold text-slate-800">{activeInvoice.customer.gstin}</div>
                <div className="text-slate-500 mt-1">SAC Code: {activeInvoice.sacCode}</div>
              </div>
            </div>

            {/* Itemized Table */}
            <table className="w-full text-left text-xs border-t border-b border-slate-200">
              <thead className="bg-slate-50 text-slate-600 font-bold uppercase text-[10px]">
                <tr>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">Base Fee</th>
                  <th className="py-2.5 px-3 text-right">CGST (9%)</th>
                  <th className="py-2.5 px-3 text-right">SGST (9%)</th>
                  <th className="py-2.5 px-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {activeInvoice.lineItems.map((item: any, i: number) => (
                  <tr key={i}>
                    <td className="py-3 px-3 font-semibold">{item.description}</td>
                    <td className="py-3 px-3 text-right font-mono">₹{item.baseAmount.toLocaleString()}</td>
                    <td className="py-3 px-3 text-right font-mono">₹{item.cgst.toLocaleString()}</td>
                    <td className="py-3 px-3 text-right font-mono">₹{item.sgst.toLocaleString()}</td>
                    <td className="py-3 px-3 text-right font-mono font-bold">₹{item.totalAmount.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Summary */}
            <div className="flex justify-between items-center pt-2">
              <div className="text-xs text-slate-500">
                * Dual GST calculated under GST Act 2017 for SaaS IT services (SAC 998313).
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Grand Total (Inclusive of Taxes)</div>
                <div className="text-2xl font-black text-slate-900">₹{activeInvoice.pricingSummary.grandTotal.toLocaleString()}</div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-end space-x-3">
              <button
                onClick={() => setActiveInvoice(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl"
              >
                Close
              </button>
              <button
                onClick={() => {
                  window.print();
                }}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow"
              >
                🖨️ Print / Download Invoice PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
