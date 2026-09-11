import { useState, useEffect } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { api } from '@/lib/api-client';

export function SuperadminAuditLogsPage() {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchLogs = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<any>('/superadmin/audit-logs');
      setLogs(res.data || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, []);

  return (
    <div className="space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen p-6 text-slate-900">
      <PageHeader
        title="Global Security Audit & Activity Logs"
        description="Real-time platform security audit trail displaying login attempts, IP addresses, failed password lockouts, and administrative actions across all tenants."
        actions={
          <Button variant="secondary" onClick={fetchLogs} loading={loading}>
            🔄 Refresh Audit Logs
          </Button>
        }
      />

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-sm font-bold text-slate-900">Security Event Log</h3>
          <span className="text-xs text-slate-500">Showing latest events first</span>
        </div>

        {error ? (
          <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold rounded-xl">
            {error}
          </div>
        ) : loading ? (
          <div className="py-12 text-center text-xs text-slate-500">Loading security audit trail...</div>
        ) : logs.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">No security audit logs recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                <tr>
                  <th className="py-3 px-4">Event Status</th>
                  <th className="py-3 px-4">User Email</th>
                  <th className="py-3 px-4">Company ID</th>
                  <th className="py-3 px-4">IP Address</th>
                  <th className="py-3 px-4">Reason / Outcome</th>
                  <th className="py-3 px-4">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {logs.map((item) => (
                  <tr key={item._id} className="hover:bg-slate-50/80 transition">
                    <td className="py-3.5 px-4">
                      {item.success ? (
                        <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full font-bold text-[10px]">✓ Successful Login</span>
                      ) : (
                        <span className="px-2.5 py-1 bg-rose-100 text-rose-800 rounded-full font-bold text-[10px]">✕ Failed Attempt</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-900">{item.email}</td>
                    <td className="py-3.5 px-4 font-mono text-slate-600">{item.companyId}</td>
                    <td className="py-3.5 px-4 font-mono text-slate-500">{item.ip || '127.0.0.1'}</td>
                    <td className="py-3.5 px-4 text-slate-700">{item.reason || 'Authenticated'}</td>
                    <td className="py-3.5 px-4 text-slate-500">{new Date(item.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
