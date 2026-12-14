import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

interface SupportAnalytics {
  generatedAt: string;
  totals: {
    total: number;
    open: number;
    resolved: number;
    firstResponseBreaches: number;
    resolutionBreaches: number;
    avgFirstResponseMins: number;
    firstResponseCompliance: number;
    resolutionCompliance: number;
  };
  byEngineer: Array<{ name: string; assigned: number; resolved: number; breached: number }>;
  queue: Array<{ ticketId: string; tenantName: string; subject: string; status: string; priority: string; assignedTo: string; createdAt: string }>;
}

export const SupportAnalyticsPage: React.FC = () => {
  const [data, setData] = useState<SupportAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<SupportAnalytics>('/superadmin/support-analytics')
      .then((res) => setData(res.data))
      .catch(() => setError('Unable to load live support analytics for your assigned tenants.'))
      .finally(() => setLoading(false));
  }, []);

  const metrics = data ? [
    { label: 'First Response Compliance', value: `${data.totals.firstResponseCompliance}%`, target: '95.0%' },
    { label: 'Resolution Compliance', value: `${data.totals.resolutionCompliance}%`, target: '90.0%' },
    { label: 'Average First Response', value: `${data.totals.avgFirstResponseMins} mins`, target: '< 360 mins' },
    { label: 'Open Assigned Tickets', value: String(data.totals.open), target: 'Live queue' },
  ] : [];

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Support SLA Performance Analytics</h1>
        <p className="text-sm text-slate-500 mt-1">
          Live SLA metrics calculated only from tenants assigned to your support account. No synthetic CSAT or productivity figures.
        </p>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">{error}</div>}
      {loading && <div className="text-xs text-slate-400">Loading live support analytics...</div>}

      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {metrics.map((m) => (
              <div key={m.label} className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm space-y-2">
                <span className="text-xs font-semibold text-slate-500">{m.label}</span>
                <div className="text-2xl font-bold text-slate-900">{m.value}</div>
                <div className="flex justify-between items-center text-[11px]">
                  <span className="text-slate-400">Target: {m.target}</span>
                  <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 font-bold rounded">LIVE</span>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-100 font-semibold text-slate-900 text-sm">Engineer Workload</div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-slate-600">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
                    <tr><th className="p-3.5">Engineer</th><th className="p-3.5">Assigned</th><th className="p-3.5">Resolved</th><th className="p-3.5 text-right">Breached</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.byEngineer.length === 0 ? (
                      <tr><td colSpan={4} className="p-6 text-center text-slate-400">No assigned tickets.</td></tr>
                    ) : data.byEngineer.map((row) => (
                      <tr key={row.name}>
                        <td className="p-3.5 font-bold text-slate-900">{row.name}</td>
                        <td className="p-3.5">{row.assigned}</td>
                        <td className="p-3.5">{row.resolved}</td>
                        <td className="p-3.5 text-right">{row.breached}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-100 font-semibold text-slate-900 text-sm">Assigned Queue Snapshot</div>
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {data.queue.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">No tickets in your assigned queue.</div>
                ) : data.queue.map((t) => (
                  <div key={t.ticketId} className="p-3.5 text-xs">
                    <div className="font-bold text-slate-900">{t.ticketId} - {t.subject}</div>
                    <div className="mt-1 text-slate-500">{t.tenantName} | {t.priority} | {t.status} | {t.assignedTo}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-400">Generated {new Date(data.generatedAt).toLocaleString()}.</p>
        </>
      )}
    </div>
  );
};
