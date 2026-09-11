import { useLocation } from 'react-router-dom';
import { useAuthStore } from '@/app/store';
import { cn } from '@/lib/cn';
import { Icon } from '@/shared/components/ui/Icon';
import { SidebarNav } from './SidebarNav';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function SidebarBody({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const appName = import.meta.env.VITE_APP_NAME ?? 'WheelHouse';
  const location = useLocation();
  const user = useAuthStore((s) => s.user);

  const roleUpper = (user?.role || '').toUpperCase();
  const isSales = location.pathname.startsWith('/sales') || roleUpper === 'SALES_EXECUTIVE' || roleUpper === 'SALES_REP';
  const isDriver = location.pathname.startsWith('/driver') || roleUpper === 'DRIVER' || user?.isDriver;
  const isPartner = location.pathname.startsWith('/partner') || roleUpper === 'SALES_PARTNER';
  const isSupport = location.pathname.startsWith('/support') || roleUpper === 'SUPPORT_ENGINEER';

  const portalSubtitle = isSales
    ? 'Sales Portal'
    : isDriver
    ? 'Driver Duty'
    : isPartner
    ? 'Partner Portal'
    : isSupport
    ? 'Support Desk'
    : 'Operations';

  return (
    <div className="flex h-full flex-col bg-surface">
      {/* Header */}
      <div
        className={cn(
          'flex h-14 items-center border-b border-line/80 transition-all duration-150',
          collapsed ? 'justify-center px-2' : 'justify-between px-3.5',
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-tr from-brand-700 via-brand-600 to-teal-500 font-extrabold text-white text-xs tracking-wider shadow-sm shrink-0">
            W
          </span>
          {!collapsed && (
            <div className="flex flex-col min-w-0">
              <span className="truncate text-[13px] font-bold tracking-tight text-ink leading-tight">
                {appName}
              </span>
              <span className="text-[10px] font-bold tracking-wider text-brand-600 uppercase leading-none">
                {portalSubtitle}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Navigation list */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar">
        <SidebarNav collapsed={collapsed} />
      </div>

      {/* Footer Toggle */}
      <div className="border-t border-line/80 p-2">
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={cn(
            'flex h-8 items-center justify-center rounded-lg text-xs font-semibold text-ink-mute transition-all duration-150',
            'hover:bg-brand-50 hover:text-brand-700 hover:border-brand-100 border border-transparent',
            collapsed ? 'w-8 mx-auto' : 'w-full gap-2 px-2.5',
          )}
        >
          <Icon
            name="chevron"
            className={cn('h-4 w-4 transition-transform duration-200', collapsed ? '' : 'rotate-180')}
          />
          {!collapsed && <span className="truncate">Collapse sidebar</span>}
        </button>
      </div>
    </div>
  );
}

export function Sidebar({ collapsed, onToggle, mobileOpen, onCloseMobile }: SidebarProps) {
  return (
    <>
      {/* Desktop */}
      <aside
        aria-label="Sidebar navigation"
        className={cn(
          'fixed inset-y-0 left-0 z-30 hidden border-r border-line/80 bg-surface transition-[width] duration-200 ease-in-out md:block',
          collapsed ? 'w-[var(--sidebar-w-collapsed)]' : 'w-[var(--sidebar-w)]',
        )}
      >
        <SidebarBody collapsed={collapsed} onToggle={onToggle} />
      </aside>

      {/* Mobile drawer with smooth CSS slide transition */}
      <div
        className={cn(
          'fixed inset-0 z-40 md:hidden transition-opacity duration-300',
          mobileOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none',
        )}
        role="dialog"
        aria-modal="true"
        aria-label="Mobile Navigation"
      >
        <div
          className="absolute inset-0 bg-ink/50 backdrop-blur-xs transition-opacity"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
        <aside
          className={cn(
            'absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-surface shadow-2xl transition-transform duration-300 ease-out flex flex-col',
            mobileOpen ? 'translate-x-0' : '-translate-x-full',
          )}
        >
          <div className="flex h-14 items-center justify-between border-b border-line px-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-tr from-brand-700 via-brand-600 to-teal-500 font-extrabold text-white text-xs tracking-wider shadow-sm">
                W
              </span>
              <span className="text-xs font-bold text-ink uppercase tracking-wider">Navigation Menu</span>
            </div>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-soft hover:bg-brand-50 hover:text-ink active:scale-95 transition-all"
            >
              <Icon name="close" className="h-5 w-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto custom-scrollbar" onClick={onCloseMobile}>
            <SidebarBody collapsed={false} onToggle={onToggle} />
          </div>
        </aside>
      </div>
    </>
  );
}
