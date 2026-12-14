import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Modal } from '@/shared/components/ui/Modal';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';

type SaasInvoice = {
  _id: string;
  invoiceNumber: string;
  planName?: string;
  periodStart?: string;
  periodEnd?: string;
  subtotal?: number;
  discount?: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
  tax?: number;
  total?: number;
  status?: string;
  issuedAt?: string;
  dueAt?: string;
  paidAt?: string;
  gstin?: string;
  sacCode?: string;
};

const STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
  paid: { label: 'Paid', tone: 'ok' },
  issued: { label: 'Awaiting payment', tone: 'warn' },
  void: { label: 'Cancelled', tone: 'neutral' },
  refunded: { label: 'Refunded', tone: 'danger' },
};

function statusOf(value?: string) {
  return STATUS[String(value || '').toLowerCase()] ?? { label: 'Recorded', tone: 'neutral' as const };
}

function invoiceHtml(inv: SaasInvoice) {
  const rows = [
    ['Subscription', inv.planName || 'Platform subscription', inv.subtotal ?? 0],
    ...(inv.discount ? [['Discount', 'Applied discount', -Number(inv.discount)]] : []),
    ...(inv.cgst ? [['CGST', '9%', Number(inv.cgst)]] : []),
    ...(inv.sgst ? [['SGST', '9%', Number(inv.sgst)]] : []),
    ...(inv.igst ? [['IGST', 'Inter-state', Number(inv.igst)]] : []),
  ];
  return `<!doctype html><html><head><meta charset="utf-8"><title>${inv.invoiceNumber}</title>
  <style>body{font-family:system-ui,sans-serif;padding:32px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{padding:8px;border-bottom:1px solid #e2e8f0;text-align:left}td:last-child,th:last-child{text-align:right}.total{margin-top:16px;font-size:18px;font-weight:700;text-align:right}.muted{color:#64748b;font-size:12px}</style>
  </head><body>
  <h1>Tax invoice ${inv.invoiceNumber}</h1>
  <p class="muted">Issued ${inv.issuedAt ? new Date(inv.issuedAt).toLocaleDateString() : '—'}${inv.planName ? ` · ${inv.planName}` : ''}${inv.gstin ? ` · GSTIN ${inv.gstin}` : ''}</p>
  <table><thead><tr><th>Description</th><th>Tax</th><th>Amount</th></tr></thead><tbody>
  ${rows.map(([label, note, amount]) => `<tr><td>${label}</td><td>${note}</td><td>₹${Number(amount).toLocaleString('en-IN')}</td></tr>`).join('')}
  </tbody></table>
  <p class="total">Total ${inr(Number(inv.total || 0))}</p>
  <p class="muted">SAC ${inv.sacCode || '998313'} · Status ${statusOf(inv.status).label}</p>
  </body></html>`;
}

