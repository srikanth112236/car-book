import { AlertTriangle, Radio } from 'lucide-react';

export interface DeliveryReconnectBannerProps {
  online: boolean;
  transport?: string;
  pendingActions?: number;
  failedActions?: number;
  syncing?: boolean;
}

/**
 * Offline/reconnect UX banner (Chunk 4.7). Shown when the browser is offline
 * or while realtime transport is reconnecting. Pending queued actions (when
 * provided by `useDeliveryOfflineQueue`) are disclosed without claiming they
 * were sent.
 */
export function DeliveryReconnectBanner({
  online,
  transport,
  pendingActions = 0,
  failedActions = 0,
  syncing = false,
}: DeliveryReconnectBannerProps) {
  const offline = !online;
  const reconnecting = online && ['reconnecting', 'offline'].includes(String(transport ?? ''));
  if (!offline && !reconnecting && pendingActions === 0 && failedActions === 0) return null;

  const state = offline ? 'offline' : reconnecting ? 'reconnecting' : syncing ? 'syncing' : 'queued';
  const tone = offline
    ? 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]'
    : 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]';

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="delivery-reconnect-banner"
      data-state={state}
      data-online={online ? 'true' : 'false'}
      data-pending-actions={pendingActions}
      data-failed-actions={failedActions}
      className={`mt-4 flex flex-wrap items-start gap-2 rounded-2xl border px-4 py-3 text-xs leading-relaxed ${tone}`}
    >
      {offline ? (
        <AlertTriangle size={15} aria-hidden className="mt-0.5 shrink-0" />
      ) : (
        <Radio size={15} aria-hidden className="mt-0.5 shrink-0" />
      )}
      <div className="min-w-0">
        <div className="font-bold">
          {offline
            ? 'You are offline'
            : reconnecting
              ? 'Reconnecting to live updates'
              : syncing
                ? 'Replaying queued actions'
                : 'Queued actions pending sync'}
        </div>
        <p className="mt-0.5 opacity-90">
          {offline
            ? 'Live tracking and action sync are paused. This page will reconnect automatically when your connection returns.'
            : reconnecting
              ? 'The live connection dropped. Resuming updates from the last confirmed sequence.'
              : 'Saved actions stay on this device until the server confirms them with idempotency keys.'}
        </p>
        {pendingActions > 0 && (
          <p className="mt-0.5 font-semibold">
            {pendingActions} action{pendingActions === 1 ? '' : 's'} queued for replay
            {failedActions > 0
              ? ` · ${failedActions} failed action${failedActions === 1 ? '' : 's'} need review`
              : ''}
          </p>
        )}
        {pendingActions === 0 && failedActions > 0 && (
          <p className="mt-0.5 font-semibold">
            {failedActions} failed action{failedActions === 1 ? '' : 's'} need review
          </p>
        )}
      </div>
    </div>
  );
}
