import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Info,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Volume2,
  Wallet,
} from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderRidesApi,
} from '../api/rider-rides.api';
import {
  buildRiderPaymentWarnings,
  canSelectRiderPaymentMode,
  formatPaise,
  formatRideCountdown,
  isRidePaymentPaid,
  normalizeRidePaymentMode,
  offerRemainingSeconds,
  paymentStatusLabel,
  qrStatusLabel,
  rideLockedFarePaise,
  ridePaymentModeLabel,
  shouldPlayRiderPaymentChime,
  type RidePaymentStatusView,
  type RideView,
  type RiderFinanceSummaryView,
  type RidePaymentModeValue,
} from '../lib/rider-rides-view';
import { playRiderPaymentChime } from '../lib/rider-voice-chime';

export interface RiderRidePaymentPanelProps {
  token: string;
  ride: RideView;
  summary: RiderFinanceSummaryView | null;
  onPaymentComplete?: (payment: RidePaymentStatusView) => void;
  onChooseAnotherRide?: () => void;
  onSummaryRefresh?: () => void | Promise<void>;
}

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Payment request failed. No payment state was changed. Please retry.';
}

function toneClass(tone: 'danger' | 'warn' | 'info'): string {
  if (tone === 'danger') return 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]';
  if (tone === 'warn') return 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]';
  return 'border-[#c8d7ef] bg-[#eef4fc] text-[#274c7a]';
}

function formatTime(iso: unknown): string {
  if (!iso) return 'unavailable';
  const parsed = new Date(String(iso));
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleTimeString('en-IN') : 'unavailable';
}

/**
 * Rider end-of-ride payment panel (Phase 7.2).
 *
 * Shows the server-payment status only: no client amount, no fake paid state.
 * Online/QR flows wait for the verified server status (polling via the
 * idempotent `payment-mode` replay response, because the rider API exposes no
 * GET payment status). The QR voice chime runs once only after the server
 * reports `paid` for a company QR. Cash completes only on explicit rider
 * confirmation after verified drop OTP.
 */
