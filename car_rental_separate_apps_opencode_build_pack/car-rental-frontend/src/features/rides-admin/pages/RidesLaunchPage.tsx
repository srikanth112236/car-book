import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { formatRidePaise } from '@/features/rides-admin/api/rides-ops.api';
import {
  newRidesLaunchIdempotencyKey,
  parseRiderIdsInput,
  ridesLaunchApi,
  type RideLaunchGate,
  type RideManualPayoutBatch,
} from '@/features/rides-admin/api/rides-launch.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function gateTone(value: boolean): 'ok' | 'warn' {
  return value ? 'ok' : 'warn';
}

/**
 * Local Rides compliance-gated launch mode + manual batch payout ops page
 * (Phase 5.6): per-zone launch mode/cash/QR/settlement gates, approval refs
 * presence, blockers, and the explicitly approved manual batch payout path.
 */
export function RidesLaunchPage() {
  const [gates, setGates] = useState<RideLaunchGate[]>([]);
  const [batches, setBatches] = useState<RideManualPayoutBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [zoneId, setZoneId] = useState('');
  const [method, setMethod] = useState<'bank' | 'upi'>('bank');
  const [riderIdsText, setRiderIdsText] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [nextGates, nextBatches] = await Promise.all([
        ridesLaunchApi.launchGates(),
        ridesLaunchApi.manualPayoutBatches(),
      ]);
      setGates(nextGates);
      setBatches(nextBatches);
      setZoneId((current) =>
        current || nextGates.find((gate) => gate.active)?.zoneId || nextGates[0]?.zoneId || '',
      );
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onCreateBatch = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    if (!zoneId.trim()) {
      setError('Select a zone for the manual payout batch');
      return;
    }
    const parsed = parseRiderIdsInput(riderIdsText);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const result = await ridesLaunchApi.createManualPayoutBatch(
        {
          zoneId: zoneId.trim(),
          method,
          riderIds: parsed.riderIds,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
        newRidesLaunchIdempotencyKey(),
      );
      setNotice(
        `Manual payout batch ${result.batchId}: ${result.riderCount} rider(s), ${formatRidePaise(result.totalAmountPaise)}, provider ${result.provider} (${result.live ? 'live' : 'non-live'}).`,
      );
      setRiderIdsText('');
      setNotes('');
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid="rides-launch-page" className="space-y-4">
      <PageHeader
        title="Rides launch gates"
        description="Per-zone compliance-gated launch mode: cash/personal QR and settlement features stay off until Route/PA approval + finance sign-off refs are recorded. Manual batch payouts require explicit zone + global legal/finance approvals."
        actions={
          <Button
            variant="secondary"
            loading={refreshing}
            onClick={() => void load()}
            data-testid="rides-launch-refresh"
          >
            Refresh
          </Button>
        }
      />

      {error ? (
        <p role="alert" data-testid="rides-launch-error" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" data-testid="rides-launch-notice" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}

      {loading ? (
        <p data-testid="rides-launch-loading" className="text-sm text-ink-soft">Loading launch readiness...</p>
      ) : (
        <>
          <Card data-testid="rides-launch-gates">
            <CardTitle>Zone launch gates</CardTitle>
            <CardDescription>
              Launch config is edited through the audited ride zone admin update (`launchConfig`); this view is read-only and evaluates blockers for the current environment.
            </CardDescription>
            {gates.length === 0 ? (
              <p className="mt-2 text-sm text-ink-soft">No ride zones configured yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-ink-mute">
                    <tr>
                      <th className="py-2 pr-3">Zone</th>
                      <th className="py-2 pr-3">Launch mode</th>
                      <th className="py-2 pr-3">Cash / personal QR</th>
                      <th className="py-2 pr-3">Split</th>
                      <th className="py-2 pr-3">Instant</th>
                      <th className="py-2 pr-3">Manual payout</th>
                      <th className="py-2 pr-3">Approval refs</th>
                      <th className="py-2">Blockers</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gates.map((gate) => (
                      <tr key={gate.zoneId} className="border-t border-line/60 align-top">
                        <td className="py-2 pr-3">
                          <div className="font-medium text-ink">{gate.name}</div>
                          <div className="font-mono text-xs text-ink-soft">{gate.zoneId} - {gate.city}</div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            <Badge tone={gate.active ? 'ok' : 'warn'}>{gate.active ? 'active' : 'inactive'}</Badge>
                            <Badge tone={gate.configured ? 'ok' : 'warn'}>{gate.configured ? 'configured' : 'unconfigured'}</Badge>
                            {gate.enforced ? <Badge tone="neutral">enforced</Badge> : null}
                          </div>
                        </td>
                        <td className="py-2 pr-3 font-mono text-xs">{gate.launchMode}</td>
                        <td className="py-2 pr-3">
                          <Badge tone={gate.paymentModes.cash?.enabled ? 'ok' : 'warn'}>
                            {gate.cashAndPersonalQrEnabled ? 'enabled' : 'disabled'}
                          </Badge>
                        </td>
                        <td className="py-2 pr-3">
                          <Badge tone={gateTone(gate.features.splitSettlement?.enabled === true)}>
                            {gate.features.splitSettlement?.enabled ? 'allowed' : 'blocked'}
                          </Badge>
                        </td>
                        <td className="py-2 pr-3">
                          <Badge tone={gateTone(gate.features.instantPayout?.enabled === true)}>
                            {gate.features.instantPayout?.enabled ? 'allowed' : 'blocked'}
                          </Badge>
                        </td>
                        <td className="py-2 pr-3">
                          <Badge tone={gateTone(gate.features.manualBatchPayout?.enabled === true)}>
                            {gate.features.manualBatchPayout?.enabled ? 'allowed' : 'blocked'}
                          </Badge>
                        </td>
                        <td className="py-2 pr-3 text-xs">
                          {Object.entries(gate.approvalFieldsPresent ?? {})
                            .filter(([, present]) => present)
                            .map(([field]) => field)
                            .join(', ') || 'none'}
                        </td>
                        <td className="py-2 text-xs">
                          {gate.blockers.length ? (
                            <div className="flex flex-wrap gap-1">
                              {gate.blockers.map((blocker) => (
                                <Badge key={blocker} tone="warn">{blocker}</Badge>
                              ))}
                            </div>
                          ) : (
                            <span className="text-ink-soft">none</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card data-testid="rides-launch-manual-form">
              <CardTitle>Manual batch payout (approved exception)</CardTitle>
              <CardDescription>
                Uses the existing payout adapter. Amounts come from each rider's ledger payable balance; requires zone manualBatchPayout + zone legal/finance refs + global RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF and RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF. Raw destinations are never returned.
              </CardDescription>
              <form onSubmit={onCreateBatch} className="mt-3 space-y-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <select
                    className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm"
                    value={zoneId}
                    onChange={(event) => setZoneId(event.target.value)}
                    aria-label="Manual payout zone"
                    data-testid="rides-launch-manual-zone"
                  >
                    <option value="">Select zone</option>
                    {gates.map((gate) => (
                      <option key={gate.zoneId} value={gate.zoneId}>
                        {gate.name} ({gate.zoneId})
                      </option>
                    ))}
                  </select>
                  <select
                    className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm"
                    value={method}
                    onChange={(event) => setMethod(event.target.value === 'upi' ? 'upi' : 'bank')}
                    aria-label="Manual payout method"
                    data-testid="rides-launch-manual-method"
                  >
                    <option value="bank">Bank transfer</option>
                    <option value="upi">UPI</option>
                  </select>
                </div>
                <textarea
                  className="min-h-[88px] w-full rounded-xl border border-line bg-surface px-3 py-2 font-mono text-xs"
                  placeholder="rider_1, rider_2"
                  value={riderIdsText}
                  onChange={(event) => setRiderIdsText(event.target.value)}
                  aria-label="Rider ids to pay"
                  data-testid="rides-launch-manual-riders"
                />
                <Input
                  placeholder="Approval / notes (optional)"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  data-testid="rides-launch-manual-notes"
                />
                <Button type="submit" loading={submitting} data-testid="rides-launch-manual-submit">
                  Create manual payout batch
                </Button>
              </form>
            </Card>

            <Card data-testid="rides-launch-batches">
              <CardTitle>Manual payout batches</CardTitle>
              <CardDescription>{batches.length} recent batch{batches.length === 1 ? '' : 'es'} (tenant scoped).</CardDescription>
              {batches.length === 0 ? (
                <p className="mt-2 text-sm text-ink-soft">No manual payout batches yet.</p>
              ) : (
                <div className="mt-3 max-h-[360px] space-y-2 overflow-y-auto">
                  {batches.map((batch) => (
                    <div key={batch.batchId} className="rounded-xl border border-line/70 px-3 py-2 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs">{batch.batchId}</span>
                        <Badge tone={batch.status === 'failed' ? 'danger' : 'neutral'}>{batch.status}</Badge>
                        <Badge tone={batch.live ? 'ok' : 'warn'}>{batch.live ? 'live' : 'non-live'}</Badge>
                        <span className="text-ink-soft">{batch.zoneId} - {batch.method}</span>
                      </div>
                      <div className="mt-1 text-xs text-ink-soft">
                        {batch.riderCount} rider(s) - {formatRidePaise(batch.totalAmountPaise)} - provider {batch.provider} ({batch.providerReference})
                      </div>
                      <div className="mt-1 text-xs text-ink-soft">
                        {(batch.items ?? [])
                          .map((item) => `${item.riderId}: ${formatRidePaise(item.amountPaise)}${item.ledgerEntryId ? ' (ledger ok)' : item.ledgerError ? ` (ledger error ${item.ledgerError})` : ''}`)
                          .join('; ')}
                      </div>
                      {batch.ledgerPostError ? (
                        <div className="mt-1 text-xs text-rose-700">Ledger post error: {batch.ledgerPostError}</div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
