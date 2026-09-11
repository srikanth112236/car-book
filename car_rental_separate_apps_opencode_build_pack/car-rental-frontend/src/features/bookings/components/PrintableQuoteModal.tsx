import { useRef } from 'react';
import type { Quote } from '@/features/bookings/types';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';

interface PrintableQuoteModalProps {
  open: boolean;
  onClose: () => void;
  quote: Quote;
}

export function PrintableQuoteModal({ open, onClose, quote }: PrintableQuoteModalProps) {
  const printContentRef = useRef<HTMLDivElement>(null);

  const handlePrint = () => {
    window.print();
  };

  const trip = quote.trip || {};
  const customer = quote.customer;
  const lead = quote.lead;
  const company = quote.company || {
    companyName: 'WheelHouse Ops Car Rentals',
    address: 'RGIA Airport Hub & Hitec City Operations Desk, Hyderabad, TS',
    contactEmail: 'rentals@wheelhouse.in',
    contactPhone: '+91 98480 22334',
    taxId: '36AAACW1234F1ZP',
    currency: 'INR',
  };

  const clientName = customer?.name || lead?.name || 'Valued Customer';
  const clientPhone = customer?.phone || lead?.phone || '—';
  const clientEmail = customer?.email || lead?.email || '—';
  const clientAddress = customer?.address || '—';
  const clientGst = customer?.corporateGst?.gstin || 'Unregistered / B2C';

  const pickupDateFormatted = trip.pickupDate
    ? new Date(trip.pickupDate).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : 'As scheduled with desk';
  const returnDateFormatted = trip.returnDate
    ? new Date(trip.returnDate).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : 'As scheduled with desk';

  const issueDate = new Date(quote.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  const validUntil = quote.validityUntil
    ? new Date(quote.validityUntil).toLocaleDateString('en-IN', { dateStyle: 'medium' })
    : 'Valid for 7 days from issue';

  return (
    <Modal open={open} onClose={onClose} title={`Print Quotation - ${quote.quoteNumber}`} wide>
      <div className="space-y-4">
        {/* Top Control Bar (Hidden when printing) */}
        <div className="flex items-center justify-between border-b border-line pb-3 print:hidden">
          <div className="text-xs text-ink-mute">
            Print preview of formal estimate for corporate procurement & billing.
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={handlePrint} className="bg-brand-600 hover:bg-brand-700 text-white font-semibold shadow-xs">
              <Icon name="reports" className="mr-1.5 h-3.5 w-3.5" />
              Print / Save as PDF
            </Button>
            <Button variant="secondary" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>

        {/* Printable Letterhead Document */}
        <div
          ref={printContentRef}
          className="rounded-lg border border-line bg-white p-6 sm:p-8 text-slate-900 shadow-sm print:border-none print:p-0 print:shadow-none font-sans text-xs leading-relaxed"
        >
          {/* Header & Logo */}
          <div className="flex flex-col sm:flex-row justify-between items-start border-b-2 border-slate-900 pb-4 gap-4">
            <div>
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-md bg-slate-900 flex items-center justify-center text-white font-black text-sm">
                  WH
                </div>
                <h1 className="text-xl font-black tracking-tight text-slate-900">
                  {company.companyName || 'WheelHouse Ops Fleet'}
                </h1>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 max-w-sm">
                {company.address || 'Premium Self-Drive & Chauffeur Fleet Operations'}
              </p>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-slate-600">
                <span>Tel: <strong>{company.contactPhone || '+91 98480 22334'}</strong></span>
                <span>Email: <strong>{company.contactEmail || 'desk@wheelhouse.in'}</strong></span>
                {company.taxId && <span>GSTIN: <strong>{company.taxId}</strong></span>}
              </div>
            </div>

            <div className="text-left sm:text-right">
              <span className="inline-block px-2.5 py-1 rounded bg-slate-100 text-slate-800 font-bold tracking-wider uppercase text-[10px]">
                OFFICIAL QUOTATION
              </span>
              <h2 className="text-lg font-black text-slate-900 mt-1">{quote.quoteNumber}</h2>
              <p className="text-[11px] text-slate-500">Date: <strong>{issueDate}</strong></p>
              <p className="text-[11px] text-amber-700 font-semibold">Valid Until: <strong>{validUntil}</strong></p>
            </div>
          </div>

          {/* Client & Booking Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 my-5 py-3 border-b border-slate-200">
            <div>
              <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                Client / Invoiced To
              </h3>
              <p className="text-sm font-bold text-slate-900">{clientName}</p>
              {customer?.corporateGst?.legalName && customer.corporateGst.legalName !== clientName && (
                <p className="text-xs text-slate-600">{customer.corporateGst.legalName}</p>
              )}
              <p className="text-xs text-slate-700 mt-0.5">{clientAddress}</p>
              <p className="text-xs text-slate-700">Phone: {clientPhone}</p>
              <p className="text-xs text-slate-700">Email: {clientEmail}</p>
              <p className="text-xs text-slate-800 font-medium mt-1">GSTIN: {clientGst}</p>
            </div>

            <div>
              <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                Service & Trip Itinerary
              </h3>
              <div className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Vehicle Category:</span>
                  <span className="font-bold text-slate-900">{quote.vehicleCategory}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Rental Mode:</span>
                  <span className="font-semibold text-slate-800">
                    {quote.withDriver ? 'Chauffeur-Driven' : 'Self-Drive Freedom'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Pickup Location:</span>
                  <span className="font-medium text-slate-800">{trip.pickup || 'Designated Hub'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Drop-off Location:</span>
                  <span className="font-medium text-slate-800">{trip.drop || 'Designated Hub'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Pickup Time:</span>
                  <span className="font-medium text-slate-800">{pickupDateFormatted}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Return Time:</span>
                  <span className="font-medium text-slate-800">{returnDateFormatted}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Itemized Commercial Table */}
          <div className="my-5">
            <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
              Commercial Breakdown
            </h3>
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">Description</th>
                  <th className="py-2 px-3 text-right">Amount (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {quote.lineItems?.map((item, idx) => (
                  <tr key={idx}>
                    <td className="py-2 px-3 text-slate-400 font-mono">{idx + 1}</td>
                    <td className="py-2 px-3 font-medium text-slate-800">{item.label}</td>
                    <td className="py-2 px-3 text-right font-medium text-slate-900">
                      ₹{Number(item.amount).toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Financial Totals */}
            <div className="flex justify-end mt-4">
              <div className="w-64 space-y-1.5 text-xs">
                <div className="flex justify-between py-1 border-t border-slate-200">
                  <span className="text-slate-600">Subtotal:</span>
                  <span className="font-medium text-slate-900">₹{Number(quote.subtotal).toLocaleString('en-IN')}</span>
                </div>
                {quote.discount > 0 && (
                  <div className="flex justify-between py-1 text-emerald-700">
                    <span>Promotional Discount:</span>
                    <span className="font-medium">−₹{Number(quote.discount).toLocaleString('en-IN')}</span>
                  </div>
                )}
                <div className="flex justify-between py-1">
                  <span className="text-slate-600">GST / Tax:</span>
                  <span className="font-medium text-slate-900">₹{Number(quote.tax).toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between py-2 border-t-2 border-slate-900 text-sm font-black text-slate-900">
                  <span>Grand Total (Net):</span>
                  <span>₹{Number(quote.total).toLocaleString('en-IN')}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Terms, Payment Instructions & Signature */}
          <div className="mt-8 pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-6 text-[10px] text-slate-600">
            <div>
              <h4 className="font-bold text-slate-800 uppercase tracking-wider mb-1">Payment & Banking Details</h4>
              <p>Bank: <strong>HDFC Bank Ltd</strong> | Current A/C: <strong>50200098498421</strong></p>
              <p>IFSC Code: <strong>HDFC0001629</strong> | Branch: <strong>Hitec City, Hyderabad</strong></p>
              <p>UPI VPA: <strong>wheelhouse@hdfcbank</strong></p>
              <p className="mt-1 text-slate-500 italic">Please quote reference {quote.quoteNumber} during transfer.</p>
            </div>

            <div className="text-left sm:text-right flex flex-col justify-between">
              <div>
                <h4 className="font-bold text-slate-800 uppercase tracking-wider mb-1">Authorized Signatory</h4>
                <p className="text-slate-500">For {company.companyName || 'WheelHouse Ops'}</p>
              </div>
              <div className="mt-6 pt-2 border-t border-dashed border-slate-300 inline-block sm:self-end text-center w-40">
                <span className="text-[9px] text-slate-400">Authorized Signature & Seal</span>
              </div>
            </div>
          </div>

          {/* Standard Terms Footer */}
          <div className="mt-6 pt-3 border-t border-slate-100 text-[9px] text-slate-400 text-center leading-relaxed">
            1. Quotation subject to vehicle availability at time of booking confirmation. 2. Self-drive rentals require valid original driving license & security deposit before vehicle release. 3. Fuel & toll charges subject to standard fair usage.
          </div>
        </div>
      </div>
    </Modal>
  );
}
