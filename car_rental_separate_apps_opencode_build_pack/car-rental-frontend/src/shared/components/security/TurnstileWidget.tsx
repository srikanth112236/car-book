import { useEffect, useRef } from 'react';

/**
 * Cloudflare Turnstile widget (explicit rendering).
 *
 * Renders nothing when VITE_TURNSTILE_SITEKEY is not configured, so local/dev
 * and the e2e suite behave exactly as before. The token is single-use: call
 * `reset()` (via the ref handle) after each submit attempt.
 */
declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, options: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id?: string) => void;
    };
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

function loadScript(): Promise<void> {
  if (typeof window === 'undefined' || window.turnstile) return Promise.resolve();
  const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
  if (existing) {
    return new Promise((resolve) => {
      if (window.turnstile) resolve();
      else existing.addEventListener('load', () => resolve(), { once: true });
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Turnstile script failed to load'));
    document.head.appendChild(script);
  });
}

export interface TurnstileHandle {
  reset: () => void;
}

export function TurnstileWidget({
  action,
  onToken,
  handleRef,
}: {
  action: string;
  onToken: (token: string) => void;
  handleRef?: { current: TurnstileHandle | null };
}) {
  const sitekey = import.meta.env.VITE_TURNSTILE_SITEKEY as string | undefined;
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!sitekey || !containerRef.current) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile || widgetIdRef.current) return;
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey,
          action,
          callback: (token: string) => onToken(token),
          'expired-callback': () => onToken(''),
          'error-callback': () => onToken(''),
        });
        if (handleRef) {
          handleRef.current = {
            reset: () => {
              onToken('');
              if (widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current);
            },
          };
        }
      })
      .catch(() => onToken(''));
    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
      if (handleRef) handleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sitekey, action]);

  if (!sitekey) return null;
  return <div ref={containerRef} className="cf-turnstile" data-action={action} />;
}
