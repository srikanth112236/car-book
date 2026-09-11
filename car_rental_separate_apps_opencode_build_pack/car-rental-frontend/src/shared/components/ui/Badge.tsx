import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'neutral' | 'brand' | 'ok' | 'warn' | 'warning' | 'danger' | 'info';

const TONES: Record<Tone, string> = {
  neutral: 'bg-ink-mute/15 text-ink-soft',
  brand: 'bg-brand-100 text-brand-700',
  ok: 'bg-ok/15 text-ok',
  warn: 'bg-warn/15 text-warn',
  warning: 'bg-warn/15 text-warn',
  danger: 'bg-danger/15 text-danger',
  info: 'bg-info/15 text-info',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex min-h-7 items-center rounded-full px-2.5 py-1 text-xs font-semibold',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Map domain statuses to high-contrast tones. */
export function StatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase();
  let tone: Tone = 'neutral';
  if (['confirmed', 'paid', 'completed', 'active', 'available', 'accepted', 'arrived', 'sent'].some((k) => s.includes(k))) tone = 'ok';
  else if (['pending', 'draft', 'scheduled', 'in progress', 'negotiation', 'contacted', 'processing'].some((k) => s.includes(k))) tone = 'warn';
  else if (['cancelled', 'failed', 'lost', 'inactive', 'rejected', 'no show'].some((k) => s.includes(k))) tone = 'danger';
  else if (['assigned', 'new', 'qualified', 'quote sent'].some((k) => s.includes(k))) tone = 'info';
  return <Badge tone={tone}>{status}</Badge>;
}
