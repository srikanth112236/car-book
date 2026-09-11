import { Select } from '@/shared/components/ui/Select';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';

export type CalView = 'day' | 'week' | 'month';

export interface CalFilters {
  view: CalView;
  status: string;
  anchor: Date;
}

const STATUSES = ['', 'Pending', 'Confirmed', 'Driver Assigned', 'Completed', 'Cancelled'];

export function CalendarToolbar({
  filters,
  onChange,
}: {
  filters: CalFilters;
  onChange: (patch: Partial<CalFilters>) => void;
}) {
  const shift = (dir: number) => {
    const d = new Date(filters.anchor);
    if (filters.view === 'day') d.setDate(d.getDate() + dir);
    else if (filters.view === 'week') d.setDate(d.getDate() + dir * 7);
    else d.setMonth(d.getMonth() + dir);
    onChange({ anchor: d });
  };

  return (
    <div className="card flex flex-wrap items-end gap-3 p-4">
      <div role="group" aria-label="Calendar view" className="flex overflow-hidden rounded-md border border-line">
        {(['day', 'week', 'month'] as CalView[]).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={filters.view === v}
            onClick={() => onChange({ view: v })}
            className={
              filters.view === v
                ? 'min-h-11 bg-brand-600 px-4 text-sm font-semibold text-white'
                : 'min-h-11 bg-surface px-4 text-sm font-medium text-ink-soft hover:bg-brand-50'
            }
          >
            {v[0].toUpperCase() + v.slice(1)}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Previous period"
          onClick={() => shift(-1)}
          className="flex h-11 w-11 items-center justify-center rounded-md border border-line text-ink-soft hover:bg-brand-50"
        >
          <Icon name="chevron" className="h-4 w-4 rotate-180" />
        </button>
        <button
          type="button"
          onClick={() => onChange({ anchor: new Date() })}
          className="h-11 rounded-md border border-line px-4 text-sm font-semibold text-ink-soft hover:bg-brand-50"
        >
          Today
        </button>
        <button
          type="button"
          aria-label="Next period"
          onClick={() => shift(1)}
          className="flex h-11 w-11 items-center justify-center rounded-md border border-line text-ink-soft hover:bg-brand-50"
        >
          <Icon name="chevron" className="h-4 w-4" />
        </button>
      </div>
      <p aria-live="polite" className="text-sm font-bold text-ink">
        {filters.anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric', day: 'numeric' })}
      </p>
      <div className="min-w-44 sm:ml-auto">
        <label htmlFor="cal-status" className="field-label">Status</label>
        <Select
          id="cal-status"
          placeholder="All statuses"
          value={filters.status}
          onChange={(v) => onChange({ status: v })}
          options={STATUSES.filter(Boolean).map((s) => ({ value: s, label: s }))}
        />
      </div>
      <Button variant="ghost" onClick={() => onChange({ status: '', anchor: new Date() })}>
        Reset
      </Button>
    </div>
  );
}
