import { Link } from 'react-router-dom';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { inr, fmtDate } from '@/lib/format';
import { isSafeImageUrl } from '@/shared/utils/safe-url';
import type { Invoice } from '@/features/finance/types';

export interface InvoiceCompany {
  name: string;
  logoUrl?: string;
  address?: string;
  contactEmail?: string;
  contactPhone?: string;
  taxId?: string;
  currency?: string;
}

/**
 * Print-ready invoice. Used by the admin detail page (and reusable anywhere).
 * Company header carries the uploaded logo with a brand fallback.
 */
export function InvoiceDocument({
  invoice,
  company,
  customerName,
  customerLink,
}: {
  invoice: Invoice;
  company: InvoiceCompany;
  customerName?: string;
  customerLink?: string;
}) {
  const appName = import.meta.env.VITE_APP_NAME ?? 'WheelHouse Ops';
  // Phase 5 harden: only https:/blob:/data:image/ logos render.
  const safeLogo = isSafeImageUrl(company.logoUrl) ? company.logoUrl : undefined;

  return (
    <div id="tax-invoice-document-paper-container" className="overflow-hidden rounded-xl border border-line bg-white shadow-card print:rounded-none print:border-0 print:shadow-none">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-4 border-brand-600 bg-[#0b3f3a] p-5 text-white md:p-7 print:bg-white print:text-black">
        <div className="flex items-center gap-3">
          {safeLogo ? (
            <img
              src={safeLogo}
              alt={`${company.name} logo`}
              className="h-12 w-12 rounded-lg bg-white object-contain p-1"
              onError={(e) => {
                (e.target as HTMLImageElement).style.display = 'none';
              }}
            />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-white text-xl font-black text-brand-700">
              {(company.name || appName).charAt(0)}
            </span>
          )}
          <div>
            <p className="text-lg font-black tracking-tight">{company.name}</p>
            {company.address && <p className="max-w-xs text-xs opacity-80">{company.address}</p>}
            <p className="text-xs opacity-80">
              {[company.contactPhone, company.contactEmail].filter(Boolean).join(' · ')}
              {company.taxId ? ` · GSTIN ${company.taxId}` : ''}
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-xs font-semibold uppercase tracking-widest opacity-70">Invoice</p>
          <p className="font-mono text-xl font-bold">{invoice.invoiceNumber}</p>
          <div className="mt-1">
            <StatusBadge status={invoice.status} />
          </div>
        </div>
      </div>

      {/* Meta */}
      <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-3 md:p-7">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-ink-mute">Billed to</p>
          <p className="mt-1 font-semibold text-ink">
            {customerLink ? (
              <Link to={customerLink} className="text-brand-700 hover:underline print:text-black print:no-underline">
                {customerName ?? invoice.customerId ?? '—'}
              </Link>
            ) : (
              (customerName ?? invoice.customerId ?? '—')
            )}
          </p>
          {invoice.bookingId && (
            <p className="text-xs text-ink-mute">
              Booking{' '}
              <Link to={`/admin/bookings/${invoice.bookingId}`} className="font-medium text-brand-700 hover:underline print:text-black print:no-underline">
                {invoice.bookingId.slice(-6).toUpperCase()}
              </Link>
            </p>
          )}
        </div>
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-ink-mute">Issued</p>
          <p className="mt-1 font-semibold text-ink">{fmtDate(invoice.issuedAt)}</p>
        </div>
        <div className="sm:text-right">
          <p className="text-xs font-bold uppercase tracking-wide text-ink-mute">Amount due</p>
          <p className="mt-1 text-2xl font-black text-danger">{inr(invoice.balance)}</p>
        </div>
      </div>

      {/* Lines */}
      <div className="overflow-x-auto px-5 md:px-7">
        <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
          <thead>
            <tr className="border-y border-line text-xs uppercase tracking-wide text-ink-mute">
              <th scope="col" className="py-2.5 pr-3 font-bold">Description</th>
              <th scope="col" className="py-2.5 text-right font-bold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {(invoice.lineItems ?? []).map((l, i) => (
              <tr key={i} className="border-b border-line/60 last:border-0">
                <td className="py-2.5 pr-3 text-ink">{l.label}</td>
                <td className="py-2.5 text-right font-medium">{inr(l.amount)}</td>
              </tr>
            ))}
            {(!invoice.lineItems || invoice.lineItems.length === 0) && (
              <tr>
                <td colSpan={2} className="py-4 text-center text-sm text-ink-mute">No line items.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Totals */}
      <div className="flex justify-end p-5 md:p-7 md:pt-4">
        <dl className="w-full max-w-xs space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-ink-mute">Subtotal</dt><dd>{inr(invoice.subtotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-mute">Discount</dt><dd>−{inr(invoice.discount)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-mute">Tax</dt><dd>{inr(invoice.tax)}</dd></div>
          <div className="flex justify-between border-t border-line pt-2 text-base font-black"><dt>Total</dt><dd>{inr(invoice.total)}</dd></div>
          <div className="flex justify-between text-ok"><dt>Paid</dt><dd className="font-semibold">{inr(invoice.paid)}</dd></div>
          <div className="flex justify-between text-base font-black text-danger"><dt>Balance</dt><dd>{inr(invoice.balance)}</dd></div>
        </dl>
      </div>

      <p className="border-t border-line bg-[#f7f9f8] px-5 py-3 text-center text-xs text-ink-mute md:px-7 print:bg-white">
        Computer-generated invoice · {company.name} · Thank you for riding with us
      </p>
    </div>
  );
}
