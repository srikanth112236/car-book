import { cn } from '@/lib/cn';

/** Minimal inline icon set — product identity without an icon dependency. */
const PATHS: Record<string, JSX.Element> = {
  dashboard: (
    <path d="M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z" />
  ),
  crm: <path d="M16 11a4 4 0 1 0-4-4m4 4a4 4 0 0 1-4 4m4-4h7m-7 0v7M5 21v-1a4 4 0 0 1 4-4h2" />,
  booking: <path d="M8 2v4m8-4v4M3 9h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />,
  fleet: <path d="M5 17h14M7 17a2 2 0 1 0 0 .01M17 17a2 2 0 1 0 0 .01M3 17l1.5-6A2 2 0 0 1 6.5 9.5h11a2 2 0 0 1 2 1.5L21 17M5 17v2m14-2v2M5 12h14" />,
  finance: <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />,
  marketing: <path d="M12 2l2.4 7.2H22l-6 4.6 2.3 7.2-6.3-4.5-6.3 4.5L8 13.8 2 9.2h7.6z" />,
  reports: <path d="M3 3v18h18M8 17V9m5 8V5m5 12v-6" />,
  settings: <path d="M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M1 14h6m2-6h6m2 8h6" />,
  dot: <circle cx="12" cy="12" r="3" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  chevron: <path d="M9 6l6 6-6 6" />,
  bell: <path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M10.3 21a2 2 0 0 0 3.4 0" />,
  search: <circle cx="11" cy="11" r="7" />,
  upload: <path d="M14 9l-6 6m0 0l-6-6m6 6V3M3 17v3a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3" />,
  logout: <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 14l5-5-5-5m5 5H9" />,
};

export function Icon({ name, className }: { name: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={name === 'dot' || name === 'dashboard' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={name === 'dashboard' || name === 'dot' ? 0 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('h-5 w-5 shrink-0', className)}
    >
      {PATHS[name] ?? PATHS.dot}
      {name === 'search' && <path d="M21 21l-4.3-4.3" />}
    </svg>
  );
}
