import { useState, useEffect } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

export function SuperadminTeamPage() {
  const toast = useToast();
  const [team, setTeam] = useState<any[]>([]);
  const [tenants, setTenants] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState<any>(null);

  // Form State
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('SALES_PARTNER');
  const [commissionType, setCommissionType] = useState<'percentage' | 'flat'>('percentage');
  const [commissionValue, setCommissionValue] = useState('10');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Assign Tenant State
  const [selectedTenantId, setSelectedTenantId] = useState('');

  const fetchData = async () => {
    setLoading(true);
    try {
      const [tRes, tenRes] = await Promise.all([
        api<any[]>('/superadmin/team'),
        api<any[]>('/superadmin/tenants'),
      ]);
      setTeam(tRes);
      setTenants(tenRes);
    } catch (err: any) {
      toast(err?.message || 'Failed to load team data', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api('/superadmin/team', {
        method: 'POST',
        body: {
          name,
          email,
          role,
          commissionType,
          commissionValue: parseFloat(commissionValue) || 0,
          phone,
        },
      });
      toast(`Team member '${name}' added successfully!`, 'ok');
      setShowAddModal(false);
      setName('');
      setEmail('');
      setPhone('');
      fetchData();
    } catch (err: any) {
      toast(err?.message || 'Failed to add team member', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showAssignModal || !selectedTenantId) return;
    setSubmitting(true);
    try {
      await api(`/superadmin/team/${showAssignModal._id}/assign-tenant`, {
        method: 'POST',
        body: { tenantId: selectedTenantId },
      });
      toast(`Referred tenant linked to ${showAssignModal.name}!`, 'ok');
      setShowAssignModal(null);
      setSelectedTenantId('');
      fetchData();
    } catch (err: any) {
      toast(err?.message || 'Failed to link tenant', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen p-6 text-slate-900">
      <PageHeader
        title="SuperAdmin Staff & Team Roster"
        description="Manage internal platform administrative staff, support engineers, billing managers, and sales referral partners. (Commission details are available under Partner Commissions Hub)."
        actions={
          <div className="flex items-center gap-2">
            <a href="/superadmin/commissions" className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-sm flex items-center gap-1.5">
              <span>💰</span> Partner Commissions Hub
            </a>
            <Button onClick={() => setShowAddModal(true)} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow">
              + Add Team Member
            </Button>
          </div>
        }
      />

      {/* Role Default Reference Card */}
      <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-sm flex items-center justify-between flex-wrap gap-4 text-xs">
        <div>
          <span className="font-bold text-slate-900">🔐 System Roles & Access Levels:</span>
          <span className="text-slate-500 ml-2">👑 SuperAdmin (Full Access) • 🛠️ Support Engineer (Ticket Desk) • 🤝 Sales Partner (Affiliate Portal) • 💳 Billing Manager</span>
        </div>
        <button onClick={fetchData} className="text-indigo-600 hover:text-indigo-800 font-bold">
          Refresh Roster 🔄
        </button>
      </div>

      {/* Compact Modern Team Roster Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 font-bold text-slate-900 text-sm flex justify-between items-center">
          <span>SuperAdmin Staff & Partner Roster ({team.length})</span>
          <span className="text-xs text-slate-500 font-mono">100% Live DB Roster</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-3 px-4">Member Name</th>
                <th className="py-3 px-4">Email Address</th>
                <th className="py-3 px-4">System Role</th>
                <th className="py-3 px-4">Phone Contact</th>
                <th className="py-3 px-4">Account Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-400">Loading team roster...</td></tr>
              ) : team.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-400">No team members registered yet.</td></tr>
              ) : (
                team.map((member) => (
                  <tr key={member._id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-4 font-bold text-slate-900">{member.name}</td>
                    <td className="py-3 px-4 font-mono text-slate-600">{member.email}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase border ${
                          member.role === 'SUPERADMIN'
                            ? 'bg-purple-100 text-purple-800 border-purple-200'
                            : member.role === 'SALES_PARTNER'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : member.role === 'SUPPORT_ENGINEER'
                            ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                            : 'bg-amber-100 text-amber-800 border-amber-200'
                        }`}
                      >
                        {member.role.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-500">{member.phone || '—'}</td>
                    <td className="py-3 px-4">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
                        {member.status || 'Active'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2">
                      {member.role === 'SALES_PARTNER' && (
                        <button
                          onClick={() => {
                            setShowAssignModal(member);
                            setSelectedTenantId('');
                          }}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold rounded-lg border border-slate-200 transition"
                        >
                          + Link Tenant 🔗
                        </button>
                      )}
                      <a
                        href="/superadmin/commissions"
                        className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold rounded-lg border border-indigo-200 transition"
                      >
                        View Profile 👤
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Add Team / Partner Member */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold">Add SuperAdmin Team or Sales Partner</h2>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            <form onSubmit={handleAddMember} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Full Name *</label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Amit Patel" required />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Email Address *</label>
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="amit@partner.com" required />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Role *</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900 font-medium"
                >
                  <option value="SALES_PARTNER">Sales Referral Partner</option>
                  <option value="SUPPORT_ENGINEER">Support Engineer</option>
                  <option value="BILLING_MANAGER">Billing Manager</option>
                  <option value="SUPERADMIN">Platform SuperAdmin</option>
                </select>
              </div>

              {role === 'SALES_PARTNER' && (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Commission Type</label>
                    <select
                      value={commissionType}
                      onChange={(e) => setCommissionType(e.target.value as 'percentage' | 'flat')}
                      className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2 text-xs text-slate-900"
                    >
                      <option value="percentage">Percentage (%)</option>
                      <option value="flat">Flat Monthly (₹)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Commission Value</label>
                    <Input
                      type="number"
                      value={commissionValue}
                      onChange={(e) => setCommissionValue(e.target.value)}
                      placeholder="10"
                      required
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number (Optional)</label>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" />
              </div>

              <div className="pt-2 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <Button type="submit" loading={submitting} disabled={submitting} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs">
                  Save Member
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Link Referred Tenant */}
      {showAssignModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4 text-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold">Link Referred Tenant to {showAssignModal.name}</h2>
              <button onClick={() => setShowAssignModal(null)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            <form onSubmit={handleAssignTenant} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Select Tenant Company</label>
                <select
                  value={selectedTenantId}
                  onChange={(e) => setSelectedTenantId(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs text-slate-900 font-medium"
                  required
                >
                  <option value="">-- Choose Tenant Company --</option>
                  {tenants.map((t) => (
                    <option key={t._id} value={t._id}>
                      {t.name} ({t.adminEmail}) — [{t.status}]
                    </option>
                  ))}
                </select>
              </div>

              <p className="text-xs text-slate-500">
                * Partner will receive recurring {showAssignModal.commissionType === 'percentage' ? `${showAssignModal.commissionValue}%` : `₹${showAssignModal.commissionValue}`} monthly commission ONLY while tenant subscription status is active.
              </p>

              <div className="pt-2 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowAssignModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <Button type="submit" loading={submitting} disabled={submitting} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs">
                  Link Tenant
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
