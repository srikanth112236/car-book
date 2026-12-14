import { NavLink, useLocation } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { Icon } from '@/shared/components/ui/Icon';
import type { NavItem } from '@/app/nav';
import { useCanAny } from '@/app/permissions';
import { ApprovalNavBadge } from './ApprovalNavBadge';

/** A group is visible when the user holds at least one of its permissions. */
function isVisible(item: NavItem, canAny: (p: string | readonly string[] | string[]) => boolean): boolean {
  if (!item.permission) return true;
  return canAny(item.permission);
}

interface SidebarNavItemProps {
  item: NavItem;
  collapsed: boolean;
  isOpen?: boolean;
  onToggle?: () => void;
}

export function SidebarNavItem({ item, collapsed, isOpen, onToggle }: SidebarNavItemProps) {
  const canAny = useCanAny();
  const location = useLocation();
  if (!isVisible(item, canAny)) return null;

  const hasActiveChild = Boolean(item.children?.some((c) => c.to && location.pathname.startsWith(c.to)));

  // Single standalone link (no children)
  if (!item.children) {
    return (
      <NavLink
        to={item.to ?? '#'}
        aria-label={item.label}
        className={({ isActive }) =>
          cn(
            'group relative flex h-9 items-center rounded-lg text-[13px] font-medium transition-all duration-150',
            collapsed ? 'w-9 justify-center mx-auto' : 'w-full gap-2.5 px-2.5',
            isActive
              ? 'bg-brand-600 text-white font-semibold shadow-xs'
              : 'text-ink-soft hover:bg-brand-50/80 hover:text-brand-700',
          )
        }
      >
        {({ isActive }) => (
          <>
            <Icon name={item.icon} className={cn('h-4 w-4 shrink-0', isActive ? 'text-white' : '')} />
            {!collapsed && <span className="truncate flex-1">{item.label}</span>}
            {item.to === '/admin/approvals' && <ApprovalNavBadge collapsed={collapsed} />}

            {/* Collapsed Tooltip */}
            {collapsed && (
              <div className="pointer-events-none opacity-0 scale-95 transition-all duration-150 group-hover:opacity-100 group-hover:scale-100 absolute left-full ml-2.5 px-2.5 py-1 bg-ink text-white text-xs font-semibold rounded-md shadow-pop z-50 whitespace-nowrap">
                {item.label}
              </div>
            )}
          </>
        )}
      </NavLink>
    );
  }

  const visibleChildren = item.children.filter((c) => isVisible(c, canAny));
  if (visibleChildren.length === 0) return null;

  // Render for COLLAPSED mode (Hover Flyout Popover containing all available sub-options)
  if (collapsed) {
    return (
      <div className="relative group">
        <button
          type="button"
          aria-label={item.label}
          className={cn(
            'flex h-9 w-9 items-center justify-center rounded-lg text-[13px] font-medium transition-all duration-150 mx-auto relative',
            hasActiveChild
              ? 'bg-brand-50 text-brand-700 font-bold border border-brand-200'
              : 'text-ink-soft hover:bg-brand-50/80 hover:text-brand-700',
          )}
        >
          <Icon name={item.icon} className={cn('h-4 w-4 shrink-0', hasActiveChild ? 'text-brand-600' : '')} />
          {hasActiveChild && (
            <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-brand-500 ring-2 ring-surface" />
          )}
        </button>

        {/* Hover Flyout Dropdown Popover with all sub-options */}
        <div className="pointer-events-none opacity-0 scale-95 transition-all duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-hover:scale-100 absolute left-full top-0 ml-2 z-50 min-w-[13rem] rounded-xl border border-line bg-surface p-1.5 shadow-pop before:absolute before:-left-4 before:top-0 before:bottom-0 before:w-4">
          <div className="flex items-center gap-2 px-2.5 py-1.5 border-b border-line/60 mb-1">
            <Icon name={item.icon} className="h-4 w-4 text-brand-600 shrink-0" />
            <span className="text-xs font-bold text-ink uppercase tracking-wider">{item.label}</span>
          </div>
          <div className="space-y-0.5">
            {visibleChildren.map((child) => (
              <NavLink
                key={child.label}
                to={child.to ?? '#'}
                className={({ isActive }) =>
                  cn(
                    'flex h-8 items-center gap-2 rounded-lg px-2.5 text-xs font-medium transition-colors',
                    isActive
                      ? 'bg-brand-600 text-white font-bold shadow-xs'
                      : 'text-ink-soft hover:bg-brand-50 hover:text-brand-700',
                  )
                }
              >
                <Icon name={child.icon} className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{child.label}</span>
              </NavLink>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Render for EXPANDED mode (Accordion behavior: only one open at a time)
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className={cn(
          'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-all duration-150',
          hasActiveChild
            ? 'bg-brand-50 text-brand-700 font-semibold'
            : 'text-ink-soft hover:bg-brand-50/70 hover:text-brand-700',
        )}
      >
        <Icon name={item.icon} className={cn('h-4 w-4 shrink-0', hasActiveChild ? 'text-brand-600' : '')} />
        <span className="flex-1 truncate text-left">{item.label}</span>
        <Icon
          name="chevron"
          className={cn('h-3.5 w-3.5 transition-transform duration-200 text-ink-mute', isOpen && 'rotate-90')}
        />
      </button>

      {/* Accordion open panel */}
      {isOpen && (
        <div className="ml-3.5 mt-0.5 space-y-0.5 border-l border-line/80 pl-2">
          {visibleChildren.map((child) => (
            <SidebarNavItem key={child.label} item={child} collapsed={false} />
          ))}
        </div>
      )}
    </div>
  );
}
