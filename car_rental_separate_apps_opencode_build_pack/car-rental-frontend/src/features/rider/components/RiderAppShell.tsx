import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Bell,
  CreditCard,
  Download,
  FileText,
  Home,
  LifeBuoy,
  LogOut,
  Power,
  Truck,
  Wallet,
  WifiOff,
} from 'lucide-react';
import { riderAppApi } from '../api/rider-app.api';
import {
  RIDER_SESSION_EVENT,
  clearRiderSession,
  readRiderRefreshToken,
  readRiderToken,
  riderAppNavItems,
} from '../lib/rider-app-view';
import { RiderAuthScreen } from './RiderAuthScreen';
import { resolveRiderOfflineScopeFromToken } from '@/shared/lib/rides-offline-actions';
import { clearRidesOfflineQueue } from '@/shared/lib/rides-offline-queue';

const NAV_ICONS: Record<string, typeof Home> = {
  '/rider': Home,
  '/rider/jobs': Truck,
  '/rider/earnings': Wallet,
  '/rider/plan': CreditCard,
  '/rider/shift': Power,
  '/rider/documents': FileText,
  '/rider/inbox': Bell,
  '/rider/support': LifeBuoy,
};

/**
 * Rider PWA shell (Chunk 5.10): rider manifest swap, auth gate, offline
 * banner, install prompt and scrollable tab navigation for Dashboard, Jobs,
 * Earnings, Plan, Shift, Documents, Inbox and Support.
 */
export function RiderAppShell() {
  const navigate = useNavigate();
  const [token, setToken] = useState(() => readRiderToken());
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onInstall = (event: any) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const onSession = () => setToken(readRiderToken());
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onInstall);
    window.addEventListener(RIDER_SESSION_EVENT, onSession);
    window.addEventListener('storage', onSession);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onInstall);
      window.removeEventListener(RIDER_SESSION_EVENT, onSession);
      window.removeEventListener('storage', onSession);
    };
  }, []);

  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return;
    const previous = link.getAttribute('href');
    link.setAttribute('href', '/manifest-rider.webmanifest');
    return () => {
      if (previous) link.setAttribute('href', previous);
    };
  }, []);

  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  };

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      if (token) {
        await riderAppApi.logout(token, {
          ...(readRiderRefreshToken() ? { refreshToken: readRiderRefreshToken() } : {}),
        });
      }
    } catch {
      /* local sign-out still clears tokens */
    } finally {
      const scope = resolveRiderOfflineScopeFromToken(token);
      if (scope) clearRidesOfflineQueue(scope);
      clearRiderSession();
      setToken('');
      setSigningOut(false);
      navigate('/rider', { replace: true });
    }
  };

  if (!token) {
    return (
      <RiderAuthScreen
        onSession={(session) => {
          setToken(session.accessToken);
        }}
      />
    );
  }

  const navItems = riderAppNavItems();

  return (
    <div
      data-testid="rider-app-shell"
      className="min-h-screen bg-[#f7f5f0] text-[#1f1f1f]"
    >
      <a
        href="#rider-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-xl focus:bg-[#1f6b3a] focus:px-3 focus:py-2 focus:text-xs focus:font-bold focus:text-white"
      >
        Skip to rider content
      </a>
      <header className="sticky top-0 z-30 border-b border-[#e5e2dc] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
          <Link to="/rider" className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#837b6f]">
              WheelHouse Rider
            </p>
            <p className="truncate text-sm font-extrabold">Delivery Partner</p>
          </Link>
          <div className="flex items-center gap-1.5">
            <span
              data-testid="rider-online-chip"
              data-online={online ? 'true' : 'false'}
              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                online
                  ? 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]'
                  : 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]'
              }`}
            >
              {online ? 'Online' : 'Offline'}
            </span>
            {installPrompt ? (
              <button
                type="button"
                data-testid="rider-install-app"
                onClick={() => void installApp()}
                className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-2 py-1.5 text-[11px] font-semibold text-[#555]"
              >
                <Download size={13} aria-hidden />
                Install
              </button>
            ) : null}
            <button
              type="button"
              data-testid="rider-logout"
              disabled={signingOut}
              onClick={() => void signOut()}
              className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-2 py-1.5 text-[11px] font-semibold text-[#555] disabled:opacity-45"
            >
              <LogOut size={13} aria-hidden />
              Sign out
            </button>
          </div>
        </div>
        <nav
          aria-label="Rider app sections"
          className="mx-auto max-w-3xl overflow-x-auto px-2 pb-2 sm:px-3"
        >
          <div className="flex min-w-max gap-1.5">
            {navItems.map((item) => {
              const Icon = NAV_ICONS[item.to] ?? Home;
              const testId = `rider-nav-${item.to === '/rider' ? 'home' : item.to.replace('/rider/', '')}`;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  data-testid={testId}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-colors ${
                      isActive
                        ? 'bg-[#1f6b3a] text-white'
                        : 'bg-[#f3f0e9] text-[#4a453d] hover:bg-[#e9e4da]'
                    }`
                  }
                >
                  <Icon size={14} aria-hidden />
                  {item.label}
                </NavLink>
              );
            })}
          </div>
        </nav>
      </header>

      {!online ? (
        <p
          role="status"
          data-testid="rider-offline-banner"
          className="mx-auto flex max-w-3xl items-center gap-1.5 px-3 pt-3 text-xs font-semibold text-[#8a2f25] sm:px-4"
        >
          <WifiOff size={14} aria-hidden />
          You are offline. Cached rider details stay available; actions retry when you reconnect.
        </p>
      ) : null}

      <main id="rider-main" className="mx-auto max-w-3xl px-3 pb-24 pt-3 sm:px-4">
        <Outlet />
      </main>
    </div>
  );
}
