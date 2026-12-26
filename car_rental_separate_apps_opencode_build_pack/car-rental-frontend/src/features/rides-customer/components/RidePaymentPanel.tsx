import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Info,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { triggerRazorpayCheckout } from '@/lib/razorpay';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { ridesCustomerApi } from '../api/rides-customer.api';
import {
  availablePaymentModes,
  canPayOnline,
  canShowCompanyQr,
  effectiveDiscountPaise,
  formatPaise,
  formatRideDateTime,
  newRideIdempotencyKey,
  paymentModeLabel,
  paymentModeReasonLabel,
  paymentQrStatusLabel,
  paymentStatusLabel,
  rideErrorMessage,
} from '../lib/rides-customer-view';
import type { RidePaymentOrder, RidePaymentStatus, RideView } from '../types';

export interface RidePaymentPanelProps {
  ride: RideView;
  payment: RidePaymentStatus | null;
  onRefresh: () => void | Promise<void>;
}

function paymentTone(status: unknown): 'ok' | 'warn' | 'danger' | 'neutral' {
  const key = String(status ?? '').toLowerCase();
  if (key === 'paid') return 'ok';
  if (key === 'pending') return 'warn';
  if (key === 'failed') return 'danger';
  return 'neutral';
}

/**
 * Customer payment card for an ended/in-progress ride. Server facts only:
 * no client amount/tip fields, no fake paid state, and dev orders explicitly
 * remain pending until a verified payment webhook confirms payment.
 */
