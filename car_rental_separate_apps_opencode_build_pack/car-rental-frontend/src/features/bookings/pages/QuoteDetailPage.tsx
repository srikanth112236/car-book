import { useState } from 'react';
import { Link, useParams, useLocation } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useQuote, useQuoteStatus, useSendQuoteEmail } from '@/features/bookings/hooks/useBookings';
import { QUOTE_TRANSITIONS } from '@/features/bookings/api/bookings.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { Icon } from '@/shared/components/ui/Icon';
import { useToast } from '@/shared/components/feedback/Toast';
import { PrintableQuoteModal } from '@/features/bookings/components/PrintableQuoteModal';

export function QuoteDetailPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const isSales = location.pathname.startsWith('/sales');
  const leadsBasePath = isSales ? '/sales/leads' : '/admin/leads';
  const bookingsBasePath = isSales ? '/sales/bookings' : '/admin/bookings';
  const can = useCan();
  const toast = useToast();

  const { data: quote, isLoading, error, refetch } = useQuote(id);
  const { mutate: setStatus, isPending: savingStatus } = useQuoteStatus();
  const { mutate: sendEmail, isPending: sendingEmail } = useSendQuoteEmail();

  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  if (!can('quotes.view')) return <AccessDenied permission="quotes.view" />;
  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!quote) return <ErrorState error={new Error('Quote not found')} />;

  const trip = quote.trip || {};
  const customer = quote.customer;
  const lead = quote.lead;
  const next = QUOTE_TRANSITIONS[quote.status] ?? [];

  const publicPortalUrl = ((quote as any).publicUrl as string | undefined) ||
    `${window.location.origin}/quotes/view/${quote._id}${(quote as any).publicToken ? `?token=${encodeURIComponent((quote as any).publicToken)}` : ''}`;

  const handleCopyPortalLink = () => {
    navigator.clipboard.writeText(publicPortalUrl);
    setCopiedLink(true);
    toast('Customer self-service quote link copied to clipboard!', 'ok');
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleSendEmail = () => {
    const recipientEmail = customer?.email || lead?.email;
    if (!recipientEmail) {
      toast('No email address found for this customer or lead.', 'danger');
      return;
    }
    sendEmail({ id: quote._id, email: recipientEmail });
  };

  /**
   * WhatsApp sharing logic — fully implemented with pre-formatted quote details and online approval link.
   * Note: The UI button is hidden per current instructions, ready to be displayed whenever requested.
   */
  const handleShareWhatsApp = () => {
    const clientPhone = customer?.phone || lead?.phone;
    if (!clientPhone) {
      toast('No phone number found for this customer to send WhatsApp message.', 'danger');
      return;
    }
    const cleanPhone = clientPhone.replace(/[^0-9]/g, '');
    const clientName = customer?.name || lead?.name || 'Customer';
    const message = `Hello ${clientName}, here is your quotation ${quote.quoteNumber} for ${quote.vehicleCategory} from WheelHouse Rentals. Total: ₹${Number(quote.total).toLocaleString('en-IN')} (incl. GST). View & approve online: ${publicPortalUrl}`;
    const whatsappUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
    window.open(whatsappUrl, '_blank');
  };

  // Formatted date values
  const pickupDateFormatted = trip.pickupDate
    ? new Date(trip.pickupDate).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Not specified';
  const returnDateFormatted = trip.returnDate
    ? new Date(trip.returnDate).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Not specified';

  const validityFormatted = quote.validityUntil
    ? new Date(quote.validityUntil).toLocaleDateString('en-IN', { dateStyle: 'medium' })
    : null;

  return (
    <div className="space-y-6">
      {/* Header & Primary Actions */}
      <PageHeader
        title={quote.quoteNumber}
        description={`Commercial quotation • Status: ${quote.status} • Server-calculated rate estimate`}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            {/* Status transitions */}
            {can('quotes.create') &&
              next.map((s) => (
                <Button
                  key={s}
                  variant="secondary"
                  size="sm"
                  disabled={savingStatus}
                  onClick={() => setStatus({ id: quote._id, status: s })}
                >
                  Mark {s}
                </Button>
              ))}

            {/* Direct Communication Action 1: Send via Email */}
            {can('quotes.create') && (
              <Button
                variant="secondary"
                size="sm"
                disabled={sendingEmail}
                onClick={handleSendEmail}
                title={`Send branded quotation to ${customer?.email || lead?.email || 'customer'}`}
              >
                <Icon name="bell" className="mr-1.5 h-3.5 w-3.5 text-brand-600" />
                {sendingEmail ? 'Sending Email...' : 'Send via Email'}
              </Button>
            )}

            {/* Direct Communication Action 2: Download / Print Branded PDF Quote */}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPrintModalOpen(true)}
              title="Print or save official corporate quotation as PDF"
            >
              <Icon name="reports" className="mr-1.5 h-3.5 w-3.5 text-slate-600" />
              Download / Print PDF
            </Button>

            {/* Direct Communication Action 3: Share via WhatsApp */}
            {/* Note: Fully implemented logic, button hidden in UI per request */}
            <Button
              variant="secondary"
              size="sm"
              onClick={handleShareWhatsApp}
              className="hidden bg-emerald-600 text-white hover:bg-emerald-700"
              title="Share quotation via WhatsApp"
            >
              <Icon name="dot" className="mr-1.5 h-3.5 w-3.5 text-emerald-300" />
              Share via WhatsApp
            </Button>

            {/* Public Link Copy Button */}
            <Button
              variant="secondary"
              size="sm"
              onClick={handleCopyPortalLink}
              title="Copy customer self-service review and approval link"
            >
              <Icon name="booking" className="mr-1.5 h-3.5 w-3.5 text-slate-600" />
              {copiedLink ? 'Copied Link!' : 'Copy Customer Link'}
            </Button>

            {/* Convert to Booking CTA */}
            {can('bookings.create') && quote.status !== 'Converted' && (
              <Link to={`${bookingsBasePath}/new?quoteId=${quote._id}`}>
                <Button size="sm" className="bg-brand-600 hover:bg-brand-700 text-white font-semibold">
                  Convert to booking
                </Button>
              </Link>
            )}
          </span>
        }
      />

      {/* Quote Validity & Status Alert Banner */}
      {validityFormatted && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50/70 p-3.5 text-xs text-brand-900">
          <div className="flex items-center gap-2">
            <span className="font-bold text-brand-700">⏱ Quote Validity:</span>
            <span>This quotation pricing is locked and valid until <strong>{validityFormatted}</strong>.</span>
          </div>
          <a
            href={publicPortalUrl}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-brand-700 hover:underline flex items-center gap-1"
          >
            Preview Customer Portal View →
          </a>
        </div>
      )}

      {/* 4 Comprehensive Information Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Card 1: Customer Profile & Corporate Identity */}
        <Card className="flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-line pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Icon name="crm" className="h-4 w-4 text-brand-600" />
                Customer & Corporate Details
              </CardTitle>
              {customer?.savedKyc?.status === 'verified' ? (
                <span className="inline-flex items-center rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200">
                  KYC Verified
                </span>
              ) : (
                <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700 border border-amber-200">
                  KYC Pending
                </span>
              )}
            </div>

            {customer ? (
              <dl className="mt-4 space-y-3 text-xs">
                <div className="flex justify-between gap-4">
                  <dt className="text-ink-mute">Customer Name</dt>
                  <dd className="font-bold text-ink text-right">{customer.name}</dd>
                </div>
                {customer.customerNumber && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-mute">Customer ID</dt>
                    <dd className="font-mono text-ink text-right">{customer.customerNumber}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-4">
                  <dt className="text-ink-mute">Contact Phone</dt>
                  <dd className="font-medium text-right">
                    <a href={`tel:${customer.phone}`} className="text-brand-700 hover:underline">
                      {customer.phone || '—'}
                    </a>
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-ink-mute">Email Address</dt>
                  <dd className="font-medium text-right">
                    <a href={`mailto:${customer.email}`} className="text-brand-700 hover:underline">
                      {customer.email || '—'}
                    </a>
                  </dd>
                </div>
                {customer.corporateGst?.gstin && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-mute">Corporate GSTIN</dt>
                    <dd className="font-mono font-bold text-slate-800 text-right">
                      {customer.corporateGst.gstin}
                    </dd>
                  </div>
                )}
                {customer.corporateGst?.legalName && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-mute">Legal Entity</dt>
                    <dd className="font-medium text-slate-700 text-right">{customer.corporateGst.legalName}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-4">
                  <dt className="text-ink-mute">Billing Address</dt>
                  <dd className="text-ink text-right max-w-xs">{customer.address || '—'}</dd>
                </div>
              </dl>
            ) : lead ? (
              <div className="mt-4 space-y-2 text-xs">
                <p className="text-ink-mute italic">
                  Quotation generated directly from CRM lead prospect (unregistered customer account):
                </p>
                <div className="flex justify-between py-1 border-b border-line">
                  <span className="text-ink-mute">Prospect Name</span>
                  <span className="font-bold text-ink">{lead.name || '—'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-line">
                  <span className="text-ink-mute">Phone</span>
                  <span className="font-medium text-brand-700">{lead.phone || '—'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-line">
                  <span className="text-ink-mute">Email</span>
                  <span className="font-medium text-brand-700">{lead.email || '—'}</span>
                </div>
              </div>
            ) : (
              <p className="mt-4 text-xs text-ink-mute italic">No linked customer record attached to this quote.</p>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-line flex justify-end">
            <Link to="/admin/customers" className="text-xs font-semibold text-brand-700 hover:underline">
              View CRM Customer Directory →
            </Link>
          </div>
        </Card>

        {/* Card 2: Lead Context & Assigned Sales Executive */}
        <Card className="flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-line pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Icon name="booking" className="h-4 w-4 text-brand-600" />
                Originating Lead & Sales Owner
              </CardTitle>
              {lead && (
                <Link
                  to={`${leadsBasePath}/${lead._id}`}
                  className="font-mono text-xs font-bold text-brand-700 hover:underline px-2 py-0.5 rounded bg-brand-50 border border-brand-200"
                >
                  {lead.leadNumber} ↗
                </Link>
              )}
            </div>

            <dl className="mt-4 space-y-3 text-xs">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-mute">Assigned Sales Executive</dt>
                <dd className="font-bold text-slate-900 text-right">
                  {lead?.assignedUser?.name || 'Unassigned (General Pool)'}
                </dd>
              </div>
              {lead?.assignedUser?.email && (
                <div className="flex justify-between gap-4">
                  <dt className="text-ink-mute">Executive Email</dt>
                  <dd className="text-ink-soft text-right">{lead.assignedUser.email}</dd>
                </div>
              )}
              {lead?.assignedUser?.role && (
                <div className="flex justify-between gap-4">
                  <dt className="text-ink-mute">Role</dt>
                  <dd className="font-mono text-xs text-right text-slate-600">{lead.assignedUser.role}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <dt className="text-ink-mute">Trip Type</dt>
                <dd className="font-medium text-right">{lead?.tripType || 'Daily Rental'}</dd>
              </div>
              {lead?.passengers && (
                <div className="flex justify-between gap-4">
                  <dt className="text-ink-mute">Passengers</dt>
                  <dd className="font-medium text-right">{lead.passengers} Passengers</dd>
                </div>
              )}
              {lead?.notes && (
                <div className="mt-2 pt-2 border-t border-line">
                  <dt className="text-ink-mute mb-1">Inquiry / Lead Notes</dt>
                  <dd className="bg-slate-50 p-2.5 rounded-lg text-slate-700 italic border border-slate-200">
                    "{lead.notes}"
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {lead && (
            <div className="mt-4 pt-3 border-t border-line flex justify-end">
              <Link to={`/admin/leads/${lead._id}`} className="text-xs font-semibold text-brand-700 hover:underline">
                Open Lead Overview ({lead.leadNumber}) →
              </Link>
            </div>
          )}
        </Card>

        {/* Card 3: Trip Schedule & Rental Fleet Details */}
        <Card>
          <div className="flex items-center justify-between border-b border-line pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Icon name="fleet" className="h-4 w-4 text-brand-600" />
              Trip Schedule & Rental Terms
            </CardTitle>
            <StatusBadge status={quote.status} />
          </div>

          <dl className="mt-4 space-y-3 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-ink-mute">Route / Itinerary</dt>
              <dd className="font-bold text-ink text-right">
                {[trip.pickup, trip.drop].filter(Boolean).join(' → ') || 'Designated Hub'}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-mute">Vehicle Category</dt>
              <dd className="font-bold text-brand-700 text-right">{quote.vehicleCategory}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-mute">Service Mode</dt>
              <dd className="font-semibold text-slate-800 text-right">
                {quote.withDriver ? 'Chauffeur-Driven' : 'Self-Drive 24 Hr Freedom Unlimited'}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-mute">Scheduled Pickup</dt>
              <dd className="font-medium text-slate-800 text-right">{pickupDateFormatted}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-mute">Scheduled Return</dt>
              <dd className="font-medium text-slate-800 text-right">{returnDateFormatted}</dd>
            </div>
            {quote.branch?.name && (
              <div className="flex justify-between gap-4">
                <dt className="text-ink-mute">Operations Hub</dt>
                <dd className="font-medium text-slate-800 text-right">{quote.branch.name} ({quote.branch.city})</dd>
              </div>
            )}
            <div className="flex justify-between gap-4">
              <dt className="text-ink-mute">Quotation Generated</dt>
              <dd className="text-slate-600 text-right">
                {new Date(quote.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
              </dd>
            </div>
          </dl>
        </Card>

        {/* Card 4: Itemized Pricing & Commercials */}
        <Card>
          <div className="flex items-center justify-between border-b border-line pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Icon name="finance" className="h-4 w-4 text-brand-600" />
              Itemized Pricing Breakdown
            </CardTitle>
            <span className="text-xs text-ink-mute font-mono">INR (₹)</span>
          </div>

          <ul className="mt-4 space-y-2 text-xs">
            {quote.lineItems.map((l, i) => (
              <li key={i} className="flex justify-between gap-4 py-1 border-b border-slate-100">
                <span className="text-ink-soft">{l.label}</span>
                <span className="font-semibold text-slate-900">₹{Number(l.amount).toLocaleString('en-IN')}</span>
              </li>
            ))}
          </ul>

          <dl className="mt-4 space-y-1.5 border-t border-line pt-3 text-xs">
            <div className="flex justify-between">
              <dt className="text-ink-mute">Subtotal</dt>
              <dd className="font-medium">₹{quote.subtotal.toLocaleString('en-IN')}</dd>
            </div>
            {quote.discount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>Discount</dt>
                <dd className="font-medium">−₹{quote.discount.toLocaleString('en-IN')}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-ink-mute">GST / Tax (18%)</dt>
              <dd className="font-medium">₹{quote.tax.toLocaleString('en-IN')}</dd>
            </div>
            <div className="flex justify-between text-base font-black border-t border-slate-900 pt-2 text-slate-900">
              <dt>Grand Total (Net)</dt>
              <dd className="text-brand-700">₹{quote.total.toLocaleString('en-IN')}</dd>
            </div>
          </dl>
        </Card>
      </div>

      {/* Printable Quote PDF Modal */}
      {printModalOpen && (
        <PrintableQuoteModal
          open={printModalOpen}
          onClose={() => setPrintModalOpen(false)}
          quote={quote}
        />
      )}
    </div>
  );
}
