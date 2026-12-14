import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Single page shell: consistent width, padding and vertical rhythm. */
export function PageContainer({
  children,
  wide = false,
  className,
}: {
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('page-container', wide && 'max-w-[var(--content-wide)]', className)}>{children}</div>
  );
}

/** Section heading with optional description and right-aligned actions. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('space-y-3', className)}>
      <div className="section-head">
        <div className="min-w-0">
          <h2 className="section-title">{title}</h2>
          {description && <p className="section-hint">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
