import { useState, useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { usePortalStore } from '@/features/customer-portal/store';
import { CustomerNotificationsPopover } from '@/features/customer-portal/components/CustomerNotificationsPopover';
import { cn } from '@/lib/cn';
import { Icon } from '@/shared/components/ui/Icon';
import { LocaleCurrencyControls } from '@/shared/components/i18n/LocaleCurrencyControls';

const appName = import.meta.env.VITE_APP_NAME ?? 'Kwiqdo';

interface NavGroup {
  group: string;
  items: Array<{
    to: string;
    label: string;
    icon: string;
    end?: boolean;
    badge?: string | number;
  }>;
}

export function CustomerLayout() {
  const location = useLocation();
  const phone = usePortalStore((s) => s.phone);
  const snapshot = usePortalStore((s) => s.snapshot);
  const logout = usePortalStore((s) => s.logout);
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

  const installCustomerApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  };

  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return;
    const previous = link.getAttribute('href');
    link.setAttribute('href', '/manifest-customer.webmanifest');
    return () => {
      if (previous) link.setAttribute('href', previous);
    };
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'wh-customer-session' && !e.newValue) {
        logout();
        navigate('/customer/login');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [logout, navigate]);

  // If on login page or unauthenticated, render clean page without sidebar & header
  if (location.pathname === '/customer/login' || !phone) {
    return (
      <div className="min-h-screen bg-[#f8fafc]">
        <Outlet />
      </div>
    );
  }

  const displayName = snapshot?.customer?.name ?? 'Customer';

  const isCompact = collapsed && !isHovered;

  const activeTripsCount = (snapshot?.bookings ?? []).filter(
    (b) => !['completed', 'cancelled', 'no show', 'refunded', 'lost'].some((s) => b.status.toLowerCase().includes(s))
  ).length;

  const rewardPoints = snapshot?.rewards?.balance ?? 0;

  const NAV_GROUPS: NavGroup[] = [
    {
      group: 'Overview',
      items: [
        { to: '/customer/dashboard', label: 'Dashboard', icon: 'dashboard', end: true },
        { to: '/customer/bookings', label: 'My Trips', icon: 'booking', badge: activeTripsCount > 0 ? activeTripsCount : undefined },
        { to: '/customer/rides', label: 'Local Rides', icon: 'fleet' },
        { to: '/customer/marketplace', label: 'Marketplace Trips', icon: 'booking' },
    { to: '/customer/marketplace/analytics', label: 'Marketplace Analytics', icon: 'reports' },
    { to: '/customer/marketplace/saved-searches', label: 'Saved Searches', icon: 'search' },
        { to: '/customer/book', label: 'Book a Trip', icon: 'booking' },
        { to: '/customer/contracts', label: 'Rental Contracts', icon: 'reports' },
        { to: '/customer/handover', label: 'Vehicle Handover', icon: 'fleet' },
        { to: '/customer/quote', label: 'Get Quote', icon: 'crm' },
      ],
    },
    {
      group: 'Finances',
      items: [
        { to: '/customer/subscriptions', label: 'Car Subscriptions (CaaS)', icon: 'finance' },
        { to: '/customer/payments', label: 'Payments', icon: 'finance' },
        { to: '/customer/payment-methods', label: 'Saved Methods', icon: 'finance' },
        { to: '/customer/invoices', label: 'Tax Invoices', icon: 'reports' },
      ],
    },
    {
      group: 'Loyalty & Deals',
      items: [
        { to: '/customer/savings', label: 'Savings & Discounts', icon: 'marketing' },
        { to: '/customer/rewards', label: 'Rewards', icon: 'marketing', badge: rewardPoints > 0 ? `${rewardPoints} pts` : undefined },
        { to: '/customer/referrals', label: 'Refer & Earn', icon: 'marketing' },
        { to: '/customer/offers', label: 'Offers', icon: 'finance' },
        { to: '/customer/reviews', label: 'Reviews', icon: 'crm' },
      ],
    },
    {
      group: 'Account',
      items: [
        { to: '/customer/support', label: 'Support & Help', icon: 'reports' },
        { to: '/customer/privacy', label: 'Privacy & My Data', icon: 'settings' },
        { to: '/customer/profile', label: 'Profile & Settings', icon: 'settings' },
      ],
    },
  ];

  return (
    <div className="flex min-h-screen bg-[#f8fafc] text-slate-900">
      <a
        href="#customer-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[70] focus:rounded-md focus:bg-teal-700 focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to content
      </a>
      {/* Desktop Sidebar Navigation */}
      <aside
        onMouseEnter={() => collapsed && setIsHovered(true)}
        onMouseLeave={() => collapsed && setIsHovered(false)}
        className={cn(
          'hidden md:flex flex-col border-r border-slate-200 bg-white text-slate-800 sticky top-0 h-screen transition-all duration-300 z-30 shadow-xs',
          isCompact ? 'w-16' : 'w-64'
        )}
      >
        {/* Sidebar Header / Logo */}
        <div className="flex h-16 items-center justify-between px-4 border-b border-slate-100">
          <Link to="/customer" className="flex items-center gap-3 min-w-0">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-teal-600 via-teal-700 to-emerald-500 font-extrabold text-white text-sm tracking-wider shadow-sm shrink-0">
              W
            </span>
            {!isCompact && (
              <div className="flex flex-col truncate">
                <span className="font-extrabold text-sm text-slate-900 tracking-tight leading-tight">{appName}</span>
                <span className="text-[10px] font-bold text-teal-700 uppercase tracking-wider flex items-center gap-1">
                  <span>🔒</span> Customer Portal
                </span>
              </div>
            )}
          </Link>
        </div>

        {/* Sidebar Navigation Items */}
        <div className="flex-1 overflow-y-auto py-4 px-2 space-y-6">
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
                      'flex items-center gap-3 rounded-xl px-3 py-2 text-xs font-semibold transition-all relative group',
                      isActive
                        ? 'bg-teal-800 text-white font-bold shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    )
                  }
                >
                  <Icon name={item.icon} className="h-4 w-4 shrink-0 text-slate-500 group-hover:text-slate-900" />
                  {!isCompact && <span className="truncate flex-1">{item.label}</span>}
                  {!isCompact && item.badge !== undefined && (
                    <span className="rounded-full bg-teal-50 border border-teal-200 px-2 py-0.5 text-[10px] font-bold text-teal-700">
                      {item.badge}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </div>

        {/* Sidebar User Card & Collapse Toggle */}
        <div className="p-3 border-t border-slate-100 space-y-2">
          {!isCompact && phone && (
            <div className="rounded-xl bg-slate-50 p-2.5 flex items-center justify-between border border-slate-200/80">
              <div className="flex items-center gap-2 min-w-0">
                <div className="h-7 w-7 rounded-full bg-teal-700 flex items-center justify-center font-bold text-xs text-white shrink-0">
                  {displayName.charAt(0) || 'C'}
                </div>
                <div className="truncate">
                  <div className="text-xs font-bold text-slate-900 truncate">{displayName}</div>
                  <div className="text-[10px] text-slate-500 font-mono">{phone}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  logout();
                  navigate('/customer/login');
                }}
                className="text-slate-500 hover:text-red-600 p-1 transition"
                title="Sign out"
              >
                <Icon name="logout" className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Collapse Toggle Button */}
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            className="w-full flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition"
          >
            <span>{collapsed ? '→' : '←'}</span>
            {!isCompact && <span>Collapse Sidebar</span>}
          </button>
        </div>
      </aside>

      {/* Main Right Content Layout */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header Bar */}
        <header className="sticky top-0 z-20 h-16 border-b border-slate-200 bg-white/90 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-3">
            {/* Mobile Brand Logo */}
            <Link to="/customer" className="flex items-center gap-2 md:hidden">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 font-extrabold text-white text-xs">
                W
              </span>
              <span className="font-bold text-sm text-slate-900">{appName}</span>
            </Link>
            <div className="hidden sm:flex items-center gap-2 text-xs font-semibold text-slate-500">
              <span>Welcome to <span className="font-bold text-slate-800">{appName} Customer Portal</span></span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {!online && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-800">
                Offline · showing cached shell
              </span>
            )}
            {installPrompt && (
              <button
                onClick={() => void installCustomerApp()}
                className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700"
              >
                Install app
              </button>
            )}
            <Link to="/customer/book">
              <button className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition">
                <span>+ Book a Trip</span>
              </button>
            </Link>

            <LocaleCurrencyControls compact className="hidden sm:flex" />

            {/* Real-time Customer Notifications Popover */}
            <CustomerNotificationsPopover />

            {phone ? (
              <div className="flex items-center gap-2 border-l pl-3 border-slate-200">
                <Link to="/customer/profile" className="flex items-center gap-2 hover:opacity-80 transition">
                  <div className="h-8 w-8 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-bold shadow-xs">
                    {displayName.charAt(0) || 'C'}
                  </div>
                  <div className="hidden sm:flex flex-col text-left">
                    <span className="text-xs font-bold text-slate-800 truncate max-w-28">
                      {displayName}
                    </span>
                    <span className="text-[10px] text-teal-700 font-bold uppercase tracking-wider">Customer</span>
                  </div>
                </Link>
              </div>
            ) : (
              <Link
                to="/customer/login"
                className="rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-slate-800 transition"
              >
                Sign in
              </Link>
            )}
          </div>
        </header>

        {/* Dynamic Page Content */}
        <main id="customer-main" className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto w-full">
          <Outlet />
        </main>

        {/* Footer */}
        <footer className="border-t border-slate-200 bg-white py-4 px-6 text-xs text-slate-500 hidden md:block">
          <div className="max-w-6xl mx-auto flex items-center justify-between">
            <p>© {new Date().getFullYear()} {appName} Customer Portal. Professional Chauffeured Car Rentals.</p>
            <div className="flex gap-4 font-medium">
              <Link to="/customer/bookings" className="hover:text-teal-700">My Trips</Link>
              <Link to="/customer/rides" className="hover:text-teal-700">Local Rides</Link>
              <Link to="/customer/quote" className="hover:text-teal-700">Get Quote</Link>
              <Link to="/customer/rewards" className="hover:text-teal-700">Rewards</Link>
              <Link to="/customer/savings" className="hover:text-teal-700">Savings</Link>
              <Link to="/customer/profile" className="hover:text-teal-700">Profile</Link>
            </div>
          </div>
        </footer>

        {/* Mobile Bottom Navigation Bar */}
        <nav
          aria-label="Customer mobile navigation"
          className="sticky bottom-0 z-40 grid grid-cols-5 border-t border-slate-200 bg-white py-1.5 px-1 md:hidden shadow-lg"
        >
          {[
            { to: '/customer', label: 'Home', icon: 'dashboard', end: true },
            { to: '/customer/bookings', label: 'Trips', icon: 'booking' },
            { to: '/customer/book', label: 'Book', icon: 'booking' },
            { to: '/customer/quote', label: 'Quote', icon: 'crm' },
            { to: '/customer/rewards', label: 'Rewards', icon: 'marketing' },
            { to: '/customer/profile', label: 'Profile', icon: 'settings' },
          ].map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.end}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[11px] font-semibold transition-colors',
                  isActive ? 'text-teal-700 font-bold' : 'text-slate-500 hover:text-slate-900'
                )
              }
            >
              <Icon name={l.icon} className="h-4 w-4 shrink-0" />
              <span>{l.label}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
