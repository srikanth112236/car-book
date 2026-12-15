import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCan } from '@/app/permissions';
import { relayApi, type RelayLeg } from '@/features/relay/api/relay.api';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';

const ACTIVE_STATUSES = ['Scheduled', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'In Progress', 'Escalated'];
const REPLACEABLE = ['Escalated', 'Failed', 'Cancelled', 'No Show'];

function nextAction(leg: RelayLeg): { to: string; label: string } | null {
  switch (leg.status) {
    case 'Driver Assigned':
      return { to: 'Driver Accepted', label: 'Accept leg' };
    case 'Driver Accepted':
      return { to: 'Driver Arrived', label: 'Mark driver arrived' };
    case 'Driver Arrived':
      return { to: 'In Progress', label: 'Start leg' };
    case 'In Progress':
      return { to: 'Completed', label: 'Complete leg' };
    case 'Escalated':
      return { to: 'In Progress', label: 'Resume leg' };
    default:
      return null;
  }
}

export function RelayJourneyPanel({ bookingId }: { bookingId: string }) {
  const can = useCan();
  const toast = useToast();
  const qc = useQueryClient();
  const [assignmentDraft, setAssignmentDraft] = useState<Record<string, { vehicleId: string; driverId: string }>>({});
  const [reasonDraft, setReasonDraft] = useState<Record<string, string>>({});
  const [cancelReason, setCancelReason] = useState('');

  const journeyQuery = useQuery({
    queryKey: ['relay-journey', bookingId],
    queryFn: () => relayApi.getJourney(bookingId),
    enabled: Boolean(bookingId),
  });
  const optionsQuery = useQuery({
    queryKey: ['relay-assignment-options', bookingId],
    queryFn: () => relayApi.assignmentOptions(bookingId),
    enabled: Boolean(bookingId) && can('drivers.assign'),
  });

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['relay-journey', bookingId] }),
      qc.invalidateQueries({ queryKey: ['relay-journeys'] }),
      qc.invalidateQueries({ queryKey: ['booking', bookingId] }),
      qc.invalidateQueries({ queryKey: ['bookings'] }),
      qc.invalidateQueries({ queryKey: ['relay-assignment-options', bookingId] }),
    ]);
  };

  const legAction = useMutation({
    mutationFn: async (input: { kind: 'assign' | 'transition' | 'escalate' | 'verify' | 'replace' | 'settle'; leg: RelayLeg }) => {
      const { kind, leg } = input;
      if (kind === 'assign') {
        const draft = assignmentDraft[leg._id] || {
          vehicleId: leg.vehicleId || '',
          driverId: leg.driverId || '',
        };
        if (!draft.vehicleId || !draft.driverId) throw new Error('Select a vehicle and driver');
        return relayApi.assignLeg(leg._id, draft);
      }
      if (kind === 'transition') {
        const action = nextAction(leg);
        if (!action) throw new Error('No next action for this leg');
        return relayApi.transitionLeg(leg._id, action.to, reasonDraft[leg._id] || undefined);
      }
      if (kind === 'escalate') {
        const reason = (reasonDraft[leg._id] || '').trim();
        if (!reason) throw new Error('Enter an escalation reason first');
        return relayApi.escalateLeg(leg._id, { reason, category: 'operations' });
      }
      if (kind === 'verify') {
        // purpose-bound QR verification uses the leg's displayed pass token
        const type = (reasonDraft[`verify:${leg._id}`] || 'pickup') as 'pickup' | 'dropoff';
        const token = (type === 'pickup' ? leg.pickupQrToken : leg.dropoffQrToken) || '';
        if (!token) throw new Error('QR token is not available for this leg');
        return relayApi.verifyQr(leg._id, type, token);
      }
      if (kind === 'replace') {
        const reason = (reasonDraft[leg._id] || '').trim();
        if (!reason) throw new Error('Enter a replacement reason first');
        return relayApi.replaceLeg(leg._id, { reason });
      }
      if (kind === 'settle') return relayApi.settleLeg(leg._id);
      throw new Error('Unsupported action');
    },
    onSuccess: async () => {
      toast('Relay leg updated', 'ok');
      await invalidate();
    },
    onError: (err: any) => toast(err?.message || 'Relay leg update failed', 'danger'),
  });

  const cancelJourney = useMutation({
    mutationFn: () => relayApi.cancelJourney(bookingId, cancelReason.trim() || undefined),
    onSuccess: async () => {
      toast('Relay journey cancelled', 'ok');
      setCancelReason('');
      await invalidate();
    },
    onError: (err: any) => toast(err?.message || 'Could not cancel relay journey', 'danger'),
  });

  const vehicles = optionsQuery.data?.vehicles || [];
  const drivers = optionsQuery.data?.drivers || [];
  const journey = journeyQuery.data;
  const sortedLegs = useMemo(
    () =>
      [...(journey?.legs || [])].sort(
        (a, b) => a.sequence - b.sequence || new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime() || a.legNumber - b.legNumber,
      ),
    [journey?.legs],
  );

  if (journeyQuery.isLoading) return <Skeleton className="h-48 w-full" />;
  if (journeyQuery.error) {
    return (
      <Card>
        <CardTitle>Relay journey</CardTitle>
        <CardDescription>Could not load relay legs for this booking.</CardDescription>
      </Card>
    );
  }
  if (!journey?.legs?.length) return null;

  const summary = journey.booking?.relay?.summary;
  const parentClosed = ['Cancelled', 'Completed', 'Refunded', 'No Show'].includes(String(journey.booking?.status));
  const canEdit = can('bookings.edit') || can('drivers.assign');
  const canAssign = can('drivers.assign');
  const canCancel = can('bookings.cancel') || can('bookings.edit');
  const canSettle = can('finance.manage') || can('driver.payroll');

  return (
    <div data-testid="relay-journey-panel">
    <Card className="border-teal-200 bg-teal-50/30">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <CardTitle>Relay journey legs</CardTitle>
          <CardDescription>
            One parent booking and invoice with separate vehicles, drivers, handover QR and tracking per leg.
          </CardDescription>
          {summary && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs" data-testid="relay-summary">
              <Badge tone="info">Legs {summary.totalLegs}</Badge>
              <Badge tone="ok">Completed {summary.completed}</Badge>
              <Badge tone="warn">In progress {summary.inProgress}</Badge>
              <Badge tone="neutral">Scheduled {summary.scheduled}</Badge>
              {summary.escalated > 0 && <Badge tone="danger">Escalated {summary.escalated}</Badge>}
            </div>
          )}
          {journey.booking?.relay?.completionBlocked && (
            <p className="mt-2 text-xs font-semibold text-amber-800" role="status">
              All legs completed; journey completion is waiting on: {journey.booking.relay.completionBlocked}
            </p>
          )}
        </div>
        {canCancel && !parentClosed && (
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="field-label" htmlFor="relay-cancel-reason">Journey cancellation reason</label>
              <Input
                id="relay-cancel-reason"
                data-testid="relay-cancel-reason"
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
                placeholder="Customer request"
              />
            </div>
            <Button
              variant="danger"
              size="sm"
              loading={cancelJourney.isPending}
              onClick={() => cancelJourney.mutate()}
              data-testid="relay-cancel-journey"
            >
              Cancel journey
            </Button>
          </div>
        )}
      </div>

      <div className="mt-4 space-y-3">
        {sortedLegs.map((leg) => {
          const action = nextAction(leg);
          const draft = assignmentDraft[leg._id] || {
            vehicleId: leg.vehicleId || '',
            driverId: leg.driverId || '',
          };
          const closed = ['Completed', 'Cancelled', 'Replaced', 'Failed'].includes(leg.status);
          const verifyType = (reasonDraft[`verify:${leg._id}`] || 'pickup') as 'pickup' | 'dropoff';
          return (
            <div
              key={leg._id}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
              data-testid={`relay-leg-${leg.legNumber}`}
              data-leg-id={leg._id}
            >
              <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-extrabold text-slate-900">
                      Leg #{leg.sequence}
                      {leg.legNumber !== leg.sequence ? ` (replacement L${leg.legNumber})` : ` (L${leg.legNumber})`}
                    </span>
                    <span data-testid={`relay-leg-status-${leg.legNumber}`}>
                      <StatusBadge status={leg.status} />
                    </span>
                    {leg.escalation && leg.escalation.status !== 'none' && (
                      <Badge tone={leg.escalation.status === 'open' ? 'danger' : 'neutral'}>
                        Escalation: {leg.escalation.status}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs font-medium text-slate-700">
                    {leg.pickupAddress} &rarr; {leg.dropoffAddress}
                  </p>
                  <p className="mt-0.5 text-[11px] text-ink-mute">
                    {new Date(leg.scheduledAt).toLocaleString()} &middot; {leg.estimatedHours}h &middot; {leg.estimatedKm} km &middot; fare share {inr(Number(leg.fareShare || 0))}
                  </p>
                  {(leg.vehicle || leg.driver) && (
                    <p className="mt-1 text-xs text-slate-700">
                      {leg.driver?.name ? `Driver: ${leg.driver.name}` : 'Driver not assigned'}
                      {leg.vehicle?.registrationNumber ? ` · Vehicle: ${leg.vehicle.registrationNumber}` : ''}
                    </p>
                  )}
                  {leg.escalation?.status === 'open' && (
                    <p className="mt-1 text-xs font-semibold text-rose-700">
                      Escalated: {leg.escalation.reason}
                    </p>
                  )}
                  {leg.replacedLegId && (
                    <p className="mt-1 text-[11px] text-amber-700">Replacement for leg #{leg.replacesLegNumber}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {leg.trackingPath && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const url = `${window.location.origin}${leg.trackingPath}`;
                        void navigator.clipboard?.writeText(url).catch(() => undefined);
                        toast('Per-leg tracking link copied', 'ok');
                      }}
                      data-testid={`relay-copy-tracking-${leg.legNumber}`}
                    >
                      Copy leg tracking link
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-line p-2">
                  <span className="block text-[10px] font-bold uppercase text-ink-mute">Pickup handover</span>
                  <span className="font-semibold text-slate-800">
                    {leg.pickupVerifiedAt ? 'QR verified' : 'Pending QR'}
                  </span>
                  {leg.pickupQrToken && !leg.pickupVerifiedAt && (
                    <code className="mt-1 block break-all text-[10px] text-slate-500" data-testid={`relay-pickup-token-${leg.legNumber}`}>
                      {leg.pickupQrToken}
                    </code>
                  )}
                </div>
                <div className="rounded-lg border border-line p-2">
                  <span className="block text-[10px] font-bold uppercase text-ink-mute">Dropoff handover</span>
                  <span className="font-semibold text-slate-800">
                    {leg.dropoffVerifiedAt ? 'QR verified' : 'Pending QR'}
                  </span>
                  {leg.dropoffQrToken && !leg.dropoffVerifiedAt && (
                    <code className="mt-1 block break-all text-[10px] text-slate-500" data-testid={`relay-dropoff-token-${leg.legNumber}`}>
                      {leg.dropoffQrToken}
                    </code>
                  )}
                </div>
                <div className="rounded-lg border border-line p-2">
                  <span className="block text-[10px] font-bold uppercase text-ink-mute">Settlement</span>
                  <span className="font-semibold capitalize text-slate-800">
                    {leg.settlement?.status || 'pending'}
                    {typeof leg.settlement?.driverPayable === 'number' && leg.settlement.driverPayable > 0
                      ? ` · ${inr(leg.settlement.driverPayable)}`
                      : ''}
                  </span>
                </div>
                <div className="rounded-lg border border-line p-2">
                  <span className="block text-[10px] font-bold uppercase text-ink-mute">Tracking link expiry</span>
                  <span className="font-semibold text-slate-800">
                    {leg.trackingExpiresAt ? new Date(leg.trackingExpiresAt).toLocaleDateString() : '—'}
                  </span>
                </div>
              </div>

              {!closed && (
                <div className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3">
                  {canAssign && !parentClosed && (
                    <>
                      <div className="min-w-[170px]">
                        <label className="field-label" htmlFor={`relay-vehicle-${leg.legNumber}`}>Vehicle</label>
                        <select
                          id={`relay-vehicle-${leg.legNumber}`}
                          data-testid={`relay-vehicle-${leg.legNumber}`}
                          className="input h-11 w-full"
                          value={draft.vehicleId}
                          onChange={(event) =>
                            setAssignmentDraft((prev) => ({
                              ...prev,
                              [leg._id]: { ...draft, vehicleId: event.target.value },
                            }))
                          }
                        >
                          <option value="">Select vehicle</option>
                          {vehicles.map((vehicle: any) => (
                            <option key={String(vehicle._id)} value={String(vehicle._id)}>
                              {vehicle.registrationNumber} · {vehicle.make || ''} {vehicle.model || ''}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="min-w-[170px]">
                        <label className="field-label" htmlFor={`relay-driver-${leg.legNumber}`}>Driver</label>
                        <select
                          id={`relay-driver-${leg.legNumber}`}
                          data-testid={`relay-driver-${leg.legNumber}`}
                          className="input h-11 w-full"
                          value={draft.driverId}
                          onChange={(event) =>
                            setAssignmentDraft((prev) => ({
                              ...prev,
                              [leg._id]: { ...draft, driverId: event.target.value },
                            }))
                          }
                        >
                          <option value="">Select driver</option>
                          {drivers.map((driver: any) => (
                            <option key={String(driver._id)} value={String(driver._id)}>
                              {driver.name} · {driver.phone}
                            </option>
                          ))}
                        </select>
                      </div>
                      <Button
                        size="sm"
                        loading={legAction.isPending}
                        onClick={() => legAction.mutate({ kind: 'assign', leg })}
                        data-testid={`relay-assign-leg-${leg.legNumber}`}
                      >
                        Assign leg
                      </Button>
                    </>
                  )}
                  {canEdit && !parentClosed && (
                    <>
                      <select
                        aria-label={`QR handover type for leg ${leg.legNumber}`}
                        className="input h-11 w-[130px]"
                        value={verifyType}
                        onChange={(event) =>
                          setReasonDraft((prev) => ({ ...prev, [`verify:${leg._id}`]: event.target.value }))
                        }
                      >
                        <option value="pickup">Pickup QR</option>
                        <option value="dropoff">Dropoff QR</option>
                      </select>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={legAction.isPending}
                        onClick={() => legAction.mutate({ kind: 'verify', leg })}
                        data-testid={`relay-verify-qr-${leg.legNumber}`}
                      >
                        Verify QR
                      </Button>
                    </>
                  )}
                  {action && canEdit && !parentClosed && (
                    <Button
                      size="sm"
                      loading={legAction.isPending}
                      onClick={() => legAction.mutate({ kind: 'transition', leg })}
                      data-testid={`relay-next-${leg.legNumber}`}
                    >
                      {action.label}
                    </Button>
                  )}
                  {canEdit && !parentClosed && (
                    <div className="flex min-w-[220px] flex-1 items-end gap-2">
                      <div className="flex-1">
                        <label className="field-label" htmlFor={`relay-reason-${leg.legNumber}`}>Reason / note</label>
                        <Input
                          id={`relay-reason-${leg.legNumber}`}
                          data-testid={`relay-reason-${leg.legNumber}`}
                          value={reasonDraft[leg._id] || ''}
                          onChange={(event) =>
                            setReasonDraft((prev) => ({ ...prev, [leg._id]: event.target.value }))
                          }
                          placeholder="Escalation or replacement reason"
                        />
                      </div>
                      {ACTIVE_STATUSES.includes(leg.status) && leg.status !== 'Escalated' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={legAction.isPending}
                          onClick={() => legAction.mutate({ kind: 'escalate', leg })}
                          data-testid={`relay-escalate-${leg.legNumber}`}
                        >
                          Escalate
                        </Button>
                      )}
                      {REPLACEABLE.includes(leg.status) && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={legAction.isPending}
                          onClick={() => legAction.mutate({ kind: 'replace', leg })}
                          data-testid={`relay-replace-${leg.legNumber}`}
                        >
                          Replace leg
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {leg.status === 'Completed' && canSettle && leg.settlement?.status !== 'settled' && (
                <div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={legAction.isPending}
                    onClick={() => legAction.mutate({ kind: 'settle', leg })}
                    data-testid={`relay-settle-${leg.legNumber}`}
                  >
                    Mark settlement settled
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
    </div>
  );
}
