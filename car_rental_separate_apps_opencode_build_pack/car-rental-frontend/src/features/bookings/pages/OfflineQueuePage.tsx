import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { InfoHeader } from '@/shared/components/feedback/InfoHelp';
import { PageContainer, Section, StatusPill } from '@/shared/components/patterns';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { ConfirmDanger } from '@/shared/components/patterns';
import { useToast } from '@/shared/components/feedback/Toast';
import { clearHandoverMedia, resolveActiveScope } from '@/shared/lib/handover-db';
import {
  listQueuedInspections,
  queuedMediaBytes,
  queuedMediaCount,
  removeQueuedInspection,
  type QueuedInspection,
} from '@/shared/lib/offline-queue';
import { flushQueuedInspections } from '@/features/bookings/offline/sync';
import {
  disableDeviceNotifications,
  enableDeviceNotifications,
  getPushState,
  sendTestPush,
  type PushState,
} from '@/shared/lib/push-notifications';

function bytesLabel(bytes: number) {
  if (!bytes) return '0 B';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ageLabel(value: string) {
  const hours = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 3_600_000));
  if (hours < 1) return 'Under an hour';
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

export function OfflineQueuePage() {
  const toast = useToast();
  const [entries, setEntries] = useState<QueuedInspection[]>([]);
  const [storage, setStorage] = useState<{ usage?: number; quota?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState<QueuedInspection | null>(null);
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState<'enable' | 'disable' | 'test' | null>(null);

  const refresh = async () => {
    const active = resolveActiveScope();
    setEntries(await listQueuedInspections(active.companyId, active.userId));
    try {
      setStorage(await navigator.storage?.estimate?.());
    } catch {
      setStorage(null);
    }
  };

  useEffect(() => {
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener('wh-offline-queue-change', onChange);
    return () => window.removeEventListener('wh-offline-queue-change', onChange);
  }, []);

  useEffect(() => {
    let mounted = true;
    void getPushState()
      .then((state) => {
        if (mounted) setPush(state);
      })
      .catch(() => {
        if (mounted) setPush(null);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const enablePush = async () => {
    setPushBusy('enable');
    try {
      setPush(await enableDeviceNotifications());
      toast('Device notifications are connected to this account.', 'ok');
    } catch (error: any) {
      toast(error?.message || 'Device notifications could not be enabled.', 'danger');
      setPush(await getPushState().catch(() => null));
    } finally {
      setPushBusy(null);
    }
  };

  const disablePush = async () => {
    setPushBusy('disable');
    try {
      setPush(await disableDeviceNotifications());
      toast('Device notifications are turned off for this browser.', 'ok');
    } catch (error: any) {
      toast(error?.message || 'Device notifications could not be turned off.', 'danger');
    } finally {
      setPushBusy(null);
    }
  };

  const testPush = async () => {
    setPushBusy('test');
    try {
      const result = await sendTestPush();
      if (!result.enabled) {
        toast('Server push is not configured in this deployment.', 'danger');
      } else if (result.sent > 0) {
        toast('Test notification sent. Check this device\'s notification shade.', 'ok');
      } else {
        toast('No active device subscription was found. Enable notifications again.', 'danger');
      }
    } catch (error: any) {
      toast(error?.message || 'The test notification could not be sent.', 'danger');
    } finally {
      setPushBusy(null);
    }
  };

  const sync = async () => {
    setBusy(true);
    try {
      const result = await flushQueuedInspections();
      if (result.synced > 0) {
        toast(
          result.merged > 0
            ? `${result.merged} saved handover${result.merged === 1 ? '' : 's'} merged into a submitted record, and ${result.synced - result.merged} synced.`
            : `${result.synced} saved handover${result.synced === 1 ? '' : 's'} synced.`,
          'ok',
        );
      }
      if (result.failed > 0 || result.firstError) {
        toast(result.firstError || 'A saved handover could not be synced.', 'danger');
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const discardEntry = async (entry: QueuedInspection) => {
    await removeQueuedInspection(entry.key);
    await clearHandoverMedia(`wh-handover-${entry.type}-${entry.bookingId}`);
    await clearHandoverMedia(`wh-handover-${entry.type}-video-${entry.bookingId}`);
    setDiscard(null);
    toast('Saved handover discarded from this device.', 'ok');
    await refresh();
  };

  const totalBytes = entries.reduce((sum, entry) => sum + queuedMediaBytes(entry), 0);

  return (
    <PageContainer wide>
      <InfoHeader
        title="Saved on this device"
        description="Handovers that could not reach the server yet. They are stored in this browser until synced or discarded."
        help={{
          title: 'Saved handovers — how this works',
          intro:
            'When a handover is submitted without a connection, the readings, checklist and media are stored on this device. The app retries when the connection returns.',
          sections: [
            { heading: 'Automatic sync', body: 'The app tries to sync when it starts and whenever the browser reports that the connection is back. Installed devices can also receive a server push when notifications are enabled.' },
            { heading: 'Automatic merge', body: 'If the same handover is saved again on this device, the newest readings are kept and the media is combined instead of overwritten. If the server already has that handover waiting for approval, extra photos and video merge automatically, and blank fields are filled from this device. Populated values that disagree are never overwritten.' },
            { heading: 'Conflict', body: 'If the server has a different submitted or approved handover, the reason stays visible here. Open the booking, review what changed, then retry.' },
            { heading: 'Discard', body: 'Discard removes the local copy only. Anything already synced to the server is not affected.' },
            { heading: 'Storage', body: 'Video and photos are stored as binary data in this browser, not as text. Check the free space before recording long videos.' },
          ],
        }}
        actions={
          <Button variant="secondary" loading={busy} disabled={entries.length === 0} onClick={() => void sync()}>
            Sync all
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Saved handovers</div>
          <div className="mt-1 text-2xl font-bold text-ink">{entries.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Media on this device</div>
          <div className="mt-1 text-2xl font-bold text-ink">{bytesLabel(totalBytes)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Browser storage available</div>
          <div className="mt-1 text-2xl font-bold text-ink">
            {storage?.quota ? bytesLabel(Math.max(0, storage.quota - (storage.usage || 0))) : 'Not reported'}
          </div>
        </Card>
      </div>

      <Section
        title="Device notifications"
        description="Optional. When server push is configured, WheelHouse can notify this device about overdue approvals, digests and saved evidence that still needs attention even when the app is in the background."
      >
        {!push ? (
          <p className="text-sm text-ink-soft">Checking this browser's notification status.</p>
        ) : (
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-brand-50/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1 text-sm text-ink-soft">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone={push.localSubscribed ? 'ok' : push.config.enabled ? 'warn' : 'neutral'} dot>
                  {push.localSubscribed
                    ? 'Notifications connected'
                    : !push.supported
                      ? 'Not supported by this browser'
                      : !push.config.enabled
                        ? 'Server push not configured'
                        : push.permission === 'denied'
                          ? 'Permission blocked'
                          : 'Not enabled on this browser'}
                </StatusPill>
              </div>
              <p>
                {push.localSubscribed
                  ? 'This browser has an active push subscription for your account.'
                  : !push.supported
                    ? 'Use a browser with Web Push support, or keep the app open for automatic sync.'
                    : !push.config.enabled
                      ? 'The server does not have Web Push keys configured. In-app notifications still work.'
                      : push.permission === 'denied'
                        ? 'Allow notifications for this site in the browser settings, then reload this page.'
                        : 'Enable notifications to let the server reach this device when the app is not open.'}
              </p>
              <p className="text-xs text-ink-mute">
                Device notifications do not upload local evidence by themselves. Open WheelHouse when you are online to
                finish syncing saved handovers.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {push.config.enabled && push.supported && !push.localSubscribed && push.permission !== 'denied' && (
                <Button variant="secondary" loading={pushBusy === 'enable'} onClick={() => void enablePush()}>
                  Enable notifications
                </Button>
              )}
              {push.localSubscribed && (
                <>
                  <Button variant="secondary" loading={pushBusy === 'test'} onClick={() => void testPush()}>
                    Send test
                  </Button>
                  <Button variant="secondary" loading={pushBusy === 'disable'} onClick={() => void disablePush()}>
                    Turn off
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </Section>

      {entries.length === 0 ? (
        <EmptyState
          title="Nothing is waiting on this device"
          description="Handovers saved while offline will appear here until they sync."
        />
      ) : (
        <div className="space-y-3">
          {entries.map((entry) => (
            <Card key={entry.key} className="p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-ink">
                      {entry.type === 'pickup' ? 'Pickup handover' : 'Return handover'}
                    </span>
                    <StatusPill tone={entry.lastError ? 'danger' : 'warn'} dot>
                      {entry.lastError ? 'Needs attention' : 'Waiting to sync'}
                    </StatusPill>
                  </div>
                  <div className="mt-1 text-xs text-ink-soft">
                    Booking {entry.bookingNumber} · saved {ageLabel(entry.createdAt)} ago · {entry.attempts || 0} attempt
                    {(entry.attempts || 0) === 1 ? '' : 's'}
                  </div>
                  <div className="text-xs text-ink-mute">
                    {queuedMediaCount(entry)} media file{queuedMediaCount(entry) === 1 ? '' : 's'} ·{' '}
                    {bytesLabel(queuedMediaBytes(entry))}
                  </div>
                  {entry.conflicts && entry.conflicts.length > 0 && (
                    <div className="mt-2 rounded-md border border-warn/25 bg-warn/5 p-2 text-xs text-ink-soft">
                      Offline saves were merged. Latest values were kept for{' '}
                      {[...new Set(entry.conflicts.map((conflict) => conflict.field))].join(', ')}. Review them before
                      retrying if the older value was the correct one.
                    </div>
                  )}
                  {entry.lastError && (
                    <div className="mt-2 rounded-md border border-danger/25 bg-danger/10 p-2 text-xs text-danger">
                      {entry.lastError}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to={`/admin/handover/${entry.bookingId}`}
                    className="inline-flex min-h-9 items-center rounded-md border border-line px-3 text-xs font-semibold text-ink-soft hover:bg-brand-50"
                  >
                    Open booking
                  </Link>
                  <Button size="sm" variant="secondary" onClick={() => setDiscard(entry)}>
                    Discard
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Section title="What happens next">
        <p className="text-sm text-ink-soft">
          The app does not overwrite a handover that is already submitted or approved on the server. If the server
          rejects a saved handover, the reason stays here until you open the booking, correct it and sync again.
        </p>
      </Section>

      <ConfirmDanger
        open={Boolean(discard)}
        title="Discard this saved handover"
        description={
          <span>
            This removes the copy on this device. If it was never synced, the evidence will be lost. Anything already on
            the server is not affected.
          </span>
        }
        confirmLabel="Discard from this device"
        onClose={() => setDiscard(null)}
        onConfirm={() => {
          if (discard) void discardEntry(discard);
        }}
      />
    </PageContainer>
  );
}
