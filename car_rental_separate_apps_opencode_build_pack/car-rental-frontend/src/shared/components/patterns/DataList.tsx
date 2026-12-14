import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type DataItem = {
  label: string;
  value: ReactNode;
  hint?: string;
};

/**
 * Label/value list for detail panels. Uses one baseline alignment rule so
 * labels and values never drift when the content wraps.
 */
export function DataList({
  items,
  columns = 1,
  className,
}: {
  items: DataItem[];
  columns?: 1 | 2;
  className?: string;
}) {
  return (
    <dl className={cn('grid gap-x-8', columns === 2 ? 'sm:grid-cols-2' : 'grid-cols-1', className)}>
      {items.map((item) => (
        <div key={item.label} className="data-row">
          <dt className="data-label">{item.label}</dt>
          <dd className="data-value text-right">
            {item.value ?? '—'}
            {item.hint && <span className="mt-0.5 block text-[11px] font-normal text-ink-mute">{item.hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
