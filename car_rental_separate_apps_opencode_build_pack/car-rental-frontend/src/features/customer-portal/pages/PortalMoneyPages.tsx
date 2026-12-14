import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { usePortalStore } from '@/features/customer-portal/store';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { triggerRazorpayCheckout } from '@/lib/razorpay';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { useToast } from '@/shared/components/feedback/Toast';
import { Icon } from '@/shared/components/ui/Icon';
import { inr, fmtDate } from '@/lib/format';
import { downloadElementAsPdf } from '@/lib/pdf-utils';

export function PortalPaymentsPage() {
  const bookings = usePortalStore((s) => s.snapshot?.bookings ?? []);
  const customer = usePortalStore((s) => s.snapshot?.customer);
  const toast = useToast();
  const [selectedBookingForPay, setSelectedBookingForPay] = useState<any | null>(null);
  const [paySuccess, setPaySuccess] = useState(false);
  const [payMessage, setPayMessage] = useState('');
  const [paying, setPaying] = useState(false);
  const [onlinePaying, setOnlinePaying] = useState(false);
  const [payMethod, setPayMethod] = useState<'upi' | 'card' | 'driver'>('upi');
  const [paymentReference, setPaymentReference] = useState('');
  const [selectedSavedMethodId, setSelectedSavedMethodId] = useState('');
  const { data: savedMethods = [] } = useQuery({
    queryKey: ['portal', 'payment-methods'],
    queryFn: portalApi.paymentMethods,
  });

  const paidBookings = bookings.filter((b) => (b.paymentSummary?.paid ?? 0) > 0 || (b.paymentSummary?.balance ?? 0) > 0);
  const totalPaid = bookings.reduce((sum, b) => sum + (b.paymentSummary?.paid ?? 0), 0);
  const totalDue = bookings.reduce((sum, b) => sum + (b.paymentSummary?.balance ?? 0), 0);

  const handleSubmitPayment = async () => {
    if (!selectedBookingForPay?._id) return;
    setPaying(true);
    try {
      const result = await portalApi.requestBookingPayment(selectedBookingForPay._id, {
        method: payMethod === 'driver' ? 'cash' : payMethod,
        reference: paymentReference.trim() || undefined,
        savedMethodId: payMethod === 'card' ? selectedSavedMethodId || undefined : undefined,
      });
      setPayMessage(result?.message || 'Payment reference submitted for verification.');
      setPaySuccess(true);
      toast('Payment reference submitted', 'ok');
    } catch (err: any) {
      toast(err?.message || 'Could not submit payment reference', 'danger');
    } finally {
      setPaying(false);
    }
  };

  const handleOnlinePayment = async () => {
    if (!selectedBookingForPay?._id) return;
    setOnlinePaying(true);
    try {
      const order = await portalApi.createBookingPaymentOrder(selectedBookingForPay._id);
      const result = await triggerRazorpayCheckout({
        key: order.keyId,
        orderId: order.orderId,
        amount: order.amount,
        name: customer?.name || 'Car rental payment',
        description: `Booking ${order.bookingNumber || selectedBookingForPay.bookingNumber}`,
        prefillName: customer?.name,
        prefillEmail: customer?.email,
        prefillContact: customer?.phone,
      });
      await portalApi.verifyBookingPayment(selectedBookingForPay._id, {
        razorpayOrderId: result.razorpay_order_id,
        razorpayPaymentId: result.razorpay_payment_id,
        razorpaySignature: result.razorpay_signature,
      });
      toast('Payment verified and recorded against the booking.', 'ok');
      setSelectedBookingForPay(null);
      setPaySuccess(false);
      await usePortalStore.getState().refresh();
    } catch (err: any) {
      toast(err?.message || 'Online payment could not be completed', 'danger');
    } finally {
      setOnlinePaying(false);
    }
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
          <span className="text-xs text-slate-500">Submit a payment reference for finance verification</span>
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
                className="text-slate-500 hover:text-slate-600 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {paySuccess ? (
              <div className="text-center py-6 space-y-3">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-700 text-2xl font-bold">
                  ⏳
                </div>
                <h4 className="text-lg font-bold text-slate-900">Payment reference submitted</h4>
                <p className="text-xs text-slate-600">
                  {payMessage || 'Finance will verify the payment reference. The invoice is not marked paid until verification.'}
                </p>
                <Button onClick={() => { setSelectedBookingForPay(null); setPaySuccess(false); }} className="w-full">
                  Close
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

                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 space-y-2">
                  <div>
                    <span className="text-xs font-bold text-emerald-900">Pay online securely</span>
                    <p className="text-[11px] text-emerald-800">
                      Razorpay checkout creates a server order and verifies the signature before the payment is recorded.
                    </p>
                  </div>
                  <Button
                    onClick={() => void handleOnlinePayment()}
                    loading={onlinePaying}
                    className="w-full bg-emerald-700 py-2.5 font-bold text-white hover:bg-emerald-800"
                  >
                    Pay {inr(selectedBookingForPay.paymentSummary?.balance ?? 0)} online
                  </Button>
                </div>

                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <span className="h-px flex-1 bg-slate-200" /> Or submit a manual reference <span className="h-px flex-1 bg-slate-200" />
                </div>

                <div>
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
                    Select Payment Method
                  </span>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    {[
                      { id: 'upi', label: '📱 UPI / QR' },
                      { id: 'card', label: '💳 Saved card' },
                      { id: 'driver', label: '💵 Pay Driver' },
                    ].map((method) => (
                      <button
                        key={method.id}
                        type="button"
                        onClick={() => setPayMethod(method.id as 'upi' | 'card' | 'driver')}
                        className={`p-2.5 rounded-lg border font-semibold text-center transition ${
                          payMethod === method.id
                            ? 'border-teal-600 bg-teal-50 text-teal-900 ring-2 ring-teal-500/20'
                            : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {method.label}
                      </button>
                    ))}
                  </div>
                </div>

                {payMethod === 'card' && (
                  <div className="space-y-2 text-xs">
                    <select
                      value={selectedSavedMethodId}
                      onChange={(e) => setSelectedSavedMethodId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 p-2"
                    >
                      <option value="">Choose a saved method</option>
                      {(savedMethods as any[]).map((method) => (
                        <option key={method.id} value={method.id}>{method.label} · •••• {method.last4 || method.upiId}</option>
                      ))}
                    </select>
                    {(savedMethods as any[]).length === 0 && (
                      <p className="text-[11px] text-slate-500">
                        No saved methods yet. <Link to="/customer/payment-methods" className="font-bold text-teal-700 underline">Add one</Link>.
                      </p>
                    )}
                  </div>
                )}

                {payMethod === 'upi' && (
                  <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600">
                    Pay using your UPI app, then submit the UTR/reference below. Finance verifies the reference before marking the invoice paid.
                  </p>
                )}

                {payMethod === 'driver' && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-1">
                    <span className="font-bold">Pay cash or UPI directly to the chauffeur</span>
                    <p className="text-[11px] text-amber-800">Submit the receipt or reference below so finance can verify it.</p>
                  </div>
                )}

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">Payment reference / UTR / receipt note</label>
                  <input
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    placeholder="e.g. UPI UTR, cash receipt number or driver confirmation"
                    className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                  />
                </div>

                <Button
                  onClick={() => void handleSubmitPayment()}
                  loading={paying}
                  className="w-full py-2.5 font-bold bg-teal-700 hover:bg-teal-800 text-white"
                >
                  Submit payment reference ({inr(selectedBookingForPay.paymentSummary?.balance ?? 0)})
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
  const { data: company } = useQuery({ queryKey: ['portal', 'company'], queryFn: portalApi.company });
  const receipts = useQuery({ queryKey: ['portal', 'receipts'], queryFn: portalApi.receipts });
  const [tab, setTab] = useState<'invoices' | 'receipts'>('invoices');
  const [activeInvoiceModal, setActiveInvoiceModal] = useState<any | null>(null);
  const [activeReceiptModal, setActiveReceiptModal] = useState<any | null>(null);

  const bookingById = new Map(
    (receipts.data?.bookings ?? []).map((b: any) => [String(b._id), b]),
  );
  const payments = receipts.data?.payments ?? [];
  const refunds = receipts.data?.refunds ?? [];

  const downloadInvoice = async () => {
    if (!activeInvoiceModal) return;
    await downloadElementAsPdf(
      'invoice-print',
      `invoice-${activeInvoiceModal.invoiceNumber || 'tax-invoice'}.pdf`,
      'Tax Invoice',
    );
  };

  const downloadReceipt = async () => {
    if (!activeReceiptModal) return;
    await downloadElementAsPdf(
      'receipt-print',
      `receipt-${activeReceiptModal.paymentNumber || 'payment'}.pdf`,
      'Payment Receipt',
    );
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Invoice & receipt wallet</h1>
          <p className="text-xs text-slate-500">
            Download GST invoices, payment receipts and refund records for every trip.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 border-b border-line pb-2">
        {[
          { id: 'invoices' as const, label: `Tax invoices (${invoices.length})` },
          { id: 'receipts' as const, label: `Payment receipts (${payments.length})` },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              tab === item.id ? 'bg-brand-600 text-white' : 'text-ink-soft hover:bg-brand-50 hover:text-brand-700'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'invoices' && (
        invoices.length === 0 ? (
          <EmptyState title="No tax invoices generated yet" description="Tax invoices appear here once issued by dispatch." />
        ) : (
          <div className="space-y-3">
            {invoices.map((i) => (
              <Card key={i._id} className="space-y-3 p-4 transition-all hover:border-teal-400">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon name="finance" className="h-5 w-5 text-teal-700" />
                    <span className="font-mono font-bold text-slate-900">Invoice #{i.invoiceNumber}</span>
                    <StatusBadge status={i.status} />
                  </div>
                  <div className="text-right">
                    <span className="block text-xs text-slate-500">Total invoice amount</span>
                    <span className="font-extrabold text-slate-900">{inr(i.total)}</span>
                  </div>
                </div>

                <div className="flex flex-col justify-between gap-2 border-t border-slate-100 pt-2 text-xs text-slate-600 sm:flex-row sm:items-center">
                  <div>
                    <span className="text-slate-500">Issued: </span>
                    <span className="font-semibold text-slate-800">{i.issuedAt ? fmtDate(i.issuedAt) : 'Recent'}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-medium text-emerald-700">Paid: {inr(i.paid)}</span>
                    <span className="text-slate-500">Balance: {inr(i.balance)}</span>
                    <Button size="sm" variant="secondary" onClick={() => setActiveInvoiceModal(i)}>
                      View invoice
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )
      )}

      {tab === 'receipts' && (
        receipts.isLoading ? (
          <p className="text-sm text-slate-500">Loading receipts…</p>
        ) : payments.length === 0 && refunds.length === 0 ? (
          <EmptyState title="No receipts yet" description="A receipt is created when a payment is recorded against a booking." />
        ) : (
          <div className="space-y-4">
            {payments.map((payment: any) => {
              const booking = bookingById.get(String(payment.bookingId));
              return (
                <Card key={payment._id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{payment.paymentNumber}</span>
                      <StatusBadge status={payment.status} />
                      <Badge tone="info">{payment.method}</Badge>
                    </div>
                    <span className="font-extrabold text-slate-900">{inr(Number(payment.amount || 0))}</span>
                  </div>
                  <div className="flex flex-col justify-between gap-2 border-t border-slate-100 pt-2 text-xs text-slate-600 sm:flex-row sm:items-center">
                    <div>
                      <span className="text-slate-500">Trip: </span>
                      <span className="font-semibold text-slate-800">{booking?.bookingNumber || payment.bookingId || '—'}</span>
                      <span className="ml-2 text-slate-500">{payment.paidAt ? fmtDate(payment.paidAt) : ''}</span>
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => setActiveReceiptModal({ ...payment, booking })}>
                      View receipt
                    </Button>
                  </div>
                </Card>
              );
            })}

            {refunds.length > 0 && (
              <Card className="space-y-2 p-4">
                <CardTitle>Refund records</CardTitle>
                <ul className="divide-y divide-slate-100 text-xs">
                  {refunds.map((refund: any) => (
                    <li key={refund._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="font-mono font-bold text-slate-800">{refund.refundNumber}</span>
                      <span className="text-slate-600">{inr(Number(refund.amount || 0))} · {refund.status}</span>
                      <span className="text-slate-500">{refund.requestedAt ? fmtDate(refund.requestedAt) : ''}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        )
      )}

      {/* Tax Invoice Modal */}
      {activeInvoiceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/70 p-4 backdrop-blur-xs">
          <div id="invoice-print" className="my-8 w-full max-w-2xl space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl md:p-8">
            <div className="flex items-start justify-between border-b pb-4">
              <div>
                <span className="block text-xs font-bold uppercase tracking-wider text-teal-800">Tax invoice</span>
                <h2 className="text-xl font-bold text-slate-900">#{activeInvoiceModal.invoiceNumber}</h2>
                <p className="text-xs text-slate-500">
                  Issued: {activeInvoiceModal.issuedAt ? fmtDate(activeInvoiceModal.issuedAt) : 'Standard'}
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <Button size="sm" variant="secondary" onClick={() => void downloadInvoice()}>
                  Download PDF
                </Button>
                <button
                  onClick={() => setActiveInvoiceModal(null)}
                  aria-label="Close invoice"
                  className="ml-2 text-xl font-bold text-slate-500 hover:text-slate-600"
                >
                  ×
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="space-y-1 rounded-xl bg-slate-50 p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-700">Billed to</span>
                <div className="font-bold text-slate-900">{customer?.name ?? 'Valued customer'}</div>
                <div className="text-slate-600">{customer?.phone ?? ''}</div>
              </div>
              <div className="space-y-1 rounded-xl bg-slate-50 p-3 text-right">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-700">Service provider</span>
                <div className="font-bold text-slate-900">{company?.name || 'Service provider'}</div>
                <div className="text-slate-600">GSTIN: {company?.gstin || '—'}</div>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200 text-xs">
              <table className="w-full text-left">
                <thead className="border-b bg-slate-100 font-bold text-slate-700">
                  <tr>
                    <th className="p-3">Description</th>
                    <th className="p-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(activeInvoiceModal.lineItems ?? []).map((item: any, idx: number) => (
                    <tr key={idx}>
                      <td className="p-3 font-medium text-slate-800">{item.label || item.description || 'Charge'}</td>
                      <td className="p-3 text-right font-semibold">{inr(item.amount)}</td>
                    </tr>
                  ))}
                  {(!activeInvoiceModal.lineItems || activeInvoiceModal.lineItems.length === 0) && (
                    <tr>
                      <td className="p-3 font-medium text-slate-800">Car rental package charges</td>
                      <td className="p-3 text-right font-semibold">{inr(activeInvoiceModal.subtotal ?? activeInvoiceModal.total)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end text-xs">
              <div className="w-64 space-y-2">
                <div className="flex justify-between border-b py-1">
                  <span className="text-slate-600">Subtotal:</span>
                  <span className="font-semibold">{inr(activeInvoiceModal.subtotal ?? activeInvoiceModal.total)}</span>
                </div>
                <div className="flex justify-between border-b py-1">
                  <span className="text-slate-600">GST tax:</span>
                  <span className="font-semibold">{inr(activeInvoiceModal.tax ?? 0)}</span>
                </div>
                <div className="flex justify-between border-b py-1 text-sm font-extrabold text-slate-900">
                  <span>Grand total:</span>
                  <span className="text-teal-700">{inr(activeInvoiceModal.total)}</span>
                </div>
                <div className="flex justify-between py-1 font-bold text-emerald-700">
                  <span>Amount paid:</span>
                  <span>{inr(activeInvoiceModal.paid)}</span>
                </div>
                <div className="flex justify-between py-1 font-bold text-amber-700">
                  <span>Balance due:</span>
                  <span>{inr(activeInvoiceModal.balance)}</span>
                </div>
              </div>
            </div>

            <div className="border-t pt-4 text-center text-[11px] text-slate-500">
              Thank you for choosing {company?.name || 'us'}. Computer-generated tax invoice — no signature required.
            </div>
          </div>
        </div>
      )}

      {/* Payment Receipt Modal */}
      {activeReceiptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/70 p-4 backdrop-blur-xs">
          <div id="receipt-print" className="my-8 w-full max-w-lg space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b pb-4">
              <div>
                <span className="block text-xs font-bold uppercase tracking-wider text-teal-800">Payment receipt</span>
                <h2 className="text-xl font-bold text-slate-900">{activeReceiptModal.paymentNumber}</h2>
                <p className="text-xs text-slate-500">{activeReceiptModal.paidAt ? fmtDate(activeReceiptModal.paidAt) : 'Date pending'}</p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <Button size="sm" variant="secondary" onClick={() => void downloadReceipt()}>
                  Download PDF
                </Button>
                <button
                  onClick={() => setActiveReceiptModal(null)}
                  aria-label="Close receipt"
                  className="ml-2 text-xl font-bold text-slate-500 hover:text-slate-600"
                >
                  ×
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <InfoLine label="Paid by" value={customer?.name || 'Customer'} />
              <InfoLine label="Trip" value={activeReceiptModal.booking?.bookingNumber || '—'} />
              <InfoLine label="Method" value={String(activeReceiptModal.method || '—')} />
              <InfoLine label="Status" value={String(activeReceiptModal.status || '—')} />
              <InfoLine label="Provider reference" value={activeReceiptModal.providerReference || '—'} />
              <InfoLine label="Amount" value={inr(Number(activeReceiptModal.amount || 0))} />
            </div>

            <p className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600">
              Recorded by {company?.name || 'the operator'} and linked to {customer?.name || 'your account'}.
              Refunds are shown separately in the wallet.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function InfoLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-2">
      <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
      <span className="mt-0.5 block break-words font-semibold text-slate-800">{value}</span>
    </div>
  );
}
