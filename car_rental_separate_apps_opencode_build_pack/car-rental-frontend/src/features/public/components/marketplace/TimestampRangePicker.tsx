import { Clock } from 'lucide-react';
import { CalendarPopover } from './ui-kit';
import { bufferNote, resolveSearchWindow } from '../../lib/booking-window';
import type { MarketplaceSearchPatch, MarketplaceSearchState } from '../../lib/search-state';

export interface TimestampRangePickerProps {
  state: MarketplaceSearchState;
  updateState: (patch: MarketplaceSearchPatch) => void;
  /** Effective turnaround buffer from facets (defaults to 60 min). */
  bufferMinutes?: number;
}

/**
 * Chunk 1.6: timestamp-aware picker (dates + Pickup Time + Return Time) with
 * automatic turnaround buffer disclosure. Times become part of the ISO IST
 * from/to filters; the API applies exact overlap + buffer checks. Legacy
 * date-only selections still produce date-only filters.
 */
export function TimestampRangePicker({ state, updateState, bufferMinutes }: TimestampRangePickerProps) {
  const showTimes = state.duration === 'hourly' || Boolean(state.fromDate && state.toDate);
  const window = resolveSearchWindow(state);
  return (
    <div data-testid="timestamp-range-picker" className="min-w-0 space-y-2">
      <CalendarPopover
        from={state.fromDate}
        to={state.toDate}
        onChange={({ from, to }) => updateState({ fromDate: from, toDate: to })}
      />
      {showTimes && (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#77807b]">
            Pickup time
            <span className="flex items-center gap-1.5 rounded-lg border border-[#ddd6c8] bg-white px-2 py-1.5 focus-within:border-[#0f5e4f]">
              <Clock size={12} aria-hidden className="shrink-0 text-[#0f5e4f]" />
              <input
                type="time"
                aria-label="Pickup time"
                data-testid="pickup-time-input"
                value={state.fromTime ?? ''}
                onChange={(event) => updateState({ fromTime: event.target.value || undefined })}
                className="w-full min-w-0 bg-transparent text-xs font-bold text-[#12201c] outline-none"
              />
            </span>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#77807b]">
            Return time
            <span className="flex items-center gap-1.5 rounded-lg border border-[#ddd6c8] bg-white px-2 py-1.5 focus-within:border-[#0f5e4f]">
              <Clock size={12} aria-hidden className="shrink-0 text-[#0f5e4f]" />
              <input
                type="time"
                aria-label="Return time"
                data-testid="return-time-input"
                value={state.toTime ?? ''}
                onChange={(event) => updateState({ toTime: event.target.value || undefined })}
                className="w-full min-w-0 bg-transparent text-xs font-bold text-[#12201c] outline-none"
              />
            </span>
          </label>
        </div>
      )}
      {window.invalid && (
        <p role="alert" data-testid="booking-window-error" className="text-[11px] font-semibold text-red-700">
          {window.invalid}
        </p>
      )}
      {showTimes && (
        <p data-testid="booking-buffer-note" className="text-[10px] leading-relaxed text-[#8b948f]">
          {bufferNote(bufferMinutes)} Times in IST.
        </p>
      )}
    </div>
  );
}
