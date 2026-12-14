import { cn } from '@/lib/cn';

export type Step = {
  id: string;
  label: string;
  description?: string;
};

/**
 * Horizontal progress rail for multi-step flows (handover, onboarding,
 * approvals). Completed steps are green, the active step is filled, and
 * optional navigation is keyboard reachable.
 */
export function StepRail({
  steps,
  activeId,
  completedIds = [],
  onSelect,
  className,
}: {
  steps: Step[];
  activeId: string;
  completedIds?: string[];
  onSelect?: (id: string) => void;
  className?: string;
}) {
  const activeIndex = Math.max(0, steps.findIndex((step) => step.id === activeId));

  return (
    <nav aria-label="Steps" className={cn('w-full', className)}>
      <ol className="flex items-stretch gap-1 overflow-x-auto pb-1">
        {steps.map((step, index) => {
          const completed = completedIds.includes(step.id);
          const active = step.id === activeId;
          const content = (
            <>
              <span
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold',
                  completed
                    ? 'border-ok/40 bg-ok/10 text-ok'
                    : active
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-line bg-surface text-ink-mute',
                )}
                aria-hidden="true"
              >
                {completed ? (
                  <span aria-hidden="true" className="text-[10px] leading-none">✓</span>
                ) : (
                  index + 1
                )}
              </span>
              <span className="min-w-0 text-left">
                <span className={cn('block truncate text-xs font-semibold', active ? 'text-ink' : 'text-ink-soft')}>
                  {step.label}
                </span>
                {step.description && (
                  <span className="block truncate text-[11px] text-ink-mute">{step.description}</span>
                )}
              </span>
            </>
          );

          return (
            <li key={step.id} className="flex min-w-0 flex-1 items-center">
              {onSelect ? (
                <button
                  type="button"
                  onClick={() => onSelect(step.id)}
                  aria-current={active ? 'step' : undefined}
                  className={cn(
                    'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 transition-colors',
                    active
                      ? 'border-brand-100 bg-brand-50'
                      : 'border-transparent hover:border-line hover:bg-brand-50/40',
                  )}
                >
                  {content}
                </button>
              ) : (
                <div
                  aria-current={active ? 'step' : undefined}
                  className={cn(
                    'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5',
                    active ? 'border-brand-100 bg-brand-50' : 'border-transparent',
                  )}
                >
                  {content}
                </div>
              )}
              {index < steps.length - 1 && (
                <span className="mx-1 hidden h-px w-4 shrink-0 bg-line sm:block" aria-hidden="true" />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
