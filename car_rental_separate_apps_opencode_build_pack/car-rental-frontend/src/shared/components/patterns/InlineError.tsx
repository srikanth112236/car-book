import type { ReactNode } from 'react';

/** Inline, field-level error. Use next to the control, not only as a toast. */
export function InlineError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs font-semibold text-danger">
      <span
        aria-hidden="true"
        className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-danger/40 text-[9px]"
      >
        !
      </span>
      <span>{children}</span>
    </p>
  );
}
