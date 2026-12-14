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
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [tenantInvoices, setTenantInvoices] = useState<any[]>([]);
  const [linkInvoiceId, setLinkInvoiceId] = useState('');
  const [slaPreview, setSlaPreview] = useState<any>(null);
  const [slaBusy, setSlaBusy] = useState(false);
  const [slaReason, setSlaReason] = useState('SLA credit');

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

  const openDetail = async (contract: any) => {
    setDetailLoading(true);
    setSlaPreview(null);
    try {
      const [d, invoices] = await Promise.all([
        api<any>(`/superadmin/enterprise-contracts/${contract._id}`),
        api<any[]>('/superadmin/billing/invoices?limit=200').catch(() => []),
      ]);
      setDetail(d);
      const rows = (invoices ?? []).filter((row) => row.companyId === d.contract.companyId);
      setTenantInvoices(rows);
      setLinkInvoiceId(d.invoices?.[0]?._id ? String(d.invoices[0]._id) : rows[0]?._id ? String(rows[0]._id) : '');
    } catch (err: any) {
      toast(err?.message || 'Failed to load contract timeline', 'danger');
    } finally {
      setDetailLoading(false);
    }
  };

  const linkInvoice = async () => {
    if (!detail || !linkInvoiceId) return;
    try {
      const updated = await api<any>(`/superadmin/enterprise-contracts/${detail.contract._id}/link-invoice`, {
        method: 'POST',
        body: { invoiceId: linkInvoiceId },
      });
      setDetail(updated);
      setSlaPreview(null);
      toast('Invoice linked to the contract', 'ok');
    } catch (err: any) {
      toast(err?.message || 'Failed to link invoice', 'danger');
    }
  };

  const previewCredit = async () => {
    if (!detail) return;
    setSlaBusy(true);
    try {
      const invoiceId = detail.invoices?.[0]?._id || linkInvoiceId;
      const preview = await api<any>(
        `/superadmin/enterprise-contracts/${detail.contract._id}/sla-credit/preview${invoiceId ? `?invoiceId=${encodeURIComponent(String(invoiceId))}` : ''}`,
      );
      setSlaPreview(preview);
    } catch (err: any) {
      toast(err?.message || 'Failed to preview SLA credit', 'danger');
    } finally {
      setSlaBusy(false);
    }
  };

  const issueCredit = async () => {
    if (!detail) return;
    const invoiceId = detail.invoices?.[0]?._id || linkInvoiceId;
    if (!invoiceId) {
      toast('Link a SaaS invoice first', 'danger');
      return;
    }
    setSlaBusy(true);
    try {
      const result = await api<any>(`/superadmin/enterprise-contracts/${detail.contract._id}/sla-credit/issue`, {
        method: 'POST',
        body: { invoiceId: String(invoiceId), reason: slaReason },
      });
      setDetail((prev: any) => ({ ...prev, contract: result.contract, creditNotes: [result.creditNote, ...(prev.creditNotes || [])] }));
      setSlaPreview(result.preview);
      toast(`SLA credit ${result.creditNote?.creditNoteNumber || 'issued'}`, 'ok');
      fetchContracts();
    } catch (err: any) {
      toast(err?.message || 'Failed to issue SLA credit', 'danger');
    } finally {
      setSlaBusy(false);
    }
  };

  const runReminders = async () => {
    try {
      const result = await api<any>('/superadmin/enterprise-contracts/run-reminders', { method: 'POST' });
      toast(`Reminder sweep: ${result.reminders ?? 0} recorded, ${result.expired ?? 0} expired`, 'ok');
      fetchContracts();
      if (detail) void openDetail(detail.contract);
    } catch (err: any) {
      toast(err?.message || 'Failed to run reminder sweep', 'danger');
    }
  };

  const handleCreateContract = async (e: React.FormEvent) => {    e.preventDefault();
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
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => void runReminders()} className="text-xs font-bold">
              Run reminder sweep
            </Button>
            <Button onClick={() => setShowCreateModal(true)} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow">
              + New Enterprise Contract
            </Button>
          </div>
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
                          onClick={() => void openDetail(c)}
                          className="px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold"
                        >
                          Timeline
                        </button>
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

      {/* Modal: Contract timeline, invoices and SLA credit */}
      {detail && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-sm">
          <div className="my-8 w-full max-w-4xl space-y-5 rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-wider text-indigo-600">Contract timeline</p>
                <h3 className="mt-1 text-lg font-black">{detail.contract.contractNumber}</h3>
                <p className="text-xs text-slate-500">
                  {detail.contract.tenantName} · {detail.contract.companyId} · {detail.contract.adminEmail}
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => setDetail(null)}>Close</Button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-bold uppercase text-slate-500">Value</p>
                <p className="mt-1 text-lg font-black">₹{Number(detail.contract.contractValueINR || 0).toLocaleString()}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-bold uppercase text-slate-500">Ends</p>
                <p className="mt-1 font-bold">{new Date(detail.contract.endDate).toLocaleDateString()}</p>
                <p className="text-[10px] text-slate-500">{detail.daysToRenewal} days</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-bold uppercase text-slate-500">SLA</p>
                <p className="mt-1 font-bold">{detail.contract.slaUptime}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-bold uppercase text-slate-500">Credit issued</p>
                <p className="mt-1 font-bold">₹{Number(detail.contract.slaCreditINR || 0).toLocaleString()}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-4">
                <h4 className="text-sm font-black">Linked invoices</h4>
                <p className="mt-1 text-[11px] text-slate-500">A SaaS invoice is required for an SLA credit note.</p>
                <ul className="mt-3 space-y-2 text-xs">
                  {(detail.invoices || []).map((invoice: any) => (
                    <li key={invoice._id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                      <span className="font-mono font-bold">{invoice.invoiceNumber}</span>
                      <span>₹{Number(invoice.total || 0).toLocaleString()}</span>
                      <span className="text-[10px] uppercase text-slate-500">{invoice.status}</span>
                    </li>
                  ))}
                  {(detail.invoices || []).length === 0 && (
                    <li className="text-slate-500">No invoice linked yet.</li>
                  )}
                </ul>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <select
                    value={linkInvoiceId}
                    onChange={(e) => setLinkInvoiceId(e.target.value)}
                    className="h-9 flex-1 rounded-lg border border-slate-200 px-2 text-xs"
                  >
                    <option value="">Select tenant invoice…</option>
                    {tenantInvoices
                      .filter((invoice) => !(detail.invoices || []).some((row: any) => String(row._id) === String(invoice._id)))
                      .map((invoice) => (
                        <option key={invoice._id} value={invoice._id}>
                          {invoice.invoiceNumber} · ₹{Number(invoice.total || 0).toLocaleString()}
                        </option>
                      ))}
                  </select>
                  <Button size="sm" variant="secondary" disabled={!linkInvoiceId} onClick={() => void linkInvoice()}>
                    Link invoice
                  </Button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-4">
                <h4 className="text-sm font-black">SLA credit</h4>
                <p className="mt-1 text-[11px] text-slate-500">
                  Prorated by downtime above the {detail.contract.slaUptime} allowance, capped at the contract value and the invoice total.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" loading={slaBusy} onClick={() => void previewCredit()}>
                    Preview credit
                  </Button>
                  <Button
                    size="sm"
                    loading={slaBusy}
                    disabled={!slaPreview || Number(slaPreview.creditINR) <= 0}
                    onClick={() => void issueCredit()}
                  >
                    Issue credit note
                  </Button>
                </div>
                <label className="mt-3 block text-[11px] font-bold text-slate-600">
                  Reason
                  <input
                    value={slaReason}
                    onChange={(e) => setSlaReason(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2 text-xs font-normal"
                  />
                </label>
                {slaPreview && (
                  <dl className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                    <div><dt className="text-slate-500">Downtime</dt><dd className="font-bold">{slaPreview.downtimeMinutes} min</dd></div>
                    <div><dt className="text-slate-500">Allowed</dt><dd className="font-bold">{slaPreview.allowedMinutes} min</dd></div>
                    <div><dt className="text-slate-500">Excess</dt><dd className="font-bold">{slaPreview.excessMinutes} min</dd></div>
                    <div><dt className="text-slate-500">Credit</dt><dd className="font-black text-emerald-700">₹{Number(slaPreview.creditINR || 0).toLocaleString()}</dd></div>
                  </dl>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-4">
              <h4 className="text-sm font-black">Timeline</h4>
              {detailLoading ? (
                <p className="mt-2 text-xs text-slate-500">Loading…</p>
              ) : (
                <ol className="mt-3 space-y-3 border-l border-slate-200 pl-4 text-xs">
                  {(detail.timeline || []).map((row: any, index: number) => (
                    <li key={`${row.type}-${index}`} className="relative">
                      <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-indigo-500" />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold">{row.title}</span>
                        <span className="text-[10px] text-slate-500">
                          {row.at ? new Date(row.at).toLocaleString() : ''}
                        </span>
                      </div>
                      {row.detail && <p className="text-[11px] text-slate-500">{row.detail}</p>}
                    </li>
                  ))}
                  {(detail.timeline || []).length === 0 && (
                    <li className="text-slate-500">No reminders, renewals or credits yet.</li>
                  )}
                </ol>
              )}
            </div>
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
