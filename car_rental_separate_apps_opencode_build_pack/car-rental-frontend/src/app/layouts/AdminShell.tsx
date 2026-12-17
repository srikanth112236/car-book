import { useEffect, useState } from 'react';
import { Navigate, Outlet, useNavigate } from 'react-router-dom';
import { ArrowRight, Sparkles } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Sidebar } from '@/shared/components/layout/Sidebar';
import { Header } from '@/shared/components/layout/Header';
import { Breadcrumbs } from '@/shared/components/layout/Breadcrumbs';
import { MainContent } from '@/shared/components/layout/MainContent';
import { Button } from '@/shared/components/ui/Button';
import { useAuthStore } from '@/app/store';
import { normalizeRole } from '@/app/roles';
import { useOnboardingState } from '@/features/onboarding/api';
import { TourProvider } from '@/features/tours/TourProvider';

const SIDEBAR_KEY = 'wh-sidebar-collapsed';

import { TrialActivationBanner } from '@/features/admin/TrialActivationBanner';
import { SubscriptionExpiringBanner } from '@/features/admin/SubscriptionExpiringBanner';

function WorkspaceGateLoader() {
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#f6f7fb] px-6 text-center"
      role="status"
      aria-label="Opening your workspace"
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 via-blue-600 to-teal-500 text-sm font-black text-white shadow-sm">
        <Sparkles className="h-5 w-5" />
      </div>
      <p className="text-sm font-semibold text-ink">Opening your workspace…</p>
    </div>
  );
}

export function AdminShell() {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_KEY) === '1');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const role = normalizeRole(user?.role, user?.isPlatformSuperAdmin === true);
  const isTenantOwner = Boolean(
    user && !user.isPlatformSuperAdmin && user.role !== 'CUSTOMER' && role === 'TENANT_ADMIN',
  );
  const onboarding = useOnboardingState(isTenantOwner);
  const onboardingState = onboarding.data;

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0');
  }, [collapsed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
    link.setAttribute('href', '/manifest.webmanifest');
    return () => {
      if (previous) link.setAttribute('href', previous);
    };
  }, []);

  const installAdminApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  };

  const waitingForOnboarding =
    isTenantOwner && !onboarding.isError && (onboarding.isLoading || (!onboardingState && onboarding.isFetching));

  if (isTenantOwner && onboardingState && !onboardingState.completed && !onboardingState.skipped) {
    return <Navigate to="/admin/get-started" replace />;
  }

  const showFinishSetupBanner = Boolean(
    isTenantOwner && onboardingState && !onboardingState.completed && onboardingState.skipped,
  );
  const tourAutoStartEnabled = !isTenantOwner || Boolean(onboardingState?.completed);
  const companyInitial = String(user?.companyName || user?.name || 'W').trim().charAt(0).toUpperCase() || 'W';

  return (
    <TourProvider autoStartEnabled={tourAutoStartEnabled}>
      <div className="min-h-screen">
        {!online && (
          <div
            role="status"
            data-testid="admin-offline-badge"
            className="sticky top-0 z-[80] border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-center text-xs font-bold text-amber-900"
          >
            Offline · showing the cached workspace shell. Live data resumes when the connection returns.
          </div>
        )}
        {installPrompt && (
          <div className="fixed bottom-4 right-4 z-[75] flex items-center gap-2 rounded-xl border border-emerald-200 bg-surface p-2 text-xs shadow-xl">
            <span className="font-semibold text-ink">Install WheelHouse Ops for quick access</span>
            <Button size="sm" data-testid="admin-install-app" onClick={() => void installAdminApp()}>
              Install app
            </Button>
            <button
              type="button"
              aria-label="Dismiss install prompt"
              onClick={() => setInstallPrompt(null)}
              className="rounded-md px-2 py-1 text-xs font-semibold text-ink-mute hover:bg-slate-100"
            >
              Later
            </button>
          </div>
        )}
        <TrialActivationBanner />
        <SubscriptionExpiringBanner />
        {showFinishSetupBanner && (
          <div
            role="region"
            aria-label="Finish workspace setup"
            className="border-b border-indigo-200 bg-indigo-50/95 px-4 py-2.5 text-ink"
          >
            <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5 text-xs">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-xs font-black text-white">
                  {companyInitial}
                </span>
                <span className="min-w-0">
                  <strong className="font-bold text-indigo-950">Finish your workspace setup.</strong>{' '}
                  <span className="text-indigo-900/70">
                    Add your fleet, rental models, packages and timings whenever you are ready.
                  </span>
                </span>
              </div>
              <Button size="sm" onClick={() => navigate('/admin/get-started')}>
                Finish setup <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[70] focus:rounded-md focus:bg-brand-600 focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white"
        >
          Skip to content
        </a>
        <Sidebar
          collapsed={collapsed}
          onToggle={() => setCollapsed((v) => !v)}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />
        <div
          className={cn(
            'flex min-h-screen flex-col transition-[margin] duration-200',
            collapsed ? 'md:ml-[var(--sidebar-w-collapsed)]' : 'md:ml-[var(--sidebar-w)]',
          )}
        >
          <Header onOpenMobile={() => setMobileOpen(true)} />
          <Breadcrumbs />
          {waitingForOnboarding ? (
            <div className="flex-1 px-4 pb-10 pt-4 md:px-6" aria-hidden="true" />
          ) : (
            <MainContent>
              <Outlet />
            </MainContent>
          )}
        </div>
        {waitingForOnboarding && (
          <div className="fixed inset-0 z-[300] bg-[#f6f7fb]">
            <WorkspaceGateLoader />
          </div>
        )}
      </div>
    </TourProvider>
  );
}
