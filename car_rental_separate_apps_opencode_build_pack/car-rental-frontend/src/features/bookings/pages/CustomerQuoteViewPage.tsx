import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useCustomerQuote, useCustomerRespondQuote } from '@/features/bookings/hooks/useBookings';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

export function CustomerQuoteViewPage() {
  const { id } = useParams<{ id: string }>();
  const { data: quote, isLoading, error, refetch } = useCustomerQuote(id);
  const { mutate: respond, isPending: responding } = useCustomerRespondQuote();

  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [acceptedSuccess, setAcceptedSuccess] = useState(false);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-2xl bg-white p-8 rounded-2xl shadow-sm space-y-4">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    );
  }

  if (error || !quote) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 font-sans">
        <div className="w-full max-w-md bg-white p-8 rounded-2xl shadow-sm text-center space-y-4">
          <div className="h-12 w-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto text-xl font-bold">
            !
          </div>
          <h1 className="text-xl font-bold text-slate-900">Quotation Not Found</h1>
          <p className="text-xs text-slate-500">
            This quotation link may have expired or is invalid. Please contact our support team.
          </p>
          <Button variant="secondary" size="sm" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const trip = quote.trip || {};
  const company = quote.company || {
    companyName: 'WheelHouse Ops Car Rentals',
    contactEmail: 'rentals@wheelhouse.in',
    contactPhone: '+91 98480 22334',
    currency: 'INR',
  };
  const customer = quote.customer;

  const isPendingDecision = quote.status === 'Sent' || quote.status === 'Draft';
  const isAccepted = quote.status === 'Accepted' || acceptedSuccess;
  const isRejected = quote.status === 'Rejected';

  const handleAccept = () => {
    if (!id) return;
    respond(
      { id, action: 'accept' },
      {
        onSuccess: () => {
          setAcceptedSuccess(true);
        },
      },
    );
  };

  const handleDecline = () => {
    if (!id) return;
    respond(
      { id, action: 'reject', feedback: feedbackText },
      {
        onSuccess: () => {
          setFeedbackOpen(false);
        },
      },
    );
  };

  return (
    <div className="min-h-screen bg-slate-100/70 text-slate-900 font-sans py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Top Branding Bar */}
        <div className="flex items-center justify-between bg-white rounded-2xl p-4 sm:p-6 shadow-xs border border-slate-200/80">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-brand-600 flex items-center justify-center text-white font-black text-base shadow-xs">
              WH
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900 tracking-tight">
                {company.companyName || 'WheelHouse Ops'}
              </h1>
              <p className="text-xs text-slate-500">Official Rental Quotation</p>
            </div>
          </div>
          <div className="text-right">
            <span className="text-xs font-mono font-semibold text-slate-500 block">Estimate #</span>
            <span className="text-sm sm:text-base font-black text-brand-700 tracking-wide">{quote.quoteNumber}</span>
          </div>
        </div>

        {/* Status Announcement Banner */}
        {isAccepted && (
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 sm:p-5 flex items-start gap-3">
            <div className="h-6 w-6 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0 text-xs font-bold">
              ✓
            </div>
            <div>
              <h2 className="text-sm font-bold text-emerald-900">Quotation Accepted!</h2>
              <p className="text-xs text-emerald-700 mt-0.5">
                Thank you! Our operations concierge has received your approval and is reserving your vehicle. We will contact you shortly with vehicle handover details.
              </p>
            </div>
          </div>
        )}

        {isRejected && (
          <div className="rounded-2xl bg-slate-100 border border-slate-300 p-4 sm:p-5 text-xs text-slate-700">
            <strong>Quotation Closed:</strong> You have declined or requested adjustments for this estimate. Our team has been notified.
          </div>
        )}

        {/* Main Quotation Body */}
        <div className="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden divide-y divide-slate-100">
          {/* Greeting & Client Header */}
          <div className="p-6 sm:p-8 bg-gradient-to-b from-slate-50/50 to-white">
            <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2">
              <div>
                <span className="text-[11px] uppercase tracking-wider font-bold text-brand-600">Prepared For</span>
                <h2 className="text-xl font-bold text-slate-900 mt-0.5">{customer?.name || 'Valued Client'}</h2>
                {customer?.email && <p className="text-xs text-slate-500">{customer.email} • {customer.phone}</p>}
              </div>
              <div className="sm:text-right">
                <span className="text-xs text-slate-400 block">Total Quotation Value</span>
                <span className="text-2xl font-black text-slate-900">
                  ₹{Number(quote.total).toLocaleString('en-IN')}
                </span>
                <span className="text-[11px] text-slate-400 block">All taxes & GST included</span>
              </div>
            </div>
          </div>

          {/* Trip & Vehicle Details */}
          <div className="p-6 sm:p-8">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-4">
              Trip Itinerary & Vehicle Category
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 rounded-xl p-4 border border-slate-200/60">
              <div className="space-y-1">
                <span className="text-xs text-slate-500 block">Vehicle Category</span>
                <span className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Icon name="fleet" className="h-4 w-4 text-brand-600" />
                  {quote.vehicleCategory}
                </span>
              </div>
              <div className="space-y-1">
                <span className="text-xs text-slate-500 block">Rental Mode</span>
                <span className="text-sm font-bold text-slate-900">
                  {quote.withDriver ? 'Chauffeur-Driven' : 'Self-Drive Freedom'}
                </span>
              </div>
              <div className="space-y-1">
                <span className="text-xs text-slate-500 block">Pickup Location</span>
                <span className="text-xs font-medium text-slate-800">{trip.pickup || 'To be specified'}</span>
              </div>
              <div className="space-y-1">
                <span className="text-xs text-slate-500 block">Drop-off Location</span>
                <span className="text-xs font-medium text-slate-800">{trip.drop || 'To be specified'}</span>
              </div>
            </div>
          </div>

          {/* Itemized Pricing */}
          <div className="p-6 sm:p-8">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-4">
              Itemized Pricing Breakdown
            </h3>
            <div className="space-y-3">
              {quote.lineItems?.map((item, idx) => (
                <div key={idx} className="flex justify-between items-center text-xs py-1 border-b border-slate-100">
                  <span className="font-medium text-slate-700">{item.label}</span>
                  <span className="font-semibold text-slate-900">₹{Number(item.amount).toLocaleString('en-IN')}</span>
                </div>
              ))}

              <div className="pt-2 space-y-1.5 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>₹{Number(quote.subtotal).toLocaleString('en-IN')}</span>
                </div>
                {quote.discount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span>−₹{Number(quote.discount).toLocaleString('en-IN')}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>GST (18%)</span>
                  <span>₹{Number(quote.tax).toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200 text-base font-black text-slate-900">
                  <span>Grand Total</span>
                  <span className="text-brand-700">₹{Number(quote.total).toLocaleString('en-IN')}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Decision Actions for Customer */}
          {isPendingDecision && !isAccepted && (
            <div className="p-6 sm:p-8 bg-slate-50/80">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="text-xs text-slate-600 text-center sm:text-left">
                  Ready to confirm this reservation? Click below to approve online instantly.
                </div>
                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <Button
                    size="lg"
                    onClick={handleAccept}
                    disabled={responding}
                    className="flex-1 sm:flex-initial bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md"
                  >
                    {responding ? 'Confirming...' : '✓ Accept Quotation'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="lg"
                    onClick={() => setFeedbackOpen(!feedbackOpen)}
                    disabled={responding}
                    className="flex-1 sm:flex-initial"
                  >
                    Request Revision
                  </Button>
                </div>
              </div>

              {/* Revision / Feedback Form */}
              {feedbackOpen && (
                <div className="mt-4 pt-4 border-t border-slate-200 space-y-3">
                  <label className="block text-xs font-semibold text-slate-700">
                    What adjustments would you like us to make?
                  </label>
                  <textarea
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    rows={3}
                    placeholder="e.g. Please update pickup time to 11:00 AM, or need additional travel hours..."
                    className="w-full rounded-xl border border-slate-300 p-3 text-xs focus:border-brand-500 focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setFeedbackOpen(false)}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      onClick={handleDecline}
                      disabled={responding || !feedbackText.trim()}
                      className="bg-slate-800 text-white hover:bg-slate-700"
                    >
                      Submit Revision Request
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Contact Concierge Widget */}
        <div className="text-center text-xs text-slate-500 space-y-2 py-4">
          <p>
            Have questions about this quotation? Speak directly with our operations desk at{' '}
            <a href={`tel:${company.contactPhone}`} className="text-brand-700 font-bold hover:underline">
              {company.contactPhone}
            </a>{' '}
            or email{' '}
            <a href={`mailto:${company.contactEmail}`} className="text-brand-700 font-bold hover:underline">
              {company.contactEmail}
            </a>.
          </p>
          <p className="text-[11px] text-slate-400">
            Powered by WheelHouse Mobility Platform • Secure Digital Quotation
          </p>
        </div>
      </div>
    </div>
  );
}
