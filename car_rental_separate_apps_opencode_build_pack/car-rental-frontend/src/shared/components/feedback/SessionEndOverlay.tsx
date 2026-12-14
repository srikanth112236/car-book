import { SESSION_END_NOTICE_MS, useSessionEndStore } from '@/app/session-end';
import { Icon } from '@/shared/components/ui/Icon';

const COPY: Record<string, { title: string; body: string }> = {
  expired: {
    title: 'Session expired',
    body: 'Your sign-in is no longer valid. We are signing you out so your workspace stays secure.',
  },
  revoked: {
    title: 'Access ended',
    body: 'This account can no longer access the workspace. We are signing you out.',
  },
  'signed-out': {
    title: 'Signing you out',
    body: 'Clearing this device’s session data. You will be taken to the sign-in screen.',
  },
};

/**
 * Non-dismissible notice shown for ~2 seconds before a session is cleared.
 * Rendered above the router so it stays visible while the app unmounts.
 */
export function SessionEndOverlay() {
  const active = useSessionEndStore((s) => s.active);
  const reason = useSessionEndStore((s) => s.reason);

  if (!active) return null;
  const copy = COPY[reason ?? 'expired'] ?? COPY.expired;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[2px]"
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
      aria-label={copy.title}
    >
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-6 text-center shadow-pop">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-700">
          <Icon name="logout" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-ink">{copy.title}</h2>
        <p className="mt-1 text-sm text-ink-soft">{copy.body}</p>
        <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
          <div
            className="h-full rounded-full bg-brand-600"
            style={{ animation: `wh-session-end ${SESSION_END_NOTICE_MS}ms linear forwards` }}
          />
        </div>
        <p className="mt-3 text-xs text-ink-mute">Logging out…</p>
      </div>
      <style>{`@keyframes wh-session-end { from { width: 100%; } to { width: 0%; } }`}</style>
    </div>
  );
}
