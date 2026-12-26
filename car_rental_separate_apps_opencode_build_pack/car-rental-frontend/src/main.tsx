import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import '@/styles/globals.css';
import { Providers } from '@/app/providers';
import { router } from '@/app/router';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Providers>
      <Suspense
        fallback={<p className="p-6 text-sm text-ink-mute">Loading…</p>}
      >
        <RouterProvider router={router} />
      </Suspense>
    </Providers>
  </React.StrictMode>,
);

// Production-only app shell cache. Dev keeps HMR uncached.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const registerShellServiceWorker = () => {
    void navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        // A waiting worker means a newer shell was installed. Activate it on the
        // next navigation (sw.js handles WH_SKIP_WAITING) and tell the UI so it
        // can show an "update available" affordance.
        const notify = (worker: ServiceWorker | null) => {
          if (!worker) return;
          window.dispatchEvent(new CustomEvent('wh:sw-update', { detail: { registration } }));
        };
        if (registration.waiting) notify(registration.waiting);
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          installing?.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) notify(installing);
          });
        });
      })
      .catch(() => {
        /* offline shell is best-effort */
      });
  };
  // Register immediately if the window load event already fired (late module
  // evaluation or cached shell); otherwise wait for load as before.
  if (document.readyState === 'complete') registerShellServiceWorker();
  else window.addEventListener('load', registerShellServiceWorker, { once: true });
}

