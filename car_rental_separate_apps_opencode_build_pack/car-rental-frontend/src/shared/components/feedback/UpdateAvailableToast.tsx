import { useEffect, useState } from 'react';

/**
 * Shows an "update available" bar when a new app shell service worker was
 * installed (event dispatched by main.tsx). Reload activates it via
 * WH_SKIP_WAITING and reloads once the new worker controls the page.
 */
export function UpdateAvailableToast() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    const onUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { registration?: ServiceWorkerRegistration };
      setWaiting(detail?.registration?.waiting ?? null);
    };
    window.addEventListener('wh:sw-update', onUpdate);
    // First-time claim (uncontrolled -> controlled) must NOT reload; only a
    // real update after the page was already controlled should.
    const hadController = 'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller);
    const onControllerChange = () => {
      if (hadController) window.location.reload();
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    }
    return () => {
      window.removeEventListener('wh:sw-update', onUpdate);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      }
    };
  }, []);

  if (!waiting) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-[100] mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border border-teal-700 bg-teal-900 px-4 py-3 text-xs font-semibold text-white shadow-xl"
    >
      <span>A new version of WheelHouse is available.</span>
      <button
        type="button"
        className="rounded-lg bg-white px-3 py-1.5 font-bold text-teal-900"
        onClick={() => {
          waiting.postMessage({ type: 'WH_SKIP_WAITING' });
          setWaiting(null);
        }}
      >
        Update now
      </button>
    </div>
  );
}
