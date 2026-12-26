import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Award,
  Bell,
  CreditCard,
  Download,
  FileText,
  Home,
  LifeBuoy,
  LogOut,
  Navigation,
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
  '/rider/ride': Navigation,
  '/rider/jobs': Truck,
  '/rider/earnings': Wallet,
  '/rider/milestones': Award,
  '/rider/plan': CreditCard,
  '/rider/shift': Power,
  '/rider/documents': FileText,
  '/rider/inbox': Bell,
  '/rider/support': LifeBuoy,
};

const FLOATING_DOCK_ITEMS = [
  { to: '/rider', label: 'Home', end: true, Icon: Home },
  { to: '/rider/ride', label: 'Rides', end: false, Icon: Navigation },
  { to: '/rider/jobs', label: 'Jobs', end: false, Icon: Truck },
  { to: '/rider/earnings', label: 'Earnings', end: false, Icon: Wallet },
  { to: '/rider/shift', label: 'Shift', end: false, Icon: Power },
];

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

  const rawNavItems = riderAppNavItems();
  const navItems = rawNavItems.some((i) => i.to === '/rider/ride')
    ? rawNavItems
    : [
        rawNavItems[0],
        { to: '/rider/ride', label: 'Rides', end: false },
        ...rawNavItems.slice(1),
      ].filter(Boolean);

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
              Kwiqdo Rider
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
          className="mx-auto max-w-3xl overflow-x-auto px-2 pb-2.5 [scrollbar-width:none] sm:px-3 [&::-webkit-scrollbar]:hidden"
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
                    `inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold transition-all ${
                      isActive
                        ? 'bg-[#005d42] text-white shadow-sm'
                        : 'bg-[#f2f4f2] text-[#3f4642] hover:bg-[#e6ece8]'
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

      <main id="rider-main" className="mx-auto max-w-3xl px-3 pb-28 pt-3 sm:px-4">
        <Outlet />
      </main>

      {/* Modern floating pill navigation dock */}
      <nav
        aria-label="Rider quick navigation"
        className="fixed bottom-3 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/15 bg-[#0f241c]/95 px-2 py-1.5 shadow-2xl backdrop-blur-md"
      >
        {FLOATING_DOCK_ITEMS.map(({ to, label, end, Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 rounded-full px-3.5 py-1.5 text-[10px] font-bold transition-all ${
                isActive
                  ? 'bg-[#005d42] text-white shadow-sm'
                  : 'text-white/75 hover:bg-white/10 hover:text-white'
              }`
            }
          >
            <Icon size={16} strokeWidth={2.2} aria-hidden />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
