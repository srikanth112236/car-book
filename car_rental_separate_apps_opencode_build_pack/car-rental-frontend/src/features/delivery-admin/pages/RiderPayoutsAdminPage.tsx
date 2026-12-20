import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { inr } from '@/lib/format';
import {
  downloadCsvFile,
  newRiderAdminKey,
  parseRiderIdList,
  riderPayoutAdminApi,
  validatePayoutBatchInput,
  type RiderPayoutBatch,
  type RiderPayoutBatchInput,
  type RiderPayoutReconciliation,
} from '@/features/delivery-admin/api/delivery-riders-admin.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

const METHOD_OPTIONS = [
  { value: 'bank', label: 'Bank transfer' },
  { value: 'upi', label: 'UPI' },
];

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.code ? `${err.code}: ` : ''}${err.message}${
      err.correlationId ? ` (ref ${err.correlationId})` : ''
    }`;
  }
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function formatDate(value: unknown): string {
  if (!value) return '—';
  const date = new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : String(value);
}

function defaultPeriod() {
  const to = new Date();
  const from = new Date(to.getTime() - 24 * 3_600_000);
  return { from: from.toISOString(), to: to.toISOString() };
}

function payoutStatusTone(status: unknown): 'ok' | 'warn' | 'danger' | 'neutral' {
  const value = String(status ?? '').toLowerCase();
  if (value === 'paid' || value === 'active') return 'ok';
  if (value === 'pending' || value === 'processing') return 'warn';
  if (value === 'failed' || value === 'cancelled') return 'danger';
  return 'neutral';
}

interface PayoutFormState {
  riderIdsText: string;
  periodFrom: string;
  periodTo: string;
  method: RiderPayoutBatchInput['method'];
  notes: string;
}

function emptyForm(): PayoutFormState {
  const period = defaultPeriod();
  return {
    riderIdsText: '',
    periodFrom: period.from,
    periodTo: period.to,
    method: 'bank',
    notes: '',
  };
}

export function RiderPayoutsAdminPage() {
  const toast = useToast();
  const [batches, setBatches] = useState<RiderPayoutBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reconciliation, setReconciliation] = useState<RiderPayoutReconciliation[]>([]);
  const [reconLoading, setReconLoading] = useState(false);
  const [reconError, setReconError] = useState<string | null>(null);
  const [csvBusyId, setCsvBusyId] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<PayoutFormState>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => newRiderAdminKey('rider-payout'));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await riderPayoutAdminApi.list({ limit: 50 });
      setBatches(Array.isArray(rows) ? rows : []);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadReconciliation = useCallback(async () => {
    setReconLoading(true);
    try {
      const rows = await riderPayoutAdminApi.reconciliation({ limit: 50 });
      setReconciliation(Array.isArray(rows) ? rows : []);
      setReconError(null);
    } catch (err) {
      setReconError(errorText(err));
    } finally {
      setReconLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadReconciliation();
  }, [load, loadReconciliation]);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    setFieldErrors({});
    setFormError(null);
  }, []);

  const openCreate = () => {
    setForm(emptyForm());
    setFieldErrors({});
    setFormError(null);
    setIdempotencyKey(newRiderAdminKey('rider-payout'));
    setDrawerOpen(true);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const riderIds = parseRiderIdList(form.riderIdsText);
    const validation = validatePayoutBatchInput({
      riderIds,
      periodFrom: form.periodFrom,
      periodTo: form.periodTo,
      method: form.method,
      notes: form.notes,
    });
    setFieldErrors(validation.errors);
    if (!validation.ok || !validation.value) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const created = await riderPayoutAdminApi.create(validation.value, idempotencyKey);
      toast(`Payout batch ${created.batchId || created.payoutId} created`, 'ok');
      setIdempotencyKey(newRiderAdminKey('rider-payout'));
      closeDrawer();
      await Promise.all([load(), loadReconciliation()]);
    } catch (err) {
      const message = errorText(err);
      setFormError(message);
      toast(message, 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const exportCsv = async (batchId: string) => {
    if (csvBusyId) return;
    setCsvBusyId(batchId);
    try {
      const result = await riderPayoutAdminApi.csv(batchId);
      downloadCsvFile(result.filename, result.csv, result.contentType || 'text/csv');
      toast(`CSV export ready: ${result.filename} (${result.rowCount} rows)`, 'ok');
    } catch (err) {
      toast(errorText(err), 'danger');
    } finally {
      setCsvBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 pb-16 md:p-6">
      <PageHeader
        title="Rider payouts"
        description="Create rider payout batches from period ledger balances, reconcile batches against append-only ledger entries and export payout CSV."
        actions={
          <>
            <Button
              variant="secondary"
              loading={reconLoading}
              onClick={() => void loadReconciliation()}
              data-testid="payouts-recon-refresh"
            >
              Refresh reconciliation
            </Button>
            <Button variant="secondary" loading={loading} onClick={() => void load()} data-testid="payouts-refresh">
              Refresh batches
            </Button>
            <Button onClick={openCreate} data-testid="payout-new">
              New payout batch
            </Button>
          </>
        }
      />

      {error && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        </div>
      )}

      <section aria-label="Payout batches" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">Payout batches</h2>
          <Badge tone="info">{batches.length} batch{batches.length === 1 ? '' : 'es'}</Badge>
        </div>
        {loading ? (
          <div className="space-y-2" aria-label="Loading payout batches">
            {Array.from({ length: 3 }).map((_, index) => (
              <Card key={index}>
                <Skeleton className="h-14 w-full" />
              </Card>
            ))}
          </div>
        ) : batches.length === 0 && !error ? (
          <Card>
            <p className="text-sm text-ink-soft">No payout batches yet. Create a batch for rider ledger balances in a period.</p>
          </Card>
        ) : (
          <div className="space-y-2" data-testid="payouts-list">
            {batches.map((batch) => {
              const batchId = batch.batchId || batch.payoutId || '';
              return (
                <div key={batchId} data-testid={`payout-row-${batchId}`}>
                  <Card className="p-3 md:p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-ink">{batchId}</span>
                          <Badge tone={payoutStatusTone(batch.status)}>{batch.status}</Badge>
                          {batch.method && <Badge tone="neutral">{batch.method}</Badge>}
                          {batch.devMode && <Badge tone="warn">Dev no-op transfer</Badge>}
                          {batch.live && <Badge tone="ok">Live</Badge>}
                        </div>
                        <div className="mt-1 text-xs text-ink-soft">
                          {inr(Number(batch.totalAmount ?? 0))} · {Number(batch.riderCount ?? 0)} riders ·{' '}
                          {formatDate(batch.periodFrom)} → {formatDate(batch.periodTo)}
                        </div>
                        <div className="mt-1 text-[11px] text-ink-mute">
                          {batch.provider ? `${batch.provider} · ` : ''}
                          {batch.providerReference ? `ref ${batch.providerReference}` : 'No provider reference'}
                          {batch.notes ? ` · ${batch.notes}` : ''}
                        </div>
                        {Array.isArray(batch.items) && batch.items.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {batch.items.slice(0, 6).map((item, index) => (
                              <span
                                key={`${item.riderId || index}-${index}`}
                                className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700"
                              >
                                {String(item.riderId)}: {inr(Number(item.amount ?? 0))}
                              </span>
                            ))}
                            {batch.items.length > 6 && (
                              <span className="text-[10px] text-ink-mute">+{batch.items.length - 6} more</span>
                            )}
                          </div>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={csvBusyId === batchId}
                        onClick={() => void exportCsv(batchId)}
                        data-testid={`payout-csv-${batchId}`}
                      >
                        Export CSV
                      </Button>
                    </div>
                  </Card>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section aria-label="Payout reconciliation" className="space-y-3" data-testid="payouts-reconciliation">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-ink">Ledger reconciliation</h2>
            <CardDescription>
              Each payout batch is matched against rider append-only ledger entries; mismatches must be resolved before payout sign-off.
            </CardDescription>
          </div>
          <Badge tone={reconError ? 'danger' : reconciliation.some((row) => !row.balanced) ? 'danger' : 'ok'}>
            {reconciliation.filter((row) => row.balanced).length}/{reconciliation.length} balanced
          </Badge>
        </div>
        {reconError && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{reconError}</span>
              <Button size="sm" variant="secondary" onClick={() => void loadReconciliation()}>
                Retry
              </Button>
            </div>
          </div>
        )}
        {reconLoading && reconciliation.length === 0 ? (
          <Card>
            <Skeleton className="h-16 w-full" />
          </Card>
        ) : reconciliation.length === 0 && !reconError ? (
          <Card>
            <p className="text-sm text-ink-soft">No batches available to reconcile yet.</p>
          </Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2" data-testid="payouts-recon-list">
            {reconciliation.map((row) => (
              <div key={row.batchId} data-testid={`payout-recon-${row.batchId}`} data-balanced={row.balanced ? 'true' : 'false'}>
                <Card className={row.balanced ? 'border-emerald-200' : 'border-rose-300 bg-rose-50/40'}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <CardTitle>{row.batchId}</CardTitle>
                      <CardDescription>
                        {inr(Number(row.totalAmount ?? 0))} · {row.riderCount} riders · {row.status}
                      </CardDescription>
                    </div>
                    <Badge tone={row.balanced ? 'ok' : 'danger'}>
                      {row.balanced ? 'Balanced' : `${row.mismatchCount} mismatch${row.mismatchCount === 1 ? '' : 'es'}`}
                    </Badge>
                  </div>
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-md border border-line bg-surface p-2">
                      <dt className="text-ink-mute">Ledger entries</dt>
                      <dd className="font-bold text-ink">{row.ledgerEntryCount}</dd>
                    </div>
                    <div className="rounded-md border border-line bg-surface p-2">
                      <dt className="text-ink-mute">Matched</dt>
                      <dd className="font-bold text-emerald-700">{row.matchedCount}</dd>
                    </div>
                    <div className="rounded-md border border-line bg-surface p-2">
                      <dt className="text-ink-mute">Mismatched</dt>
                      <dd className="font-bold text-rose-700">{row.mismatchCount}</dd>
                    </div>
                  </dl>
                  {row.mismatches.length > 0 && (
                    <ul className="mt-2 list-disc pl-5 text-[11px] text-rose-800">
                      {row.mismatches.map((mismatch) => (
                        <li key={mismatch}>{mismatch}</li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-2 text-[11px] text-ink-mute">
                    {row.providerReference ? `Provider ref ${row.providerReference} · ` : ''}
                    Reconciled {formatDate(row.generatedAt)}
                  </div>
                </Card>
              </div>
            ))}
          </div>
        )}
      </section>

      <Drawer open={drawerOpen} onClose={closeDrawer} title="New payout batch" className="max-w-xl">
        <form onSubmit={submit} className="space-y-4" data-testid="payout-form">
          {formError && (
            <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {formError}
            </p>
          )}
          <div>
            <label htmlFor="payout-riders" className="mb-1 block text-xs font-semibold text-ink">
              Rider IDs (comma or newline separated)
            </label>
            <Textarea
              id="payout-riders"
              value={form.riderIdsText}
              onChange={(event) => setForm((prev) => ({ ...prev, riderIdsText: event.target.value }))}
              placeholder="rider_1, rider_2"
              error={fieldErrors.riderIds}
              disabled={submitting}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="payout-from" className="mb-1 block text-xs font-semibold text-ink">
                Period from (ISO date)
              </label>
              <Input
                id="payout-from"
                value={form.periodFrom}
                onChange={(event) => setForm((prev) => ({ ...prev, periodFrom: event.target.value }))}
                placeholder="2026-12-19T00:00:00.000Z"
                error={fieldErrors.periodFrom}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="payout-to" className="mb-1 block text-xs font-semibold text-ink">
                Period to (ISO date)
              </label>
              <Input
                id="payout-to"
                value={form.periodTo}
                onChange={(event) => setForm((prev) => ({ ...prev, periodTo: event.target.value }))}
                placeholder="2026-12-20T00:00:00.000Z"
                error={fieldErrors.periodTo}
                disabled={submitting}
              />
            </div>
          </div>
          <div>
            <label htmlFor="payout-method" className="mb-1 block text-xs font-semibold text-ink">
              Payout method
            </label>
            <Select
              id="payout-method"
              value={form.method}
              onChange={(value) => setForm((prev) => ({ ...prev, method: value as RiderPayoutBatchInput['method'] }))}
              options={METHOD_OPTIONS}
              error={fieldErrors.method}
              disabled={submitting}
            />
          </div>
          <div>
            <label htmlFor="payout-notes" className="mb-1 block text-xs font-semibold text-ink">
              Notes (optional)
            </label>
            <Textarea
              id="payout-notes"
              value={form.notes}
              onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))}
              maxLength={500}
              error={fieldErrors.notes}
              disabled={submitting}
            />
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
            Dev payout adapters record a no-op provider reference only outside production; production fails closed until live payout wiring is approved.
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <span className="text-[10px] text-ink-mute">Idempotency-Key: {idempotencyKey.slice(0, 24)}…</span>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={closeDrawer} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting} data-testid="payout-submit">
                Create payout batch
              </Button>
            </div>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
