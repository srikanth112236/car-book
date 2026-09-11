import { useState } from 'react';
import { usePortalStore } from '@/features/customer-portal/store';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { useToast } from '@/shared/components/feedback/Toast';
import { Icon } from '@/shared/components/ui/Icon';
import { inr, fmtDate } from '@/lib/format';

export function PortalPaymentsPage() {
  const bookings = usePortalStore((s) => s.snapshot?.bookings ?? []);
  const customer = usePortalStore((s) => s.snapshot?.customer);
  const toast = useToast();
  const [selectedBookingForPay, setSelectedBookingForPay] = useState<any | null>(null);
  const [paySuccess, setPaySuccess] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payMethod, setPayMethod] = useState<'upi' | 'card' | 'driver'>('upi');

  const paidBookings = bookings.filter((b) => (b.paymentSummary?.paid ?? 0) > 0 || (b.paymentSummary?.balance ?? 0) > 0);
  const totalPaid = bookings.reduce((sum, b) => sum + (b.paymentSummary?.paid ?? 0), 0);
  const totalDue = bookings.reduce((sum, b) => sum + (b.paymentSummary?.balance ?? 0), 0);

  const handleSimulatedPayment = () => {
    setPaying(true);
    setTimeout(() => {
      setPaying(false);
      setPaySuccess(true);
      toast('Payment processed successfully!', 'ok');
    }, 1500);
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Payments & Transactions</h1>
          <p className="text-xs text-slate-500">Track payment history and settle outstanding ride balances</p>
        </div>
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="p-4 border-emerald-200 bg-emerald-50/40">
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">Total Amount Paid</span>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">{inr(totalPaid)}</div>
          <span className="text-xs text-slate-500">Across {bookings.length} trips</span>
        </Card>

        <Card className="p-4 border-amber-200 bg-amber-50/40">
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800">Pending Balance Due</span>
          <div className="text-2xl font-extrabold text-amber-700 mt-1">{inr(totalDue)}</div>
          <span className="text-xs text-slate-500">Ready for instant settlement</span>
        </Card>

        <Card className="p-4 border-slate-200 bg-white">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Customer Account</span>
          <div className="text-lg font-bold text-slate-800 mt-1 truncate">{customer?.name ?? 'Valued Customer'}</div>
          <span className="text-xs font-mono text-slate-500">{customer?.phone ?? ''}</span>
        </Card>
      </div>

      {/* Payment Transactions Listing */}
      {paidBookings.length === 0 ? (
        <EmptyState title="No payments recorded yet" description="Completed payments and receipts will be listed here." />
      ) : (
        <div className="space-y-3">
          {paidBookings.map((b) => {
            const paidAmt = b.paymentSummary?.paid ?? 0;
            const balAmt = b.paymentSummary?.balance ?? 0;
            return (
              <Card key={b._id} className="p-4 hover:border-teal-400 transition-all space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900">{b.bookingNumber}</span>
                    <StatusBadge status={b.status} />
                  </div>
                  <div className="text-right">
                    <span className="text-xs text-slate-500 block">Total Package</span>
                    <span className="font-extrabold text-slate-900">{inr(b.pricingSnapshot?.total ?? 0)}</span>
                  </div>
                </div>

                <div className="text-xs text-slate-600 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-slate-100 pt-2">
                  <div>
                    <span className="font-semibold text-slate-800">Route: </span>
                    <span>{b.trip?.pickup ?? 'Pickup'} → {b.trip?.drop ?? 'Drop'}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-emerald-700 font-semibold">Paid: {inr(paidAmt)}</span>
                    {balAmt > 0 ? (
                      <span className="text-amber-700 font-extrabold bg-amber-100 px-2 py-0.5 rounded">
                        Due: {inr(balAmt)}
                      </span>
                    ) : (
                      <Badge tone="ok">Paid Full</Badge>
                    )}
                  </div>
                </div>

                {balAmt > 0 && (
                  <div className="flex justify-end pt-1">
                    <Button
                      size="sm"
                      onClick={() => {
                        setSelectedBookingForPay(b);
                        setPaySuccess(false);
                      }}
                      className="bg-teal-700 hover:bg-teal-800 text-white font-bold"
                    >
                      Pay Balance ({inr(balAmt)}) →
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Pay Balance Modal */}
      {selectedBookingForPay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4 border border-slate-100 animate-in fade-in">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h3 className="font-bold text-slate-900">Settle Ride Balance</h3>
                <p className="text-xs text-slate-500">Booking #{selectedBookingForPay.bookingNumber}</p>
              </div>
              <button
                onClick={() => setSelectedBookingForPay(null)}
                className="text-slate-400 hover:text-slate-600 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {paySuccess ? (
              <div className="text-center py-6 space-y-3">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 text-2xl font-bold">
                  ✓
                </div>
                <h4 className="text-lg font-bold text-slate-900">Payment Successful!</h4>
                <p className="text-xs text-slate-600">
                  Payment of {inr(selectedBookingForPay.paymentSummary?.balance ?? 0)} recorded. Your invoice has been updated.
                </p>
                <Button onClick={() => setSelectedBookingForPay(null)} className="w-full">
                  Close & Done
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl bg-slate-50 p-3 flex justify-between items-center text-sm">
                  <span className="text-slate-600 font-medium">Balance Amount:</span>
                  <span className="text-lg font-extrabold text-teal-700">
                    {inr(selectedBookingForPay.paymentSummary?.balance ?? 0)}
                  </span>
                </div>

                {/* Payment Method Selector */}
                <div>
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
                    Select Payment Method
                  </span>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setPayMethod('upi')}
                      className={`p-2.5 rounded-lg border font-semibold text-center transition ${
                        payMethod === 'upi'
                          ? 'border-teal-600 bg-teal-50 text-teal-900 ring-2 ring-teal-500/20'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      📱 UPI / QR
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMethod('card')}
                      className={`p-2.5 rounded-lg border font-semibold text-center transition ${
                        payMethod === 'card'
                          ? 'border-teal-600 bg-teal-50 text-teal-900 ring-2 ring-teal-500/20'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      💳 Credit/Debit
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMethod('driver')}
                      className={`p-2.5 rounded-lg border font-semibold text-center transition ${
                        payMethod === 'driver'
                          ? 'border-teal-600 bg-teal-50 text-teal-900 ring-2 ring-teal-500/20'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      💵 Pay Driver
                    </button>
                  </div>
                </div>

                {payMethod === 'upi' && (
                  <div className="rounded-xl border border-slate-200 p-4 text-center space-y-2 bg-slate-50">
                    <div className="mx-auto h-32 w-32 bg-white p-2 rounded-lg border flex items-center justify-center font-mono text-[10px] text-slate-400">
                      [ Simulated UPI QR Code ]
                    </div>
                    <p className="text-[11px] text-slate-500">Scan using GPay, PhonePe, Paytm or BHIM UPI</p>
                  </div>
                )}

                {payMethod === 'card' && (
                  <div className="space-y-2 text-xs">
                    <input
                      type="text"
                      placeholder="Card Number (4111 .... ....)"
                      className="w-full rounded-lg border border-slate-300 p-2 font-mono"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input type="text" placeholder="MM/YY" className="rounded-lg border border-slate-300 p-2 font-mono" />
                      <input type="password" placeholder="CVV" className="rounded-lg border border-slate-300 p-2 font-mono" />
                    </div>
                  </div>
                )}

                {payMethod === 'driver' && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-1">
                    <span className="font-bold">Pay Cash or UPI directly to Chauffeur</span>
                    <p className="text-[11px] text-amber-800">
                      You can pay the remaining balance directly to the assigned driver at pickup or trip completion.
                    </p>
                  </div>
                )}

                <Button
                  onClick={handleSimulatedPayment}
                  loading={paying}
                  className="w-full py-2.5 font-bold bg-teal-700 hover:bg-teal-800 text-white"
                >
                  Confirm Payment ({inr(selectedBookingForPay.paymentSummary?.balance ?? 0)})
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function PortalInvoicesPage() {
  const invoices = usePortalStore((s) => s.snapshot?.invoices ?? []);
  const customer = usePortalStore((s) => s.snapshot?.customer);
  const [activeInvoiceModal, setActiveInvoiceModal] = useState<any | null>(null);

  const printInvoice = () => {
    window.print();
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Tax Invoices</h1>
          <p className="text-xs text-slate-500">Official GST compliant tax receipts and trip invoices</p>
        </div>
      </div>

      {invoices.length === 0 ? (
        <EmptyState title="No tax invoices generated yet" description="Tax invoices appear here once issued by dispatch." />
      ) : (
        <div className="space-y-3">
          {invoices.map((i) => (
            <Card key={i._id} className="p-4 hover:border-teal-400 transition-all space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Icon name="finance" className="h-5 w-5 text-teal-700" />
                  <span className="font-mono font-bold text-slate-900">Invoice #{i.invoiceNumber}</span>
                  <StatusBadge status={i.status} />
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-500 block">Total Invoice Amount</span>
                  <span className="font-extrabold text-slate-900">{inr(i.total)}</span>
                </div>
              </div>

              <div className="text-xs text-slate-600 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-slate-100 pt-2">
                <div>
                  <span className="text-slate-500">Issued: </span>
                  <span className="font-semibold text-slate-800">{i.issuedAt ? fmtDate(i.issuedAt) : 'Recent'}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-emerald-700 font-medium">Paid: {inr(i.paid)}</span>
                  <span className="text-slate-500">Balance: {inr(i.balance)}</span>
                  <Button size="sm" variant="secondary" onClick={() => setActiveInvoiceModal(i)}>
                    View Tax Invoice →
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Tax Invoice Modal */}
      {activeInvoiceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-6 md:p-8 shadow-2xl space-y-6 border border-slate-200 animate-in fade-in my-8">
            <div className="flex items-start justify-between border-b pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-teal-800 block">Tax Invoice</span>
                <h2 className="text-xl font-bold text-slate-900">#{activeInvoiceModal.invoiceNumber}</h2>
                <p className="text-xs text-slate-500">
                  Issued: {activeInvoiceModal.issuedAt ? fmtDate(activeInvoiceModal.issuedAt) : 'Standard'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={printInvoice}>
                  🖨️ Print / Download
                </Button>
                <button
                  onClick={() => setActiveInvoiceModal(null)}
                  className="text-slate-400 hover:text-slate-600 text-xl font-bold ml-2"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Billed To / Billed From Header */}
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="rounded-xl bg-slate-50 p-3 space-y-1">
                <span className="font-bold text-slate-700 uppercase tracking-wider text-[10px]">Billed To:</span>
                <div className="font-bold text-slate-900">{customer?.name ?? 'Valued Customer'}</div>
                <div className="text-slate-600">{customer?.phone ?? ''}</div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 space-y-1 text-right">
                <span className="font-bold text-slate-700 uppercase tracking-wider text-[10px]">Service Provider:</span>
                <div className="font-bold text-slate-900">WheelHouse Ops Car Rentals</div>
                <div className="text-slate-600">GSTIN: 07AAAAA0000A1Z5</div>
              </div>
            </div>

            {/* Line Items Table */}
            <div className="rounded-xl border border-slate-200 overflow-hidden text-xs">
              <table className="w-full text-left">
                <thead className="bg-slate-100 text-slate-700 font-bold border-b">
                  <tr>
                    <th className="p-3">Description</th>
                    <th className="p-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(activeInvoiceModal.lineItems ?? []).map((item: any, idx: number) => (
                    <tr key={idx}>
                      <td className="p-3 font-medium text-slate-800">{item.description}</td>
                      <td className="p-3 text-right font-semibold">{inr(item.amount)}</td>
                    </tr>
                  ))}
                  {(!activeInvoiceModal.lineItems || activeInvoiceModal.lineItems.length === 0) && (
                    <tr>
                      <td className="p-3 font-medium text-slate-800">Car Rental Package Charges</td>
                      <td className="p-3 text-right font-semibold">{inr(activeInvoiceModal.subtotal ?? activeInvoiceModal.total)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Totals Breakdown */}
            <div className="flex justify-end text-xs">
              <div className="w-64 space-y-2">
                <div className="flex justify-between py-1 border-b">
                  <span className="text-slate-600">Subtotal:</span>
                  <span className="font-semibold">{inr(activeInvoiceModal.subtotal ?? activeInvoiceModal.total)}</span>
                </div>
                <div className="flex justify-between py-1 border-b">
                  <span className="text-slate-600">GST Tax (18%):</span>
                  <span className="font-semibold">{inr(activeInvoiceModal.tax ?? 0)}</span>
                </div>
                <div className="flex justify-between py-1 text-sm font-extrabold text-slate-900 border-b">
                  <span>Grand Total:</span>
                  <span className="text-teal-700">{inr(activeInvoiceModal.total)}</span>
                </div>
                <div className="flex justify-between py-1 text-emerald-700 font-bold">
                  <span>Amount Paid:</span>
                  <span>{inr(activeInvoiceModal.paid)}</span>
                </div>
                <div className="flex justify-between py-1 text-amber-700 font-bold">
                  <span>Balance Due:</span>
                  <span>{inr(activeInvoiceModal.balance)}</span>
                </div>
              </div>
            </div>

            <div className="text-center border-t pt-4 text-[11px] text-slate-500">
              Thank you for choosing WheelHouse Ops. Computer-generated tax invoice — no signature required.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
