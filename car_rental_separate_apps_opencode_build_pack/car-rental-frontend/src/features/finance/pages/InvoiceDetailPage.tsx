import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useCan } from '@/app/permissions';
import { useAuthStore } from '@/app/store';
import { invoicesApi } from '@/features/finance/api/finance.api';
import { settingsApi } from '@/features/settings/api/settings.api';
import { InvoiceDocument } from '@/features/finance/components/InvoiceDocument';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { downloadElementAsPdf } from '@/lib/pdf-utils';

export function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const userId = useAuthStore((s) => s.user?.companyName);

  const {
    data: invoice,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => invoicesApi.get(String(id)),
    enabled: Boolean(id) && can('invoices.view'),
  });

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      try {
        return await settingsApi.get();
      } catch {
        return null;
      }
    },
    enabled: can('settings.manage') || can('invoices.view'),
  });

  if (!can('invoices.view')) return <AccessDenied permission="invoices.view" />;
  if (!id) return <ErrorState error={new Error('No invoice was selected.')} />;
  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (error || !invoice) return <ErrorState error={error || new Error('We could not find this invoice.')} onRetry={() => void refetch()} />;

  // Company header comes from saved settings only. Never invent a GSTIN,
  // address or contact — leave the field out when it has not been set.
  const company = {
    name: String(settings?.companyName ?? userId ?? 'Your business'),
    logoUrl: typeof settings?.logoUrl === 'string' ? settings.logoUrl : undefined,
    address: typeof settings?.address === 'string' ? settings.address : undefined,
    contactEmail: typeof settings?.contactEmail === 'string' ? settings.contactEmail : undefined,
    contactPhone: typeof settings?.contactPhone === 'string' ? settings.contactPhone : undefined,
    taxId: typeof settings?.taxId === 'string' ? settings.taxId : undefined,
    currency: 'INR',
  };

  const customerName =
    (invoice as any).customerName ||
    (invoice as any).customer?.name ||
    'Customer';

  return (
    <div className="space-y-5">
      <PageHeader
        title={invoice.invoiceNumber}
        description={
          (invoice as any).invoiceKind === 'corporate_monthly'
            ? `Corporate monthly invoice${(invoice as any).billingPeriod ? ` · ${(invoice as any).billingPeriod}` : ''}`
            : 'Tax invoice'
        }
        actions={
          <div className="flex items-center gap-2 print:hidden">
            <Button
              onClick={() =>
                downloadElementAsPdf(
                  'tax-invoice-document-paper-container',
                  `${invoice.invoiceNumber}.pdf`,
                  `Invoice ${invoice.invoiceNumber}`,
                )
              }
            >
              Download PDF
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              Print
            </Button>
          </div>
        }
      />
      <InvoiceDocument
        invoice={invoice}
        company={company}
        customerName={customerName}
        customerLink={invoice.customerId ? `/admin/customers/${invoice.customerId}` : undefined}
      />
    </div>
  );
}