export function SaasInvoicesPage() {
  const toast = useToast();
  const [invoices, setInvoices] = useState<SaasInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<SaasInvoice | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const rows = await api<SaasInvoice[]>('/saas/invoices');
      setInvoices(Array.isArray(rows) ? rows : []);
    } catch (err: any) {
      toast(err?.message || 'We could not load your invoices.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const download = (inv: SaasInvoice) => {
    const blob = new Blob([invoiceHtml(inv)], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${inv.invoiceNumber}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <PageHeader
        title="Subscription invoices"
        description="Every invoice for your workspace subscription, with GST break-up. Download a copy for your accounts."
        actions={<Button variant="secondary" loading={loading} onClick={() => void load()}>Refresh</Button>}
      />

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
              <tr>
                <th className="py-2 pr-3">Invoice</th>
                <th className="py-2 pr-3">Issued</th>
                <th className="py-2 pr-3">For</th>
                <th className="py-2 pr-3">Amount before tax</th>
                <th className="py-2 pr-3">GST</th>
                <th className="py-2 pr-3">Total</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading && (
                <tr><td colSpan={8} className="py-8 text-center text-ink-mute">Loading invoices…</td></tr>
              )}
              {!loading && invoices.map((inv) => {
                const state = statusOf(inv.status);
                return (
                  <tr key={inv._id}>
                    <td className="py-3 pr-3 font-semibold text-ink">{inv.invoiceNumber}</td>
                    <td className="py-3 pr-3 text-ink-soft">
                      {inv.issuedAt ? new Date(inv.issuedAt).toLocaleDateString() : '—'}
                    </td>
                    <td className="py-3 pr-3 text-ink-soft">{inv.planName || 'Subscription'}</td>
                    <td className="py-3 pr-3 text-ink-soft">{inr(Number(inv.subtotal || 0))}</td>
                    <td className="py-3 pr-3 text-ink-soft">{inr(Number(inv.tax || (Number(inv.cgst || 0) + Number(inv.sgst || 0) + Number(inv.igst || 0))))}</td>
                    <td className="py-3 pr-3 font-bold text-ink">{inr(Number(inv.total || 0))}</td>
                    <td className="py-3 pr-3"><Badge tone={state.tone}>{state.label}</Badge></td>
                    <td className="py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setSelected(inv)}>View</Button>
                        <Button size="sm" variant="secondary" onClick={() => download(inv)}>Download</Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && invoices.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-ink-mute">
                    No subscription invoices yet. They appear here after your first payment.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={Boolean(selected)} onClose={() => setSelected(null)} title={selected ? `Invoice ${selected.invoiceNumber}` : 'Invoice'}>
        {selected && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold uppercase tracking-wide text-ink-mute">Plan</div>
                <div className="text-ink">{selected.planName || 'Subscription'}</div>
              </div>
              <Badge tone={statusOf(selected.status).tone}>{statusOf(selected.status).label}</Badge>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div><span className="text-ink-mute">Issued:</span> {selected.issuedAt ? new Date(selected.issuedAt).toLocaleDateString() : '—'}</div>
              <div><span className="text-ink-mute">Due:</span> {selected.dueAt ? new Date(selected.dueAt).toLocaleDateString() : '—'}</div>
              <div><span className="text-ink-mute">Period:</span> {selected.periodStart ? new Date(selected.periodStart).toLocaleDateString() : '—'} – {selected.periodEnd ? new Date(selected.periodEnd).toLocaleDateString() : '—'}</div>
              <div><span className="text-ink-mute">SAC:</span> {selected.sacCode || '998313'}</div>
              {selected.gstin && <div><span className="text-ink-mute">GSTIN:</span> {selected.gstin}</div>}
            </div>
            <div className="rounded-lg border border-line p-3">
              <div className="flex justify-between"><span className="text-ink-soft">Before tax</span><span>{inr(Number(selected.subtotal || 0))}</span></div>
              {Number(selected.discount || 0) > 0 && (
                <div className="flex justify-between"><span className="text-ink-soft">Discount</span><span>−{inr(Number(selected.discount))}</span></div>
              )}
              {Number(selected.cgst || 0) > 0 && (
                <div className="flex justify-between"><span className="text-ink-soft">CGST</span><span>{inr(Number(selected.cgst))}</span></div>
              )}
              {Number(selected.sgst || 0) > 0 && (
                <div className="flex justify-between"><span className="text-ink-soft">SGST</span><span>{inr(Number(selected.sgst))}</span></div>
              )}
              {Number(selected.igst || 0) > 0 && (
                <div className="flex justify-between"><span className="text-ink-soft">IGST</span><span>{inr(Number(selected.igst))}</span></div>
              )}
              <div className="mt-2 flex justify-between border-t border-line pt-2 text-base font-bold text-ink">
                <span>Total</span><span>{inr(Number(selected.total || 0))}</span>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => download(selected)}>Download copy</Button>
              <Button onClick={() => setSelected(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
