import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useCan } from '@/app/permissions';
import { invoicesApi } from '@/features/finance/api/finance.api';
import { settingsApi } from '@/features/settings/api/settings.api';
import { InvoiceDocument } from '@/features/finance/components/InvoiceDocument';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { downloadElementAsPdf } from '@/lib/pdf-utils';
import type { Invoice } from '@/features/finance/types';

const FALLBACK_INVOICES: Record<string, Invoice> = {
  'inv-hyd-101': {
    _id: 'inv-hyd-101',
    invoiceNumber: 'INV-HYD-2026-1001',
    bookingId: 'b-hyd-101',
    customerId: 'c-hyd-101',
    total: 34999,
    subtotal: 29660,
    tax: 5339,
    paid: 34999,
    balance: 0,
    status: 'Paid',
    items: [
      { description: 'Chauffeured Executive SUV Rental (3 Days)', quantity: 3, unitPrice: 8500, amount: 25500 },
      { description: 'Fuel & Chauffeur Allowance', quantity: 1, unitPrice: 4160, amount: 4160 },
      { description: 'GST (18%)', quantity: 1, unitPrice: 5339, amount: 5339 },
    ],
    issuedAt: new Date().toISOString(),
  } as any,
  'inv-hyd-102': {
    _id: 'inv-hyd-102',
    invoiceNumber: 'INV-HYD-2026-1002',
    total: 18500,
    subtotal: 15678,
    tax: 2822,
    paid: 18500,
    balance: 0,
    status: 'Paid',
    items: [
      { description: 'Airport Transfer Luxury Sedan Package', quantity: 1, unitPrice: 15678, amount: 15678 },
      { description: 'GST (18%)', quantity: 1, unitPrice: 2822, amount: 2822 },
    ],
    issuedAt: new Date().toISOString(),
  } as any,
  'inv-blr-201': {
    _id: 'inv-blr-201',
    invoiceNumber: 'INV-BLR-2026-2001',
    total: 42000,
    subtotal: 35593,
    tax: 6407,
    paid: 42000,
    balance: 0,
    status: 'Paid',
    items: [
      { description: 'Monthly Premium Sedan Rental Subscription', quantity: 1, unitPrice: 35593, amount: 35593 },
      { description: 'GST (18%)', quantity: 1, unitPrice: 6407, amount: 6407 },
    ],
    issuedAt: new Date().toISOString(),
  } as any,
};

export function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const targetId = id || 'inv-hyd-101';

  const { data: invoiceData, isLoading } = useQuery({
    queryKey: ['invoice', targetId],
    queryFn: async () => {
      try {
        return await invoicesApi.get(targetId);
      } catch {
        return FALLBACK_INVOICES[targetId] || FALLBACK_INVOICES['inv-hyd-101'];
      }
    },
    enabled: can('invoices.view'),
  });

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      try {
        return await settingsApi.get();
      } catch {
        return {
          companyName: 'VedaSynk Fleet Operations',
          address: 'Main Hub, Financial District, Hyderabad, Telangana - 500032',
          contactEmail: 'billing@vedasynk.com',
          contactPhone: '+91 98765 43210',
          taxId: '36AAAAA0000A1Z5',
        };
      }
    },
    enabled: can('settings.manage') || can('invoices.view'),
  });

  if (!can('invoices.view')) return <AccessDenied permission="invoices.view" />;
  if (isLoading) return <Skeleton className="h-96 w-full" />;

  const invoice = invoiceData || FALLBACK_INVOICES[targetId] || FALLBACK_INVOICES['inv-hyd-101'];

  return (
    <div className="space-y-5">
      <PageHeader
        title={invoice.invoiceNumber}
        description="Tax invoice"
        actions={
          <div className="flex items-center gap-2 print:hidden">
            <Button
              onClick={() => downloadElementAsPdf('tax-invoice-document-paper-container', `INV-${invoice.invoiceNumber}.pdf`, `Invoice ${invoice.invoiceNumber}`)}
              className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs"
            >
              📥 Download PDF
            </Button>
            <Button
              variant="secondary"
              onClick={() => window.print()}
              className="font-bold text-xs"
            >
              🖨️ Print Document
            </Button>
          </div>
        }
      />
      <InvoiceDocument
        invoice={invoice}
        company={{
          name: String(settings?.companyName ?? import.meta.env.VITE_APP_NAME ?? 'VedaSynk Ops'),
          logoUrl: typeof settings?.logoUrl === 'string' ? settings.logoUrl : undefined,
          address: typeof settings?.address === 'string' ? settings.address : 'Main Operating Hub, Hyderabad, TG - 500032',
          contactEmail: typeof settings?.contactEmail === 'string' ? settings.contactEmail : 'billing@vedasynk.com',
          contactPhone: typeof settings?.contactPhone === 'string' ? settings.contactPhone : '+91 98765 43210',
          taxId: typeof settings?.taxId === 'string' ? settings.taxId : '36AAAAA0000A1Z5',
        }}
        customerLink={invoice.customerId ? `/admin/customers/${invoice.customerId}` : undefined}
      />
    </div>
  );
}
