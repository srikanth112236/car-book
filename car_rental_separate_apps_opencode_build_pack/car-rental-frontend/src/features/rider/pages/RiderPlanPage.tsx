import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, CreditCard, RefreshCw } from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderAppApi,
} from '../api/rider-app.api';
import {
  formatRiderDate,
  formatRiderMoney,
  planDurationLabel,
  planStatusLabel,
  readRiderToken,
  type RiderInvoiceView,
  type RiderPlanView,
  type RiderSubscriptionView,
} from '../lib/rider-app-view';

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not load rider plans.';
}

export function RiderPlanPage() {
  const [token] = useState(() => readRiderToken());
  const [plans, setPlans] = useState<RiderPlanView[]>([]);
  const [current, setCurrent] = useState<RiderSubscriptionView | null>(null);
  const [invoices, setInvoices] = useState<RiderInvoiceView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [nextPlans, nextCurrent, nextInvoices] = await Promise.all([
        riderAppApi.listPlans(token).catch(() => []),
        riderAppApi.getCurrentSubscription(token).catch(() => null),
        riderAppApi.listInvoices(token, 1, 20).catch(() => []),
      ]);
      setPlans(Array.isArray(nextPlans) ? nextPlans : []);
      setCurrent(nextCurrent);
      setInvoices(Array.isArray(nextInvoices) ? nextInvoices : []);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const buyPlan = async (plan: RiderPlanView) => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await riderAppApi.purchasePlan(
        token,
        plan.code,
        { gateway: 'dev' },
        newRiderIdempotencyKey('rider-plan-buy'),
      );
      setNotice(
        `Purchase order created for ${plan.name} (${planStatusLabel(result.status)}). ${
          result.disclosure || 'Plan activation happens only after signed payment confirmation.'
        }`,
      );
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const cancelPlan = async () => {
    if (!token || busy || !current) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await riderAppApi.cancelSubscription(
        token,
        { atPeriodEnd: true, reason: 'Cancelled from rider app' },
        newRiderIdempotencyKey('rider-plan-cancel'),
      );
      setNotice(`Subscription will not auto-renew (${planStatusLabel(result.status)}).`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const canCancel =
    current &&
    ['active', 'renewal_due', 'grace', 'past_due'].includes(String(current.status));

  return (
    <div data-testid="rider-plan-page" className="space-y-4">
      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
              Plan store
            </p>
            <h1 className="mt-0.5 text-lg font-extrabold">Daily · Weekly · Monthly plans</h1>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || busy}
            className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
          >
            <RefreshCw size={13} aria-hidden />
            Refresh
          </button>
        </div>

        {error ? (
          <p
            role="alert"
            data-testid="rider-plan-error"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
          >
            <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            data-testid="rider-plan-notice"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
          >
            <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{notice}</span>
          </p>
        ) : null}

        <div
          data-testid="rider-current-plan"
          data-plan-status={current?.status ?? 'none'}
          className="mt-4 rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3 text-xs"
        >
          <p className="font-bold">Current plan</p>
          {current ? (
            <>
              <p className="mt-1 flex flex-wrap items-center gap-2">
                <span className="font-extrabold">
                  {current.planName || current.planCode}
                </span>
                <span className="rounded-full border border-[#b9dfc6] bg-[#eef8f1] px-2 py-0.5 text-[10px] font-bold text-[#1f6b3a]">
                  {planStatusLabel(current.status)}
                </span>
              </p>
              <p className="mt-1 text-[#555]">
                Valid until {formatRiderDate(current.endsAt, true)}
                {typeof current.fairUseRemaining === 'number'
                  ? ` · ${current.fairUseRemaining} fair-use job(s) left`
                  : ''}
              </p>
              {typeof current.jobsUsed === 'number' && typeof current.jobQuota === 'number' ? (
                <p className="mt-0.5 text-[11px] text-[#837b6f]">
                  Jobs used this period: {current.jobsUsed} / {current.jobQuota}
                  {current.fairUseExhausted ? ' (quota exhausted - new offers blocked)' : ''}
                </p>
              ) : null}
              {current.cancelAtPeriodEnd ? (
                <p className="mt-1 text-[11px] text-[#7a5714]">
                  Auto-renew is off; plan ends at period end.
                </p>
              ) : null}
              {canCancel ? (
                <button
                  type="button"
                  data-testid="rider-cancel-plan"
                  disabled={busy}
                  onClick={() => void cancelPlan()}
                  className="mt-2 rounded-xl border border-[#e6c9c4] px-3 py-1.5 text-[11px] font-bold text-[#8a2f25] disabled:opacity-45"
                >
                  Cancel auto-renew
                </button>
              ) : null}
            </>
          ) : (
            <p className="mt-1 text-[#6c655c]" data-testid="rider-current-plan-none">
              No active plan. Choose a plan below to receive new offers.
            </p>
          )}
        </div>
      </section>

      <section className="space-y-3" aria-label="Available rider plans">
        {plans.length === 0 && !loading ? (
          <p data-testid="rider-plans-empty" className="rounded-2xl border border-[#e5e2dc] bg-white p-4 text-xs text-[#6c655c]">
            No plans are published by your operator yet. Contact support to enable rider plans.
          </p>
        ) : null}
        {plans.map((plan) => {
          const total = Number(plan.totalPrice ?? (plan.price || 0) + (plan.taxAmount ?? 0));
          const activeForPlan = current?.planCode === plan.code && ['active', 'renewal_due', 'grace'].includes(String(current?.status));
          return (
            <article
              key={plan.code}
              data-testid="rider-plan-card"
              data-plan-code={plan.code}
              className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
                    {planDurationLabel(plan.durationType)} · {plan.durationHours ?? 0}h
                  </p>
                  <h2 className="mt-0.5 text-base font-extrabold">{plan.name}</h2>
                  <p className="text-xs text-[#6c655c]">Code {plan.code}</p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-extrabold">{formatRiderMoney(total)}</p>
                  <p className="text-[10px] text-[#837b6f]">
                    incl. {plan.gstPct}% GST ({formatRiderMoney(plan.taxAmount)})
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                <span className="rounded-full bg-[#f3f0e9] px-2 py-0.5">
                  {plan.jobQuotaFairUse ?? 0} fair-use jobs
                </span>
                <span className="rounded-full bg-[#f3f0e9] px-2 py-0.5">
                  {(plan.vehicleClasses ?? ['2W', '3W']).join(', ')}
                </span>
                {typeof plan.commissionRate === 'number' ? (
                  <span className="rounded-full bg-[#f3f0e9] px-2 py-0.5">
                    {plan.commissionRate}% commission
                  </span>
                ) : null}
                {plan.autoRenewAllowed ? (
                  <span className="rounded-full bg-[#eef8f1] px-2 py-0.5 text-[#1f6b3a]">
                    Auto-renew available
                  </span>
                ) : null}
              </div>
              {plan.refundPolicy ? (
                <p className="mt-2 text-[11px] text-[#6c655c]">Refund policy: {plan.refundPolicy}</p>
              ) : null}
              <button
                type="button"
                data-testid={`rider-buy-${plan.code}`}
                disabled={busy || activeForPlan}
                onClick={() => void buyPlan(plan)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#1f6b3a] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
              >
                <CreditCard size={14} aria-hidden />
                {activeForPlan ? 'Current plan' : 'Buy plan'}
              </button>
            </article>
          );
        })}
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold">Invoices</h2>
        {invoices.length === 0 ? (
          <p data-testid="rider-invoices-empty" className="mt-2 text-xs text-[#6c655c]">
            No invoices yet.
          </p>
        ) : (
          <ul data-testid="rider-invoices-list" className="mt-3 space-y-2">
            {invoices.map((invoice) => (
              <li
                key={invoice.invoiceId}
                data-testid="rider-invoice-item"
                className="rounded-xl border border-[#e5e2dc] p-3 text-xs"
              >
                <div className="flex item-center justify-between gap-2">
                  <p className="font-bold">{invoice.invoiceNumber || invoice.invoiceId}</p>
                  <p className="font-extrabold">{formatRiderMoney(invoice.totalAmount ?? invoice.amount)}</p>
                </div>
                <p className="mt-1 text-[11px] text-[#6c655c]">
                  {invoice.planName || invoice.planCode || invoice.kind || 'Plan purchase'} ·{' '}
                  {formatRiderDate(invoice.issuedAt)} · {invoice.status}
                </p>
                {invoice.disclosure ? (
                  <p className="mt-1 text-[10px] text-[#7a5714]">{invoice.disclosure}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
