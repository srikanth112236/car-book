import { create } from 'zustand';

/**
 * Single place that ends a session.
 *
 * Auth expiry and explicit sign-out both route through here so the user always
 * sees a short, non-dismissible notice before storage/sockets are torn down.
 * Everything else (server 5xx, network failures, validation errors) must never
 * call this — those are handled as ordinary request errors so the user keeps
 * working in the app.
 */
export type SessionEndReason = 'expired' | 'signed-out' | 'revoked';

export const SESSION_END_NOTICE_MS = 2000;

/**
 * After an intentional sign-out, hydrate() must not immediately revive the
 * session from the refresh cookie (which can still be valid for a 403/blocked
 * tenant). 10s is long enough for the redirect to /login to settle.
 */
export const SESSION_END_MARKER_KEY = 'wh-session-ended-at';
export const SESSION_END_HYDRATE_COOLDOWN_MS = 10_000;

export function markSessionEnded() {
  try {
    sessionStorage.setItem(SESSION_END_MARKER_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}

export function sessionEndedRecently(): boolean {
  try {
    const at = Number(sessionStorage.getItem(SESSION_END_MARKER_KEY) || 0);
    return Boolean(at) && Date.now() - at < SESSION_END_HYDRATE_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function clearSessionEndMarker() {
  try {
    sessionStorage.removeItem(SESSION_END_MARKER_KEY);
  } catch {
    /* ignore */
  }
}

interface SessionEndState {
  active: boolean;
  reason: SessionEndReason | null;
  endSession: (reason?: SessionEndReason) => Promise<void>;
}

let teardown: Promise<void> | null = null;

export const useSessionEndStore = create<SessionEndState>((set) => ({
  active: false,
  reason: null,

  endSession: (reason = 'expired') => {
    if (teardown) return teardown;
    markSessionEnded();
    set({ active: true, reason });

    teardown = new Promise<void>((resolve) => {
      window.setTimeout(async () => {
        try {
          // Dynamic imports keep this module out of the api-client ↔ store
          // import cycle (api-client can call it safely during bootstrap).
          const [{ clearAccessTokens }, { useAuthStore }] = await Promise.all([
            import('@/lib/session-memory'),
            import('@/app/store'),
          ]);
          // Best effort: drop the HttpOnly auth cookies so a blocked/revoked
          // account cannot be silently revived on the next page load.
          if (reason !== 'signed-out') {
            try {
              const { api } = await import('@/lib/api-client');
              void api('/auth/logout', { method: 'POST', body: {} }).catch(() => undefined);
            } catch {
              /* ignore */
            }
          }
          clearAccessTokens();
          useAuthStore.getState().clear();
        } catch {
          /* best effort: reload below still drops in-memory state */
        }
        try {
          window.location.assign('/login');
        } catch {
          /* ignore */
        }
        resolve();
      }, SESSION_END_NOTICE_MS);
    });

    return teardown;
  },
}));

/**
 * Fire-and-forget entry point for non-React callers (api-client, event
 * listeners). Never throws, never blocks the caller.
 */
export function endSessionSafely(reason: SessionEndReason = 'expired'): Promise<void> {
  try {
    return useSessionEndStore.getState().endSession(reason);
  } catch {
    return Promise.resolve();
  }
}
