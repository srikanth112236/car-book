import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import {
  formatRideOpsDuration,
  formatRidePaise,
  isRideReassignableStatus,
  newRidesOpsIdempotencyKey,
  ridesOpsApi,
  validateRideReassignInput,
  type RideDetailResponse,
  type RideLiveOpsResponse,
  type RideLiveRideView,
} from '@/features/rides-admin/api/rides-ops.api';
import { RidesLiveMapPreview } from '@/features/rides-admin/components/RidesLiveMapPreview';
import { RiderCompliancePanel } from '@/features/rides-admin/components/RiderCompliancePanel';
import {
  RIDE_OPS_CANCEL_REASON_OPTIONS,
  buildRideOpsSlaView,
  isRideOpsCancellableStatus,
  validateRideOpsCancelInput,
} from '@/features/rides-admin/lib/rides-admin-view';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function areaLabel(point: { addressLabel?: string; pincode?: string } | undefined): string {
  if (!point) return 'n/a';
  const bits = [point.addressLabel, point.pincode].filter(Boolean);
  return bits.length ? bits.join(' - ') : 'n/a';
}

function waitingLabel(waiting: Record<string, any> | null | undefined): string {
  if (!waiting) return 'n/a';
  const billable = Number(waiting.billableMinutes ?? 0);
  return `${formatRideOpsDuration(Number(waiting.waitedSeconds ?? 0))} (${billable} billable min)`;
}

function signedPaise(amount: unknown): string {
  const value = Number(amount) || 0;
  return `${value < 0 ? '-' : '+'}${formatRidePaise(Math.abs(value))}`;
}

/**
 * Local Rides admin/ops console (Phases 2.6 + 7.3): live snapshot with SLA
 * monitoring and stale-GPS flags, honest pickup/drop map preview, ride detail
 * (fare breakdown, append-only ledger entries, offers/assignments/timeline,
 * settlement), manual reassign/cancel with audit reason + Idempotency-Key, and
 * embedded rider dues/cap override + ledger adjustment tools.
 */
