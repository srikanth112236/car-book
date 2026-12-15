import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/app/store';
import { cn } from '@/lib/cn';
import { Icon } from '@/shared/components/ui/Icon';
import { LocaleCurrencyControls } from '@/shared/components/i18n/LocaleCurrencyControls';

const appName = import.meta.env.VITE_APP_NAME ?? 'WheelHouse';

interface DriverNavItem {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
  badge?: string | number;
}

interface DriverNavGroup {
  group: string;
  items: DriverNavItem[];
}

const NAV_GROUPS: DriverNavGroup[] = [
  {
    group: 'Duty',
    items: [
      { to: '/driver/duty', label: 'Duty Console', icon: 'dashboard', end: true },
      { to: '/driver/dispatch', label: 'Live Offers', icon: 'marketing' },
      { to: '/driver/bookings', label: 'My Bookings', icon: 'booking' },
      { to: '/driver/trips', label: 'Trip History', icon: 'reports' },
    ],
  },
  {
    group: 'Schedule & Earnings',
    items: [
      { to: '/driver/availability', label: 'Duty Roster', icon: 'fleet' },
      { to: '/driver/payroll', label: 'Earnings & Batta', icon: 'finance' },
    ],
  },
  {
    group: 'Account',
    items: [
      { to: '/driver/notifications', label: 'Duty Alerts', icon: 'reports' },
      { to: '/driver/profile', label: 'Driver Profile', icon: 'settings' },
    ],
  },
];

export function DriverShell() {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [installPrompt, setInstallPrompt] = useState<any>(null);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onInstall = (event: any) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onInstall);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onInstall);
    };
  }, []);

  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return;
    const previous = link.getAttribute('href');
    link.setAttribute('href', '/manifest-driver.webmanifest');
    return () => {
      if (previous) link.setAttribute('href', previous);
    };
  }, []);

  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  };

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const isCompact = collapsed && !isHovered;
  const displayName = user?.name || 'Driver';

  return (
    <div className="flex min-h-screen bg-[#f8fafc] text-slate-900">
      <a
        href="#driver-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[70] focus:rounded-md focus:bg-teal-700 focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to driver content
      </a>

      {/* Desktop sidebar — same visual language as customer/admin portals. */}
      <aside
        onMouseEnter={() => collapsed && setIsHovered(true)}
        onMouseLeave={() => collapsed && setIsHovered(false)}
        className={cn(
          'sticky top-0 z-30 hidden h-screen flex-col border-r border-slate-200 bg-white text-slate-800 shadow-xs transition-all duration-300 md:flex',
          isCompact ? 'w-16' : 'w-64',
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-100 px-4">
          <Link to="/driver/duty" className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-teal-600 via-teal-700 to-emerald-500 text-sm font-extrabold tracking-wider text-white shadow-sm">
              W
            </span>
            {!isCompact && (
              <div className="flex min-w-0 flex-col truncate">
                <span className="truncate text-sm font-extrabold leading-tight tracking-tight text-slate-900">
                  {appName}
                </span>
                <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-teal-700">
                  <span aria-hidden="true">🚘</span> Driver Portal
                </span>
              </div>
            )}
          </Link>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-2 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.group} className="space-y-1">
              {!isCompact && (
                <div className="px-3 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  {group.group}
                </div>
              )}
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  title={isCompact ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      'group relative flex items-center gap-3 rounded-xl px-3 py-2 text-xs font-semibold transition-all',
                      isActive
                        ? 'bg-teal-800 font-bold text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                    )
                  }
                >
                  <Icon name={item.icon} className="h-4 w-4 shrink-0 text-slate-500 group-hover:text-slate-900" />
                  {!isCompact && <span className="flex-1 truncate">{item.label}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </div>

        <div className="space-y-2 border-t border-slate-100 p-3">
          {!isCompact && (
            <div className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50 p-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">
                  {displayName.charAt(0) || 'D'}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-slate-900">{displayName}</div>
                  <div className="truncate text-[10px] font-mono text-slate-500">{user?.phone || 'Driver account'}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="p-1 text-slate-500 transition hover:text-red-600"
                title="Sign out"
              >
                <Icon name="logout" className="h-4 w-4" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            className="flex w-full items-center justify-center gap-2 rounded-xl py-2 text-xs font-bold text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <span>{collapsed ? '→' : '←'}</span>
            {!isCompact && <span>Collapse Sidebar</span>}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white/90 px-4 shadow-xs backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <Link to="/driver/duty" className="flex items-center gap-2 md:hidden">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-xs font-extrabold text-white">
                W
              </span>
              <span className="text-sm font-bold text-slate-900">{appName}</span>
            </Link>
            <div className="hidden items-center gap-2 text-xs font-semibold text-slate-500 sm:flex">
              <span>
                Welcome to <span className="font-bold text-slate-800">{appName} Driver Portal</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {!online && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-800">
                Offline · queued actions
              </span>
            )}
            {installPrompt && (
              <button
                onClick={() => void installApp()}
                className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700"
              >
                Install app
              </button>
            )}
            <LocaleCurrencyControls compact className="hidden sm:flex" />
            <Link
              to="/driver/notifications"
              aria-label="Duty notifications"
              className="relative rounded-xl border border-slate-200 bg-white p-2 text-slate-600 shadow-xs transition hover:bg-slate-50 hover:text-slate-900"
            >
              <Icon name="reports" className="h-4 w-4" />
              <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" />
            </Link>
            <Link to="/driver/profile" className="flex items-center gap-2 border-l border-slate-200 pl-3 transition hover:opacity-80">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white shadow-xs">
                {displayName.charAt(0) || 'D'}
              </div>
              <div className="hidden flex-col text-left sm:flex">
                <span className="max-w-28 truncate text-xs font-bold text-slate-800">{displayName}</span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-700">Driver</span>
              </div>
            </Link>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="hidden rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 sm:block"
            >
              Sign out
            </button>
          </div>
        </header>

        <main id="driver-main" className="mx-auto w-full max-w-6xl flex-1 p-4 pb-24 sm:p-6 md:pb-8 lg:p-8">
          <Outlet />
        </main>

        <footer className="hidden border-t border-slate-200 bg-white px-6 py-4 text-xs text-slate-500 md:block">
          <div className="mx-auto flex max-w-6xl items-center justify-between">
            <p>© {new Date().getFullYear()} {appName} Driver Portal. Duty, trips and earnings.</p>
            <div className="flex gap-4 font-medium">
              <Link to="/driver/duty" className="hover:text-teal-700">Duty</Link>
              <Link to="/driver/trips" className="hover:text-teal-700">Trips</Link>
              <Link to="/driver/availability" className="hover:text-teal-700">Roster</Link>
              <Link to="/driver/payroll" className="hover:text-teal-700">Earnings</Link>
            </div>
          </div>
        </footer>

        <nav
          aria-label="Driver mobile navigation"
          className="sticky bottom-0 z-40 grid grid-cols-5 border-t border-slate-200 bg-white px-1 py-1.5 shadow-lg md:hidden"
        >
          {[
            { to: '/driver/duty', label: 'Duty', icon: 'dashboard', end: true },
            { to: '/driver/dispatch', label: 'Offers', icon: 'marketing' },
            { to: '/driver/trips', label: 'Trips', icon: 'reports' },
            { to: '/driver/availability', label: 'Roster', icon: 'fleet' },
            { to: '/driver/payroll', label: 'Earnings', icon: 'finance' },
          ].map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[11px] font-semibold transition-colors',
                  isActive ? 'font-bold text-teal-700' : 'text-slate-500 hover:text-slate-900',
                )
              }
            >
              <Icon name={item.icon} className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
