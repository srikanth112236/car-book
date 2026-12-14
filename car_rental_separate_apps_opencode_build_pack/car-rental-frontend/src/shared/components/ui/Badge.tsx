import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'neutral' | 'brand' | 'ok' | 'warn' | 'warning' | 'danger' | 'info';

const TONES: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700',
  brand: 'bg-brand-100 text-brand-800',
  ok: 'bg-emerald-100 text-emerald-800',
  warn: 'bg-amber-100 text-amber-900',
  warning: 'bg-amber-100 text-amber-900',
  danger: 'bg-rose-100 text-rose-800',
  info: 'bg-blue-100 text-blue-800',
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
