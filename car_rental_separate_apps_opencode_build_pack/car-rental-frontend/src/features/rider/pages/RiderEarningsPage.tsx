import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, RefreshCw, Wallet } from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderAppApi,
} from '../api/rider-app.api';
import {
  formatRiderDate,
  formatRiderMoney,
  ledgerTypeLabel,
  penaltyStatusLabel,
  penaltyTypeLabel,
  readRiderToken,
  validateAppealForm,
  type RiderEarningsSummaryView,
  type RiderLedgerEntryView,
  type RiderPayoutView,
  type RiderPenaltyView,
} from '../lib/rider-app-view';
import { RiderRidesEarningsPanel } from '../components/RiderRidesEarningsPanel';

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not load rider earnings.';
}

export function RiderEarningsPage() {
  const [token] = useState(() => readRiderToken());
  const [summary, setSummary] = useState<RiderEarningsSummaryView | null>(null);
  const [ledger, setLedger] = useState<RiderLedgerEntryView[]>([]);
  const [payouts, setPayouts] = useState<RiderPayoutView[]>([]);
  const [penalties, setPenalties] = useState<RiderPenaltyView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [appealFor, setAppealFor] = useState<string | null>(null);
  const [appealReason, setAppealReason] = useState('');
  const [appealRefs, setAppealRefs] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [nextSummary, nextLedger, nextPayouts, nextPenalties] = await Promise.all([
        riderAppApi.getEarningsSummary(token).catch(() => null),
        riderAppApi.listLedger(token, 1, 30).catch(() => []),
        riderAppApi.listPayouts(token, 1, 20).catch(() => []),
        riderAppApi.listPenalties(token, 1, 20).catch(() => []),
      ]);
      setSummary(nextSummary ?? {});
      setLedger(Array.isArray(nextLedger) ? nextLedger : []);
      setPayouts(Array.isArray(nextPayouts) ? nextPayouts : []);
      setPenalties(Array.isArray(nextPenalties) ? nextPenalties : []);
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

  const submitAppeal = async () => {
    if (!token || !appealFor || busy) return;
    const validation = validateAppealForm({ reason: appealReason });
    if (validation) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const refs = appealRefs
        .split(/[,\n]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 10);
      await riderAppApi.appealPenalty(
        token,
        appealFor,
        { reason: appealReason.trim(), ...(refs.length ? { evidenceRefs: refs } : {}) },
        newRiderIdempotencyKey('rider-penalty-appeal'),
      );
      setNotice('Appeal submitted. Ops will review the penalty and evidence.');
      setAppealFor(null);
      setAppealReason('');
      setAppealRefs('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="rider-earnings-page" className="space-y-4">
      <header>
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
          Kwiqdo Rider
        </p>
        <h1 className="mt-0.5 text-lg font-extrabold">Earnings &amp; ledger</h1>
        <p className="mt-0.5 text-[11px] leading-relaxed text-[#6c655c]">
          Local rides earnings, dues, penalties and payouts from the server.
        </p>
      </header>
      <RiderRidesEarningsPanel token={token} />
      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">Earnings overview</h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[#6c655c]">
              Server finance totals only; nothing is calculated on this device.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || busy}
            className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
          >
            <RefreshCw size={13} aria-hidden />
            Refresh
          </button>
        </div>

        {error ? (
          <p
            role="alert"
            data-testid="rider-earnings-error"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
          >
            <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            data-testid="rider-earnings-notice"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
          >
            <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{notice}</span>
          </p>
        ) : null}

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">Today</p>
            <p data-testid="rider-earnings-today" className="mt-1 font-extrabold">
              {formatRiderMoney(summary?.today)}
            </p>
          </div>
          <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">Week</p>
            <p data-testid="rider-earnings-week" className="mt-1 font-extrabold">
              {formatRiderMoney(summary?.week)}
            </p>
          </div>
          <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">Month</p>
            <p data-testid="rider-earnings-month" className="mt-1 font-extrabold">
              {formatRiderMoney(summary?.month)}
            </p>
          </div>
          <div className="rounded-xl border border-[#b9dfc6] bg-[#eef8f1] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#1f6b3a]">
              Available
            </p>
            <p data-testid="rider-earnings-balance" className="mt-1 flex items-center gap-1 font-extrabold text-[#1f6b3a]">
              <Wallet size={14} aria-hidden />
              {formatRiderMoney(summary?.availableBalance)}
            </p>
          </div>
        </div>
        <p className="mt-3 text-[11px] text-[#837b6f]">
          Completed jobs: {Number(summary?.completedJobs ?? 0)} · Lifetime earnings{' '}
          {formatRiderMoney(summary?.lifetimeEarnings)} · Penalties{' '}
          {formatRiderMoney(summary?.lifetimePenalties)} · Paid out{' '}
          {formatRiderMoney(summary?.totalPaidOut)}
        </p>
        <Link
          to="/rider/milestones"
          data-testid="rider-earnings-milestones-link"
          className="mt-3 inline-flex items-center gap-1 rounded-xl border border-[#1f6b3a] px-3 py-1.5 text-[11px] font-bold text-[#1f6b3a]"
        >
          View rewards, milestones &amp; free days
        </Link>
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold">Penalties &amp; appeals</h2>
        {penalties.length === 0 ? (
          <p data-testid="rider-penalties-empty" className="mt-2 text-xs text-[#6c655c]">
            No penalties on your account.
          </p>
        ) : (
          <ul data-testid="rider-penalties-list" className="mt-3 space-y-2">
            {penalties.map((penalty) => {
              const canAppeal = penalty.status === 'applied';
              return (
                <li
                  key={penalty.penaltyId}
                  data-testid={`rider-penalty-${penalty.penaltyId}`}
                  className="rounded-xl border border-[#e5e2dc] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold">
                      {penaltyTypeLabel(penalty.type)} · {formatRiderMoney(penalty.amount)}
                    </p>
                    <span className="rounded-full border border-[#e5e2dc] bg-[#faf9f6] px-2 py-0.5 text-[10px] font-bold uppercase">
                      {penaltyStatusLabel(penalty.status)}
                    </span>
                  </div>
                  {penalty.reason ? <p className="mt-1 text-[#555]">{penalty.reason}</p> : null}
                  <p className="mt-1 text-[11px] text-[#837b6f]">
                    {penalty.createdAt ? formatRiderDate(penalty.createdAt, true) : penalty.penaltyId}
                  </p>
                  {penalty.appealResolutionNote ? (
                    <p className="mt-1 text-[11px] text-[#555]">
                      Review note: {penalty.appealResolutionNote}
                    </p>
                  ) : null}
                  {canAppeal ? (
                    <button
                      type="button"
                      data-testid={`rider-penalty-appeal-${penalty.penaltyId}`}
                      onClick={() => {
                        setAppealFor(penalty.penaltyId);
                        setAppealReason('');
                        setAppealRefs('');
                        setError(null);
                        setNotice(null);
                      }}
                      className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-[#1f6b3a] px-3 py-1.5 text-[11px] font-bold text-[#1f6b3a]"
                    >
                      Appeal penalty
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {appealFor ? (
          <form
            data-testid="rider-appeal-form"
            className="mt-3 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] p-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitAppeal();
            }}
          >
            <p className="text-xs font-bold text-[#7a5714]">Appeal penalty {appealFor}</p>
            <label className="mt-2 block text-xs font-semibold text-[#555]">
              Why should this penalty be waived?
              <textarea
                data-testid="rider-appeal-reason"
                aria-label="Appeal reason"
                value={appealReason}
                onChange={(event) => setAppealReason(event.target.value)}
                rows={3}
                maxLength={500}
                className="mt-1 min-h-20 w-full rounded-xl border border-[#e5e2dc] bg-white px-3 py-2 text-sm"
                placeholder="Explain what happened with job/evidence details"
              />
            </label>
            <label className="mt-2 block text-xs font-semibold text-[#555]">
              Evidence references (optional, comma separated)
              <input
                aria-label="Appeal evidence references"
                value={appealRefs}
                onChange={(event) => setAppealRefs(event.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-[#e5e2dc] bg-white px-3 py-2 text-sm"
                placeholder="photo:1, chat:thread_1"
              />
            </label>
            <div className="mt-3 flex gap-2">
              <button
                type="submit"
                data-testid="rider-appeal-submit"
                disabled={busy}
                className="inline-flex min-h-11 items-center rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
              >
                Submit appeal
              </button>
              <button
                type="button"
                onClick={() => setAppealFor(null)}
                disabled={busy}
                className="inline-flex min-h-11 items-center rounded-xl border border-[#e5e2dc] bg-white px-3 py-2 text-xs font-bold text-[#555]"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold">Ledger entries</h2>
        {ledger.length === 0 ? (
          <p data-testid="rider-ledger-empty" className="mt-2 text-xs text-[#6c655c]">
            No ledger entries yet. Completed rides credit your net earnings here.
          </p>
        ) : (
          <ul data-testid="rider-ledger-list" className="mt-3 divide-y divide-[#efede8]">
            {ledger.map((entry) => {
              const amount = Number(entry.amount) || 0;
              return (
                <li
                  key={entry.entryId}
                  data-testid="rider-ledger-entry"
                  className="flex items-start justify-between gap-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold">{ledgerTypeLabel(entry.type)}</p>
                    <p className="break-words text-[11px] text-[#6c655c]">
                      {entry.description || entry.jobId || entry.penaltyId || entry.payoutId || entry.entryId}
                    </p>
                    <p className="text-[10px] text-[#837b6f]">
                      {formatRiderDate(entry.createdAt, true)} · balance {formatRiderMoney(entry.balanceAfter)}
                    </p>
                  </div>
                  <p
                    className={`shrink-0 font-extrabold ${
                      amount < 0 ? 'text-[#8a2f25]' : 'text-[#1f6b3a]'
                    }`}
                  >
                    {amount < 0 ? '−' : '+'}
                    {formatRiderMoney(Math.abs(amount))}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold">Payouts</h2>
        {payouts.length === 0 ? (
          <p data-testid="rider-payouts-empty" className="mt-2 text-xs text-[#6c655c]">
            No payouts yet. Payout batches appear here with bank/UPI references.
          </p>
        ) : (
          <ul data-testid="rider-payouts-list" className="mt-3 space-y-2">
            {payouts.map((payout) => (
              <li
                key={`${payout.batchId || ''}-${payout.payoutId}`}
                data-testid="rider-payout-item"
                className="rounded-xl border border-[#e5e2dc] p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold">{formatRiderMoney(payout.amount)}</p>
                  <span className="rounded-full border border-[#e5e2dc] px-2 py-0.5 text-[10px] font-bold uppercase">
                    {payout.status}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[#6c655c]">
                  {payout.method ? payout.method.toUpperCase() : 'Payout'} ·{' '}
                  {formatRiderDate(payout.createdAt, true)}
                </p>
                {payout.reference ? (
                  <p className="mt-0.5 break-all text-[10px] text-[#837b6f]">Ref: {payout.reference}</p>
                ) : null}
                {payout.devMode && payout.disclosure ? (
                  <p className="mt-1 text-[10px] text-[#7a5714]">{payout.disclosure}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