export function RidePaymentPanel({ ride, payment, onRefresh }: RidePaymentPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastOrder, setLastOrder] = useState<RidePaymentOrder | null>(null);

  const status = String(payment?.status ?? ride.paymentStatus ?? 'pending').toLowerCase();
  const mode = payment?.mode ?? ride.paymentMode;
  const amountDuePaise = payment?.amountDuePaise ?? ride.lockedFarePaise ?? ride.fare?.totalChargePaise ?? 0;
  const amountPaidPaise = payment?.amountPaidPaise ?? 0;
  const discountPaise = effectiveDiscountPaise(payment ?? ride);
  const discountLabel =
    payment?.savingsLines?.[0]?.label ||
    ride.savingsLines?.[0]?.label ||
    payment?.discountRuleLabel ||
    ride.discountRuleLabel ||
    'Ride discount applied';
  const lockedFarePaise = payment?.lockedFarePaise ?? ride.lockedFarePaise;
  const canPay = canPayOnline(ride, payment);
  const showCompanyQr = canShowCompanyQr(ride, payment);
  const modes = availablePaymentModes(payment);
  const qr = payment?.qr ?? ride.qr;
  const warning = payment?.personalQrWarning ?? ride.personalQrWarning;
  const paid = status === 'paid' || String(ride.paymentStatus ?? '') === 'paid';

  const onPayOnline = async () => {
    if (busy || !canPay) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const idempotencyKey = newRideIdempotencyKey('rides-pay');
    try {
      const order = await ridesCustomerApi.createPaymentOrder(ride.rideId, { mode: 'online' }, idempotencyKey);
      setLastOrder(order);
      const checkout = order.checkout;
      if (checkout?.provider === 'razorpay' && checkout.keyId && checkout.orderId) {
        try {
          await triggerRazorpayCheckout({
            key: checkout.keyId,
            orderId: checkout.orderId,
            amount: Number(order.amountPaise) / 100,
            name: 'Kwiqdo local ride',
            description: `Locked fare for ride ${ride.rideId}`,
            prefillName: '',
            prefillEmail: '',
            prefillContact: '',
          });
          setNotice(
            'Payment checkout completed. Waiting for the verified gateway webhook to record payment; refresh status in a moment.',
          );
          await onRefresh();
        } catch (checkoutError) {
          setError(
            checkoutError instanceof Error && checkoutError.message
              ? checkoutError.message
              : 'Payment checkout was not completed. No payment state changed.',
          );
        }
        return;
      }
      const explicit =
        order.disclosure ||
        (order.devMode
          ? 'Dev payment adapter order created. No real money was charged and this screen will not mark the ride paid; payment stays pending until a verified webhook confirms it.'
          : 'Payment order created. Payment stays pending until the gateway webhook confirms it.');
      setNotice(explicit);
      await onRefresh();
    } catch (err) {
      setError(rideErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      data-testid="ride-payment-card"
      className="rounded-2xl border border-line bg-surface p-5 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-base font-bold text-ink">
            <CreditCard size={17} aria-hidden className="text-brand-600" /> Payment
          </h2>
          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-soft">
            Exact locked fare from the server. No tips or hidden fees are prompted.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span data-testid="ride-payment-status" role="status" aria-live="polite">
            <Badge tone={paymentTone(status)}>{paymentStatusLabel(status)}</Badge>
          </span>
          <button
            type="button"
            data-testid="ride-payment-refresh"
            onClick={() => void onRefresh()}
            disabled={busy}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line px-3 text-xs font-bold text-ink-soft transition hover:border-brand-500 hover:text-brand-700 disabled:opacity-45"
          >
            <RefreshCw size={13} aria-hidden /> Refresh status
          </button>
        </div>
      </div>

      <dl className="mt-4 grid gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-line/70 bg-brand-50/40 p-3">
          <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">
            {discountPaise > 0 ? 'Locked fare (before discount)' : 'Locked fare'}
          </dt>
          <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink">
            {formatPaise(lockedFarePaise ?? amountDuePaise)}
          </dd>
        </div>
        <div className="rounded-xl border border-line/70 bg-white/70 p-3">
          <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">Amount due</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums text-ink">{formatPaise(amountDuePaise)}</dd>
        </div>
        <div className="rounded-xl border border-line/70 bg-white/70 p-3">
          <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">Paid (verified)</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums text-ink">{formatPaise(amountPaidPaise)}</dd>
        </div>
      </dl>
      {discountPaise > 0 ? (
        <p
          data-testid="ride-payment-discount"
          className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-800"
        >
          {discountLabel}: −{formatPaise(discountPaise)} (platform-funded)
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-ink-soft">
        <span className="rounded-full border border-line bg-white/70 px-2.5 py-1 font-semibold">
          Mode: {paymentModeLabel(mode)}
        </span>
        {payment?.paymentStage ? (
          <span className="rounded-full border border-line bg-white/70 px-2.5 py-1 font-semibold">
            Stage: {payment.paymentStage.replace(/_/g, ' ')}
          </span>
        ) : null}
        {payment?.paymentReference ? (
          <span className="rounded-full border border-line bg-white/70 px-2.5 py-1 font-mono text-[10px]">
            Ref: {payment.paymentReference}
          </span>
        ) : null}
        {paid && payment?.paidAt ? (
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800">
            Paid {formatRideDateTime(payment.paidAt)}
          </span>
        ) : null}
      </div>

      {warning ? (
        <p
          data-testid="ride-personal-qr-warning"
          className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-semibold leading-relaxed text-amber-900"
        >
          <ShieldCheck size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{warning}</span>
        </p>
      ) : null}

      {payment?.guardrails?.policyCopy ? (
        <p className="mt-2 text-[10px] leading-relaxed text-ink-mute">{payment.guardrails.policyCopy}</p>
      ) : null}

      {modes.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">
            Payment mode availability (server configuration)
          </h3>
          <ul className="mt-2 grid gap-2 sm:grid-cols-3">
            {modes.map((entry) => (
              <li
                key={String(entry.mode)}
                data-testid={`ride-payment-mode-status-${entry.mode}`}
                data-available={entry.available ? 'true' : 'false'}
                className={`rounded-xl border p-2.5 text-[11px] ${
                  entry.available
                    ? 'border-brand-500/30 bg-brand-50/50 text-ink'
                    : 'border-line bg-white/60 text-ink-mute'
                }`}
              >
                <span className="flex items-center gap-1.5 font-bold">
                  {entry.mode === 'cash' ? (
                    <Wallet size={13} aria-hidden />
                  ) : entry.mode === 'company_qr' ? (
                    <QrCode size={13} aria-hidden />
                  ) : (
                    <CreditCard size={13} aria-hidden />
                  )}
                  {entry.label || paymentModeLabel(entry.mode)}
                </span>
                <span className="mt-1 block leading-relaxed">
                  {entry.available
                    ? entry.mode === 'cash'
                      ? 'Available to pay the driver; the driver records collection.'
                      : entry.mode === 'company_qr'
                        ? 'Available via the trip-bound company UPI QR.'
                        : 'Available to pay in the app; confirmed only by verified webhook.'
                    : paymentModeReasonLabel(entry.reasonCode)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {showCompanyQr && qr ? (
        <div
          data-testid="ride-company-qr-panel"
          className="mt-4 rounded-xl border border-line/70 bg-white/70 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
              <QrCode size={14} aria-hidden className="text-brand-600" /> {paymentQrStatusLabel(payment?.qrStatus ?? qr.status)}
            </span>
            <span className="text-[11px] font-bold tabular-nums text-ink">{formatPaise(qr.amountPaise)}</span>
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-ink-mute">
            This is the company QR bound to this ride and locked amount. Pay only the company QR shown by the driver,
            never a personal QR. Status updates after the verified payment webhook.
          </p>
          {qr.upiUri ? (
            <p className="mt-2 break-all rounded-lg border border-line bg-surface px-2.5 py-2 font-mono text-[10px] text-ink-soft">
              {qr.upiUri}
            </p>
          ) : null}
          {qr.devMode ? (
            <p className="mt-1.5 text-[10px] font-semibold text-amber-800">
              Dev QR adapter: no real money is collected.
            </p>
          ) : null}
        </div>
      ) : null}

      {payment?.failureGuidance?.failed ? (
        <div
          role="alert"
          data-testid="ride-payment-failure-guidance"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] leading-relaxed text-rose-900"
        >
          <div className="flex items-start gap-2 font-semibold">
            <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <div>
              <p>{payment.failureGuidance.message}</p>
              <p className="mt-1 font-normal">
                Failed attempts: {payment.failureGuidance.failedAttempts}
                {payment.failureGuidance.retryAllowed ? ' · Retry allowed' : ''}
                {payment.failureGuidance.changeModeAllowed ? ' · Change mode allowed' : ''}
                {payment.failureGuidance.lastFailureReason ? ` · Last reason: ${payment.failureGuidance.lastFailureReason}` : ''}
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          data-testid="ride-payment-error"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-[11px] font-semibold text-rose-800"
        >
          <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" /> {error}
        </p>
      ) : null}

      {notice ? (
        <p
          role="status"
          data-testid="ride-payment-order-note"
          className="mt-3 flex items-start gap-2 rounded-xl border border-brand-500/25 bg-brand-50 px-3 py-2.5 text-[11px] font-semibold leading-relaxed text-brand-800"
        >
          <Info size={14} aria-hidden className="mt-0.5 shrink-0" /> {notice}
        </p>
      ) : null}

      {lastOrder ? (
        <div
          data-testid="ride-payment-order"
          className="mt-3 rounded-xl border border-line/70 bg-white/70 p-3 text-[10px] leading-relaxed text-ink-soft"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-bold text-ink">Payment order</span>
            <span className="font-mono">{lastOrder.paymentId}</span>
            <Badge tone={lastOrder.live ? 'ok' : 'warn'}>
              {lastOrder.live ? 'Live gateway' : lastOrder.devMode ? 'Dev adapter — no real charge' : 'Test/pending gateway'}
            </Badge>
          </div>
          <p className="mt-1 break-all">
            Provider {lastOrder.provider} · Order {lastOrder.providerOrderId} · {formatPaise(lastOrder.amountPaise)} ·{' '}
            {lastOrder.status}
          </p>
          {lastOrder.disclosure ? <p className="mt-1">{lastOrder.disclosure}</p> : null}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
        {canPay ? (
          <Button
            type="button"
            data-testid="ride-pay-online"
            loading={busy}
            disabled={busy}
            onClick={() => void onPayOnline()}
            className="min-h-12 min-w-44"
          >
            {busy ? (
              'Creating payment order…'
            ) : (
              <>
                <CreditCard size={15} aria-hidden /> Pay {formatPaise(amountDuePaise)} online
              </>
            )}
          </Button>
        ) : null}
        {paid ? (
          <p
            data-testid="ride-paid-note"
            className="flex items-center gap-1.5 text-xs font-bold text-emerald-800"
          >
            <CheckCircle2 size={15} aria-hidden /> Payment recorded from verified payment facts.
          </p>
        ) : null}
        {!paid && !canPay ? (
          <p className="text-[11px] leading-relaxed text-ink-soft">
            {String(mode ?? '') === 'cash'
              ? 'Cash mode: pay the driver directly. The driver confirms collection after drop OTP, and this page refreshes automatically.'
              : String(mode ?? '') === 'company_qr'
                ? 'Company UPI QR mode: scan the trip-bound company QR shown by your driver. Payment stays pending until the verified webhook confirms it.'
                : 'Waiting for the driver to select a payment mode or for the payment order to become available. Refresh status in a moment.'}
          </p>
        ) : null}
      </div>
      {busy && canPay ? (
        <p role="status" className="mt-2 flex items-center gap-1.5 text-[11px] font-semibold text-ink-soft">
          <Loader2 size={13} aria-hidden className="animate-spin text-brand-600" />
          Contacting the payment provider; nothing is marked paid until verification.
        </p>
      ) : null}
    </section>
  );
}
