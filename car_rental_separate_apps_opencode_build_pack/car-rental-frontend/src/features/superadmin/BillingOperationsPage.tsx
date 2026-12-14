import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';

type BillingCycle = 'monthly' | 'yearly';

export function BillingOperationsPage() {
  const toast = useToast();
  const [roster, setRoster] = useState<any>(null);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [dunning, setDunning] = useState<any[]>([]);
  const [changeOrders, setChangeOrders] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [settlementRecon, setSettlementRecon] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [invoiceDetail, setInvoiceDetail] = useState<any>(null);
  const [tenantId, setTenantId] = useState('');
  const [planId, setPlanId] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [preview, setPreview] = useState<any>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [r, i, d, c, p, pay, settlement] = await Promise.all([
        api<any>('/superadmin/subscription-roster').catch(() => null),
        api<any[]>('/superadmin/billing/invoices').catch(() => []),
        api<any[]>('/superadmin/billing/dunning').catch(() => []),
        api<any[]>('/superadmin/billing/change-orders').catch(() => []),
        api<any[]>('/superadmin/billing/plans').catch(() => []),
        api<any[]>('/superadmin/billing/payments').catch(() => []),
        api<any>('/superadmin/payouts-settlements/reconciliation').catch(() => null),
      ]);
      setRoster(r);
      setInvoices(i ?? []);
      setDunning(d ?? []);
      setChangeOrders(c ?? []);
      setPlans(p ?? []);
      setPayments(pay ?? []);
      setSettlementRecon(settlement);
      const tenants = r?.roster ?? [];
      if (!tenantId && tenants[0]?._id) setTenantId(String(tenants[0]._id));
      if (!planId && p?.[0]?._id) setPlanId(String(p[0]._id));
    } catch (err: any) {
      toast(err?.message || 'Failed to load billing operations', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const summary = roster?.summary || {};
  const tenants: any[] = roster?.roster || [];
  const selectedTenant = useMemo(() => tenants.find((t) => String(t._id) === tenantId), [tenants, tenantId]);
  const reconciliation = useMemo(() => {
    const paid = invoices.filter((invoice) => invoice.status === 'paid');
    const open = invoices.filter((invoice) => invoice.status !== 'paid' && invoice.status !== 'void' && invoice.status !== 'refunded');
    return {
      paidCount: paid.length,
      paidTotal: paid.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0),
      openCount: open.length,
      openTotal: open.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0),
      failedDunning: dunning.filter((row) => row.status !== 'recovered').length,
    };
  }, [invoices, dunning]);

  const previewPlanChange = async () => {
    if (!tenantId || !planId) return;
    setBusy(true);
    try {
      const result = await api<any>(`/superadmin/tenants/${encodeURIComponent(tenantId)}/billing/change-orders/preview`, {
        method: 'POST',
        body: { planId, billingCycle: cycle },
      });
      setPreview(result);
    } catch (err: any) {
      toast(err?.message || 'Failed to preview plan change', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const createChangeOrder = async () => {
    if (!tenantId || !planId) return;
    setBusy(true);
    try {
      await api(`/superadmin/tenants/${encodeURIComponent(tenantId)}/billing/change-orders`, {
        method: 'POST',
        body: { planId, billingCycle: cycle },
      });
      toast('Change order created', 'ok');
      setPreview(null);
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to create change order', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const applyChangeOrder = async (companyId: string, orderId: string) => {
    setBusy(true);
    try {
      await api(`/superadmin/tenants/${encodeURIComponent(companyId)}/billing/change-orders/${encodeURIComponent(orderId)}/apply`, {
        method: 'POST',
        body: {},
      });
      toast('Change order applied', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to apply change order', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const retryDunning = async (row: any) => {
    const reason = window.prompt('Retry reason', row.reason || 'Payment retry from billing operations');
    if (!reason) return;
    setBusy(true);
    try {
      await api(`/superadmin/tenants/${encodeURIComponent(row.companyId)}/billing/dunning/retry`, {
        method: 'POST',
        body: { invoiceId: row.invoiceId, reason },
      });
      toast('Dunning retry recorded', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to retry dunning', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const openInvoice = async (invoice: any) => {
    setBusy(true);
    try {
      setInvoiceDetail(await api<any>(`/superadmin/tenants/${encodeURIComponent(invoice.companyId)}/billing/invoices/${encodeURIComponent(invoice._id)}`));
    } catch (err: any) {
      toast(err?.message || 'Failed to load invoice', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const markPaid = async (invoice: any) => {
    const reference = window.prompt('Collection reference (UTR / bank reference)', '');
    if (reference === null) return;
    setBusy(true);
    try {
      await api(`/superadmin/tenants/${encodeURIComponent(invoice.companyId)}/billing/invoices/${encodeURIComponent(invoice._id)}/mark-paid`, {
        method: 'POST',
        body: { reference },
      });
      toast('Invoice marked paid', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to mark invoice paid', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const issueCreditNote = async (invoice: any) => {
    const amount = window.prompt(`Credit amount (invoice total ₹${Number(invoice.total || 0).toLocaleString()})`, String(invoice.total || ''));
    if (amount === null || !Number(amount)) return;
    const reason = window.prompt('Credit note reason', 'Subscription adjustment');
    if (!reason) return;
    setBusy(true);
    try {
      await api(`/superadmin/tenants/${encodeURIComponent(invoice.companyId)}/credit-notes`, {
        method: 'POST',
        body: { invoiceId: invoice._id, amount: Number(amount), reason },
      });
      toast('Credit note issued', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to issue credit note', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <PageHeader
        title="Billing Operations Console"
        description="Subscription roster, SaaS invoices, dunning, change orders, proration, reconciliation, credit notes and settlements."
        actions={<Button variant="secondary" loading={loading} onClick={() => void load()}>Refresh</Button>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {[
          ['Subscribers', summary.totalSubscribers ?? 0],
          ['Active paid', summary.activePaidTenants ?? 0],
          ['Trials', summary.freeTrialTenants ?? 0],
          ['Expired', summary.expiredTenants ?? 0],
          ['Collected (₹)', reconciliation.paidTotal.toLocaleString()],
          ['Open (₹)', reconciliation.openTotal.toLocaleString()],
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
            <div className="mt-1 text-xl font-bold text-ink">{value}</div>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <Link to="/superadmin/subscriptions-roster" className="rounded-lg border border-line bg-white px-3 py-2 font-bold text-brand-700 hover:bg-brand-50">Subscription roster</Link>
        <Link to="/superadmin/payouts-settlements" className="rounded-lg border border-line bg-white px-3 py-2 font-bold text-brand-700 hover:bg-brand-50">Payouts & settlements</Link>
        <Link to="/superadmin/commissions" className="rounded-lg border border-line bg-white px-3 py-2 font-bold text-brand-700 hover:bg-brand-50">Partner commissions</Link>
        <Link to="/superadmin/enterprise-contracts" className="rounded-lg border border-line bg-white px-3 py-2 font-bold text-brand-700 hover:bg-brand-50">Enterprise contracts</Link>
      </div>

      <Card>
        <CardTitle>Plan change / proration</CardTitle>
        <div className="mt-3 grid gap-3 md:grid-cols-4">
          <label className="text-xs font-bold text-ink-mute">
            Tenant
            <select className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" value={tenantId} onChange={(e) => { setTenantId(e.target.value); setPreview(null); }}>
              {tenants.map((tenant) => (
                <option key={tenant._id} value={tenant._id}>{tenant.name} · {tenant.planName}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-ink-mute">
            Target plan
            <select className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" value={planId} onChange={(e) => { setPlanId(e.target.value); setPreview(null); }}>
              {plans.map((plan) => (
                <option key={plan._id} value={plan._id}>{plan.name} · ₹{Number(plan.priceMonthlyINR || 0).toLocaleString()}/mo</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-ink-mute">
            Billing cycle
            <select className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" value={cycle} onChange={(e) => { setCycle(e.target.value as BillingCycle); setPreview(null); }}>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </label>
          <div className="flex items-end gap-2">
            <Button variant="secondary" loading={busy} onClick={() => void previewPlanChange()}>Preview</Button>
            <Button loading={busy} disabled={!preview} onClick={() => void createChangeOrder()}>Create order</Button>
          </div>
        </div>
        {selectedTenant && (
          <p className="mt-2 text-xs text-ink-mute">
            Current: {selectedTenant.planName} · status {selectedTenant.status} · expires {selectedTenant.subscriptionExpiresAt ? new Date(selectedTenant.subscriptionExpiresAt).toLocaleDateString() : '—'}
          </p>
        )}
        {preview && (
          <div className="mt-3 grid gap-2 rounded-lg border border-line bg-slate-50 p-3 text-xs sm:grid-cols-4">
            <div><span className="text-ink-mute">Credit</span><div className="font-bold">₹{Number(preview.creditAmountINR || 0).toLocaleString()}</div></div>
            <div><span className="text-ink-mute">Charge</span><div className="font-bold">₹{Number(preview.chargeAmountINR || 0).toLocaleString()}</div></div>
            <div><span className="text-ink-mute">Amount due</span><div className="font-bold">₹{Number(preview.amountDueINR || 0).toLocaleString()}</div></div>
            <div><span className="text-ink-mute">Remaining days</span><div className="font-bold">{preview.remainingDays ?? 0}</div></div>
          </div>
        )}
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>SaaS invoices ({invoices.length})</CardTitle>
          <span className="text-xs text-ink-mute">Paid {reconciliation.paidCount} · Open {reconciliation.openCount} · Dunning {reconciliation.failedDunning}</span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line text-[10px] uppercase text-ink-mute">
              <tr><th className="py-2 pr-3">Invoice</th><th className="py-2 pr-3">Company</th><th className="py-2 pr-3">Plan</th><th className="py-2 pr-3">Total</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Issued</th><th className="py-2">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {invoices.map((invoice) => (
                <tr key={invoice._id}>
                  <td className="py-2 pr-3 font-mono">{invoice.invoiceNumber || '—'}</td>
                  <td className="py-2 pr-3 font-mono text-[10px]">{invoice.companyId}</td>
                  <td className="py-2 pr-3">{invoice.planName || invoice.planCode || '—'}</td>
                  <td className="py-2 pr-3 font-bold">₹{Number(invoice.total || 0).toLocaleString()}</td>
                  <td className="py-2 pr-3"><Badge tone={invoice.status === 'paid' ? 'ok' : invoice.status === 'issued' ? 'warn' : 'neutral'}>{invoice.status}</Badge></td>
                  <td className="py-2 pr-3">{invoice.issuedAt ? new Date(invoice.issuedAt).toLocaleDateString() : '—'}</td>
                  <td className="py-2">
                    <div className="flex flex-wrap gap-1">
                      <button type="button" disabled={busy} onClick={() => void openInvoice(invoice)} className="rounded border border-line px-2 py-1 font-bold text-brand-700 disabled:opacity-50">Receipt</button>
                      {invoice.status !== 'paid' && invoice.status !== 'void' && (
                        <button type="button" disabled={busy} onClick={() => void markPaid(invoice)} className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 font-bold text-emerald-700 disabled:opacity-50">Mark paid</button>
                      )}
                      <button type="button" disabled={busy} onClick={() => void issueCreditNote(invoice)} className="rounded border border-amber-200 bg-amber-50 px-2 py-1 font-bold text-amber-700 disabled:opacity-50">Credit note</button>
                    </div>
                  </td>
                </tr>
              ))}
              {invoices.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-ink-mute">No SaaS invoices.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardTitle>Subscription payments ({payments.length})</CardTitle>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line text-[10px] uppercase text-ink-mute">
              <tr><th className="py-2 pr-3">Company</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Provider payment</th><th className="py-2">Paid at</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {payments.map((payment) => (
                <tr key={payment._id}>
                  <td className="py-2 pr-3 font-mono text-[10px]">{payment.companyId}</td>
                  <td className="py-2 pr-3">{payment.paymentType}</td>
                  <td className="py-2 pr-3 font-bold">₹{Number(payment.amountINR || 0).toLocaleString()}</td>
                  <td className="py-2 pr-3"><Badge tone={payment.status === 'paid' ? 'ok' : payment.status === 'failed' ? 'danger' : 'warn'}>{payment.status}</Badge></td>
                  <td className="py-2 pr-3 font-mono text-[10px]">{payment.razorpayPaymentId || payment.razorpayOrderId || '—'}</td>
                  <td className="py-2">{payment.paidAt ? new Date(payment.paidAt).toLocaleString() : '—'}</td>
                </tr>
              ))}
              {payments.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-ink-mute">No subscription payments.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Dunning timeline ({dunning.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {dunning.map((row) => (
              <li key={row._id} className="rounded-lg border border-line p-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-mono">{row.companyId}</span>
                  <Badge tone={row.status === 'recovered' ? 'ok' : 'warn'}>{row.status || 'attempt'}</Badge>
                </div>
                <div className="text-ink-mute">{row.reason || 'Payment failed'} · attempt {row.attemptNo ?? 1} · next {row.nextRetryAt ? new Date(row.nextRetryAt).toLocaleDateString() : '—'}</div>
                {row.status !== 'recovered' && (
                  <button type="button" disabled={busy} onClick={() => void retryDunning(row)} className="mt-1 rounded border border-line px-2 py-1 font-bold text-brand-700 disabled:opacity-50">Retry now</button>
                )}
              </li>
            ))}
            {dunning.length === 0 && <li className="text-ink-mute">No dunning attempts.</li>}
          </ul>
        </Card>

        <Card>
          <CardTitle>Change orders / proration ({changeOrders.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {changeOrders.map((row) => (
              <li key={row._id} className="rounded-lg border border-line p-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-mono">{row.companyId}</span>
                  <Badge tone={row.status === 'applied' ? 'ok' : 'warn'}>{row.status}</Badge>
                </div>
                <div className="text-ink-mute">
                  Credit ₹{Number(row.creditAmountINR || 0).toLocaleString()} · Charge ₹{Number(row.chargeAmountINR || 0).toLocaleString()} · Due ₹{Number(row.amountDueINR || 0).toLocaleString()}
                </div>
                {row.status !== 'applied' && row.status !== 'cancelled' && (
                  <button type="button" disabled={busy} onClick={() => void applyChangeOrder(row.companyId, row._id)} className="mt-1 rounded border border-line px-2 py-1 font-bold text-brand-700 disabled:opacity-50">Apply order</button>
                )}
              </li>
            ))}
            {changeOrders.length === 0 && <li className="text-ink-mute">No change orders.</li>}
          </ul>
        </Card>
      </div>

      <Card>
        <CardTitle>Settlement reconciliation</CardTitle>
        <div className="mt-3 grid gap-3 sm:grid-cols-5 text-xs">
          {[
            ['Settlements', settlementRecon?.totals?.settlements ?? 0],
            ['Processed', settlementRecon?.totals?.processed ?? 0],
            ['Pending', settlementRecon?.totals?.pending ?? 0],
            ['Failed', settlementRecon?.totals?.failed ?? 0],
            ['Exceptions', settlementRecon?.totals?.exceptions ?? 0],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg border border-line p-2">
              <div className="text-[10px] font-bold uppercase text-ink-mute">{label}</div>
              <div className="mt-1 text-lg font-bold text-ink">{value}</div>
            </div>
          ))}
        </div>
        <div className="mt-3 space-y-2 text-xs">
          {(settlementRecon?.exceptions || []).map((row: any) => (
            <div key={`${row.settlementId}-${row.type}`} className="flex flex-wrap justify-between gap-2 rounded border border-danger/30 bg-danger/5 p-2">
              <span className="font-mono font-bold">{row.settlementId}</span>
              <span>{row.type}</span>
              <strong>₹{Number(row.amount || 0).toLocaleString('en-IN')}</strong>
            </div>
          ))}
          {(settlementRecon?.exceptions || []).length === 0 && <div className="text-ink-mute">No settlement reconciliation exceptions.</div>}
        </div>
      </Card>

      {invoiceDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="SaaS invoice receipt">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-ink">Tax invoice {invoiceDetail.invoiceNumber}</h2>
                <p className="text-xs text-ink-mute">{invoiceDetail.customer?.companyName} · {invoiceDetail.customer?.gstin || 'GSTIN not set'}</p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => setInvoiceDetail(null)}>Close</Button>
            </div>
            <div className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
              <div><span className="text-ink-mute">Vendor</span><div className="font-semibold">{invoiceDetail.vendor?.companyName}</div></div>
              <div><span className="text-ink-mute">GSTIN</span><div className="font-semibold">{invoiceDetail.vendor?.gstin}</div></div>
              <div><span className="text-ink-mute">Issued</span><div className="font-semibold">{invoiceDetail.issueDate ? new Date(invoiceDetail.issueDate).toLocaleDateString() : '—'}</div></div>
              <div><span className="text-ink-mute">Status</span><div className="font-semibold">{invoiceDetail.status}</div></div>
            </div>
            <table className="mt-4 w-full text-left text-xs">
              <thead className="border-b border-line text-[10px] uppercase text-ink-mute"><tr><th className="py-2">Description</th><th className="py-2">Base</th><th className="py-2">Tax</th><th className="py-2">Total</th></tr></thead>
              <tbody className="divide-y divide-line">
                {(invoiceDetail.lineItems || []).map((item: any, index: number) => (
                  <tr key={index}>
                    <td className="py-2">{item.description}</td>
                    <td className="py-2">₹{Number(item.baseAmount || 0).toLocaleString()}</td>
                    <td className="py-2">₹{Number((item.cgst || 0) + (item.sgst || 0) + (item.igst || 0)).toLocaleString()}</td>
                    <td className="py-2 font-bold">₹{Number(item.totalAmount || 0).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 flex justify-between border-t border-line pt-3 text-sm font-bold">
              <span>Grand total</span>
              <span>₹{Number(invoiceDetail.pricingSummary?.grandTotal || 0).toLocaleString()}</span>
            </div>
            <div className="mt-4 flex justify-end">
              <Button variant="secondary" onClick={() => window.print()}>Print receipt</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