export function RiderRidePaymentPanel({
  token,
  ride,
  summary,
  onPaymentComplete,
  onChooseAnotherRide,
  onSummaryRefresh,
}: RiderRidePaymentPanelProps) {
  const [activeMode, setActiveMode] = useState<RidePaymentModeValue | null>(null);
  const [payment, setPayment] = useState<RidePaymentStatusView | null>(null);
  const [qr, setQr] = useState<RideView['qr'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [chimeNotice, setChimeNotice] = useState<string | null>(null);
  const [cashNote, setCashNote] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadedRideRef = useRef<string | null>(null);
  const paymentRef = useRef<RidePaymentStatusView | null>(null);
  const chimePlayedRef = useRef(false);
  const onCompleteRef = useRef(onPaymentComplete);
  const onSummaryRefreshRef = useRef(onSummaryRefresh);
  onCompleteRef.current = onPaymentComplete;
  onSummaryRefreshRef.current = onSummaryRefresh;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (loadedRideRef.current === ride.rideId) return;
    loadedRideRef.current = ride.rideId;
    chimePlayedRef.current = false;
    paymentRef.current = null;
    setPayment(null);
    setQr(null);
    setActiveMode(null);
    setBusy(false);
    setError(null);
    setPollError(null);
    setNotice(null);
    setChimeNotice(null);
    setCashNote('');

    const storedMode = normalizeRidePaymentMode(ride.paymentMode);
    if (ride.status === 'payment_pending' && storedMode === 'company_qr' && ride.qr) {
      const initial: RidePaymentStatusView = {
        rideId: ride.rideId,
        mode: 'company_qr',
        status: String(ride.paymentStatus || 'pending'),
        qr: ride.qr,
        qrStatus: ride.qrStatus ?? ride.qr.status,
        amountDuePaise: rideLockedFarePaise(ride),
        amountPaidPaise: 0,
        lockedFarePaise: rideLockedFarePaise(ride),
        personalQrWarning: ride.personalQrWarning,
      };
      paymentRef.current = initial;
      setPayment(initial);
      setQr(ride.qr);
      setActiveMode('company_qr');
    }
  }, [ride]);

  const applyStatus = useCallback((next: RidePaymentStatusView) => {
    const previous = paymentRef.current;
    if (shouldPlayRiderPaymentChime(previous, next, chimePlayedRef.current)) {
      chimePlayedRef.current = true;
      const result = playRiderPaymentChime();
      setChimeNotice(
        result.played
          ? `Voice chime played for the verified payment (${result.via}).`
          : 'Payment verified, but this browser blocked voice chime playback.',
      );
    }
    paymentRef.current = next;
    setPayment(next);
    if (next.qr) setQr(next.qr);
    if (isRidePaymentPaid(next)) {
      onCompleteRef.current?.(next);
      void onSummaryRefreshRef.current?.();
    }
  }, []);

  const paid =
    isRidePaymentPaid(payment) || String(ride.paymentStatus ?? '').toLowerCase() === 'paid';
  const selectable = canSelectRiderPaymentMode(ride, payment);
  const warningsState = buildRiderPaymentWarnings(summary, ride.vehicleClass);
  const lockedFarePaise = payment?.lockedFarePaise ?? rideLockedFarePaise(ride);
  const amountDuePaise =
    payment?.amountDuePaise ?? ride.fare?.totalChargePaise ?? lockedFarePaise ?? 0;
  const amountPaidPaise = payment?.amountPaidPaise ?? 0;
  const personalQrWarning = payment?.personalQrWarning ?? ride.personalQrWarning;

  const qrStatus = String(qr?.status ?? payment?.qrStatus ?? payment?.qr?.status ?? '')
    .trim()
    .toLowerCase();
  const qrExpired = activeMode === 'company_qr' && qrStatus === 'expired';
  const pollMode =
    activeMode === 'online' || activeMode === 'company_qr' ? activeMode : null;
  const shouldPoll = Boolean(pollMode) && !paid && !qrExpired;

  useEffect(() => {
    if (!shouldPoll || !pollMode) return;
    const intervalMs = Math.max(
      500,
      Math.min(
        10_000,
        Number(paymentRef.current?.pollIntervalMs ?? paymentRef.current?.pollAfterMs) || 2000,
      ),
    );
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const next = await riderRidesApi.selectPaymentMode(
          token,
          ride.rideId,
          { mode: pollMode },
          newRiderIdempotencyKey('ride-payment-poll'),
        );
        if (cancelled) return;
        setPollError(null);
        applyStatus(next);
      } catch (err) {
        if (cancelled) return;
        setPollError(errorMessage(err));
        if (
          err instanceof RiderApiError &&
          [400, 403, 404, 409, 422].includes(err.status)
        ) {
          return;
        }
      }
      if (!cancelled) timer = window.setTimeout(() => void tick(), intervalMs);
    };
    timer = window.setTimeout(() => void tick(), intervalMs);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [shouldPoll, pollMode, token, ride.rideId, applyStatus]);

  const stopLocalMode = () => {
    paymentRef.current = null;
    setPayment(null);
    setQr(null);
    setActiveMode(null);
    setError(null);
    setPollError(null);
    setNotice(null);
    setChimeNotice(null);
    setCashNote('');
  };

  const startOnline = async () => {
    if (busy || !selectable) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await riderRidesApi.selectPaymentMode(
        token,
        ride.rideId,
        { mode: 'online' },
        newRiderIdempotencyKey('ride-payment-mode-online'),
      );
      setActiveMode('online');
      applyStatus(next);
      if (!isRidePaymentPaid(next)) {
        setNotice(
          'Online mode selected. Waiting for the customer to pay in the app and for the verified gateway webhook.',
        );
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const startQr = async () => {
    if (busy || !selectable) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const selected = await riderRidesApi.selectPaymentMode(
        token,
        ride.rideId,
        { mode: 'company_qr' },
        newRiderIdempotencyKey('ride-payment-mode-qr'),
      );
      if (isRidePaymentPaid(selected)) {
        applyStatus(selected);
        return;
      }
      const nextQr = await riderRidesApi.createPaymentQr(
        token,
        ride.rideId,
        {},
        newRiderIdempotencyKey('ride-payment-qr-create'),
      );
      setActiveMode('company_qr');
      setQr(nextQr);
      applyStatus({
        ...selected,
        mode: 'company_qr',
        qr: nextQr,
        qrStatus: nextQr.status ?? selected.qrStatus ?? 'active',
      });
      setNotice(
        'Company UPI QR ready. The payment stays pending until the verified gateway webhook confirms it.',
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const regenerateQr = async () => {
    if (busy || paid) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const nextQr = await riderRidesApi.createPaymentQr(
        token,
        ride.rideId,
        { regenerate: true, action: 'regenerate' },
        newRiderIdempotencyKey('ride-payment-qr-regenerate'),
      );
      setQr(nextQr);
      const base = paymentRef.current ?? {
        rideId: ride.rideId,
        mode: 'company_qr',
        status: 'pending',
        amountDuePaise,
        amountPaidPaise: 0,
      };
      const merged: RidePaymentStatusView = {
        ...base,
        mode: 'company_qr',
        qr: nextQr,
        qrStatus: nextQr.status ?? 'active',
      };
      paymentRef.current = merged;
      setPayment(merged);
      setChimeNotice(null);
      setNotice('Company UPI QR regenerated. Old QR is expired provider-side.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const changeMode = async () => {
    if (busy) return;
    if (activeMode === 'company_qr' && qr && qrStatus === 'active') {
      try {
        await riderRidesApi.createPaymentQr(
          token,
          ride.rideId,
          { expire: true, action: 'expire' },
          newRiderIdempotencyKey('ride-payment-qr-expire'),
        );
      } catch {
        /* best-effort expiry; selecting another mode replaces pending state */
      }
    }
    stopLocalMode();
  };

  const chooseCash = () => {
    if (busy || warningsState.cashBlocked) return;
    setActiveMode('cash');
    setError(null);
    setNotice(null);
    setPollError(null);
  };

  const confirmCash = async () => {
    if (busy || paid) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const note = cashNote.trim();
      const next = await riderRidesApi.confirmCashCollected(
        token,
        ride.rideId,
        note ? { note } : {},
        newRiderIdempotencyKey('ride-payment-cash-collected'),
      );
      applyStatus(next);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (paid) {
    return (
      <section
        role="status"
        aria-live="polite"
        data-testid="rider-ride-payment-panel"
        className="space-y-3 rounded-2xl border border-[#b9dfc6] bg-[#eef8f1] p-4 text-sm"
      >
        <div
          data-testid="rider-payment-complete"
          data-status="paid"
          data-mode={payment?.mode ?? ride.paymentMode ?? ''}
          className="flex items-start gap-2"
        >
          <CheckCircle2 size={18} aria-hidden className="mt-0.5 shrink-0 text-[#1f6b3a]" />
          <div className="min-w-0 flex-1">
            <h2 className="font-bold text-[#1f6b3a]">Payment complete (verified by server)</h2>
            <p className="mt-1 text-xs text-[#1f6b3a]">
              Mode: {ridePaymentModeLabel(payment?.mode ?? ride.paymentMode)} - Paid{' '}
              {formatPaise(payment?.amountPaidPaise ?? amountPaidPaise)} of locked fare{' '}
              {formatPaise(lockedFarePaise ?? amountDuePaise)}
            </p>
            <p className="mt-0.5 text-[11px] text-[#2f5d3e]">
              {payment?.paidAt ? `Verified paid at ${formatTime(payment.paidAt)}. ` : ''}
              {payment?.paymentReference ? `Reference: ${payment.paymentReference}. ` : ''}
              {payment?.qrStatus ? `${qrStatusLabel(payment.qrStatus)}.` : ''}
            </p>
            {chimeNotice ? (
              <p
                data-testid="rider-payment-chime-status"
                data-chime-played="true"
                className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[#b9dfc6] bg-white px-2.5 py-1 text-[11px] font-bold text-[#1f6b3a]"
              >
                <Volume2 size={12} aria-hidden /> {chimeNotice}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onChooseAnotherRide ? (
            <button
              type="button"
              data-testid="rider-payment-done"
              onClick={onChooseAnotherRide}
              className="inline-flex min-h-11 items-center rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white"
            >
              Done - ready for the next ride
            </button>
          ) : null}
          <Link
            to="/rider/earnings"
            data-testid="rider-payment-earnings-link"
            className="inline-flex min-h-11 items-center rounded-xl border border-[#1f6b3a] bg-white px-3 py-2 text-xs font-bold text-[#1f6b3a]"
          >
            View earnings, slabs &amp; dues
          </Link>
          <Link
            to="/rider/support"
            data-testid="rider-dues-repayment-link"
            className="inline-flex min-h-11 items-center rounded-xl border border-[#e5e2dc] bg-white px-3 py-2 text-xs font-semibold text-[#555]"
          >
            Dues repayment help
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section
      data-testid="rider-ride-payment-panel"
      className="space-y-3 rounded-2xl border border-[#e5e2dc] bg-white p-4 text-sm shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
            Collect payment
          </p>
          <h2 className="mt-0.5 text-base font-bold">End-of-ride payment</h2>
          <p className="mt-0.5 text-[11px] text-[#6c655c]">
            Exact locked fare from the server: {formatPaise(lockedFarePaise ?? amountDuePaise)}. No tips
            or hidden fees are prompted; the server enforces payment policy and dues caps.
          </p>
        </div>
        <span
          data-testid="rider-payment-status"
          className="rounded-full border border-[#f0d9a6] bg-[#fbf3e1] px-2.5 py-1 text-[11px] font-bold text-[#7a5714]"
        >
          {paymentStatusLabel(payment?.status ?? ride.paymentStatus ?? 'pending')}
        </span>
      </div>

      {personalQrWarning ? (
        <p
          data-testid="rider-personal-qr-warning"
          className="flex items-start gap-1.5 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-3 py-2 text-[11px] font-semibold text-[#7a5714]"
        >
          <ShieldCheck size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{personalQrWarning}</span>
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          data-testid="rider-payment-error"
          className="flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          data-testid="rider-payment-notice"
          className="flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
        >
          <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{notice}</span>
        </p>
      ) : null}

      {!activeMode ? (
        <div data-testid="rider-payment-mode-selector" className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-2.5 text-[11px]">
              <p className="font-bold uppercase tracking-wide text-[#837b6f]">Dues</p>
              <p data-testid="rider-payment-dues" className="mt-0.5 text-sm font-extrabold text-[#8a2f25]">
                {warningsState.summaryAvailable ? formatPaise(warningsState.duesPaise) : 'Unavailable'}
              </p>
              <p className="mt-0.5 text-[#6c655c]">
                {warningsState.softCapPaise !== undefined && warningsState.hardCapPaise !== undefined
                  ? `Soft ${formatPaise(warningsState.softCapPaise)} / Hard ${formatPaise(warningsState.hardCapPaise)} (${ride.vehicleClass})`
                  : 'Dues caps unavailable'}
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-2.5 text-[11px]">
              <p className="font-bold uppercase tracking-wide text-[#837b6f]">Payment policy</p>
              <p
                data-testid="rider-payment-policy"
                data-policy={warningsState.policy}
                className="mt-0.5 text-sm font-extrabold text-[#1f1f1f]"
              >
                {warningsState.policyLabel}
              </p>
              <p className="mt-0.5 text-[#6c655c]">
                {warningsState.policy === 'online_only'
                  ? 'Cash blocked; use online or company QR.'
                  : 'Cash allowed only if server dues/caps checks pass.'}
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-2.5 text-[11px]">
              <p className="font-bold uppercase tracking-wide text-[#837b6f]">Online share (server policy)</p>
              <p
                data-testid="rider-payment-online-ratio"
                className="mt-0.5 text-sm font-extrabold text-[#1f1f1f]"
              >
                {warningsState.summaryAvailable ? `${warningsState.onlineSharePct}%` : 'Unavailable'}
                {warningsState.summaryAvailable ? ` / min ${warningsState.minOnlineSharePct}%` : ''}
              </p>
              <p className="mt-0.5 text-[#6c655c]">
                {warningsState.rollingWindowRides} of {warningsState.minSampleRides} sample rides
                {warningsState.onlinePolicyEnforced ? ' (rule active)' : ' (sample not full)'}
              </p>
            </div>
          </div>

          {warningsState.warnings.length > 0 ? (
            <ul data-testid="rider-payment-warnings" className="space-y-1.5">
              {warningsState.warnings.map((entry) => (
                <li
                  key={entry.code}
                  data-testid={`rider-payment-warning-${entry.code}`}
                  className={`flex items-start gap-1.5 rounded-xl border px-3 py-2 text-[11px] font-semibold ${toneClass(entry.tone)}`}
                >
                  {entry.tone === 'info' ? (
                    <Info size={13} aria-hidden className="mt-0.5 shrink-0" />
                  ) : (
                    <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" />
                  )}
                  <span>{entry.message}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] font-semibold text-[#1f6b3a]">
              No dues, policy or online-share warnings from the server finance summary.
            </p>
          )}

          <div className="grid gap-2 sm:grid-cols-3">
            <button
              type="button"
              data-testid="rider-payment-mode-online"
              disabled={busy}
              onClick={() => void startOnline()}
              className="rounded-xl border border-[#1f6b3a] bg-[#eef8f1] p-3 text-left disabled:opacity-45"
            >
              <span className="flex items-center gap-1.5 text-xs font-bold text-[#1f6b3a]">
                <CreditCard size={14} aria-hidden /> Online payment
              </span>
              <span className="mt-1 block text-[11px] leading-relaxed text-[#4a453d]">
                Customer pays in the app. Pending until the verified gateway webhook confirms it.
              </span>
            </button>
            <button
              type="button"
              data-testid="rider-payment-mode-company_qr"
              disabled={busy}
              onClick={() => void startQr()}
              className="rounded-xl border border-[#1f6b3a] bg-[#eef8f1] p-3 text-left disabled:opacity-45"
            >
              <span className="flex items-center gap-1.5 text-xs font-bold text-[#1f6b3a]">
                <QrCode size={14} aria-hidden /> Company UPI QR
              </span>
              <span className="mt-1 block text-[11px] leading-relaxed text-[#4a453d]">
                Trip-bound company QR for the locked fare with voice chime on verified payment.
              </span>
            </button>
            <button
              type="button"
              data-testid="rider-payment-mode-cash"
              data-blocked={warningsState.cashBlocked ? 'true' : 'false'}
              disabled={busy || warningsState.cashBlocked}
              onClick={chooseCash}
              className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3 text-left disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span className="flex items-center gap-1.5 text-xs font-bold text-[#4a453d]">
                <Wallet size={14} aria-hidden /> Cash
              </span>
              <span className="mt-1 block text-[11px] leading-relaxed text-[#6c655c]">
                {warningsState.cashBlocked
                  ? warningsState.cashBlockedReason || 'Blocked by server policy.'
                  : 'Confirm only after receiving the exact locked fare in cash.'}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[#efede8] pt-2 text-[11px]">
            <Link
              to="/rider/earnings"
              data-testid="rider-dues-repayment-link"
              className="inline-flex min-h-11 items-center font-bold text-[#1f6b3a] underline"
            >
              Dues repayment &amp; ledger
            </Link>
            <span className="text-[#837b6f]">
              Outstanding dues are auto-offset from future online/QR payouts and ledger credits. No
              in-app repayment gateway in v1; contact support for manual repayment.
            </span>
          </div>
        </div>
      ) : null}

      {activeMode === 'online' ? (
        <div
          data-testid="rider-payment-online-wait"
          className="space-y-2 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] p-3 text-xs text-[#7a5714]"
        >
          <p className="flex items-center gap-1.5 font-bold">
            <Loader2 size={14} aria-hidden className="animate-spin motion-reduce:animate-none" /> Waiting for verified online payment
          </p>
          <p>
            Amount due {formatPaise(amountDuePaise)}. Payment stays pending until the gateway webhook
            confirms it. {payment?.paymentStage ? `Stage: ${payment.paymentStage.replace(/_/g, ' ')}.` : ''}
            {payment?.payoutSpeed ? ` Payout speed: ${payment.payoutSpeed}.` : ''}
          </p>
          <p className="text-[11px] text-[#7a5714]/90">
            The screen checks the server status periodically. A dev/test order never marks the ride
            paid; no real money is collected in dev mode.
          </p>
          {pollError ? (
            <p data-testid="rider-payment-poll-error" role="status" className="text-[11px] font-semibold text-[#8a2f25]">
              Status check issue: {pollError} Retrying automatically.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              data-testid="rider-payment-change-mode"
              disabled={busy}
              onClick={() => void changeMode()}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#e5e2dc] bg-white px-3 py-1.5 text-[11px] font-bold text-[#555] disabled:opacity-45"
            >
              Choose another mode
            </button>
          </div>
        </div>
      ) : null}

      {activeMode === 'company_qr' ? (
        <div
          data-testid="rider-payment-qr-screen"
          data-qr-status={qrStatus || 'pending'}
          className="space-y-2 rounded-xl border border-[#cfc9be] bg-[#faf8f4] p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold">
              <QrCode size={15} aria-hidden /> {qrStatusLabel(qrStatus || 'active')}
            </p>
            <span
              data-testid="rider-payment-qr-expiry"
              className="rounded-full border border-[#e5e2dc] bg-white px-2.5 py-1 text-[11px] font-bold text-[#555]"
            >
              {qr?.expiresAt
                ? qrExpired
                  ? 'Expired'
                  : `Expires in ${formatRideCountdown(offerRemainingSeconds(qr.expiresAt, nowMs))}`
                : 'Expiry unavailable'}
            </span>
          </div>
          <p className="text-xs text-[#4a453d]">
            Company QR bound to ride {ride.rideId} for {formatPaise(qr?.amountPaise ?? amountDuePaise)}.
            Show this to the customer; pay only this company QR, never a driver personal QR.
          </p>
          {qr?.qrPayload || qr?.upiUri ? (
            <pre
              data-testid="rider-payment-qr-payload"
              className="max-h-28 overflow-auto break-all whitespace-pre-wrap rounded-lg border border-[#e5e2dc] bg-white px-2.5 py-2 font-mono text-[10px] text-[#4a453d]"
            >
              {qr?.qrPayload || qr?.upiUri}
            </pre>
          ) : (
            <p data-testid="rider-payment-qr-missing" className="text-[11px] font-semibold text-[#8a2f25]">
              The server did not return QR payload details. Regenerate the company QR.
            </p>
          )}
          <p className="text-[10px] text-[#6c655c]">
            {qr?.qrId ? `QR: ${qr.qrId}. ` : ''}
            {qr?.provider ? `Provider: ${qr.provider}. ` : ''}
            {qr?.disclosure || 'Paid status comes only from the verified payment confirmation.'}
          </p>
          <p
            data-testid="rider-payment-chime-status"
            data-chime-played={chimeNotice ? 'true' : 'false'}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold ${
              chimeNotice
                ? 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]'
                : 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]'
            }`}
          >
            <Volume2 size={11} aria-hidden />
            {chimeNotice ?? 'Voice chime armed - plays once when the server confirms payment.'}
          </p>
          {qrExpired ? (
            <p role="status" data-testid="rider-payment-qr-expired" className="text-[11px] font-semibold text-[#8a2f25]">
              This company QR expired. Regenerate it to continue collecting payment.
            </p>
          ) : null}
          {pollError ? (
            <p data-testid="rider-payment-poll-error" role="status" className="text-[11px] font-semibold text-[#8a2f25]">
              Status check issue: {pollError} Retrying automatically.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              data-testid="rider-payment-qr-regenerate"
              disabled={busy}
              onClick={() => void regenerateQr()}
              className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#1f6b3a] bg-white px-3 py-1.5 text-[11px] font-bold text-[#1f6b3a] disabled:opacity-45"
            >
              <RefreshCw size={12} aria-hidden /> Regenerate QR
            </button>
            <button
              type="button"
              data-testid="rider-payment-change-mode"
              disabled={busy}
              onClick={() => void changeMode()}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#e5e2dc] bg-white px-3 py-1.5 text-[11px] font-bold text-[#555] disabled:opacity-45"
            >
              Choose another mode
            </button>
            <Link
              to="/rider/earnings"
              data-testid="rider-dues-repayment-link"
              className="inline-flex min-h-11 items-center rounded-xl border border-[#e5e2dc] bg-white px-3 py-1.5 text-[11px] font-bold text-[#555]"
            >
              Dues repayment &amp; ledger
            </Link>
          </div>
        </div>
      ) : null}

      {activeMode === 'cash' ? (
        <div
          data-testid="rider-payment-cash-panel"
          className="space-y-2 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] p-3 text-xs text-[#7a5714]"
        >
          <p className="flex items-center gap-1.5 font-bold">
            <Wallet size={14} aria-hidden /> Confirm cash received: {formatPaise(lockedFarePaise ?? amountDuePaise)}
          </p>
          <p>
            Collect the exact locked fare in cash from the customer. Confirming records your dues
            (commission + platform fee + applicable tax/pass-through) immediately and completes the ride.
          </p>
          {warningsState.warnings.map((entry) => (
            <p
              key={`cash-${entry.code}`}
              data-testid={`rider-cash-warning-${entry.code}`}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${toneClass(entry.tone)}`}
            >
              {entry.message}
            </p>
          ))}
          <label className="block text-[11px] font-semibold">
            Cash note (optional, max 300 chars)
            <input
              data-testid="rider-payment-cash-note"
              value={cashNote}
              onChange={(event) => setCashNote(event.target.value)}
              maxLength={300}
              className="mt-1 block min-h-11 w-full rounded-xl border border-[#d9d3c7] bg-white px-3 py-2 text-sm text-[#1f1f1f]"
            />
          </label>
          <p className="text-[10px] text-[#7a5714]/90">
            Cash requires verified drop OTP, the zone cash flag/settlement gate and a passing dues-cap
            check on the server. Any rejection leaves payment unchanged.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              data-testid="rider-payment-cash-confirm"
              disabled={busy}
              onClick={() => void confirmCash()}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
            >
              I received cash - complete ride
            </button>
            <button
              type="button"
              data-testid="rider-payment-change-mode"
              disabled={busy}
              onClick={() => void changeMode()}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#e5e2dc] bg-white px-3 py-2 text-xs font-bold text-[#555] disabled:opacity-45"
            >
              Choose another mode
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
