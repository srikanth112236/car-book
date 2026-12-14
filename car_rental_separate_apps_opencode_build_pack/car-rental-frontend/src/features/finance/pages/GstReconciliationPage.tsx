import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

export function GstReconciliationPage() {
  const toast = useToast();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [data, setData] = useState<any>(null);
  const [adapter, setAdapter] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [summary, status] = await Promise.all([
        api<any>(`/gst/summary?month=${encodeURIComponent(month)}`),
        api<any>('/gst/adapter-status').catch(() => null),
      ]);
      setData(summary);
      setAdapter(status);
    } catch (err: any) {
      toast(err?.message || 'Could not load GST summary', 'danger');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const download = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gstr1-summary-${month}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="GST & E-Invoice Reconciliation"
        description="GSTR-1 local summary, place of supply, B2B/B2C split, credit notes and external IRN/e-way adapter boundary."
        actions={
          <div className="flex items-end gap-2">
            <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            <Button loading={loading} onClick={() => void load()}>Refresh</Button>
            <Button variant="secondary" onClick={download} disabled={!data}>Download JSON</Button>
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ['Taxable value', data?.totals?.taxableValue],
          ['CGST', data?.totals?.cgst],
          ['SGST', data?.totals?.sgst],
          ['IGST', data?.totals?.igst],
          ['Credit notes', data?.totals?.creditNotes],
        ].map(([label, value]) => (
          <Card key={String(label)} className="p-4">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
            <div className="mt-1 text-xl font-black text-ink">₹{Number(value || 0).toLocaleString('en-IN')}</div>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="p-5">
          <CardTitle>Place of supply</CardTitle>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-[10px] uppercase text-ink-mute"><tr><th className="py-2">State</th><th className="py-2">Invoices</th><th className="py-2">Taxable</th><th className="py-2">CGST</th><th className="py-2">SGST</th><th className="py-2">IGST</th></tr></thead>
              <tbody className="divide-y divide-line">
                {(data?.byPlaceOfSupply || []).map((row: any) => (
                  <tr key={row.placeOfSupply}>
                    <td className="py-2 font-mono">{row.placeOfSupply}</td>
                    <td className="py-2">{row.invoices}</td>
                    <td className="py-2">₹{Number(row.taxableValue).toLocaleString('en-IN')}</td>
                    <td className="py-2">₹{Number(row.cgst).toLocaleString('en-IN')}</td>
                    <td className="py-2">₹{Number(row.sgst).toLocaleString('en-IN')}</td>
                    <td className="py-2">₹{Number(row.igst).toLocaleString('en-IN')}</td>
                  </tr>
                ))}
                {(data?.byPlaceOfSupply || []).length === 0 && <tr><td colSpan={6} className="py-4 text-center text-ink-mute">No invoices in this month.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="p-5 space-y-3 text-xs">
          <CardTitle>External adapter boundary</CardTitle>
          <div className="flex items-center justify-between rounded-lg border border-line p-2"><span>IRN e-invoice</span><Badge tone={adapter?.irn === 'configured' ? 'ok' : 'warn'}>{adapter?.irn || 'not_configured'}</Badge></div>
          <div className="flex items-center justify-between rounded-lg border border-line p-2"><span>E-way bill</span><Badge tone={adapter?.eWayBill === 'configured' ? 'ok' : 'warn'}>{adapter?.eWayBill || 'not_configured'}</Badge></div>
          <div className="flex items-center justify-between rounded-lg border border-line p-2"><span>GSP provider</span><strong>{adapter?.gspProvider || 'Not configured'}</strong></div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-line p-2">IRN queued <strong>{adapter?.queuedIrn ?? 0}</strong></div>
            <div className="rounded-lg border border-line p-2">IRN generated <strong>{adapter?.generatedIrn ?? 0}</strong></div>
            <div className="rounded-lg border border-line p-2">E-way queued <strong>{adapter?.queuedEway ?? 0}</strong></div>
            <div className="rounded-lg border border-line p-2">E-way generated <strong>{adapter?.generatedEway ?? 0}</strong></div>
          </div>
          <p className="text-ink-mute">{adapter?.boundary || 'IRN and e-way generation require an external GSP/provider.'}</p>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="p-5">
          <CardTitle>B2B invoices ({data?.b2b?.length || 0})</CardTitle>
          <div className="mt-3 max-h-72 space-y-2 overflow-y-auto text-xs">
            {(data?.b2b || []).map((row: any) => (
              <div key={row.invoiceId} className="rounded border border-line p-2">
                <div className="flex justify-between"><span className="font-mono font-bold">{row.invoiceNumber}</span><strong>₹{Number(row.total).toLocaleString('en-IN')}</strong></div>
                <div className="text-ink-mute">{row.gstin} · {row.placeOfSupply} · tax ₹{Number(row.cgst + row.sgst + row.igst).toLocaleString('en-IN')}</div>
              </div>
            ))}
            {(data?.b2b || []).length === 0 && <div className="text-ink-mute">No B2B invoices.</div>}
          </div>
        </Card>
        <Card className="p-5">
          <CardTitle>B2C invoices ({data?.b2c?.length || 0})</CardTitle>
          <div className="mt-3 max-h-72 space-y-2 overflow-y-auto text-xs">
            {(data?.b2c || []).map((row: any) => (
              <div key={row.invoiceId} className="rounded border border-line p-2">
                <div className="flex justify-between"><span className="font-mono font-bold">{row.invoiceNumber}</span><strong>₹{Number(row.total).toLocaleString('en-IN')}</strong></div>
                <div className="text-ink-mute">{row.placeOfSupply} · tax ₹{Number(row.cgst + row.sgst + row.igst).toLocaleString('en-IN')}</div>
              </div>
            ))}
            {(data?.b2c || []).length === 0 && <div className="text-ink-mute">No B2C invoices.</div>}
          </div>
        </Card>
      </div>
    </div>
  );
}
