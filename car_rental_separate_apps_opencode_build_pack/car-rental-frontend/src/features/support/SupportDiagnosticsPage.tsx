import React, { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api-client';

interface TicketRow {
  ticketId: string;
  tenantId?: string;
  companyId?: string;
  tenantName?: string;
}

interface DiagnosticResult {
  generatedAt: string;
  tenantId: string;
  companyId: string;
  tenantName: string;
  status: string;
  latencyMs: number;
  plan: { id: string; name: string; code: string } | null;
  tenantStatus: string;
  redaction?: { piiSafe: boolean; contactsExcluded: boolean; note: string };
  database: { status: string; users: number; bookings: number; vehicles: number; customers: number };
  support: { status: string; totalTickets: number; openTickets: number };
  integrations: Record<string, string>;
  message: string;
}

export const SupportDiagnosticsPage: React.FC = () => {
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<DiagnosticResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<TicketRow[]>('/superadmin/support-workspace')
      .then((res) => {
        const rows = Array.isArray(res.data) ? res.data : [];
        setTickets(rows);
        const first = rows.find((t) => t.companyId || t.tenantId);
        if (first) setTenantId(String(first.companyId || first.tenantId));
      })
      .catch(() => setError('Could not load assigned tenants.'));
  }, []);

  const options = useMemo(() => {
    const map = new Map<string, string>();
    for (const ticket of tickets) {
      const id = String(ticket.companyId || ticket.tenantId || '');
      if (id) map.set(id, ticket.tenantName || id);
    }
    return [...map.entries()];
  }, [tickets]);

  const runDiagnostics = async () => {
    if (!tenantId) return;
    setTesting(true);
    setError('');
    setResult(null);
    try {
      const res = await api.get<DiagnosticResult>(`/superadmin/support-diagnostics/${encodeURIComponent(tenantId)}`);
      setResult(res.data);
    } catch (err: any) {
      setError(err?.message || 'Diagnostics failed for this tenant.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Support System Diagnostics</h1>
        <p className="text-sm text-slate-500 mt-1">
          Read-only diagnostics for tenants assigned to your support account. Counts are live database values; integration status reflects server configuration.
        </p>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">{error}</div>}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="p-6 bg-white rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-slate-900">Run Diagnostics</h2>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Tenant</label>
            <select
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              {options.length === 0 && <option value="">No assigned tenants</option>}
              {options.map(([id, name]) => <option key={id} value={id}>{name} ({id})</option>)}
            </select>
          </div>
          <button
            onClick={runDiagnostics}
            disabled={testing || !tenantId}
            className="w-full py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white rounded text-xs font-bold shadow transition-all"
          >
            {testing ? 'Running Diagnostics...' : 'Run Diagnostics Audit'}
          </button>
        </div>

        <div className="p-6 bg-white rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-slate-900">Diagnostic Report</h2>
          {!result ? (
            <div className="p-8 text-center text-slate-400 text-xs">
              Select an assigned tenant and run a live database/configuration audit.
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-200 flex justify-between items-center font-bold text-emerald-900">
                <span>{result.tenantName}: {result.status}</span>
                <span>{result.latencyMs}ms</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
                <div className="font-bold text-slate-800">Database Health</div>
                <div className="text-slate-600">
                  {result.database.status} | {result.database.users} users | {result.database.bookings} bookings | {result.database.vehicles} vehicles | {result.database.customers} customers
                </div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
                <div className="font-bold text-slate-800">Support Queue</div>
                <div className="text-slate-600">{result.support.status} | {result.support.openTickets} open / {result.support.totalTickets} total</div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
                <div className="font-bold text-slate-800">Integrations</div>
                <div className="text-slate-600">
                  {Object.entries(result.integrations).map(([key, value]) => `${key}: ${value}`).join(' | ')}
                </div>
              </div>
              <div className="p-3 bg-blue-50 rounded-lg border border-blue-200 space-y-1">
                <div className="font-bold text-blue-900">PII-safe diagnostics</div>
                <div className="text-blue-800">
                  {result.redaction?.piiSafe ? 'Enabled' : 'Unknown'} · contacts excluded: {result.redaction?.contactsExcluded ? 'yes' : 'no'}
                </div>
                {result.redaction?.note && <div className="text-[11px] text-blue-700">{result.redaction.note}</div>}
              </div>
              <p className="text-[11px] text-slate-400">{result.message}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
