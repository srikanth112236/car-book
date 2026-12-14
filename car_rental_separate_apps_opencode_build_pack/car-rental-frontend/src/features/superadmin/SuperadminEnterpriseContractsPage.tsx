import { useState, useEffect } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

export function SuperadminEnterpriseContractsPage() {
  const toast = useToast();
  const [contracts, setContracts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Form State
  const [tenantName, setTenantName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [contractValueINR, setContractValueINR] = useState('143988');
  const [billingCycle, setBillingCycle] = useState('yearly');
  const [slaUptime, setSlaUptime] = useState('99.9%');
  const [accountManager, setAccountManager] = useState('Rahul Sharma');
  const [submitting, setSubmitting] = useState(false);

  const fetchContracts = async () => {
    setLoading(true);
    try {
      const res = await api<any[]>('/superadmin/enterprise-contracts');
      setContracts(res);
    } catch (err: any) {
      toast(err?.message || 'Failed to load enterprise contracts', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchContracts();
  }, []);

  const handleRenew = async (contract: any) => {
    const months = Number(window.prompt('Renew for how many months?', '12') || 0);
    if (!months || months < 1) return;
    try {
      await api(`/superadmin/enterprise-contracts/${contract._id}/renew`, {
        method: 'POST',
        body: { months },
      });
      toast(`Contract ${contract.contractNumber} renewed for ${months} months`, 'ok');
      fetchContracts();
    } catch (err: any) {
      toast(err?.message || 'Failed to renew contract', 'danger');
    }
  };

  const handleTerminate = async (contract: any) => {
    if (!window.confirm(`Terminate contract ${contract.contractNumber}?`)) return;
    const reason = window.prompt('Termination reason', 'Terminated by platform admin') || '';
    const credit = Number(window.prompt('SLA credit to record (INR)', '0') || 0);
    try {
      await api(`/superadmin/enterprise-contracts/${contract._id}/terminate`, {
        method: 'POST',
        body: { reason, slaCreditINR: credit },
      });
      toast('Contract terminated', 'ok');
      fetchContracts();
    } catch (err: any) {
      toast(err?.message || 'Failed to terminate contract', 'danger');
    }
  };

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api('/superadmin/enterprise-contracts', {
        method: 'POST',
        body: { tenantName, adminEmail, companyId, contractValueINR: parseFloat(contractValueINR) || 0, billingCycle, slaUptime, accountManager },
      });
      toast('Enterprise contract created successfully!', 'ok');
      setShowCreateModal(false);
      setTenantName('');
      setAdminEmail('');
      setCompanyId('');
      fetchContracts();
    } catch (err: any) {
      toast(err?.message || 'Failed to create contract', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen p-6 text-slate-900">
      <PageHeader
        title="Enterprise SLA & Custom Contract Manager"
        description="Manage enterprise multi-location MOUs, custom offline cheque/NEFT billing terms, 99.9% SLA uptime commitments, and dedicated account managers."
        actions={
          <Button onClick={() => setShowCreateModal(true)} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow">
            + New Enterprise Contract
          </Button>
        }
      />

      {loading ? (
        <div className="py-12 text-center text-xs text-slate-500">Loading enterprise SLA contracts...</div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-800">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 border-b border-slate-200 font-bold">
                <tr>
                  <th className="py-3 px-4">Contract #</th>
                  <th className="py-3 px-4">Enterprise Tenant</th>
                  <th className="py-3 px-4">Contract Value (₹)</th>
                  <th className="py-3 px-4">Billing Cycle</th>
                  <th className="py-3 px-4">SLA Commitment</th>
                  <th className="py-3 px-4">Account Manager</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {contracts.map((c) => (
                  <tr key={c._id} className="hover:bg-slate-50/80 transition">
                    <td className="py-3.5 px-4 font-mono font-bold text-indigo-700">{c.contractNumber}</td>
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-slate-900">{c.tenantName}</div>
                      <div className="text-[10px] text-slate-500 font-mono">{c.adminEmail}</div>
                    </td>
                    <td className="py-3.5 px-4 font-bold font-mono text-slate-900">₹{(c.contractValueINR ?? 0).toLocaleString()}</td>
                    <td className="py-3.5 px-4 capitalize font-semibold text-slate-700">{c.billingCycle}</td>
                    <td className="py-3.5 px-4 font-bold text-emerald-700">{c.slaUptime} Uptime SLA</td>
                    <td className="py-3.5 px-4 text-slate-700 font-semibold">{c.accountManager || 'Unassigned'}</td>
                    <td className="py-3.5 px-4">
                      <span className={`px-2.5 py-1 rounded-full font-bold text-[10px] uppercase border ${
                        c.status === 'terminated'
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : c.status === 'expired'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}>
                        {c.status}
                      </span>
                      {c.endDate && (
                        <div className="text-[10px] text-slate-500 mt-1">
                          Ends {new Date(c.endDate).toLocaleDateString()}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => handleRenew(c)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold"
                        >
                          Renew
                        </button>
                        {c.status !== 'terminated' && (
                          <button
                            onClick={() => handleTerminate(c)}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold"
                          >
                            Terminate
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Create Enterprise Contract */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold">Create Enterprise SLA Contract</h2>
              <button onClick={() => setShowCreateModal(false)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateContract} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Tenant Company Name *</label>
                <Input value={tenantName} onChange={(e) => setTenantName(e.target.value)} placeholder="e.g. National Mobility Logistics" required />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Admin Email *</label>
                <Input type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="enterprise@nationalmob.com" required />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Company ID *</label>
                <Input value={companyId} onChange={(e) => setCompanyId(e.target.value)} placeholder="COMP-201" required />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Contract Value (INR ₹)</label>
                  <Input type="number" value={contractValueINR} onChange={(e) => setContractValueINR(e.target.value)} placeholder="143988" required />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Billing Cycle</label>
                  <select
                    value={billingCycle}
                    onChange={(e) => setBillingCycle(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                  >
                    <option value="yearly">Yearly</option>
                    <option value="monthly">Monthly</option>
                    <option value="custom">Custom Billing</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">SLA Commitment</label>
                  <Input value={slaUptime} onChange={(e) => setSlaUptime(e.target.value)} placeholder="99.9%" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Account Manager</label>
                  <Input value={accountManager} onChange={(e) => setAccountManager(e.target.value)} placeholder="Rahul Sharma" />
                </div>
              </div>

              <div className="pt-2 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <Button type="submit" loading={submitting} disabled={submitting} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs">
                  Create Contract
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
