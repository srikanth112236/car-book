import { AlertCircle, MapPin, Pause, Play, Power, RefreshCw } from 'lucide-react';
import {
  isRiderHeartbeatStale,
  normalizeRiderAvailabilityStatus,
  riderAvailabilityActionState,
  riderAvailabilityChecklist,
  riderAvailabilityLabel,
  riderAvailabilityTone,
  riderHeartbeatLabel,
  type RiderAvailabilityMeView,
  type RiderAvailabilityStateView,
} from '../lib/rider-availability-view';

export interface RiderAvailabilityPanelProps {
  me?: RiderAvailabilityMeView | null;
  state?: RiderAvailabilityStateView | null;
  nowMs?: number;
  maxHeartbeatAgeSec?: number;
  busy?: boolean;
  error?: string | null;
  onGoOnline?: () => void;
  onPause?: () => void;
  onGoOffline?: () => void;
  onRefresh?: () => void;
}

const TONE_CLASSES: Record<string, string> = {
  online: 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]',
  busy: 'border-[#c8d7ef] bg-[#eef4fc] text-[#274c7a]',
  paused: 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]',
  offline: 'border-[#d8d8d8] bg-[#f4f4f4] text-[#555]',
};

/**
 * Rider availability/shift panel (Chunk 5.4). Reusable in the rider PWA
 * (Chunk 5.10): shows the live status, GPS heartbeat freshness, onboarding
 * checklist blockers and shift actions. It never claims the rider is online
 * when the checklist has blockers; buttons are disabled honestly.
 */
export function RiderAvailabilityPanel({
  me,
  state,
  nowMs = Date.now(),
  maxHeartbeatAgeSec = 45,
  busy = false,
  error,
  onGoOnline,
  onPause,
  onGoOffline,
  onRefresh,
}: RiderAvailabilityPanelProps) {
  const status = normalizeRiderAvailabilityStatus(
    state?.status ?? me?.availabilityStatus ?? 'OFFLINE',
  );
  const acceptingJobs = state?.acceptingJobs === true;
  const checklist = riderAvailabilityChecklist(me?.blockingReasons);
  const canGoOnlineChecklist = me?.canGoOnline === true;
  const actions = riderAvailabilityActionState({
    status,
    acceptingJobs,
    canGoOnline: canGoOnlineChecklist,
    checklistCount: checklist.length,
    busy,
  });
  const tone = riderAvailabilityTone(status);
  const heartbeatStale = isRiderHeartbeatStale(state?.heartbeatAt, nowMs, maxHeartbeatAgeSec);
  const heartbeatLabel = riderHeartbeatLabel(state?.heartbeatAt, nowMs, maxHeartbeatAgeSec);
  const onlineLabel = status === 'PAUSED' ? 'Resume offers' : 'Go online';

  return (
    <section
      data-testid="rider-availability-panel"
      data-status={status}
      data-accepting-jobs={acceptingJobs ? 'true' : 'false'}
      data-can-go-online={canGoOnlineChecklist ? 'true' : 'false'}
      aria-label="Rider shift availability"
      className="rounded-2xl border border-[#e5e2dc] bg-white p-4 text-sm text-[#1f1f1f] shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
            Shift availability
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span
              data-testid="rider-availability-status"
              className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-bold ${TONE_CLASSES[tone]}`}
            >
              {riderAvailabilityLabel(status)}
            </span>
            {state?.stale ? (
              <span className="text-[11px] font-semibold text-[#8a2f25]">Auto-offline detected</span>
            ) : null}
          </div>
        </div>
        {onRefresh ? (
          <button
            type="button"
            onClick={onRefresh}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-50"
          >
            <RefreshCw size={13} aria-hidden />
            Refresh
          </button>
        ) : null}
      </div>

      <p
        data-testid="rider-heartbeat-status"
        data-heartbeat-stale={heartbeatStale ? 'true' : 'false'}
        className={`mt-3 flex items-start gap-1.5 text-xs ${
          heartbeatStale ? 'text-[#8a2f25]' : 'text-[#4d6b52]'
        }`}
      >
        <MapPin size={14} aria-hidden className="mt-0.5 shrink-0" />
        <span>{heartbeatLabel}</span>
      </p>

      {checklist.length > 0 ? (
        <div
          data-testid="rider-availability-blockers"
          role="status"
          className="mt-3 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] p-3 text-xs text-[#7a5714]"
        >
          <p className="font-bold">Complete these before going online</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {checklist.map((item) => (
              <li key={item.code} data-blocker-code={item.code}>
                {item.label}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          data-testid="rider-availability-error"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="rider-go-online"
          onClick={onGoOnline}
          disabled={!actions.canGoOnline}
          title={actions.onlineDisabledReason}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Play size={13} aria-hidden />
          {onlineLabel}
        </button>
        <button
          type="button"
          data-testid="rider-pause-offers"
          onClick={onPause}
          disabled={!actions.canPause}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs font-bold text-[#4a453d] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Pause size={13} aria-hidden />
          Pause offers
        </button>
        <button
          type="button"
          data-testid="rider-go-offline"
          onClick={onGoOffline}
          disabled={!actions.canGoOffline}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs font-bold text-[#4a453d] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Power size={13} aria-hidden />
          Go offline
        </button>
      </div>

      {!actions.canGoOnline && actions.onlineDisabledReason ? (
        <p data-testid="rider-go-online-hint" className="mt-2 text-[11px] text-[#837b6f]">
          {actions.onlineDisabledReason}
        </p>
      ) : null}
    </section>
  );
}
