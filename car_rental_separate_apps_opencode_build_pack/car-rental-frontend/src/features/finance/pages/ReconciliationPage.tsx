import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';

const PROBLEM_WORDS: Record<string, string> = {
  missing_invoice: 'No invoice was raised',
  invoice_payment_mismatch: 'The invoice and the payment do not agree',
  booking_ledger_mismatch: 'The booking and the payment do not agree',
};

function describeProblem(type?: string) {
  if (!type) return 'Something does not add up';
  return PROBLEM_WORDS[String(type)] ?? 'Something does not add up';
}

export function ReconciliationPage() {
  const toast = useToast();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<any>(null);
  const [runs, setRuns] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [result, history] = await Promise.all([
        api<any>(`/payments/reconciliation?date=${encodeURIComponent(date)}`),
        api<any[]>(`/payments/reconciliation/runs?limit=20`).catch(() => []),
      ]);
      setData(result);
      setRuns(history ?? []);
    } catch (err: any) {
      toast(err?.message || 'We could not check this day. Please try again.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const repair = async (row: any) => {
    setLoading(true);
    try {
      await api(`/payments/reconcile/${encodeURIComponent(row.bookingId)}`, { method: 'POST', body: {} });
      await api(`/invoices/from-booking/${encodeURIComponent(row.bookingId)}`, { method: 'POST', body: {} }).catch(() => null);
      toast(`Booking ${row.bookingNumber || 'this booking'} is now up to date.`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not fix this booking. Please try again.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <PageHeader
        title="Payments that do not match"
        description="Pick a day and we will compare every booking with its payments and invoice, then list anything that does not agree."
        actions={
          <div className="flex items-end gap-2">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Day to check" />
            <Button loading={loading} onClick={() => void load()}>Check this day</Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ['Bookings', data?.totals?.bookings ?? 0],
          ['Value of bookings', `₹${Number(data?.totals?.bookingValue ?? 0).toLocaleString('en-IN')}`],
          ['Payments received', `₹${Number(data?.totals?.payments ?? 0).toLocaleString('en-IN')}`],
          ['Invoices raised', `₹${Number(data?.totals?.invoices ?? 0).toLocaleString('en-IN')}`],
          ['Things to fix', data?.totals?.exceptions ?? 0],
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
            <div className="mt-1 text-xl font-bold text-ink">{value}</div>
          </Card>
        ))}
      </div>

      <Card>
        <CardTitle>What needs attention ({data?.exceptions?.length ?? 0})</CardTitle>
        <p className="mt-1 text-sm text-ink-soft">
          Each line is one booking where the money recorded in the booking, the payment records and the invoice do not line up.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
              <tr>
                <th className="py-2 pr-3">Booking</th>
                <th className="py-2 pr-3">What we found</th>
                <th className="py-2 pr-3">What we see</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(data?.exceptions || []).map((row: any, index: number) => (
                <tr key={`${row.bookingId}-${row.type}-${index}`}>
                  <td className="py-2 pr-3 font-semibold text-ink">{row.bookingNumber || 'Booking'}</td>
                  <td className="py-2 pr-3 text-ink-soft">{describeProblem(row.type)}</td>
                  <td className="py-2 pr-3 text-xs text-ink-mute">
                    {row.invoiceNumber ? `Invoice ${row.invoiceNumber}. ` : ''}
                    {row.bookingPaid !== undefined ? `Booking says ₹${Number(row.bookingPaid).toLocaleString('en-IN')}. ` : ''}
                    {row.ledgerPaid !== undefined ? `Payments say ₹${Number(row.ledgerPaid).toLocaleString('en-IN')}. ` : ''}
                    {row.invoicePaid !== undefined ? `Invoice says ₹${Number(row.invoicePaid).toLocaleString('en-IN')}.` : ''}
                  </td>
                  <td className="py-2">
                    <Button size="sm" variant="secondary" loading={loading} onClick={() => void repair(row)}>
                      Put it right
                    </Button>
                  </td>
                </tr>
              ))}
              {(!data?.exceptions || data.exceptions.length === 0) && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-ink-mute">
                    Everything matches for this day.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardTitle>Earlier checks ({runs.length})</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {runs.map((run) => (
            <li key={run._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3">
              <span className="text-ink">{run.date ? new Date(run.date).toLocaleDateString() : '—'}</span>
              <span className="text-ink-soft">
                {run.totals?.exceptions ?? 0} thing(s) needed attention
              </span>
              <span className="text-xs text-ink-mute">
                {run.createdAt ? new Date(run.createdAt).toLocaleString() : ''}
              </span>
            </li>
          ))}
          {runs.length === 0 && <li className="text-ink-mute">No earlier checks yet.</li>}
        </ul>
      </Card>
    </div>
  );
}
