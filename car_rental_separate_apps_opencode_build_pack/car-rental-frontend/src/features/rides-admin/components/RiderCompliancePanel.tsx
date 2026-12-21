import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import {
  newRidesComplianceIdempotencyKey,
  ridesComplianceApi,
  validateRideComplianceUpdatePayload,
  validateRideLedgerAdjustmentPayload,
  type RideComplianceUpdatePayload,
  type RideLinkedAccountView,
  type RideRiderComplianceView,
} from '../api/rides-compliance.api';
import type { RideOpsLedgerEntry } from '../api/rides-ops.api';
import {
  formatBpsPercent,
  formatDuesCapsOverride,
  formatRidePaise,
  paiseToRupeeInput,
  parseRupeesToPaise,
  parseSignedRupeesToPaise,
} from '../lib/rides-admin-view';

export interface RiderCompliancePanelProps {
  initialRiderId?: string;
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

/**
 * Admin rider dues/cap override + ledger adjustment panel (Phase 7.3):
 * reads rider compliance (policy, dues, payable, rolling ratio, overrides,
 * cooldown, linked-account readiness), submits audited slab/ONLINE_ONLY/dues
 * cap/cooldown updates with Idempotency-Key, and posts append-only ledger
 * adjustment entries.
 */
export function RiderCompliancePanel({ initialRiderId }: RiderCompliancePanelProps) {
  const [riderId, setRiderId] = useState(initialRiderId ?? '');
  const [compliance, setCompliance] = useState<RideRiderComplianceView | null>(null);
  const [linkedAccount, setLinkedAccount] = useState<RideLinkedAccountView | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [slabBps, setSlabBps] = useState('');
  const [onlineOnly, setOnlineOnly] = useState<'' | 'true' | 'false'>('');
  const [clearOverrides, setClearOverrides] = useState(false);
  const [duesSoftRupees, setDuesSoftRupees] = useState('');
  const [duesHardRupees, setDuesHardRupees] = useState('');
  const [clearDuesCaps, setClearDuesCaps] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState('');
  const [clearCooldown, setClearCooldown] = useState(false);
  const [reason, setReason] = useState('');

  const [adjustType, setAdjustType] = useState<'incentive' | 'penalty' | 'adjustment'>('incentive');
  const [adjustAmountRupees, setAdjustAmountRupees] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustReferenceId, setAdjustReferenceId] = useState('');
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [lastAdjustment, setLastAdjustment] = useState<RideOpsLedgerEntry | null>(null);

  useEffect(() => {
    if (initialRiderId) setRiderId((current) => current || initialRiderId);
  }, [initialRiderId]);

  const applyComplianceToForm = (data: RideRiderComplianceView) => {
    setSlabBps(data.slabOverrideRateBps !== undefined ? String(data.slabOverrideRateBps) : '');
    setOnlineOnly(data.onlineOnlyOverride === true ? 'true' : '');
    setClearOverrides(false);
    setDuesSoftRupees(paiseToRupeeInput(data.duesCaps?.softPaise));
    setDuesHardRupees(paiseToRupeeInput(data.duesCaps?.hardPaise));
    setClearDuesCaps(false);
    setCooldownUntil('');
    setClearCooldown(false);
    setReason('');
  };

