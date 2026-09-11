import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { ADMIN_NAV, SUPERADMIN_NAV, PARTNER_NAV, SUPPORT_NAV, DRIVER_NAV, SALES_NAV } from '@/app/nav';
import { useAuthStore } from '@/app/store';
import { SidebarNavItem } from './SidebarNavItem';

export function SidebarNav({ collapsed }: { collapsed: boolean }) {
  const location = useLocation();
  const user = useAuthStore((s) => s.user);

  const roleUpper = (user?.role || '').toUpperCase();
  const isDriver = location.pathname.startsWith('/driver') || roleUpper === 'DRIVER' || user?.isDriver;
  const isPartner = location.pathname.startsWith('/partner') || roleUpper === 'SALES_PARTNER';
  const isSales = location.pathname.startsWith('/sales') || roleUpper === 'SALES_EXECUTIVE' || roleUpper === 'SALES_REP';
  const isSupport = location.pathname.startsWith('/support') || roleUpper === 'SUPPORT_ENGINEER';
  const isSuperAdmin = user?.isPlatformSuperAdmin || user?.email === 'admin@platform.local' || location.pathname.startsWith('/superadmin');

  const navItems = isDriver ? DRIVER_NAV : isPartner ? PARTNER_NAV : isSales ? SALES_NAV : isSupport ? SUPPORT_NAV : isSuperAdmin ? SUPERADMIN_NAV : ADMIN_NAV;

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
