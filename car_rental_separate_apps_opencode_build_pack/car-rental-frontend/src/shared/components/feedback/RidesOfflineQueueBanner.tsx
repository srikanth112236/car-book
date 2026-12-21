import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CloudOff, RefreshCw, Trash2 } from 'lucide-react';
import {
  RIDES_OFFLINE_SYNCED_EVENT,
  countRidesOfflineActions,
  discardFailedRidesOfflineActions,
  listRidesOfflineActions,
  retryFailedRidesOfflineActions,
  subscribeRidesOfflineQueue,
  type RidesOfflineAction,
} from '@/shared/lib/rides-offline-queue';
import { flushRidesOfflineActions } from '@/shared/lib/rides-offline-actions';

export interface RidesOfflineQueueBannerProps {
  scope: string | null;
  className?: string;
}

/**
 * Shared offline-queue status/controls for rider and customer ride screens.
 * Displays pending/failed saved actions honestly (never claims synced), lets
 * the user sync immediately, retry failed actions after review, or discard
 * them. Replay always reuses the action's stable Idempotency-Key.
 */
export function RidesOfflineQueueBanner({ scope, className = '' }: RidesOfflineQueueBannerProps) {
  const [pending, setPending] = useState(0);
  const [failed, setFailed] = useState(0);
  const [rows, setRows] = useState<RidesOfflineAction[]>([]);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    if (!scope) {
      setPending(0);
      setFailed(0);
      setRows([]);
      return;
    }
    const counts = countRidesOfflineActions(scope);
    setPending(counts.pending);
    setFailed(counts.failed);
    setRows(listRidesOfflineActions(scope).filter((row) => row.status === 'failed'));
  }, [scope]);

  useEffect(() => {
    refresh();
    if (!scope) return;
    const unsubscribe = subscribeRidesOfflineQueue(refresh);
    const onSynced = () => refresh();
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener(RIDES_OFFLINE_SYNCED_EVENT, onSynced);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    setOnline(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
    return () => {
      unsubscribe();
      window.removeEventListener(RIDES_OFFLINE_SYNCED_EVENT, onSynced);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refresh, scope]);

  if (!scope || (pending === 0 && failed === 0)) return null;

  const syncNow = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await flushRidesOfflineActions();
      if (result.synced > 0) {
        setMessage(`${result.synced} saved ride action${result.synced === 1 ? '' : 's'} synced.`);
      } else if (result.firstError) {
        setMessage(result.firstError);
      } else if (!online) {
        setMessage('You are offline. Saved actions will retry when the connection returns.');
      }
      refresh();
    } catch (error: any) {
      setMessage(String(error?.message || 'Saved ride actions could not sync.'));
    } finally {
      setBusy(false);
    }
  };

  const retryFailed = () => {
    if (!scope) return;
    retryFailedRidesOfflineActions(scope);
    refresh();
  };

  const discardFailed = () => {
    if (!scope) return;
    discardFailedRidesOfflineActions(scope);
    refresh();
  };

  const firstError = rows.find((row) => row.lastError)?.lastError;

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="rides-offline-banner"
      data-scope={scope}
      data-pending={pending}
      data-failed={failed}
      data-online={online ? 'true' : 'false'}
      className={`rounded-2xl border border-[#f0d9a6] bg-[#fbf3e1] p-3.5 text-xs text-[#7a5714] ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <CloudOff size={15} aria-hidden className="mt-0.5 shrink-0" />
          <div className="min-w-0">
            <div className="font-bold">
              {pending > 0
                ? `${pending} saved ride action${pending === 1 ? '' : 's'} waiting to sync`
                : `${failed} saved ride action${failed === 1 ? '' : 's'} need review`}
            </div>
            <p className="mt-0.5 leading-relaxed">
              {online
                ? 'Saved actions replay with their original Idempotency-Key once the connection or server is reachable.'
                : 'You are offline. Saved actions stay on this device and replay automatically when you reconnect.'}
            </p>
            {failed > 0 && pending > 0 ? (
              <p className="mt-0.5 font-semibold">
                {failed} failed action{failed === 1 ? '' : 's'} need review (not auto-retried).
              </p>
            ) : null}
            {firstError ? (
              <p
                data-testid="rides-offline-first-error"
                className="mt-1 flex items-start gap-1 text-[11px] font-semibold text-[#8a2f25]"
              >
                <AlertTriangle size={12} aria-hidden className="mt-0.5 shrink-0" />
                <span className="break-words">{firstError}</span>
              </p>
            ) : null}
            {message ? (
              <p data-testid="rides-offline-message" className="mt-1 font-semibold">
                {message}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {pending > 0 ? (
            <button
              type="button"
              data-testid="rides-offline-sync"
              disabled={busy}
              onClick={() => void syncNow()}
              className="inline-flex items-center gap-1 rounded-xl border border-[#d9b96f] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#7a5714] disabled:opacity-45"
            >
              <RefreshCw size={12} aria-hidden className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />
              {busy ? 'Syncing…' : 'Sync now'}
            </button>
          ) : null}
          {failed > 0 ? (
            <>
              <button
                type="button"
                data-testid="rides-offline-retry-failed"
                disabled={busy}
                onClick={retryFailed}
                className="rounded-xl border border-[#d9b96f] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#7a5714] disabled:opacity-45"
              >
                Retry failed
              </button>
              <button
                type="button"
                data-testid="rides-offline-discard-failed"
                disabled={busy}
                onClick={discardFailed}
                className="inline-flex items-center gap-1 rounded-xl border border-[#e6c9c4] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#8a2f25] disabled:opacity-45"
              >
                <Trash2 size={12} aria-hidden /> Discard failed
              </button>
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}