export function RidesLiveOpsPage() {
  const [live, setLive] = useState<RideLiveOpsResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RideDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [riderId, setRiderId] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [cancelReasonCode, setCancelReasonCode] = useState('driver_no_show');
  const [cancelNote, setCancelNote] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadLive = useCallback(async (showSpinner = true) => {
    if (showSpinner) setRefreshing(true);
    try {
      const next = await ridesOpsApi.live();
      setLive(next);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (rideId: string) => {
    try {
      const next = await ridesOpsApi.getRide(rideId);
      setDetail(next);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    void loadLive(false);
  }, [loadLive]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const onSelect = (ride: RideLiveRideView) => {
    setSelectedId(ride.rideId);
    setNotice(null);
    setError(null);
    setRiderId('');
    setReason('');
    setNote('');
    setCancelReasonCode('driver_no_show');
    setCancelNote('');
  };

  const onReassign = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedId || busy) return;
    const validation = validateRideReassignInput({ riderId, reason, note });
    if (!validation.ok) {
      setError(Object.values(validation.errors).filter(Boolean).join('; '));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await ridesOpsApi.reassign(
        selectedId,
        {
          ...(riderId.trim() ? { riderId: riderId.trim() } : {}),
          reason: reason.trim(),
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        newRidesOpsIdempotencyKey(),
      );
      setNotice(
        `${riderId.trim() ? `Reassigned ${selectedId} to ${riderId.trim()}.` : `Returned ${selectedId} to the dispatch queue.`} Audit reason recorded: ${reason.trim()}.`,
      );
      setRiderId('');
      setReason('');
      setNote('');
      await Promise.all([loadLive(false), loadDetail(selectedId)]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const onCancel = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedId || busy) return;
    const validation = validateRideOpsCancelInput({ reasonCode: cancelReasonCode, note: cancelNote });
    if (!validation.ok) {
      setError(Object.values(validation.errors).filter(Boolean).join('; '));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await ridesOpsApi.cancel(
        selectedId,
        {
          reasonCode: cancelReasonCode.trim(),
          ...(cancelNote.trim() ? { note: cancelNote.trim() } : {}),
        },
        newRidesOpsIdempotencyKey('rides-cancel'),
      );
      const fee = Number(result?.feePaise);
      const refund = Number(result?.refundDuePaise);
      const penalty = result?.driverPenalty && typeof result.driverPenalty === 'object'
        ? ` Driver penalty ${result.driverPenalty.penaltyId ?? 'recorded'} (${formatRidePaise(result.driverPenalty.amountPaise)}).`
        : '';
      const bits = [
        `Ops cancelled ${selectedId} with audit reason ${cancelReasonCode.trim()}.`,
        Number.isFinite(fee) ? `Fee ${formatRidePaise(fee)}.` : '',
        Number.isFinite(refund) ? `Refund due ${formatRidePaise(refund)}.` : '',
        penalty,
      ].filter(Boolean);
      setNotice(bits.join(' '));
      setCancelNote('');
      await Promise.all([loadLive(false), loadDetail(selectedId)]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const rides = live?.activeRides ?? [];
  const staleRiderIds = useMemo(
    () => new Set(live?.staleLocationRiderIds ?? []),
    [live?.staleLocationRiderIds],
  );
  const slaSummary = useMemo(() => {
    let breach = 0;
    let warn = 0;
    for (const ride of rides) {
      const sla = buildRideOpsSlaView(ride, nowMs);
      if (sla.state === 'breach') breach += 1;
      else if (sla.state === 'warn') warn += 1;
    }
    return { breach, warn };
  }, [rides, nowMs]);

  const selectedRide = rides.find((ride) => ride.rideId === selectedId) ?? null;
  const detailStatus = String(detail?.ride?.status ?? selectedRide?.status ?? '');
  const activeAssignment = (detail?.assignments ?? []).find((assignment: any) => assignment?.isActive);
  const selectedRiderId = String(
    selectedRide?.riderId ?? activeAssignment?.riderId ?? '',
  ).trim();
  const fareSnapshot: Record<string, any> =
    detail?.financial?.fareSnapshot && typeof detail.financial.fareSnapshot === 'object'
      ? detail.financial.fareSnapshot
      : detail?.ride?.fare && typeof detail.ride.fare === 'object'
        ? detail.ride.fare
        : {};
  const fareRows: Array<[string, unknown]> = (
    [
      ['Base fare', fareSnapshot.baseFarePaise],
      ['Distance fare', fareSnapshot.distanceFarePaise],
      ['Time fare', fareSnapshot.timeFarePaise],
      ['Night fare', fareSnapshot.nightFarePaise],
      ['Waiting fare', fareSnapshot.waitingFarePaise],
      ['Pickup compensation', fareSnapshot.pickupCompensationPaise],
      ['Extra stop fare', fareSnapshot.extraStopFarePaise],
      ['Fare subtotal', fareSnapshot.fareSubtotalPaise],
      ['Platform fee', fareSnapshot.platformFeeChargePaise ?? fareSnapshot.platformFeePaise],
      ['Tax', fareSnapshot.taxPaise],
      ['Toll / parking pass-through', fareSnapshot.passThroughPaise],
      ['Total customer charge', fareSnapshot.totalChargePaise],
    ] as Array<[string, unknown]>
  ).filter(([, value]) => value !== undefined && value !== null);
  const ledgerEntries = Array.isArray(detail?.ledgerEntries) ? detail!.ledgerEntries! : [];
  const cancellation = detail?.financial?.cancellation;
  const refund = detail?.financial?.refund;
  const settlement = detail?.settlement;

  return (
    <div data-testid="rides-live-ops-page" className="space-y-4">
      <PageHeader
        title="Rides live ops"
        description="Monitor active local rides with SLA targets and stale GPS flags, inspect fare/ledger detail, manually reassign or cancel with an audit reason, and manage rider dues/cap overrides."
        actions={
          <Button
            variant="secondary"
            loading={refreshing}
            onClick={() => {
              void loadLive();
              if (selectedId) void loadDetail(selectedId);
            }}
            data-testid="rides-ops-refresh"
          >
            Refresh live board
          </Button>
        }
      />

      {error ? (
        <p role="alert" data-testid="rides-ops-error" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" data-testid="rides-ops-notice" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6" data-testid="rides-ops-counts">
        {[
          ['Active rides', live?.counts?.active ?? 0],
          ['Searching', live?.counts?.searching_driver ?? 0],
          ['Waiting now', live?.counts?.waiting ?? 0],
          ['Open offers', live?.counts?.openOffers ?? 0],
          ['Stale GPS', live?.counts?.staleGps ?? 0],
          ['SLA breached', slaSummary.breach],
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">{label}</div>
            <div
              className="mt-1 text-2xl font-bold text-ink"
              data-testid={label === 'SLA breached' ? 'rides-ops-count-sla-breached' : undefined}
            >
              {value}
            </div>
          </Card>
        ))}
      </div>

      {loading ? (
        <p data-testid="rides-ops-loading" className="text-sm text-ink-soft">Loading live rides...</p>
      ) : (
        <>
          <Card data-testid="rides-ops-map-card">
            <RidesLiveMapPreview rides={rides} />
          </Card>

          {rides.length === 0 ? (
            <Card>
              <p data-testid="rides-ops-empty" className="text-sm text-ink-soft">No active local rides right now.</p>
            </Card>
          ) : (
            <Card>
              <CardTitle>Active rides</CardTitle>
              <CardDescription>
                {rides.length} active ride{rides.length === 1 ? '' : 's'}
                {live?.generatedAt ? ` - generated ${new Date(live.generatedAt).toLocaleTimeString()}` : ''}
                . SLA is an ops monitoring target computed from the server status timestamp, not a customer promise.
              </CardDescription>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-sm" data-testid="rides-ops-table">
                  <thead className="text-xs uppercase tracking-wide text-ink-mute">
                    <tr>
                      <th className="py-2 pr-3">Ride</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">SLA</th>
                      <th className="py-2 pr-3">Class</th>
                      <th className="py-2 pr-3">Driver</th>
                      <th className="py-2 pr-3">Pickup - Drop</th>
                      <th className="py-2 pr-3">Waiting</th>
                      <th className="py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {rides.map((ride) => {
                      const sla = buildRideOpsSlaView(ride, nowMs);
                      const stale = Boolean(ride.riderId && staleRiderIds.has(ride.riderId));
                      return (
                        <tr key={ride.rideId} className="border-t border-line/60" data-testid={`rides-ops-row-${ride.rideId}`}>
                          <td className="py-2 pr-3 font-semibold">{ride.rideId}</td>
                          <td className="py-2 pr-3"><Badge tone="info">{ride.status}</Badge></td>
                          <td className="py-2 pr-3 text-xs">
                            <Badge
                              tone={
                                sla.state === 'ok'
                                  ? 'ok'
                                  : sla.state === 'warn'
                                    ? 'warn'
                                    : sla.state === 'breach'
                                      ? 'danger'
                                      : 'neutral'
                              }
                            >
                              <span
                                data-testid={`rides-ops-sla-${ride.rideId}`}
                                data-state={sla.state}
                                data-age-seconds={sla.ageSeconds ?? ''}
                              >
                                {sla.label}
                              </span>
                            </Badge>
                          </td>
                          <td className="py-2 pr-3">{ride.vehicleClass || 'n/a'}</td>
                          <td className="py-2 pr-3">
                            {ride.riderId || 'n/a'}
                            {stale ? (
                              <span data-testid={`rides-ops-stale-${ride.rideId}`} className="ml-1">
                                <Badge tone="warn">Stale GPS</Badge>
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2 pr-3 text-xs">
                            {areaLabel(ride.pickup)} - {areaLabel(ride.drop)}
                          </td>
                          <td className="py-2 pr-3 text-xs">{waitingLabel(ride.waiting)}</td>
                          <td className="py-2 text-right">
                            <Button size="sm" variant="secondary" onClick={() => onSelect(ride)} data-testid={`rides-ops-open-${ride.rideId}`}>
                              Inspect
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {(live?.staleLocationRiderIds?.length ?? 0) > 0 ? (
            <Card data-testid="rides-ops-stale">
              <CardTitle>Stale GPS drivers</CardTitle>
              <CardDescription>
                Flagged from rider availability stale / mock-location / heartbeat older than the server stale threshold; no driver GPS position is invented.
              </CardDescription>
              <div className="mt-2 flex flex-wrap gap-2">
                {(live?.staleLocationRiderIds ?? []).map((id) => (
                  <Badge key={id} tone="warn">{id}</Badge>
                ))}
              </div>
            </Card>
          ) : null}

          {selectedId ? (
            <Card data-testid="rides-ops-detail">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle>Ride {selectedId}</CardTitle>
                  <CardDescription>
                    {detail
                      ? `${detailStatus} - fare ${formatRidePaise(detail.financial?.amountDuePaise)} - payment ${detail.financial?.paymentStatus ?? 'pending'}`
                      : 'Loading detail...'}
                  </CardDescription>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setSelectedId(null)}>Close</Button>
              </div>

              {detail ? (
                <>
                  <section
                    data-testid="rides-ops-financial"
                    className="mt-3 rounded-xl border border-line/70 bg-brand-50/30 p-3 text-xs"
                  >
                    <h3 className="text-sm font-semibold text-ink">Fare snapshot &amp; payment</h3>
                    <dl className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {[
                        ['Commission base', formatRidePaise(detail.financial?.commissionBasePaise)],
                        ['Amount due', formatRidePaise(detail.financial?.amountDuePaise)],
                        ['Amount paid', formatRidePaise(detail.financial?.amountPaidPaise)],
                        ['Payment', `${detail.financial?.paymentMode ?? 'n/a'} / ${detail.financial?.paymentStatus ?? 'n/a'}`],
                        ['Pass applied', detail.financial?.passApplied ? 'yes' : 'no'],
                        ['Platform fee waived', detail.financial?.platformFeeWaived ? 'yes' : 'no'],
                        ['Rate card', `${detail.financial?.rateCardId ?? 'n/a'} v${detail.financial?.rateCardVersion ?? 'n/a'}`],
                        ['Locked fare', formatRidePaise(detail.ride?.lockedFarePaise ?? fareSnapshot.totalChargePaise)],
                      ].map(([label, value]) => (
                        <div key={String(label)} className="rounded-lg border border-line/60 bg-white/70 p-2">
                          <dt className="text-[10px] font-bold uppercase text-ink-mute">{label}</dt>
                          <dd className="mt-0.5 font-semibold text-ink">{value}</dd>
                        </div>
                      ))}
                    </dl>
                    {fareRows.length > 0 ? (
                      <div className="mt-3 overflow-x-auto">
                        <table className="min-w-full text-left text-xs" data-testid="rides-ops-fare-breakdown">
                          <thead className="uppercase text-ink-mute">
                            <tr>
                              <th className="py-1 pr-3">Fare component</th>
                              <th className="py-1 text-right">Paise</th>
                            </tr>
                          </thead>
                          <tbody>
                            {fareRows.map(([label, value]) => (
                              <tr key={String(label)} className="border-t border-line/50">
                                <td className="py-1 pr-3">{label}</td>
                                <td className="py-1 text-right tabular-nums">{formatRidePaise(value)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                    {cancellation && typeof cancellation === 'object' && Object.keys(cancellation).length ? (
                      <p data-testid="rides-ops-cancellation" className="mt-2 text-xs text-ink-soft">
                        Cancellation snapshot: {String((cancellation as any).cancelledBy ?? (cancellation as any).reasonCode ?? 'recorded')}
                        {(cancellation as any).feePaise !== undefined ? ` - fee ${formatRidePaise((cancellation as any).feePaise)}` : ''}
                        {(cancellation as any).refundDuePaise !== undefined ? ` - refund due ${formatRidePaise((cancellation as any).refundDuePaise)}` : ''}
                      </p>
                    ) : null}
                    {refund && typeof refund === 'object' && Object.keys(refund).length ? (
                      <p data-testid="rides-ops-refund" className="mt-1 text-xs text-ink-soft">
                        Refund snapshot: {String((refund as any).status ?? 'recorded')} - {formatRidePaise((refund as any).amountPaise ?? 0)}
                      </p>
                    ) : null}
                  </section>

                  <section data-testid="rides-ops-ledger" className="mt-3 rounded-xl border border-line/70 p-3 text-xs">
                    <h3 className="text-sm font-semibold text-ink">Ledger entries</h3>
                    {ledgerEntries.length === 0 ? (
                      <p data-testid="rides-ops-ledger-empty" className="mt-1 text-ink-soft">
                        No ledger entries recorded for this ride yet (fare/commission post at completion; reversals append new entries).
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-1">
                        {ledgerEntries.map((entry, index) => (
                          <li
                            key={entry.entryId || `${entry.type}-${index}`}
                            data-testid="rides-ops-ledger-entry"
                            data-entry-id={entry.entryId ?? ''}
                            className="flex items-start justify-between gap-3 rounded-lg border border-line/60 bg-white/70 px-2.5 py-1.5"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-ink">
                                {entry.type ?? 'entry'} <span className="font-mono text-[10px] text-ink-mute">{entry.entryId}</span>
                              </div>
                              <div className="truncate text-[11px] text-ink-soft">
                                {entry.description || entry.referenceType || entry.rideId || 'n/a'}
                                {entry.occurredAt ? ` - ${new Date(String(entry.occurredAt)).toLocaleString()}` : ''}
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <div className={`font-bold ${(Number(entry.amountPaise) || 0) < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                                {signedPaise(entry.amountPaise)}
                              </div>
                              {entry.balanceAfterPaise !== undefined ? (
                                <div className="text-[10px] text-ink-mute">balance {formatRidePaise(entry.balanceAfterPaise)}</div>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  {settlement && typeof settlement === 'object' ? (
                    <section data-testid="rides-ops-settlement" className="mt-3 rounded-xl border border-line/70 p-3 text-xs">
                      <h3 className="text-sm font-semibold text-ink">Settlement transfer</h3>
                      <p className="mt-1 text-ink-soft">
                        {String(settlement.transferId ?? 'transfer')} - {String(settlement.status ?? 'unknown')} - rider transfer{' '}
                        {formatRidePaise(settlement.riderTransferPaise)} - net payout {formatRidePaise(settlement.netPayoutPaise ?? settlement.riderTransferPaise)} - payout fee{' '}
                        {formatRidePaise(settlement.payoutFeePaise ?? 0)} - dues offset {formatRidePaise(settlement.duesOffsetPaise ?? 0)}
                        {settlement.providerReference ? ` - provider ref ${String(settlement.providerReference)}` : ''}
                      </p>
                    </section>
                  ) : null}

                  <div className="mt-3 grid gap-3 lg:grid-cols-2">
                    <div className="space-y-2 text-xs">
                      <div className="text-sm font-semibold">Timeline</div>
                      <ol className="space-y-1" data-testid="rides-ops-timeline">
                        {(detail.timeline ?? []).map((entry, index) => (
                          <li key={`${entry.status}-${index}`} className="rounded border border-line/60 px-2 py-1">
                            <span className="font-semibold">{String(entry.status)}</span>
                            {entry.at ? ` - ${new Date(String(entry.at)).toLocaleTimeString()}` : ''}
                            {entry.reasonCode ? ` - ${String(entry.reasonCode)}` : ''}
                          </li>
                        ))}
                      </ol>
                    </div>
                    <div className="space-y-2 text-xs">
                      <div className="font-semibold text-sm">Offers</div>
                      {(detail.offers ?? []).length === 0 ? (
                        <p className="text-ink-soft">No offers recorded.</p>
                      ) : (
                        <ul className="space-y-1" data-testid="rides-ops-offers">
                          {(detail.offers ?? []).map((offer: any) => (
                            <li key={offer.offerId} className="rounded border border-line/60 px-2 py-1">
                              {offer.offerId} - {offer.riderId} - wave {offer.wave} - {offer.status} - score {offer.score}
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="pt-2 font-semibold text-sm">Assignments</div>
                      {(detail.assignments ?? []).length === 0 ? (
                        <p className="text-ink-soft">No assignments yet.</p>
                      ) : (
                        <ul className="space-y-1" data-testid="rides-ops-assignments">
                          {(detail.assignments ?? []).map((assignment: any) => (
                            <li key={assignment.assignmentId} className="rounded border border-line/60 px-2 py-1">
                              {assignment.assignmentId} - {assignment.riderId} - {assignment.status}
                              {assignment.isActive ? ' - active' : ''}
                              {assignment.reassignmentReason ? ` - reason ${String(assignment.reassignmentReason)}` : ''}
                              {assignment.leaseRevokedAt ? ` - lease revoked ${new Date(String(assignment.leaseRevokedAt)).toLocaleTimeString()}` : ''}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {isRideReassignableStatus(detailStatus) ? (
                    <form onSubmit={onReassign} className="mt-4 space-y-2 border-t border-line/60 pt-3" data-testid="rides-ops-reassign-form">
                      <div className="text-sm font-semibold">Manual reassign</div>
                      <p className="text-xs text-ink-soft">
                        Leave driver ID empty to return the ride to the dispatch queue. Lease revoke/re-wave and audit are automatic; Idempotency-Key is sent.
                      </p>
                      <div className="grid gap-2 md:grid-cols-3">
                        <Input placeholder="Target driver ID (optional)" value={riderId} onChange={(event) => setRiderId(event.target.value)} data-testid="rides-ops-reassign-rider" />
                        <Input placeholder="Reason (required)" value={reason} onChange={(event) => setReason(event.target.value)} data-testid="rides-ops-reassign-reason" />
                        <Input placeholder="Note (optional)" value={note} onChange={(event) => setNote(event.target.value)} data-testid="rides-ops-reassign-note" />
                      </div>
                      <Button type="submit" loading={busy} data-testid="rides-ops-reassign-submit">Reassign ride</Button>
                    </form>
                  ) : null}

                  {isRideOpsCancellableStatus(detailStatus) ? (
                    <form onSubmit={onCancel} className="mt-4 space-y-2 border-t border-rose-200 pt-3" data-testid="rides-ops-cancel-form">
                      <div className="text-sm font-semibold text-rose-800">Manual ops cancel (audited reason)</div>
                      <p className="text-xs text-ink-soft">
                        Cancels the ride through the policy engine with reason/note recorded in the audit and reversal/refund snapshot. Use reasonCode driver_no_show to confirm a driver no-show.
                      </p>
                      <div className="grid gap-2 md:grid-cols-3">
                        <label className="text-xs font-semibold text-ink-soft">
                          Reason code
                          <select
                            data-testid="rides-ops-cancel-reason"
                            value={cancelReasonCode}
                            onChange={(event) => setCancelReasonCode(event.target.value)}
                            className="mt-1 block h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
                          >
                            {RIDE_OPS_CANCEL_REASON_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>{option.label} ({option.value})</option>
                            ))}
                          </select>
                        </label>
                        <Input
                          placeholder="Audit note (optional, max 500)"
                          value={cancelNote}
                          onChange={(event) => setCancelNote(event.target.value)}
                          data-testid="rides-ops-cancel-note"
                        />
                      </div>
                      <Button type="submit" variant="danger" loading={busy} data-testid="rides-ops-cancel-submit">
                        Cancel ride with reason
                      </Button>
                    </form>
                  ) : null}
                </>
              ) : null}
            </Card>
          ) : null}
        </>
      )}

      <RiderCompliancePanel initialRiderId={selectedRiderId} />
    </div>
  );
}
