import { useState } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

function monthStart() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
}

export function AccountingExportPage() {
  const toast = useToast();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [provider, setProvider] = useState('tally');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);

  const run = async () => {
    setBusy(true);
    try {
      const data = await api<any>(
        `/accounting-export?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&provider=${provider}`,
      );
      setResult(data);
      toast(`${data.count} accounting row(s) ready`, 'ok');
    } catch (err: any) {
      toast(err?.message || 'Could not build the export', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    if (!result?.csv) return;
    const blob = new Blob([result.csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = result.filename || 'accounting-export.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Accounting export"
        description="Provider-ready journal rows from invoices, payments and expenses for Tally, Zoho or a generic ERP."
        actions={<Button loading={busy} onClick={() => void run()}>Build export</Button>}
      />

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-xs font-bold text-slate-700">
            From
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="text-xs font-bold text-slate-700">
            To
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label className="text-xs font-bold text-slate-700">
            Provider
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="mt-1 block h-11 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
            >
              <option value="tally">Tally</option>
              <option value="zoho">Zoho Books</option>
              <option value="generic">Generic ERP</option>
            </select>
          </label>
          <div className="flex items-end">
            <Button variant="secondary" disabled={!result?.csv} onClick={download}>Download CSV</Button>
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Rows are generated from the tenant ledger only; no client-side amounts are trusted. Debit/credit accounts can be mapped in the ERP.
        </p>
      </Card>

      <Card>
        <CardTitle>Export preview ({result?.count ?? 0} rows)</CardTitle>
        {!result ? (
          <p className="mt-3 text-sm text-slate-500">Choose a period and build the export.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Reference</th>
                  <th className="py-2 pr-3">Debit</th>
                  <th className="py-2 pr-3">Credit</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(result.rows ?? []).slice(0, 50).map((row: any, index: number) => (
                  <tr key={`${row.reference}-${index}`}>
                    <td className="py-2 pr-3">{String(row.date).slice(0, 10)}</td>
                    <td className="py-2 pr-3 capitalize">{row.type}</td>
                    <td className="py-2 pr-3 font-mono">{row.reference}</td>
                    <td className="py-2 pr-3">{row.debitAccount}</td>
                    <td className="py-2 pr-3">{row.creditAccount}</td>
                    <td className="py-2 pr-3">{Number(row.amount).toLocaleString()}</td>
                    <td className="py-2 font-semibold">{Number(row.total).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(result.rows ?? []).length > 50 && (
              <p className="mt-2 text-xs text-slate-500">Showing the first 50 rows; the CSV contains all {result.count}.</p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
