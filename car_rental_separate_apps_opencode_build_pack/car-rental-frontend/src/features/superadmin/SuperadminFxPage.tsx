import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { useToast } from '@/shared/components/feedback/Toast';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'];

function todayInput() {
  return new Date().toISOString().slice(0, 10);
}

export function SuperadminFxPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [quoteCurrency, setQuoteCurrency] = useState('USD');
  const [ratePerInr, setRatePerInr] = useState('0.012');
  const [effectiveDate, setEffectiveDate] = useState(todayInput());
  const [note, setNote] = useState('');

  const ratesQuery = useQuery({
    queryKey: ['superadmin', 'fx', 'rates'],
    queryFn: () => api<any>('/superadmin/fx/rates'),
  });
  const historyQuery = useQuery({
    queryKey: ['superadmin', 'fx', 'history'],
    queryFn: () => api<any>('/superadmin/fx/history?limit=50'),
  });

  const publish = useMutation({
    mutationFn: () =>
      api<any>('/superadmin/fx/rates', {
        method: 'POST',
        body: {
          quoteCurrency,
          ratePerInr: Number(ratePerInr),
          effectiveDate,
          note: note.trim() || undefined,
        },
      }),
    onSuccess: async () => {
      toast('FX rate published', 'ok');
      setNote('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['superadmin', 'fx', 'rates'] }),
        qc.invalidateQueries({ queryKey: ['superadmin', 'fx', 'history'] }),
      ]);
    },
    onError: (err: any) => toast(err?.message || 'Could not publish FX rate', 'danger'),
  });

  const table = ratesQuery.data;
  const rows = historyQuery.data?.data || [];

  return (
    <div className="space-y-5" data-testid="fx-console-page">
      <PageHeader
        title="FX & Currency Desk"
        description="Platform-managed indicative rates for display-only FX. ledger, invoices and online payments stay in the tenant settlement currency."
        actions={<Badge tone="warn">Display-only</Badge>}
      />

      <Card>
        <CardTitle>Publish daily rate</CardTitle>
        <CardDescription>
          Rates are quote units per 1 INR. The public converter and every tenant display selector read the latest publication.
        </CardDescription>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
          <div>
            <label className="field-label" htmlFor="fx-quote">Quote currency</label>
            <select
              id="fx-quote"
              data-testid="fx-quote"
              className="input h-11 w-full"
              value={quoteCurrency}
              onChange={(event) => setQuoteCurrency(event.target.value)}
            >
              {CURRENCIES.map((currency) => (
                <option key={currency} value={currency}>{currency}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="fx-rate">Rate per INR</label>
            <Input
              id="fx-rate"
              data-testid="fx-rate-input"
              type="number"
              step="0.000001"
              min="0"
              value={ratePerInr}
              onChange={(event) => setRatePerInr(event.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="fx-date">Effective date</label>
            <Input
              id="fx-date"
              data-testid="fx-effective-date"
              type="date"
              value={effectiveDate}
              onChange={(event) => setEffectiveDate(event.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="fx-note">Note</label>
            <Input
              id="fx-note"
              data-testid="fx-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Daily publication"
            />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            loading={publish.isPending}
            disabled={!quoteCurrency || !ratePerInr || !effectiveDate}
            onClick={() => publish.mutate()}
            data-testid="fx-publish-rate"
          >
            Publish rate
          </Button>
          <span className="text-xs text-ink-mute" data-testid="fx-disclaimer">
            FX is indicative only. Razorpay charging remains INR-only.
          </span>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card>
          <CardTitle>Latest rate table</CardTitle>
          <CardDescription>
            Base {table?.base || 'INR'}
            {table?.asOf ? ` · published ${new Date(table.asOf).toLocaleDateString()}` : ' · fallback values'}
          </CardDescription>
          {ratesQuery.isLoading && <Skeleton className="mt-4 h-40 w-full" />}
          {ratesQuery.error && <div className="mt-4"><ErrorState error={ratesQuery.error} onRetry={() => void ratesQuery.refetch()} /></div>}
          <div className="mt-4 overflow-x-auto" data-testid="fx-rate-table">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-ink-mute">
                <tr>
                  <th className="py-2">Currency</th>
                  <th className="py-2">1 INR =</th>
                  <th className="py-2">Source</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(table?.rates || {}).map(([currency, rate]) => (
                  <tr key={currency} className="border-b border-line/60" data-testid="fx-rate-row">
                    <td className="py-2 font-bold text-ink">{currency}</td>
                    <td className="py-2 font-mono">{Number(rate).toFixed(6)}</td>
                    <td className="py-2">
                      <Badge tone={table?.sources?.[currency] === 'manual' ? 'ok' : 'warn'}>
                        {table?.sources?.[currency] || 'fallback'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardTitle>Publication history</CardTitle>
          <CardDescription>Newest first. A day can have one rate per quote currency.</CardDescription>
          {historyQuery.isLoading && <Skeleton className="mt-4 h-40 w-full" />}
          <div className="mt-4 max-h-[420px] space-y-2 overflow-y-auto" data-testid="fx-history">
            {rows.length === 0 && !historyQuery.isLoading && (
              <p className="text-sm text-ink-mute">No manually published rates yet; fallback indications are active.</p>
            )}
            {rows.map((row: any) => (
              <div key={String(row._id)} className="flex items-center justify-between gap-3 rounded-lg border border-line p-2 text-xs">
                <div>
                  <span className="font-bold text-ink">{row.quoteCurrency}</span>
                  <span className="ml-2 font-mono text-ink-soft">1 INR = {Number(row.ratePerInr).toFixed(6)}</span>
                  <p className="mt-0.5 text-[11px] text-ink-mute">
                    {new Date(row.effectiveDate).toLocaleDateString()} · {row.source || 'manual'}
                    {row.note ? ` · ${row.note}` : ''}
                  </p>
                </div>
                <Badge tone="ok">published</Badge>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