  const load = async (event?: FormEvent) => {
    event?.preventDefault();
    const target = riderId.trim();
    if (!target) {
      setError('Enter a rider ID');
      return;
    }
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const [nextCompliance, nextLinked] = await Promise.all([
        ridesComplianceApi.getCompliance(target),
        ridesComplianceApi.getLinkedAccount(target).catch(() => null),
      ]);
      setCompliance(nextCompliance);
      setLinkedAccount(nextLinked);
      applyComplianceToForm(nextCompliance);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  const onSubmitCompliance = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !compliance) return;
    const payload: RideComplianceUpdatePayload = { reason: reason.trim() };
    if (clearOverrides) {
      payload.clearOverrides = true;
    } else {
      if (slabBps.trim()) {
        const bps = Number(slabBps.trim());
        if (!Number.isSafeInteger(bps)) {
          setError('Slab override must be an integer bps value (e.g. 1500)');
          return;
        }
        payload.slabOverrideRateBps = bps;
      }
      if (onlineOnly !== '') payload.onlineOnlyOverride = onlineOnly === 'true';
    }
    if (clearDuesCaps) {
      payload.clearDuesCaps = true;
    } else if (duesSoftRupees.trim() || duesHardRupees.trim()) {
      const caps: { softPaise?: number; hardPaise?: number } = {};
      if (duesSoftRupees.trim()) {
        const soft = parseRupeesToPaise(duesSoftRupees);
        if (soft === null) {
          setError('Soft dues cap must be a valid non-negative rupee amount (up to 2 decimals)');
          return;
        }
        caps.softPaise = soft;
      }
      if (duesHardRupees.trim()) {
        const hard = parseRupeesToPaise(duesHardRupees);
        if (hard === null) {
          setError('Hard dues cap must be a valid non-negative rupee amount (up to 2 decimals)');
          return;
        }
        caps.hardPaise = hard;
      }
      payload.duesCaps = caps;
    }
    if (clearCooldown) {
      payload.clearCooldown = true;
    } else if (cooldownUntil.trim()) {
      payload.cooldownUntil = cooldownUntil.trim();
    }
    const validation = validateRideComplianceUpdatePayload(payload);
    if (!validation.ok) {
      setError(validation.error ?? 'Invalid compliance update');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await ridesComplianceApi.updateCompliance(
        compliance.riderId || riderId.trim(),
        payload,
        newRidesComplianceIdempotencyKey('rides-compliance'),
      );
      setCompliance(updated);
      applyComplianceToForm(updated);
      setNotice(`Compliance updated for ${updated.riderId}. Audited override change applied.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const onSubmitAdjustment = async (event: FormEvent) => {
    event.preventDefault();
    if (adjustBusy || !compliance) return;
    const amountPaise = parseSignedRupeesToPaise(adjustAmountRupees);
    if (amountPaise === null) {
      setError('Adjustment amount must be a valid rupee amount (up to 2 decimals, optional - sign)');
      return;
    }
    const payload = {
      type: adjustType,
      amountPaise,
      reason: adjustReason.trim(),
      ...(adjustReferenceId.trim() ? { referenceId: adjustReferenceId.trim() } : {}),
    };
    const validation = validateRideLedgerAdjustmentPayload(payload);
    if (!validation.ok) {
      setError(validation.error ?? 'Invalid ledger adjustment');
      return;
    }
    setAdjustBusy(true);
    setError(null);
    setNotice(null);
    try {
      const entry = await ridesComplianceApi.adjustLedger(
        compliance.riderId || riderId.trim(),
        payload,
        newRidesComplianceIdempotencyKey('rides-ledger-adjust'),
      );
      setLastAdjustment(entry);
      setNotice(`Ledger adjustment posted (${entry.entryId || 'entry'}). Append-only ledger; replay-safe.`);
      setAdjustAmountRupees('');
      setAdjustReason('');
      setAdjustReferenceId('');
      // Refresh balance/dues after posting an adjustment.
      const refreshed = await ridesComplianceApi
        .getCompliance(compliance.riderId || riderId.trim())
        .catch(() => null);
      if (refreshed) setCompliance(refreshed);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setAdjustBusy(false);
    }
  };

  const linkedLabel = useMemo(() => {
    if (!linkedAccount) return null;
    return `${linkedAccount.status} / KYC ${linkedAccount.kycStatus} / payoutReady ${linkedAccount.payoutReady ? 'yes' : 'no'}`;
  }, [linkedAccount]);

  return (
    <section
      data-testid="rider-compliance-panel"
      className="space-y-3 rounded-2xl border border-line bg-surface p-4 shadow-sm"
    >
      <div>
        <h2 className="text-sm font-bold text-ink">Rider dues, caps &amp; compliance override</h2>
        <p className="mt-0.5 text-xs text-ink-soft">
          Load a driver&apos;s compliance state, apply audited slab / ONLINE_ONLY / dues cap / cooldown
          overrides (Idempotency-Key required), and post append-only ledger adjustments.
        </p>
      </div>

      {error ? (
        <p
          role="alert"
          data-testid="rider-compliance-error"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          data-testid="rider-compliance-notice"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
        >
          {notice}
        </p>
      ) : null}

      <form onSubmit={load} className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-ink-soft">
          Rider ID
          <input
            data-testid="rider-compliance-rider-input"
            value={riderId}
            onChange={(event) => setRiderId(event.target.value)}
            placeholder="rider_1"
            className="mt-1 block w-56 rounded-xl border border-line bg-surface px-3 py-2 text-sm"
          />
        </label>
        <button
          type="submit"
          data-testid="rider-compliance-load"
          disabled={loading || !riderId.trim()}
          className="inline-flex h-11 items-center rounded-xl border border-line px-3 text-sm font-semibold text-ink disabled:opacity-45"
        >
          {loading ? 'Loading...' : 'Load rider compliance'}
        </button>
      </form>

      {compliance ? (
        <div
          data-testid="rider-compliance-result"
          data-rider-id={compliance.riderId}
          data-payment-policy={compliance.paymentPolicy}
          className="space-y-3 rounded-xl border border-line/70 bg-white/60 p-3 text-xs"
        >
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-line/60 bg-white p-2.5">
              <div className="text-[10px] font-bold uppercase text-ink-mute">Effective policy</div>
              <div data-testid="rider-compliance-policy" className="mt-0.5 font-bold">
                {compliance.paymentPolicyLabel ?? compliance.paymentPolicy} ({compliance.paymentPolicy})
              </div>
              <div className="text-[11px] text-ink-soft">
                Rolling: {compliance.rollingPaymentPolicy ?? 'standard'} - online share{' '}
                {compliance.onlineSharePct ?? 0}% across {compliance.rollingWindowRides ?? 0} rides
              </div>
            </div>
            <div className="rounded-lg border border-line/60 bg-white p-2.5">
              <div className="text-[10px] font-bold uppercase text-ink-mute">Balance / dues</div>
              <div data-testid="rider-compliance-dues" className="mt-0.5 font-bold">
                Dues {formatRidePaise(compliance.duesPaise)} / Payable{' '}
                {formatRidePaise(compliance.payablePaise ?? 0)}
              </div>
              <div className="text-[11px] text-ink-soft">
                {formatDuesCapsOverride(compliance.duesCaps)}
              </div>
            </div>
            <div className="rounded-lg border border-line/60 bg-white p-2.5">
              <div className="text-[10px] font-bold uppercase text-ink-mute">Overrides</div>
              <div data-testid="rider-compliance-overrides" className="mt-0.5 font-bold">
                Slab {compliance.slabOverrideRateBps !== undefined ? `${formatBpsPercent(compliance.slabOverrideRateBps)} (${compliance.slabOverrideRateBps} bps)` : 'none'} - Online-only override{' '}
                {compliance.onlineOnlyOverride ? 'ON' : 'off'}
              </div>
              <div className="text-[11px] text-ink-soft">
                Cooldown{' '}
                {compliance.cooldownActive
                  ? `active until ${compliance.cooldownUntil ?? 'unknown'}`
                  : compliance.cooldownUntil
                    ? `inactive (was ${compliance.cooldownUntil})`
                    : 'none'}
                {compliance.cooldownReason ? ` - ${compliance.cooldownReason}` : ''}
              </div>
            </div>
            <div className="rounded-lg border border-line/60 bg-white p-2.5">
              <div className="text-[10px] font-bold uppercase text-ink-mute">Linked payout account</div>
              <div data-testid="rider-compliance-linked" className="mt-0.5 font-bold">
                {linkedLabel ?? 'Unavailable'}
              </div>
              <div className="text-[11px] text-ink-soft">
                {linkedAccount?.destinationMasked
                  ? `${linkedAccount.method ?? 'account'} ${linkedAccount.destinationMasked}`
                  : linkedAccount?.blockers?.length
                    ? linkedAccount.blockers.join(', ')
                    : linkedAccount?.disclosure ?? 'No linked account details'}
              </div>
            </div>
          </div>
          {compliance.reason ? (
            <p className="text-[11px] text-ink-soft">
              Last change reason: {compliance.reason}
              {compliance.updatedAt ? ` - ${new Date(compliance.updatedAt).toLocaleString()}` : ''}
            </p>
          ) : null}

          <form onSubmit={onSubmitCompliance} className="space-y-2 border-t border-line/60 pt-3">
            <div className="text-sm font-semibold text-ink">Apply override</div>
            <div className="grid gap-2 md:grid-cols-3">
              <label className="text-xs font-semibold text-ink-soft">
                Slab override (bps; e.g. 1500 = 15%)
                <input
                  data-testid="rider-compliance-slab-bps"
                  value={slabBps}
                  onChange={(event) => setSlabBps(event.target.value)}
                  disabled={clearOverrides}
                  inputMode="numeric"
                  placeholder="1500"
                  className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm disabled:opacity-50"
                />
              </label>
              <label className="text-xs font-semibold text-ink-soft">
                Online-only override
                <select
                  data-testid="rider-compliance-online-only"
                  value={onlineOnly}
                  onChange={(event) =>
                    setOnlineOnly(event.target.value === 'true' ? 'true' : event.target.value === 'false' ? 'false' : '')
                  }
                  disabled={clearOverrides}
                  className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm disabled:opacity-50"
                >
                  <option value="">Leave unchanged</option>
                  <option value="true">ONLINE_ONLY on</option>
                  <option value="false">ONLINE_ONLY off (rolling policy)</option>
                </select>
              </label>
              <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-ink-soft">
                <input
                  type="checkbox"
                  data-testid="rider-compliance-clear-overrides"
                  checked={clearOverrides}
                  onChange={(event) => setClearOverrides(event.target.checked)}
                />
                Clear slab / online-only overrides
              </label>
              <label className="text-xs font-semibold text-ink-soft">
                Dues soft cap override (₹)
                <input
                  data-testid="rider-compliance-dues-soft"
                  value={duesSoftRupees}
                  onChange={(event) => setDuesSoftRupees(event.target.value)}
                  disabled={clearDuesCaps}
                  inputMode="decimal"
                  placeholder="100"
                  className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm disabled:opacity-50"
                />
              </label>
              <label className="text-xs font-semibold text-ink-soft">
                Dues hard cap override (₹)
                <input
                  data-testid="rider-compliance-dues-hard"
                  value={duesHardRupees}
                  onChange={(event) => setDuesHardRupees(event.target.value)}
                  disabled={clearDuesCaps}
                  inputMode="decimal"
                  placeholder="150"
                  className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm disabled:opacity-50"
                />
              </label>
              <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-ink-soft">
                <input
                  type="checkbox"
                  data-testid="rider-compliance-clear-dues-caps"
                  checked={clearDuesCaps}
                  onChange={(event) => setClearDuesCaps(event.target.checked)}
                />
                Clear dues cap override (use class defaults)
              </label>
              <label className="text-xs font-semibold text-ink-soft md:col-span-2">
                Cooldown until (ISO datetime, optional)
                <input
                  data-testid="rider-compliance-cooldown-until"
                  value={cooldownUntil}
                  onChange={(event) => setCooldownUntil(event.target.value)}
                  disabled={clearCooldown}
                  placeholder="2026-12-22T10:00:00.000Z"
                  className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm disabled:opacity-50"
                />
              </label>
              <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-ink-soft">
                <input
                  type="checkbox"
                  data-testid="rider-compliance-clear-cooldown"
                  checked={clearCooldown}
                  onChange={(event) => setClearCooldown(event.target.checked)}
                />
                Clear cooldown
              </label>
            </div>
            <label className="block text-xs font-semibold text-ink-soft">
              Audit reason (required 5-500 chars)
              <input
                data-testid="rider-compliance-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Why this override is needed"
                className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm"
              />
            </label>
            <button
              type="submit"
              data-testid="rider-compliance-submit"
              disabled={busy}
              className="rounded-xl bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-45"
            >
              {busy ? 'Applying...' : 'Apply audited override'}
            </button>
          </form>

          <form onSubmit={onSubmitAdjustment} className="space-y-2 border-t border-line/60 pt-3">
            <div className="text-sm font-semibold text-ink">Ledger adjustment (append-only)</div>
            <div className="grid gap-2 md:grid-cols-4">
              <label className="text-xs font-semibold text-ink-soft">
                Type
                <select
                  data-testid="rider-ledger-adjust-type"
                  value={adjustType}
                  onChange={(event) =>
                    setAdjustType(
                      event.target.value === 'penalty'
                        ? 'penalty'
                        : event.target.value === 'adjustment'
                          ? 'adjustment'
                          : 'incentive',
                    )
                  }
                  className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm"
                >
                  <option value="incentive">Incentive (credit)</option>
                  <option value="penalty">Penalty (debit)</option>
                  <option value="adjustment">Adjustment (signed)</option>
                </select>
              </label>
              <label className="text-xs font-semibold text-ink-soft">
                Amount (₹, signed: + credit / - debit)
                <input
                  data-testid="rider-ledger-adjust-amount"
                  value={adjustAmountRupees}
                  onChange={(event) => setAdjustAmountRupees(event.target.value)}
                  inputMode="decimal"
                  placeholder="50 or -50"
                  className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm"
                />
              </label>
              <label className="text-xs font-semibold text-ink-soft">
                Reference id (optional)
                <input
                  data-testid="rider-ledger-adjust-ref"
                  value={adjustReferenceId}
                  onChange={(event) => setAdjustReferenceId(event.target.value)}
                  maxLength={120}
                  placeholder="ticket_123"
                  className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm"
                />
              </label>
              <label className="text-xs font-semibold text-ink-soft">
                Reason (5-500 chars)
                <input
                  data-testid="rider-ledger-adjust-reason"
                  value={adjustReason}
                  onChange={(event) => setAdjustReason(event.target.value)}
                  placeholder="Goodwill adjustment reason"
                  className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm"
                />
              </label>
            </div>
            <button
              type="submit"
              data-testid="rider-ledger-adjust-submit"
              disabled={adjustBusy}
              className="rounded-xl border border-line px-3 py-2 text-sm font-semibold text-ink disabled:opacity-45"
            >
              {adjustBusy ? 'Posting...' : 'Post ledger adjustment'}
            </button>
            {lastAdjustment ? (
              <p data-testid="rider-ledger-adjust-result" className="text-xs text-ink-soft">
                Posted {lastAdjustment.entryId}: {lastAdjustment.type}{' '}
                {formatRidePaise(lastAdjustment.amountPaise)} - balance{' '}
                {formatRidePaise(lastAdjustment.balanceAfterPaise)}
              </p>
            ) : null}
          </form>
        </div>
      ) : null}
    </section>
  );
}
