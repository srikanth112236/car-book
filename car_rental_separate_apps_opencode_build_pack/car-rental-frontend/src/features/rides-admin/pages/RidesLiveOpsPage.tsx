import { useCallback, useEffect, useState, type FormEvent } from 'react';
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
  if (!point) return '—';
  const bits = [point.addressLabel, point.pincode].filter(Boolean);
  return bits.length ? bits.join(' · ') : '—';
}

function waitingLabel(waiting: Record<string, any> | null | undefined): string {
  if (!waiting) return '—';
  const billable = Number(waiting.billableMinutes ?? 0);
  return `${formatRideOpsDuration(Number(waiting.waitedSeconds ?? 0))} (${billable} billable min)`;
}

/**
 * Local Rides admin live ops skeleton (Phase 2.6): live snapshot, active ride
 * list, detail (timeline/offers/assignments/financial) and manual reassign.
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
  const [riderId, setRiderId] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');

  const loadLive = useCallback(async () => {
    setRefreshing(true);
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
    void loadLive();
  }, [loadLive]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const onSelect = (ride: RideLiveRideView) => {
    setSelectedId(ride.rideId);
    setNotice(null);
    setError(null);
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
      setNotice(riderId.trim() ? `Reassigned ${selectedId} to ${riderId.trim()}.` : `Returned ${selectedId} to dispatch queue.`);
      setRiderId('');
      setReason('');
      setNote('');
      await Promise.all([loadLive(), loadDetail(selectedId)]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const rides = live?.activeRides ?? [];
  const selectedRide = rides.find((ride) => ride.rideId === selectedId) ?? null;
  const detailStatus = String(detail?.ride?.status ?? selectedRide?.status ?? '');

  return (
    <div data-testid="rides-live-ops-page" className="space-y-4">
      <PageHeader
        title="Rides live ops"
        description="Monitor active local rides, waiting timers and stale GPS, inspect ride detail and manually reassign with lease revoke."
        actions={
          <Button variant="secondary" loading={refreshing} onClick={() => void loadLive()} data-testid="rides-ops-refresh">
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

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="rides-ops-counts">
        {[
          ['Active rides', live?.counts?.active ?? 0],
          ['Searching', live?.counts?.searching_driver ?? 0],
          ['Waiting now', live?.counts?.waiting ?? 0],
          ['Open offers', live?.counts?.openOffers ?? 0],
          ['Stale GPS', live?.counts?.staleGps ?? 0],
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">{label}</div>
            <div className="mt-1 text-2xl font-bold text-ink">{value}</div>
          </Card>
        ))}
      </div>

      {loading ? (
        <p data-testid="rides-ops-loading" className="text-sm text-ink-soft">Loading live rides…</p>
      ) : rides.length === 0 ? (
        <Card>
          <p data-testid="rides-ops-empty" className="text-sm text-ink-soft">No active local rides right now.</p>
        </Card>
      ) : (
        <Card>
          <CardTitle>Active rides</CardTitle>
          <CardDescription>
            {rides.length} active ride{rides.length === 1 ? '' : 's'}
            {live?.generatedAt ? ` · generated ${new Date(live.generatedAt).toLocaleTimeString()}` : ''}
          </CardDescription>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-left text-sm" data-testid="rides-ops-table">
              <thead className="text-xs uppercase tracking-wide text-ink-mute">
                <tr>
                  <th className="py-2 pr-3">Ride</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Class</th>
                  <th className="py-2 pr-3">Driver</th>
                  <th className="py-2 pr-3">Pickup → Drop</th>
                  <th className="py-2 pr-3">Waiting</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {rides.map((ride) => (
                  <tr key={ride.rideId} className="border-t border-line/60" data-testid={`rides-ops-row-${ride.rideId}`}>
                    <td className="py-2 pr-3 font-semibold">{ride.rideId}</td>
                    <td className="py-2 pr-3"><Badge tone="info">{ride.status}</Badge></td>
                    <td className="py-2 pr-3">{ride.vehicleClass || '—'}</td>
                    <td className="py-2 pr-3">{ride.riderId || '—'}</td>
                    <td className="py-2 pr-3 text-xs">
                      {areaLabel(ride.pickup)} → {areaLabel(ride.drop)}
                    </td>
                    <td className="py-2 pr-3 text-xs">{waitingLabel(ride.waiting)}</td>
                    <td className="py-2 text-right">
                      <Button size="sm" variant="secondary" onClick={() => onSelect(ride)} data-testid={`rides-ops-open-${ride.rideId}`}>
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {live?.staleLocationRiderIds?.length ? (
        <Card data-testid="rides-ops-stale">
          <CardTitle>Stale GPS drivers</CardTitle>
          <div className="mt-2 flex flex-wrap gap-2">
            {live.staleLocationRiderIds.map((id) => (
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
                {detail ? `${detailStatus} · fare ${formatRidePaise(detail.financial?.amountDuePaise)} · payment ${detail.financial?.paymentStatus ?? 'pending'}` : 'Loading detail…'}
              </CardDescription>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setSelectedId(null)}>Close</Button>
          </div>
          {detail ? (
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <div className="space-y-2 text-xs">
                <div className="font-semibold text-sm">Timeline</div>
                <ol className="space-y-1" data-testid="rides-ops-timeline">
                  {(detail.timeline ?? []).map((entry, index) => (
                    <li key={`${entry.status}-${index}`} className="rounded border border-line/60 px-2 py-1">
                      <span className="font-semibold">{String(entry.status)}</span>
                      {entry.at ? ` · ${new Date(String(entry.at)).toLocaleTimeString()}` : ''}
                      {entry.reasonCode ? ` · ${String(entry.reasonCode)}` : ''}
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
                        {offer.offerId} · {offer.riderId} · wave {offer.wave} · {offer.status} · score {offer.score}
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
                        {assignment.assignmentId} · {assignment.riderId} · {assignment.status}
                        {assignment.isActive ? ' · active' : ''}
                        {assignment.leaseRevokedAt ? ` · lease revoked ${new Date(String(assignment.leaseRevokedAt)).toLocaleTimeString()}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : null}

          {selectedId && isRideReassignableStatus(detailStatus) ? (
            <form onSubmit={onReassign} className="mt-4 space-y-2 border-t border-line/60 pt-3" data-testid="rides-ops-reassign-form">
              <div className="text-sm font-semibold">Manual reassign</div>
              <p className="text-xs text-ink-soft">
                Leave driver ID empty to return the ride to the dispatch queue. Lease revoke and audit are automatic.
              </p>
              <div className="grid gap-2 md:grid-cols-3">
                <Input
                  placeholder="Target driver ID (optional)"
                  value={riderId}
                  onChange={(event) => setRiderId(event.target.value)}
                  data-testid="rides-ops-reassign-rider"
                />
                <Input
                  placeholder="Reason (required)"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  data-testid="rides-ops-reassign-reason"
                />
                <Input
                  placeholder="Note (optional)"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  data-testid="rides-ops-reassign-note"
                />
              </div>
              <Button type="submit" loading={busy} data-testid="rides-ops-reassign-submit">
                Reassign ride
              </Button>
            </form>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
