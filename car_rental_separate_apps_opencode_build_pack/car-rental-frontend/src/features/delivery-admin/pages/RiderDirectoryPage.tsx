import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { inr } from '@/lib/format';
import {
  KYC_DECISION_LABELS,
  RIDER_STATUS_LABELS,
  STALE_RIDER_DOCUMENT_LABELS,
  newRiderAdminKey,
  riderAdminApi,
  validateKycReviewInput,
  validateSuspendInput,
  type AdminRiderDetail,
  type AdminRiderSummary,
  type RiderKycDecision,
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
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

interface RiderFilters {
  status: string;
  zoneId: string;
  q: string;
}

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'pending_kyc', label: 'Pending KYC' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'blocked', label: 'Blocked' },
];

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.code ? `${err.code}: ` : ''}${err.message}${
      err.correlationId ? ` (ref ${err.correlationId})` : ''
    }`;
  }
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function statusTone(status: unknown): 'ok' | 'warn' | 'danger' | 'neutral' {
  const value = String(status ?? '').toLowerCase();
  if (value === 'active' || value === 'approved') return 'ok';
  if (value === 'pending' || value === 'pending_kyc' || value === 'suspended') return 'warn';
  if (value === 'rejected' || value === 'blocked' || value === 'expired') return 'danger';
  return 'neutral';
}

function formatDate(value: unknown): string {
  if (!value) return '—';
  const date = new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : String(value);
}

function formatMoney(value: unknown): string {
  const num = Number(value);
  return Number.isFinite(num) ? inr(num) : '—';
}

export function RiderDirectoryPage() {
  const toast = useToast();
  const [riders, setRiders] = useState<AdminRiderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<RiderFilters>({ status: '', zoneId: '', q: '' });
  const [query, setQuery] = useState<RiderFilters>({ status: '', zoneId: '', q: '' });

  const [selectedRiderId, setSelectedRiderId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminRiderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [kycDecision, setKycDecision] = useState<RiderKycDecision>('approve');
  const [kycNote, setKycNote] = useState('');
  const [kycErrors, setKycErrors] = useState<{ decision?: string; note?: string }>({});
  const [kycKey, setKycKey] = useState(() => newRiderAdminKey('rider-kyc'));
  const [kycSubmitting, setKycSubmitting] = useState(false);
  const [kycError, setKycError] = useState<string | null>(null);
  const [kycNotice, setKycNotice] = useState<string | null>(null);

  const [suspendAction, setSuspendAction] = useState<'suspend' | 'reinstate'>('suspend');
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendUntil, setSuspendUntil] = useState('');
  const [suspendErrors, setSuspendErrors] = useState<{ reason?: string; until?: string }>({});
  const [suspendKey, setSuspendKey] = useState(() => newRiderAdminKey('rider-suspend'));
  const [suspendSubmitting, setSuspendSubmitting] = useState(false);
  const [suspendError, setSuspendError] = useState<string | null>(null);
  const [suspendNotice, setSuspendNotice] = useState<string | null>(null);

  const fetchRiders = useCallback(async (params: RiderFilters) => {
    setLoading(true);
    try {
      const rows = await riderAdminApi.listRiders({
        ...(params.status ? { status: params.status } : {}),
        ...(params.zoneId.trim() ? { zoneId: params.zoneId.trim() } : {}),
        ...(params.q.trim() ? { q: params.q.trim() } : {}),
        limit: 50,
      });
      setRiders(Array.isArray(rows) ? rows : []);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchRiders(query);
  }, [query, fetchRiders]);

  const fetchDetail = useCallback(async (riderId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const data = await riderAdminApi.getRider(riderId);
      setDetail(data);
    } catch (err) {
      setDetailError(errorText(err));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openRider = useCallback(
    (riderId: string, suspendedHint?: boolean) => {
      setSelectedRiderId(riderId);
      setDetail(null);
      setDetailError(null);
      setKycDecision('approve');
      setKycNote('');
      setKycErrors({});
      setKycError(null);
      setKycNotice(null);
      setKycKey(newRiderAdminKey('rider-kyc'));
      setSuspendAction(suspendedHint ? 'reinstate' : 'suspend');
      setSuspendReason('');
      setSuspendUntil('');
      setSuspendErrors({});
      setSuspendError(null);
      setSuspendNotice(null);
      setSuspendKey(newRiderAdminKey('rider-suspend'));
      void fetchDetail(riderId);
    },
    [fetchDetail],
  );

  const closeDetail = useCallback(() => {
    setSelectedRiderId(null);
    setDetail(null);
    setDetailError(null);
    setKycError(null);
    setKycNotice(null);
    setSuspendError(null);
    setSuspendNotice(null);
  }, []);

  const applyFilters = (event: FormEvent) => {
    event.preventDefault();
    setQuery({ ...filters });
  };

  const resetFilters = () => {
    const empty = { status: '', zoneId: '', q: '' };
    setFilters(empty);
    setQuery(empty);
  };

  const submitKyc = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedRiderId || kycSubmitting) return;
    const validation = validateKycReviewInput({ decision: kycDecision, note: kycNote });
    setKycErrors(validation.errors);
    if (!validation.ok) return;
    setKycSubmitting(true);
    setKycError(null);
    setKycNotice(null);
    try {
      const updated = await riderAdminApi.verifyRider(
        selectedRiderId,
        { decision: kycDecision, note: kycNote.trim() },
        kycKey,
      );
      setDetail(updated);
      setKycNotice(`KYC ${KYC_DECISION_LABELS[kycDecision].toLowerCase()} recorded for ${updated.riderId}.`);
      toast(`KYC review saved for ${updated.riderId}`, 'ok');
      setKycNote('');
      setKycKey(newRiderAdminKey('rider-kyc'));
      void fetchRiders(query);
    } catch (err) {
      const message = errorText(err);
      setKycError(message);
      toast(message, 'danger');
    } finally {
      setKycSubmitting(false);
    }
  };

  const submitSuspend = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedRiderId || suspendSubmitting) return;
    const suspended = suspendAction === 'suspend';
    const validation = validateSuspendInput({
      suspended,
      reason: suspendReason,
      until: suspended ? suspendUntil : undefined,
    });
    setSuspendErrors(validation.errors);
    if (!validation.ok) return;
    setSuspendSubmitting(true);
    setSuspendError(null);
    setSuspendNotice(null);
    try {
      const updated = await riderAdminApi.suspendRider(
        selectedRiderId,
        {
          suspended,
          reason: suspendReason.trim(),
          ...(suspended && suspendUntil.trim() ? { until: suspendUntil.trim() } : {}),
        },
        suspendKey,
      );
      setDetail(updated);
      setSuspendNotice(
        suspended
          ? `Rider ${updated.riderId} suspended.`
          : `Rider ${updated.riderId} reinstated.`,
      );
      toast(suspended ? `Rider ${updated.riderId} suspended` : `Rider ${updated.riderId} reinstated`, 'ok');
      setSuspendReason('');
      setSuspendUntil('');
      setSuspendAction(updated.suspended ? 'reinstate' : 'suspend');
      setSuspendKey(newRiderAdminKey('rider-suspend'));
      void fetchRiders(query);
    } catch (err) {
      const message = errorText(err);
      setSuspendError(message);
      toast(message, 'danger');
    } finally {
      setSuspendSubmitting(false);
    }
  };

  const performance = detail?.performance ?? {};
  const finance = detail?.finance ?? {};
  const availability = detail?.availability ?? {};

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 pb-16 md:p-6">
      <PageHeader
        title="Rider directory"
        description="Tenant-scoped rider directory with masked PII, KYC review, vehicles, documents, subscriptions, performance, penalties and devices."
        actions={
          <Button variant="secondary" loading={loading} onClick={() => void fetchRiders(query)} data-testid="riders-refresh">
            Refresh directory
          </Button>
        }
      />

      <Card>
        <form onSubmit={applyFilters} className="grid gap-3 md:grid-cols-4 md:items-end" aria-label="Rider directory filters">
          <div>
            <label htmlFor="riders-filter-status" className="mb-1 block text-xs font-semibold text-ink">
              Status
            </label>
            <Select
              id="riders-filter-status"
              value={filters.status}
              onChange={(value) => setFilters((prev) => ({ ...prev, status: value }))}
              options={STATUS_OPTIONS}
            />
          </div>
          <div>
            <label htmlFor="riders-filter-zone" className="mb-1 block text-xs font-semibold text-ink">
              Zone ID
            </label>
            <Input
              id="riders-filter-zone"
              value={filters.zoneId}
              onChange={(event) => setFilters((prev) => ({ ...prev, zoneId: event.target.value }))}
              placeholder="e.g. zone_blr"
            />
          </div>
          <div>
            <label htmlFor="riders-filter-q" className="mb-1 block text-xs font-semibold text-ink">
              Search rider
            </label>
            <Input
              id="riders-filter-q"
              value={filters.q}
              onChange={(event) => setFilters((prev) => ({ ...prev, q: event.target.value }))}
              placeholder="Rider ID, name, phone or email"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" data-testid="riders-apply-filters">
              Apply filters
            </Button>
            <Button type="button" variant="secondary" onClick={resetFilters}>
              Reset
            </Button>
          </div>
        </form>
      </Card>

      {error && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="sm" variant="secondary" onClick={() => void fetchRiders(query)}>
              Retry
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="space-y-2" aria-label="Loading riders">
          {Array.from({ length: 4 }).map((_, index) => (
            <Card key={index}>
              <Skeleton className="h-12 w-full" />
            </Card>
          ))}
        </div>
      ) : riders.length === 0 && !error ? (
        <Card>
          <p className="text-sm text-ink-soft">No riders match these filters.</p>
        </Card>
      ) : (
        <div className="space-y-2" data-testid="riders-list">
          {riders.map((rider) => (
            <div key={rider.riderId} data-testid={`rider-row-${rider.riderId}`}>
              <Card className="p-3 md:p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-ink">{rider.fullName || rider.riderId}</span>
                      <Badge tone={statusTone(rider.status)}>
                        {RIDER_STATUS_LABELS[rider.status] ?? rider.status}
                      </Badge>
                      <Badge tone={statusTone(rider.kycStatus)}>KYC {rider.kycStatus || 'unknown'}</Badge>
                      {rider.suspended && <Badge tone="danger">Suspended</Badge>}
                      {rider.availabilityStatus && (
                        <Badge tone={rider.availabilityStatus === 'ONLINE' ? 'ok' : 'neutral'}>
                          {rider.availabilityStatus}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-ink-soft">
                      {rider.riderId} · {rider.phoneMasked}
                      {rider.zoneIds?.length ? ` · zones ${rider.zoneIds.join(', ')}` : ''}
                    </div>
                    <div className="mt-1 text-[11px] text-ink-mute">
                      Rating {Number(rider.rating ?? 0).toFixed(1)}
                      {rider.completedJobs !== undefined ? ` · ${rider.completedJobs} completed jobs` : ''}
                      {rider.subscriptionStatus ? ` · plan ${rider.subscriptionStatus}` : ''}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openRider(rider.riderId, rider.suspended)}
                    aria-label={`View rider ${rider.fullName || rider.riderId}`}
                  >
                    View rider
                  </Button>
                </div>
              </Card>
            </div>
          ))}
        </div>
      )}

      <Drawer
        open={Boolean(selectedRiderId)}
        onClose={closeDetail}
        title={detail ? detail.fullName || detail.riderId : 'Rider detail'}
        className="max-w-2xl"
      >
        {detailLoading ? (
          <div className="space-y-3" aria-label="Loading rider detail">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : detailError ? (
          <ErrorState
            error={new Error(detailError)}
            onRetry={selectedRiderId ? () => void fetchDetail(selectedRiderId) : undefined}
          />
        ) : detail ? (
          <div className="space-y-5" data-testid="rider-detail">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-bold text-ink">{detail.fullName || detail.riderId}</span>
              <Badge tone={statusTone(detail.status)}>{RIDER_STATUS_LABELS[detail.status] ?? detail.status}</Badge>
              <Badge tone={statusTone(detail.kycStatus)}>KYC {detail.kycStatus || 'unknown'}</Badge>
              {detail.suspended && <Badge tone="danger">Suspended</Badge>}
              {detail.supportBlocked && <Badge tone="danger">Support blocked</Badge>}
            </div>
            <div className="text-xs text-ink-soft">
              {detail.riderId} · {detail.phoneMasked}
              {detail.city ? ` · ${detail.city}` : ''}
              {detail.email ? ` · ${detail.email}` : ''}
            </div>

            <section aria-label="KYC review" className="rounded-xl border border-line p-4">
              <h3 className="text-sm font-bold text-ink">KYC review</h3>
              <p className="mt-1 text-xs text-ink-soft">
                Last decision: {detail.kycStatus || 'pending'}
                {detail.kycReviewedAt ? ` on ${formatDate(detail.kycReviewedAt)}` : ''}
                {detail.kycReviewNote ? ` — ${detail.kycReviewNote}` : ''}
              </p>
              {detail.kycRejectionReason && (
                <p className="mt-1 text-xs text-rose-700">Rejection reason: {detail.kycRejectionReason}</p>
              )}
              {kycNotice && (
                <p role="status" data-testid="rider-kyc-success" className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                  {kycNotice}
                </p>
              )}
              <form onSubmit={submitKyc} className="mt-3 space-y-3" data-testid="rider-kyc-form">
                {kycError && (
                  <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {kycError}
                  </p>
                )}
                <div role="group" aria-label="KYC decision" className="flex flex-wrap gap-2">
                  {(['approve', 'reject', 'request_more_info'] as RiderKycDecision[]).map((decision) => (
                    <button
                      key={decision}
                      type="button"
                      aria-pressed={kycDecision === decision}
                      onClick={() => setKycDecision(decision)}
                      className={`min-h-10 rounded-lg border px-3 text-xs font-semibold transition ${
                        kycDecision === decision
                          ? 'border-brand-500 bg-brand-50 text-brand-800'
                          : 'border-line bg-surface text-ink-soft hover:border-brand-300'
                      }`}
                    >
                      {KYC_DECISION_LABELS[decision]}
                    </button>
                  ))}
                </div>
                <div>
                  <label htmlFor="rider-kyc-note" className="mb-1 block text-xs font-semibold text-ink">
                    KYC review note
                  </label>
                  <Textarea
                    id="rider-kyc-note"
                    value={kycNote}
                    onChange={(event) => setKycNote(event.target.value)}
                    placeholder="Documents checked / reason for decision"
                    maxLength={1000}
                    error={kycErrors.note}
                    disabled={kycSubmitting}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] text-ink-mute">Idempotency-Key: {kycKey.slice(0, 24)}…</span>
                  <Button type="submit" loading={kycSubmitting} data-testid="rider-kyc-submit">
                    Submit KYC review
                  </Button>
                </div>
              </form>
            </section>

            <section aria-label="Account suspension" className="rounded-xl border border-line p-4">
              <h3 className="text-sm font-bold text-ink">Account suspension</h3>
              {detail.suspended && (
                <p className="mt-1 text-xs text-rose-700">
                  Suspended {detail.suspendedAt ? formatDate(detail.suspendedAt) : ''}
                  {detail.suspensionReason ? ` — ${detail.suspensionReason}` : ''}
                  {detail.suspendedUntil ? ` (until ${formatDate(detail.suspendedUntil)})` : ''}
                </p>
              )}
              {suspendNotice && (
                <p role="status" data-testid="rider-suspend-success" className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                  {suspendNotice}
                </p>
              )}
              <form onSubmit={submitSuspend} className="mt-3 space-y-3" data-testid="rider-suspend-form">
                {suspendError && (
                  <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {suspendError}
                  </p>
                )}
                <div role="group" aria-label="Account action" className="flex flex-wrap gap-2">
                  {(['suspend', 'reinstate'] as const).map((action) => (
                    <button
                      key={action}
                      type="button"
                      aria-pressed={suspendAction === action}
                      onClick={() => setSuspendAction(action)}
                      className={`min-h-10 rounded-lg border px-3 text-xs font-semibold transition ${
                        suspendAction === action
                          ? 'border-brand-500 bg-brand-50 text-brand-800'
                          : 'border-line bg-surface text-ink-soft hover:border-brand-300'
                      }`}
                    >
                      {action === 'suspend' ? 'Suspend rider' : 'Reinstate rider'}
                    </button>
                  ))}
                </div>
                <div>
                  <label htmlFor="rider-suspend-reason" className="mb-1 block text-xs font-semibold text-ink">
                    Suspension / reinstatement reason
                  </label>
                  <Input
                    id="rider-suspend-reason"
                    value={suspendReason}
                    onChange={(event) => setSuspendReason(event.target.value)}
                    placeholder="Reason recorded in audit log"
                    error={suspendErrors.reason}
                    disabled={suspendSubmitting}
                  />
                </div>
                {suspendAction === 'suspend' && (
                  <div>
                    <label htmlFor="rider-suspend-until" className="mb-1 block text-xs font-semibold text-ink">
                      Suspended until (optional ISO date)
                    </label>
                    <Input
                      id="rider-suspend-until"
                      value={suspendUntil}
                      onChange={(event) => setSuspendUntil(event.target.value)}
                      placeholder="2026-12-31T18:30:00.000Z"
                      error={suspendErrors.until}
                      disabled={suspendSubmitting}
                    />
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] text-ink-mute">Idempotency-Key: {suspendKey.slice(0, 24)}…</span>
                  <Button type="submit" variant={suspendAction === 'suspend' ? 'danger' : 'primary'} loading={suspendSubmitting} data-testid="rider-suspend-submit">
                    {suspendAction === 'suspend' ? 'Suspend rider' : 'Reinstate rider'}
                  </Button>
                </div>
              </form>
            </section>

            <section aria-label="Performance">
              <h3 className="text-sm font-bold text-ink">Performance</h3>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-lg border border-line p-3">
                  <dt className="text-ink-mute">Rating</dt>
                  <dd className="text-lg font-bold text-ink">{Number(performance.rating ?? 0).toFixed(1)}</dd>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <dt className="text-ink-mute">Completed jobs</dt>
                  <dd className="text-lg font-bold text-ink">{Number(performance.completedJobs ?? 0)}</dd>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <dt className="text-ink-mute">Acceptance</dt>
                  <dd className="text-lg font-bold text-ink">{Number(performance.acceptanceRate ?? 0)}%</dd>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <dt className="text-ink-mute">Completion</dt>
                  <dd className="text-lg font-bold text-ink">{Number(performance.completionRate ?? 0)}%</dd>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <dt className="text-ink-mute">Cancelled jobs</dt>
                  <dd className="text-sm font-bold text-ink">{Number(performance.cancelledJobs ?? 0)}</dd>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <dt className="text-ink-mute">Recent cancellations</dt>
                  <dd className="text-sm font-bold text-ink">{Number(performance.recentCancellations ?? 0)}</dd>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <dt className="text-ink-mute">Active warnings</dt>
                  <dd className="text-sm font-bold text-ink">{Number(performance.activeWarnings ?? 0)}</dd>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <dt className="text-ink-mute">Priority weight</dt>
                  <dd className="text-sm font-bold text-ink">{Number(performance.priorityDispatchWeight ?? 0)}</dd>
                </div>
              </dl>
            </section>

            <section aria-label="Finance snapshot">
              <h3 className="text-sm font-bold text-ink">Finance snapshot</h3>
              <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-lg border border-line p-3">
                  <div className="text-ink-mute">Ledger balance</div>
                  <div className="text-base font-bold text-ink">{formatMoney(finance.ledgerBalance)}</div>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <div className="text-ink-mute">Lifetime earnings</div>
                  <div className="text-base font-bold text-ink">{formatMoney(finance.lifetimeEarnings)}</div>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <div className="text-ink-mute">Lifetime penalties</div>
                  <div className="text-base font-bold text-ink">{formatMoney(finance.lifetimePenalties)}</div>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <div className="text-ink-mute">Total paid out</div>
                  <div className="text-base font-bold text-ink">{formatMoney(finance.totalPaidOut)}</div>
                </div>
              </div>
              <p className="mt-2 text-[11px] text-ink-mute">
                Payout method: {finance.payoutMethod ? String(finance.payoutMethod) : '—'}
                {finance.payoutDestinationMasked ? ` · ${String(finance.payoutDestinationMasked)}` : ''}
                {finance.lastPayoutAt ? ` · last payout ${formatDate(finance.lastPayoutAt)}` : ''}
              </p>
            </section>

            <section aria-label="Availability snapshot">
              <h3 className="text-sm font-bold text-ink">Availability</h3>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={availability.status === 'ONLINE' ? 'ok' : 'neutral'}>
                  {String(availability.status ?? 'OFFLINE')}
                </Badge>
                <Badge tone={availability.acceptingJobs ? 'ok' : 'neutral'}>
                  accepting jobs: {availability.acceptingJobs ? 'yes' : 'no'}
                </Badge>
                {availability.activeJobId && <Badge tone="info">active job {String(availability.activeJobId)}</Badge>}
                {availability.stale && <Badge tone="danger">stale GPS</Badge>}
                {availability.mockLocationFlagged && <Badge tone="danger">mock GPS flagged</Badge>}
              </div>
              <p className="mt-1 text-[11px] text-ink-mute">
                Last heartbeat: {formatDate(availability.lastHeartbeatAt)} · last location: {formatDate(availability.lastLocationAt)}
              </p>
            </section>

            <section aria-label="Documents">
              <h3 className="text-sm font-bold text-ink">KYC &amp; vehicle documents ({detail.documents.length})</h3>
              {detail.documents.length === 0 ? (
                <p className="mt-2 text-xs text-ink-soft">No documents uploaded.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {detail.documents.map((doc) => (
                    <li key={doc.documentId} className="rounded-lg border border-line p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          {doc.type} · {doc.numberMasked || 'masked'}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <Badge tone={statusTone(doc.status)}>{doc.status}</Badge>
                          <Badge tone={doc.expiryState === 'expired' ? 'danger' : doc.expiryState === 'expiring_soon' ? 'warn' : 'neutral'}>
                            {STALE_RIDER_DOCUMENT_LABELS[doc.expiryState || ''] ?? doc.expiryState}
                          </Badge>
                        </div>
                      </div>
                      <div className="mt-1 text-ink-soft">
                        Expires {formatDate(doc.expiresAt)}
                        {doc.daysUntilExpiry !== undefined ? ` (${doc.daysUntilExpiry} days)` : ''}
                        {doc.vehicleId ? ` · vehicle ${doc.vehicleId}` : ''}
                        {doc.rejectionReason ? ` · ${doc.rejectionReason}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Vehicles">
              <h3 className="text-sm font-bold text-ink">Vehicles ({detail.vehicles.length})</h3>
              {detail.vehicles.length === 0 ? (
                <p className="mt-2 text-xs text-ink-soft">No vehicles registered.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {detail.vehicles.map((vehicle) => (
                    <li key={String(vehicle.vehicleId)} className="rounded-lg border border-line p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          {String(vehicle.registrationNumber)} · {String(vehicle.vehicleClass)}
                        </span>
                        <Badge tone={statusTone(vehicle.status)}>{String(vehicle.status)}</Badge>
                      </div>
                      <div className="mt-1 text-ink-soft">
                        Capacity {String(vehicle.capacityKg)} kg
                        {vehicle.capacityCbm !== undefined ? ` / ${String(vehicle.capacityCbm)} cbm` : ''}
                        {vehicle.make || vehicle.model ? ` · ${[vehicle.make, vehicle.model].filter(Boolean).join(' ')}` : ''}
                        {Array.isArray(vehicle.documentIds) && vehicle.documentIds.length
                          ? ` · docs ${vehicle.documentIds.join(', ')}`
                          : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Subscriptions">
              <h3 className="text-sm font-bold text-ink">Subscription history ({detail.subscriptions.length})</h3>
              {detail.subscriptions.length === 0 ? (
                <p className="mt-2 text-xs text-ink-soft">No subscription history.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {detail.subscriptions.map((sub) => (
                    <li key={String(sub.subscriptionId)} className="rounded-lg border border-line p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          {String(sub.planName || sub.planCode || 'Plan')} ({String(sub.planCode || '—')})
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <Badge tone={statusTone(sub.status)}>{String(sub.status)}</Badge>
                          {sub.paymentStatus && <Badge tone={statusTone(sub.paymentStatus)}>{String(sub.paymentStatus)}</Badge>}
                        </div>
                      </div>
                      <div className="mt-1 text-ink-soft">
                        {formatDate(sub.startsAt)} → {formatDate(sub.endsAt)} · jobs {String(sub.jobsUsed ?? 0)}
                        {sub.jobQuotaFairUse !== undefined ? `/${String(sub.jobQuotaFairUse)}` : ''}
                        {sub.totalAmount !== undefined ? ` · ${formatMoney(sub.totalAmount)}` : ''}
                        {sub.renewalCount !== undefined ? ` · renewals ${String(sub.renewalCount)}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Penalties">
              <h3 className="text-sm font-bold text-ink">Penalties &amp; appeals ({detail.penalties.length})</h3>
              {detail.penalties.length === 0 ? (
                <p className="mt-2 text-xs text-ink-soft">No penalties recorded.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {detail.penalties.map((penalty) => (
                    <li key={String(penalty.penaltyId)} className="rounded-lg border border-line p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          {String(penalty.type)} · {formatMoney(penalty.amount)}
                        </span>
                        <Badge tone={penalty.status === 'waived' ? 'ok' : penalty.status === 'upheld' ? 'danger' : 'warn'}>
                          {String(penalty.status)}
                        </Badge>
                      </div>
                      <div className="mt-1 text-ink-soft">
                        {String(penalty.reason || 'No reason recorded')}
                        {penalty.cooldownMinutes ? ` · cooldown ${String(penalty.cooldownMinutes)}m` : ''}
                      </div>
                      {penalty.appealReason && (
                        <div className="mt-1 text-ink-soft">Appeal: {String(penalty.appealReason)}</div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Devices">
              <h3 className="text-sm font-bold text-ink">Devices ({detail.devices.length})</h3>
              {detail.devices.length === 0 ? (
                <p className="mt-2 text-xs text-ink-soft">No rider devices registered.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {detail.devices.map((device) => (
                    <li key={String(device.deviceId)} className="rounded-lg border border-line p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          {String(device.platform)} · {String(device.deviceId)}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <Badge tone={device.status === 'active' ? 'ok' : 'neutral'}>{String(device.status)}</Badge>
                          <Badge tone={device.pushStatus === 'active' ? 'ok' : 'neutral'}>
                            push {String(device.pushStatus)}
                          </Badge>
                        </div>
                      </div>
                      <div className="mt-1 text-ink-soft">
                        {device.appVersion ? `app ${String(device.appVersion)} · ` : ''}
                        last seen {formatDate(device.lastSeenAt)}
                        {device.lastLoginAt ? ` · login ${formatDate(device.lastLoginAt)}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : (
          <p className="text-sm text-ink-soft">Select a rider to view the directory profile.</p>
        )}
      </Drawer>
    </div>
  );
}
