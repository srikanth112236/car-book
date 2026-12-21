import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  RefreshCw,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { RiderApiError, riderRidesApi } from '../api/rider-rides.api';
import {
  buildRiderOnlineShareView,
  buildRiderPaymentWarnings,
  buildRiderSlabProgress,
  formatPaise,
  ledgerEntryTypeLabel,
  resolveRiderDuesCaps,
  type RideLedgerEntryView,
  type RiderFinanceSummaryView,
} from '../lib/rider-rides-view';

export interface RiderRidesEarningsPanelProps {
  token: string;
  vehicleClass?: string;
}

const DUE_CLASSES = ['BIKE', 'AUTO', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV'];

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not load local rides earnings.';
}

function formatDateTime(iso: unknown): string {
  if (!iso) return 'time unavailable';
  const parsed = new Date(String(iso));
  return Number.isFinite(parsed.getTime())
    ? parsed.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : 'time unavailable';
}

function formatSlabRange(slab: { fromRide: number; toRide: number | null }): string {
  return `Rides ${slab.fromRide}-${slab.toRide ?? 'plus'}`;
}

function formatPercent(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded}%`;
}

function toneClass(tone: 'danger' | 'warn' | 'info'): string {
  if (tone === 'danger') return 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]';
  if (tone === 'warn') return 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]';
  return 'border-[#c8d7ef] bg-[#eef4fc] text-[#274c7a]';
}

/**
 * Local Rides rider earnings panel (Phase 7.2): today's slab progress,
 * rolling 40% online-share indicator, balance/dues with caps, dues repayment
 * guidance and recent ride ledger entries, all from server finance APIs.
 */
export function RiderRidesEarningsPanel({ token, vehicleClass }: RiderRidesEarningsPanelProps) {
  const [summary, setSummary] = useState<RiderFinanceSummaryView | null>(null);
  const [ledger, setLedger] = useState<RideLedgerEntryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setLedgerError(null);
    const [summaryResult, ledgerResult] = await Promise.allSettled([
      riderRidesApi.getFinanceSummary(token),
      riderRidesApi.listLedger(token, 1, 20),
    ]);
    if (summaryResult.status === 'fulfilled') {
      setSummary(summaryResult.value ?? null);
    } else {
      setError(errorMessage(summaryResult.reason));
    }
    if (ledgerResult.status === 'fulfilled') {
      setLedger(Array.isArray(ledgerResult.value) ? ledgerResult.value : []);
    } else {
      setLedger([]);
      setLedgerError(errorMessage(ledgerResult.reason));
    }
    setLoading(false);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const slabs = buildRiderSlabProgress(summary);
  const onlineShare = buildRiderOnlineShareView(summary);
  const warnings = buildRiderPaymentWarnings(summary, vehicleClass ?? undefined);

  return (
    <section
      id="rider-rides-earnings"
      data-testid="rider-rides-earnings-panel"
      className="space-y-4 rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
            Local rides
          </p>
          <h2 className="mt-0.5 flex items-center gap-1.5 text-base font-extrabold">
            <TrendingUp size={16} aria-hidden className="text-[#1f6b3a]" /> Rides earnings, slabs
            &amp; dues
          </h2>
          <p className="mt-0.5 text-[11px] text-[#6c655c]">
            Today&apos;s commission slabs, rolling online-payment share policy, balance/dues and ride
            ledger from the server finance summary.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/rider/ride"
            data-testid="rider-rides-go-to-mode"
            className="inline-flex min-h-11 items-center rounded-xl border border-[#1f6b3a] px-2.5 py-1.5 text-[11px] font-bold text-[#1f6b3a]"
          >
            Ride mode
          </Link>
          <button
            type="button"
            data-testid="rider-rides-earnings-refresh"
            onClick={() => void load()}
            disabled={loading || !token}
            className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
          >
            <RefreshCw size={13} aria-hidden /> Refresh
          </button>
        </div>
      </div>

      {!token ? (
        <p
          data-testid="rider-rides-earnings-token-missing"
          className="rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-3 py-2 text-xs text-[#7a5714]"
        >
          Rider sign-in required. Open the rider app and sign in to see local rides earnings.
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          data-testid="rider-rides-earnings-error"
          className="flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" /> <span>{error}</span>
        </p>
      ) : null}

      {loading && !summary ? (
        <p role="status" className="text-xs font-semibold text-[#837b6f]">
          Loading local rides earnings...
        </p>
      ) : null}

      {summary ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">Today</p>
              <p data-testid="rider-rides-today-earnings" className="mt-1 text-base font-extrabold">
                {formatPaise(slabs.todayEarningsPaise)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#837b6f]">
                {slabs.todayRideCount} completed ride{slabs.todayRideCount === 1 ? '' : 's'}
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                Today commission
              </p>
              <p data-testid="rider-rides-today-commission" className="mt-1 text-base font-extrabold">
                {formatPaise(slabs.todayCommissionPaise)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#837b6f]">Locked per completed ride</p>
            </div>
            <div className="rounded-xl border border-[#b9dfc6] bg-[#eef8f1] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#1f6b3a]">
                Balance (payable)
              </p>
              <p data-testid="rider-rides-balance" className="mt-1 flex items-center gap-1 text-base font-extrabold text-[#1f6b3a]">
                <Wallet size={14} aria-hidden /> {formatPaise(warnings.payablePaise || summary.payablePaise)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#2f5d3e]">From completed rides</p>
            </div>
            <div className="rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#8a2f25]">Dues</p>
              <p data-testid="rider-rides-dues" className="mt-1 text-base font-extrabold text-[#8a2f25]">
                {formatPaise(warnings.duesPaise || summary.duesPaise)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#8a2f25]/80">
                {warnings.hardCapPaise !== undefined
                  ? `Hard cap ${formatPaise(warnings.hardCapPaise)}${vehicleClass ? ` (${vehicleClass})` : ''}`
                  : 'Caps by class below'}
              </p>
            </div>
          </div>

          <div
            data-testid="rider-rides-slab-progress"
            className="rounded-2xl border border-[#e5e2dc] bg-[#faf9f6] p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">Today&apos;s commission slabs</h3>
                <p
                  data-testid="rider-rides-current-slab"
                  data-slab-number={slabs.slabNumber}
                  className="mt-0.5 text-xs font-semibold text-[#4a453d]"
                >
                  Current slab {slabs.slabNumber}: {slabs.slabRangeLabel} (effective{' '}
                  {formatPercent(slabs.ratePercent)})
                </p>
              </div>
              <span className="rounded-full border border-[#e5e2dc] bg-white px-2.5 py-1 text-[11px] font-bold text-[#555]">
                {slabs.nextSlabLabel}
              </span>
            </div>
            <ol className="mt-3 grid gap-2 sm:grid-cols-3">
              {slabs.slabs.map((slab) => (
                <li
                  key={slab.slab}
                  data-testid={`rider-rides-slab-${slab.slab}`}
                  data-current={slab.current ? 'true' : 'false'}
                  className={`rounded-xl border p-2.5 text-xs ${
                    slab.current
                      ? 'border-[#1f6b3a] bg-[#eef8f1] font-bold text-[#1f6b3a]'
                      : 'border-[#e5e2dc] bg-white text-[#555]'
                  }`}
                >
                  <p className="flex items-center justify-between gap-2">
                    <span>{formatSlabRange(slab)}</span>
                    {slab.current ? (
                      <span className="inline-flex items-center gap-1 text-[10px] uppercase">
                        <CheckCircle2 size={11} aria-hidden /> Current
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-1 text-[11px]">{formatPercent(slab.ratePercent)} commission</p>
                </li>
              ))}
            </ol>
            <div className="mt-3">
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#e5e2dc]" aria-hidden>
                <div
                  className="h-full rounded-full bg-[#1f6b3a]"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(
                        0,
                        slabs.slabs.length > 0
                          ? slabs.nextSlabRidesRemaining > 0
                            ? Math.round(
                                ((slabs.currentSlab
                                  ? Math.max(0, slabs.todayRideCount - slabs.currentSlab.fromRide + 1)
                                  : 0) /
                                  Math.max(
                                    1,
                                    (slabs.currentSlab?.toRide ?? slabs.todayRideCount) -
                                      (slabs.currentSlab?.fromRide ?? 1) +
                                      1,
                                  )) *
                                  100,
                              )
                            : 100
                          : 0,
                      ),
                    )}%`,
                  }}
                />
              </div>
              <p
                data-testid="rider-rides-slab-progress-label"
                className="mt-1.5 text-[11px] font-semibold text-[#4a453d]"
              >
                {slabs.progressLabel}
              </p>
            </div>
          </div>

          <div
            data-testid="rider-rides-online-share"
            data-online-share-pct={onlineShare.pct}
            data-min-share-pct={onlineShare.minPct}
            data-enforced={onlineShare.enforced ? 'true' : 'false'}
            className="rounded-2xl border border-[#e5e2dc] bg-[#faf9f6] p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">Online payment share (server policy)</h3>
                <p className="mt-0.5 text-[11px] text-[#6c655c]">
                  Rolling window {onlineShare.windowRides} rides; minimum {onlineShare.minPct}% online
                  (online + company QR; default 40%), recovery at {onlineShare.recoveryPct}%.
                </p>
              </div>
              <span
                data-testid="rider-rides-online-share-policy"
                className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                  onlineShare.policy === 'online_only'
                    ? 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]'
                    : 'border-[#e5e2dc] bg-white text-[#555]'
                }`}
              >
                Policy: {onlineShare.policyLabel}
              </span>
            </div>
            <div className="mt-3">
              <div className="relative h-3 w-full overflow-hidden rounded-full bg-[#e5e2dc]" aria-hidden>
                <div
                  className={`h-full rounded-full ${
                    onlineShare.belowMinimum && onlineShare.enforced
                      ? 'bg-[#b45309]'
                      : onlineShare.belowMinimum
                        ? 'bg-[#d6a23d]'
                        : 'bg-[#1f6b3a]'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, onlineShare.pct))}%` }}
                />
                <span
                  className="absolute top-0 h-3 w-0.5 bg-[#1f1f1f]"
                  style={{ left: `${Math.min(100, Math.max(0, onlineShare.minPct))}%` }}
                />
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span
                  data-testid="rider-rides-online-share-pct"
                  className="font-extrabold text-[#1f1f1f]"
                >
                  {onlineShare.pct}% online
                </span>
                <span className="font-semibold text-[#6c655c]">
                  Threshold {onlineShare.minPct}% - sample {onlineShare.rollingWindowRides}/
                  {onlineShare.minSampleRides} {onlineShare.enforced ? '(rule active)' : '(not enforced yet)'}
                </span>
              </div>
              <p
                data-testid="rider-rides-online-share-copy"
                className="mt-1.5 text-[11px] text-[#4a453d]"
              >
                {onlineShare.statusCopy}
              </p>
            </div>
          </div>

          {warnings.warnings.length > 0 ? (
            <ul data-testid="rider-rides-warnings" className="space-y-1.5">
              {warnings.warnings.map((entry) => (
                <li
                  key={entry.code}
                  data-testid={`rider-rides-warning-${entry.code}`}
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
          ) : null}

          <div className="rounded-2xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
            <h3 className="text-sm font-bold">Dues caps by vehicle class</h3>
            <ul data-testid="rider-rides-dues-caps" className="mt-2 grid gap-1.5 text-[11px] sm:grid-cols-2">
              {DUE_CLASSES.map((klass) => {
                const caps = resolveRiderDuesCaps(summary, klass);
                if (caps.source === 'unavailable') return null;
                const active = vehicleClass && vehicleClass === klass;
                return (
                  <li
                    key={klass}
                    data-testid={`rider-rides-dues-cap-${klass}`}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                      active
                        ? 'border-[#1f6b3a] bg-[#eef8f1] font-bold text-[#1f6b3a]'
                        : 'border-[#e5e2dc] bg-white text-[#555]'
                    }`}
                  >
                    <span>{klass}</span>
                    <span>
                      Soft {caps.softPaise !== undefined ? formatPaise(caps.softPaise) : 'n/a'} / Hard{' '}
                      {caps.hardPaise !== undefined ? formatPaise(caps.hardPaise) : 'n/a'}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[11px] leading-relaxed text-[#6c655c]">
              Outstanding dues are auto-offset from future online/QR payouts and append-only ledger
              credits. There is no in-app repayment gateway in v1; contact support for manual dues
              repayment.
            </p>
            <Link
              to="/rider/support"
              data-testid="rider-dues-repayment-link"
              className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-[#1f6b3a] px-3 py-1.5 text-[11px] font-bold text-[#1f6b3a]"
            >
              Dues repayment help
            </Link>
          </div>

          <div
            data-testid="rider-rides-ledger"
            className="rounded-2xl border border-[#e5e2dc] bg-white p-3"
          >
            <h3 className="text-sm font-bold">Recent ride ledger entries</h3>
            {ledgerError ? (
              <p data-testid="rider-rides-ledger-error" role="alert" className="mt-2 text-[11px] font-semibold text-[#8a2f25]">
                {ledgerError}
              </p>
            ) : ledger.length === 0 ? (
              <p data-testid="rider-rides-ledger-empty" className="mt-2 text-xs text-[#6c655c]">
                No ride ledger entries yet. Completed rides post append-only fare/commission entries
                here.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-[#efede8]">
                {ledger.map((entry) => {
                  const amount = Number(entry.amountPaise) || 0;
                  return (
                    <li
                      key={entry.entryId || `${entry.type}-${entry.occurredAt}`}
                      data-testid="rider-rides-ledger-entry"
                      className="flex items-start justify-between gap-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold">{ledgerEntryTypeLabel(entry.type)}</p>
                        <p className="break-words text-[11px] text-[#6c655c]">
                          {entry.description || entry.rideId || entry.referenceId || entry.entryId}
                        </p>
                        <p className="text-[10px] text-[#837b6f]">
                          {formatDateTime(entry.occurredAt)}
                          {entry.balanceAfterPaise !== undefined
                            ? ` - balance ${formatPaise(entry.balanceAfterPaise)}`
                            : ''}
                        </p>
                      </div>
                      <p
                        className={`shrink-0 font-extrabold ${
                          amount < 0 ? 'text-[#8a2f25]' : 'text-[#1f6b3a]'
                        }`}
                      >
                        {amount < 0 ? '-' : '+'}
                        {formatPaise(Math.abs(amount))}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
