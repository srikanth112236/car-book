import React from 'react';

export const SupportAnalyticsPage: React.FC = () => {
  const slaMetrics = [
    { label: '6h First Response Compliance', value: '98.4%', target: '95.0%', status: 'PASSED' },
    { label: '72h Resolution Compliance', value: '96.2%', target: '90.0%', status: 'PASSED' },
    { label: 'Average First Response Time', value: '42 mins', target: '< 360 mins', status: 'OPTIMAL' },
    { label: 'Customer Satisfaction (CSAT)', value: '4.85 / 5.0', target: '> 4.5', status: 'EXCELLENT' },
  ];

  const engineerRoster = [
    { name: 'Rahul Sharma', role: 'Support Engineer', resolvedMonth: 42, avgResponse: '28 mins', csat: '4.9/5' },
    { name: 'Priya Verma', role: 'Billing Support Specialist', resolvedMonth: 38, avgResponse: '34 mins', csat: '4.8/5' },
  ];

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <span>📊</span> Support SLA Performance & CSAT Analytics
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Guaranteed 6h first response & 72h ticket resolution SLA tracking, mean time to resolve (MTTR), and customer satisfaction ratings.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {slaMetrics.map((m, idx) => (
          <div key={idx} className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm space-y-2">
            <span className="text-xs font-semibold text-slate-500">{m.label}</span>
            <div className="text-2xl font-bold text-slate-900">{m.value}</div>
            <div className="flex justify-between items-center text-[11px]">
              <span className="text-slate-400">Target: {m.target}</span>
              <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 font-bold rounded">
                {m.status}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 font-semibold text-slate-900 text-sm">
          Support Engineer Productivity & CSAT Roster
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3.5">Engineer Name</th>
                <th className="p-3.5">Role</th>
                <th className="p-3.5">Tickets Resolved (This Month)</th>
                <th className="p-3.5">Avg 1st Response Time</th>
                <th className="p-3.5 text-right">CSAT Rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {engineerRoster.map((eng, idx) => (
                <tr key={idx} className="hover:bg-slate-50 transition-colors">
                  <td className="p-3.5 font-bold text-slate-900">{eng.name}</td>
                  <td className="p-3.5 text-slate-600">{eng.role}</td>
                  <td className="p-3.5 font-semibold text-slate-900">{eng.resolvedMonth} tickets</td>
                  <td className="p-3.5 text-emerald-700 font-medium">{eng.avgResponse}</td>
                  <td className="p-3.5 text-right font-bold text-blue-700">{eng.csat}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
