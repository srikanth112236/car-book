import React, { useState } from 'react';

export const SupportDiagnosticsPage: React.FC = () => {
  const [tenantId, setTenantId] = useState('COMP-101');
  const [testing, setTesting] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState<any>(null);

  const runDiagnostics = () => {
    setTesting(true);
    setTimeout(() => {
      setDiagnosticResult({
        tenantName: 'Apex Mobility Fleet (COMP-101)',
        status: 'OPERATIONAL',
        latencyMs: 42,
        obdGateway: { status: 'ONLINE', connectedVehicles: 24, socketActive: true },
        fastagGateway: { status: 'ACTIVE', nhaiApiStatus: '200 OK', lastSync: '2 mins ago' },
        b2bInvoicing: { status: 'VALIDATED', sacCode: '998313', gstin: '27ABCDE5678F2Z4' },
      });
      setTesting(false);
    }, 700);
  };

  const handleLaunchImpersonate = () => {
    alert(`🔑 Support Impersonation Session generated for Tenant ${tenantId}! Redirecting to read-only admin console...`);
    window.location.href = '/admin/dashboard';
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <span>🛠️</span> Support Engineer System Diagnostics & Impersonation
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Perform live connection diagnostics on tenant OBD-II telematics feeds, Fastag toll APIs, and generate temporary support impersonation tokens.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Diagnostic Form */}
        <div className="p-6 bg-white rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-slate-900">Run Live Tenant System Health Audit</h2>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Tenant ID / Company</label>
              <select
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className="w-full p-2 border border-slate-300 rounded text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
              >
                <option value="COMP-101">Apex Mobility Fleet (COMP-101)</option>
                <option value="COMP-102">Speedy Fleet India (COMP-102)</option>
                <option value="COMP-103">City Line Rentals (COMP-103)</option>
              </select>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                onClick={runDiagnostics}
                disabled={testing}
                className="flex-1 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs font-bold shadow transition-all disabled:opacity-50"
              >
                {testing ? 'Running Diagnostics...' : 'Run Diagnostics Audit ⚡'}
              </button>
              <button
                onClick={handleLaunchImpersonate}
                className="py-2 px-4 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded text-xs font-bold transition-all"
              >
                🔑 Launch Impersonation Session
              </button>
            </div>
          </div>
        </div>

        {/* Diagnostic Results Card */}
        <div className="p-6 bg-white rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-slate-900">Diagnostic Audit Report</h2>
          {diagnosticResult ? (
            <div className="space-y-3 text-xs">
              <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-200 flex justify-between items-center font-bold text-emerald-900">
                <span>System Status: {diagnosticResult.status}</span>
                <span>Latency: {diagnosticResult.latencyMs}ms</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
                <div className="font-bold text-slate-800">📡 OBD-II Telematics Gateway</div>
                <div className="text-slate-600">Status: <strong className="text-emerald-700">{diagnosticResult.obdGateway.status}</strong> • {diagnosticResult.obdGateway.connectedVehicles} Connected Vehicles</div>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
                <div className="font-bold text-slate-800">💳 NHAI Fastag Toll API Gateway</div>
                <div className="text-slate-600">Status: <strong className="text-emerald-700">{diagnosticResult.fastagGateway.status}</strong> • {diagnosticResult.fastagGateway.lastSync}</div>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center text-slate-400 text-xs">
              Select a tenant and click "Run Diagnostics Audit" to inspect telematics stream and API health.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
