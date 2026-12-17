import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCan } from '@/app/permissions';
import { api, ApiError } from '@/lib/api-client';
import { inr, fmtDate } from '@/lib/format';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';

interface CorporateBillingInvoiceRow {
  _id: string;
  invoiceNumber: string;
  total: number;
  status: string;
  issuedAt?: string;
  dueDate?: string;
  bookingCount: number;
}

interface CorporateBillingCustomerRow {
  customerId: string | null;
  customerName: string;
  gstin?: string | null;
  bookingCount: number;
  unbilledCount: number;
  billedCount: number;
  unbilled: {
    subtotal: number;
    discount: number;
    tax: number;
    total: number;
    lineItems: Array<{
      bookingId: string;
      bookingNumber: string;
      label: string;
      amount: number;
      tax: number;
      total: number;
    }>;
  };
  billedTotal: number;
  invoices: CorporateBillingInvoiceRow[];
}

interface CorporateBillingSummary {
  period: string;
  customers: CorporateBillingCustomerRow[];
  totals: {
    customers: number;
    bookings: number;
    unbilledBookings: number;
    unbilledTotal: number;
    billedTotal: number;
  };
}

export function CorporateBillingPage() {
  const can = useCan();
  const toast = useToast();
  const qc = useQueryClient();
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['corporate-billing', period],
    queryFn: () =>
      api<CorporateBillingSummary>(
        `/corporate-billing/summary?period=${encodeURIComponent(period)}`,
      ),
    enabled: Boolean(period) && can('invoices.view'),
  });
  const generate = useMutation({
    mutationFn: (customerId: string) =>
      api<any>('/corporate-billing/generate', {
        method: 'POST',
        body: { customerId, period },
      }),
    onSuccess: async (invoice: any) => {
      toast(`Corporate invoice ${invoice?.invoiceNumber ?? ''} generated for ${period}`, 'ok');
      await qc.invalidateQueries({ queryKey: ['corporate-billing'] });
      await qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (err: unknown) =>
      toast(err instanceof ApiError ? err.message : 'Could not generate corporate invoice', 'danger'),
  });

  if (!can('invoices.view')) return <AccessDenied permission="invoices.view" />;

  const canGenerate = can('invoices.manage');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Corporate monthly billing"
        description="Consolidate a corporate customer's unbilled bookings into one GST invoice for the month. Bookings already invoiced are never billed twice."
        actions={
          <div className="flex items-end gap-2">
            <div>
              <label htmlFor="corp-billing-period" className="field-label">Billing month</label>
              <Input
                id="corp-billing-period"
                type="month"
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
                className="w-44"
              />
            </div>
          </div>
        }
      />

      {isLoading && <Skeleton className="h-64 w-full" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}

      {data && !isLoading && !error && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="p-4" data-testid="corporate-total-customers">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Corporate customers</p>
              <p className="mt-1 text-2xl font-bold text-ink">{data.totals.customers}</p>
            </Card>
            <Card className="p-4" data-testid="corporate-total-bookings">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Bookings in month</p>
              <p className="mt-1 text-2xl font-bold text-ink">{data.totals.bookings}</p>
            </Card>
            <Card className="p-4" data-testid="corporate-total-unbilled">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Unbilled bookings</p>
              <p className="mt-1 text-2xl font-bold text-ink">{data.totals.unbilledBookings}</p>
            </Card>
            <Card className="p-4" data-testid="corporate-total-amount">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Unbilled amount</p>
              <p className="mt-1 text-2xl font-bold text-brand-700">{inr(data.totals.unbilledTotal)}</p>
            </Card>
          </div>

          {data.customers.length === 0 ? (
            <Card className="p-6 text-center" data-testid="corporate-billing-empty">
              <CardTitle>No corporate bookings in {data.period}</CardTitle>
              <p className="mt-1 text-sm text-ink-soft">
                Corporate and employee-transport bookings scheduled in this month will appear here for
                consolidated monthly invoicing.
              </p>
            </Card>
          ) : (
            <div className="space-y-4">
              {data.customers.map((row) => {
                const key = row.customerId ?? 'unassigned';
                return (
                  <Card key={key} data-testid={`corporate-customer-${key}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <CardTitle>{row.customerName}</CardTitle>
                          {row.unbilledCount > 0 ? (
                            <Badge tone="warn">{row.unbilledCount} unbilled</Badge>
                          ) : (
                            <Badge tone="ok">Fully invoiced</Badge>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-ink-mute">
                          {row.bookingCount} booking{row.bookingCount === 1 ? '' : 's'} in {data.period}
                          {row.gstin ? ` · GSTIN ${row.gstin}` : ''}
                        </p>
                      </div>
                      <div className="text-right">
                        <div
                          className="text-lg font-bold text-ink"
                          data-testid={`corporate-unbilled-total-${key}`}
                        >
                          {inr(row.unbilled.total)}
                        </div>
                        <p className="text-xs text-ink-mute">
                          {row.unbilledCount} unbilled · {row.billedCount} billed
                        </p>
                      </div>
                    </div>

                    {row.unbilled.lineItems.length > 0 && (
                      <ul className="mt-3 space-y-1.5 rounded-lg border border-line bg-slate-50 p-3 text-xs">
                        {row.unbilled.lineItems.map((line) => (
                          <li
                            key={line.bookingId || line.bookingNumber}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <span className="text-ink-soft">{line.label}</span>
                            <span className="font-semibold text-ink">{inr(line.total)}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {row.unbilled.lineItems.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-4 text-xs text-ink-mute">
                        <span>Subtotal {inr(row.unbilled.subtotal)}</span>
                        <span>Discount {inr(row.unbilled.discount)}</span>
                        <span>GST {inr(row.unbilled.tax)}</span>
                        <span className="font-semibold text-ink">
                          Invoice total {inr(row.unbilled.total)}
                        </span>
                      </div>
                    )}

                    {row.invoices.length > 0 && (
                      <div className="mt-3 border-t border-line pt-3">
                        <p className="text-xs font-bold uppercase tracking-wide text-ink-mute">
                          Issued corporate invoices
                        </p>
                        <ul className="mt-1.5 space-y-1 text-sm">
                          {row.invoices.map((invoice) => (
                            <li
                              key={invoice._id}
                              className="flex flex-wrap items-center justify-between gap-2"
                            >
                              <Link
                                to={`/admin/invoices/${invoice._id}`}
                                data-testid={`corporate-invoice-link-${invoice._id}`}
                                className="font-semibold text-brand-700 hover:underline"
                              >
                                {invoice.invoiceNumber}
                              </Link>
                              <span className="text-xs text-ink-mute">
                                {invoice.bookingCount} booking{invoice.bookingCount === 1 ? '' : 's'} ·{' '}
                                {inr(invoice.total)} · {invoice.status}
                                {invoice.issuedAt ? ` · issued ${fmtDate(invoice.issuedAt)}` : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                      <span className="text-xs text-ink-mute">
                        {row.customerId
                          ? `One consolidated GST invoice covers every unbilled booking above for ${data.period}.`
                          : 'Assign these bookings to a customer before invoicing.'}
                      </span>
                      <Button
                        size="sm"
                        data-testid={`generate-corporate-invoice-${key}`}
                        disabled={!row.customerId || row.unbilledCount === 0 || !canGenerate}
                        loading={generate.isPending && generate.variables === row.customerId}
                        onClick={() => row.customerId && generate.mutate(row.customerId)}
                      >
                        Generate monthly invoice
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
