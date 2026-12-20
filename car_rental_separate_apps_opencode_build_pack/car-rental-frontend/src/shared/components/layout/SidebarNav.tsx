import { useState, useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { ADMIN_NAV, SUPERADMIN_NAV, PARTNER_NAV, SUPPORT_NAV, DRIVER_NAV, SALES_NAV, BILLING_NAV, VENDOR_NAV } from '@/app/nav';
import { useAuthStore } from '@/app/store';
import { SidebarNavItem } from './SidebarNavItem';
import { isPlatformRole, isSalesRole, normalizeRole } from '@/app/roles';
import type { NavItem } from '@/app/nav';

export function SidebarNav({ collapsed }: { collapsed: boolean }) {
  const location = useLocation();
  const user = useAuthStore((s) => s.user);

  const role = normalizeRole(user?.role, user?.isPlatformSuperAdmin === true);
  const isDriver = location.pathname.startsWith('/driver') || role === 'DRIVER' || user?.isDriver;
  const isPartner = location.pathname.startsWith('/partner') || role === 'SALES_PARTNER';
  const isSales = location.pathname.startsWith('/sales') || isSalesRole(role);
  const isSupport = location.pathname.startsWith('/support') || role === 'SUPPORT_ENGINEER';
  const isSuperAdmin = user?.isPlatformSuperAdmin || isPlatformRole(role, user?.isPlatformSuperAdmin === true);
  const isBillingManager = role === 'BILLING_MANAGER';
  const isVendor = location.pathname.startsWith('/vendor') || role === 'VENDOR_ADMIN' || role === 'VENDOR_STAFF';

  const rawNavItems = isVendor
    ? VENDOR_NAV
    : isDriver
    ? DRIVER_NAV
    : isPartner
      ? PARTNER_NAV
      : isSales
        ? SALES_NAV
        : isSupport
          ? SUPPORT_NAV
          : isBillingManager
            ? BILLING_NAV
            : isSuperAdmin
              ? SUPERADMIN_NAV
              : ADMIN_NAV;

  // Keep every permitted option visible. Plan-gated screens open to a clear
  // upgrade message instead of disappearing from the menu without explanation.
  const navItems = useMemo<NavItem[]>(() => {
    const filterItems = (items: NavItem[]): NavItem[] =>
      items
        .map((item) => (item.children ? { ...item, children: filterItems(item.children) } : item))
        .filter((item) => !item.children || item.children.length > 0);
    return filterItems(rawNavItems);
  }, [rawNavItems]);

  // Single active accordion section open at a time
  const [openLabel, setOpenLabel] = useState<string | null>(() => {
    const matched = navItems.find((item) =>
      item.children?.some((c) => c.to && location.pathname.startsWith(c.to)),
    );
    return matched ? matched.label : null;
  });

  // Automatically switch open section when route changes
  useEffect(() => {
    const matched = navItems.find((item) =>
      item.children?.some((c) => c.to && location.pathname.startsWith(c.to)),
    );
    if (matched) {
      setOpenLabel(matched.label);
    }
  }, [location.pathname, navItems]);

  const handleToggle = (label: string) => {
    setOpenLabel((prev) => (prev === label ? null : label));
  };

  return (
    <nav aria-label="Primary navigation" className="space-y-0.5 px-2 py-2.5">
      {navItems.map((item) => (
        <SidebarNavItem
          key={item.label}
          item={item}
          collapsed={collapsed}
          isOpen={openLabel === item.label}
          onToggle={() => handleToggle(item.label)}
        />
      ))}
    </nav>
  );
}
