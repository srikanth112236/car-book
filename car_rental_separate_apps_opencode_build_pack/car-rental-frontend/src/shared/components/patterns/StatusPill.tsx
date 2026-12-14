import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type StatusTone = 'neutral' | 'ok' | 'warn' | 'danger' | 'info' | 'brand';

const TONE_STYLES: Record<StatusTone, string> = {
  neutral: 'border-line bg-ink-mute/10 text-ink-soft',
  ok: 'border-ok/25 bg-ok/10 text-ok',
  warn: 'border-warn/30 bg-warn/10 text-warn',
  danger: 'border-danger/25 bg-danger/10 text-danger',
  info: 'border-info/25 bg-info/10 text-info',
  brand: 'border-brand-100 bg-brand-50 text-brand-700',
};

const DOT_STYLES: Record<StatusTone, string> = {
  neutral: 'bg-ink-mute',
  ok: 'bg-ok',
  warn: 'bg-warn',
  danger: 'bg-danger',
  info: 'bg-info',
  brand: 'bg-brand-600',
};

/**
 * Canonical status chip. One shape, one type scale, optional dot.
 * Use this instead of ad-hoc coloured spans.
 */
export function StatusPill({
  tone = 'neutral',
  children,
  dot = false,
  title,
  className,
}: {
  tone?: StatusTone;
  children: ReactNode;
  dot?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-4',
        TONE_STYLES[tone],
        className,
      )}
    >
      {dot && <span className={cn('h-1.5 w-1.5 rounded-full', DOT_STYLES[tone])} aria-hidden="true" />}
      {children}
    </span>
  );
}
