import { CheckCircle2, Circle } from 'lucide-react';
import type { DeliveryTrackingTimelineEntry } from '../../types/delivery';
import { buildDeliveryStatusStepper } from '../../lib/delivery-tracking-view';

const STATE_CLASSES: Record<string, string> = {
  done: 'border-[#b9e2d3] bg-[#e3f5ee] text-[#0f5e4f]',
  current: 'border-[#0f5e4f] bg-[#0f5e4f] text-white shadow-[0_10px_24px_-14px_rgba(15,94,79,0.8)]',
  upcoming: 'border-[#e7e1d5] bg-[#fbf9f4] text-[#7b847f]',
};

/**
 * Customer-facing live status stepper (Chunk 4.6). Renders the canonical
 * journey from verified status/timeline data only; exception states are shown
 * explicitly instead of fake progress.
 */
export function DeliveryStatusStepper({
  status,
  timeline,
  statusLabel,
}: {
  status: string;
  timeline: DeliveryTrackingTimelineEntry[];
  statusLabel: string;
}) {
  const view = buildDeliveryStatusStepper(status, timeline);
  return (
    <div
      data-testid="delivery-status-stepper"
      data-status={status}
      data-exception={view.exception ? 'true' : 'false'}
      data-completed={view.completed ? 'true' : 'false'}
      className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
          Delivery progress
        </div>
        <span
          data-testid="delivery-status-stepper-current"
          className="text-[10px] font-semibold text-[#4d756a]"
        >
          {view.completed
            ? 'Completed'
            : view.exception
              ? `Interrupted: ${statusLabel}`
              : `Current: ${statusLabel}`}
        </span>
      </div>

      <ol aria-label="Delivery progress" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {view.steps.map((step, index) => {
          const state = step.state;
          return (
            <li
              key={step.key}
              data-testid={`delivery-step-${step.key}`}
              data-step={step.key}
              data-state={state}
              aria-current={state === 'current' ? 'step' : undefined}
              className={`flex items-start gap-2 rounded-xl border px-2.5 py-2 ${STATE_CLASSES[state]}`}
            >
              <span className="mt-0.5 shrink-0" aria-hidden>
                {state === 'done' ? <CheckCircle2 size={14} /> : <Circle size={14} />}
              </span>
              <span className="min-w-0">
                <span className="block text-[10px] font-black uppercase tracking-[0.06em] opacity-70">
                  Step {index + 1}
                </span>
                <span className="block text-[11px] font-bold leading-tight">{step.label}</span>
                {state === 'current' && step.hint && (
                  <span className="mt-0.5 block text-[9px] leading-snug opacity-85">
                    {step.hint}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>

      {view.exception && (
        <p
          data-testid="delivery-status-exception"
          className="mt-3 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-3 py-2 text-[11px] leading-relaxed text-[#7a5714]"
        >
          This delivery is not on the standard progress path ({statusLabel}). Completed steps are
          shown only where they appear in the verified timeline.
        </p>
      )}
    </div>
  );
}
