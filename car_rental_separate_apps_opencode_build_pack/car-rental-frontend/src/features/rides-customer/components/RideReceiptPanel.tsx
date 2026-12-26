import { Printer, ReceiptText, ShieldCheck } from 'lucide-react';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import {
  effectiveDiscountPaise,
  formatPaise,
  formatRideDateTime,
  paymentModeLabel,
  paymentStatusLabel,
  receiptFareLines,
} from '../lib/rides-customer-view';
import type { RideReceipt } from '../types';

export interface RideReceiptPanelProps {
  receipt: RideReceipt;
}

/**
 * Deterministic locked-fare ride receipt. Values are rendered exactly as
 * returned by the server (`GET /portal/rides/{id}/receipt`); no tip or hidden
 * charge is ever added client-side.
 */
export function RideReceiptPanel({ receipt }: RideReceiptPanelProps) {
  const lines = receiptFareLines(receipt);
  const paid = String(receipt.paymentStatus ?? '').toLowerCase() === 'paid';
  const discountPaise = effectiveDiscountPaise(receipt);
  const totalAfterDiscount =
    discountPaise > 0
      ? Math.max(0, Math.round(Number(receipt.totalChargePaise) || 0) - discountPaise)
      : receipt.totalChargePaise;
  return (
    <section
      data-testid="ride-receipt-card"
      className="rounded-2xl border border-line bg-surface p-5 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-base font-bold text-ink">
            <ReceiptText size={17} aria-hidden className="text-brand-600" /> Ride receipt
          </h2>
          <p className="mt-0.5 break-all font-mono text-[10px] text-ink-mute">{receipt.receiptId}</p>
          <p className="mt-1 text-[11px] text-ink-soft">
            Issued {formatRideDateTime(receipt.issuedAt)} · payment {paymentStatusLabel(receipt.paymentStatus)}
            {receipt.mode ? ` · ${paymentModeLabel(receipt.mode)}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={paid ? 'ok' : receipt.paymentStatus === 'failed' ? 'danger' : 'warn'}>
            {paymentStatusLabel(receipt.paymentStatus)}
          </Badge>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="ride-receipt-print"
            onClick={() => window.print()}
            className="min-h-11 no-print"
          >
            <Printer size={14} aria-hidden /> Print / save
          </Button>
        </div>
      </div>

      <dl className="mt-4 grid gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-line/70 bg-brand-50/40 p-3">
          <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">
            {discountPaise > 0 ? 'Total after discount' : 'Total charge'}
          </dt>
          <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink">
            {formatPaise(totalAfterDiscount)}
          </dd>
        </div>
        <div className="rounded-xl border border-line/70 bg-white/70 p-3">
          <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">Amount paid</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums text-ink">{formatPaise(receipt.amountPaidPaise)}</dd>
        </div>
        <div className="rounded-xl border border-line/70 bg-white/70 p-3">
          <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">Amount due</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums text-ink">{formatPaise(receipt.amountDuePaise)}</dd>
        </div>
      </dl>

      {lines.length > 0 ? (
        <ul className="mt-4 divide-y divide-line/70 border-y border-line/70" data-testid="ride-receipt-lines">
          {lines.map((line) => (
            <li
              key={line.key}
              className={`flex items-start justify-between gap-3 py-2 text-xs ${
                line.key === 'total'
                  ? 'font-bold text-ink'
                  : line.key === 'ride_discount'
                    ? 'font-semibold text-emerald-700'
                    : 'text-ink-soft'
              }`}
            >
              <span className="min-w-0">
                {line.label}
                {line.hint ? <span className="mt-0.5 block text-[10px] font-normal text-ink-mute">{line.hint}</span> : null}
              </span>
              <span className="shrink-0 tabular-nums">{formatPaise(line.amountPaise)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {receipt.refund ? (
        <div
          data-testid="ride-receipt-refund"
          className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-900"
        >
          <p className="font-bold">Refund {receipt.refund.refundId}</p>
          <p className="mt-0.5">
            {formatPaise(receipt.refund.amountPaise)} · {receipt.refund.status.replace(/_/g, ' ')}
            {receipt.refund.providerRefundStatus ? ` · provider ${receipt.refund.providerRefundStatus}` : ''}
            {receipt.refund.processedAt ? ` · ${formatRideDateTime(receipt.refund.processedAt)}` : ''}
          </p>
        </div>
      ) : null}

      <div className="mt-3 rounded-xl border border-line/70 bg-white/70 p-3 text-[11px] leading-relaxed text-ink-soft">
        <p className="flex items-start gap-1.5 font-semibold text-ink">
          <ShieldCheck size={14} aria-hidden className="mt-0.5 shrink-0 text-brand-600" />
          {receipt.disclosure ||
            'Receipt built from the immutable locked fare snapshot and recorded payment facts.'}
        </p>
        <p className="mt-1.5">
          Tip recorded: {formatPaise(receipt.tipPaise)} (tip prompt shown: {receipt.tipPrompted ? 'yes' : 'no'}).
          {receipt.paymentReference ? ` Payment reference ${receipt.paymentReference}.` : ''}
          {receipt.provider ? ` Provider ${receipt.provider}.` : ''}
        </p>
        {receipt.devMode ? (
          <p className="mt-1 text-[10px] font-semibold text-amber-800">
            Dev adapter facts only: no real money was charged by this environment.
          </p>
        ) : null}
        {receipt.personalQrWarning ? <p className="mt-1.5 text-[10px] text-ink-mute">{receipt.personalQrWarning}</p> : null}
      </div>
    </section>
  );
}
