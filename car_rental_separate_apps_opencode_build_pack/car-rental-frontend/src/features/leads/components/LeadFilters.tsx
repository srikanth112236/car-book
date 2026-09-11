import { Select, type SelectOption } from '@/shared/components/ui/Select';
import { useCan } from '@/app/permissions';
import { LEAD_STATUSES } from '@/features/leads/types';
import type { LeadFilters } from '@/features/leads/types';

const SOURCES = ['manual', 'company website API', 'website form', 'phone', 'WhatsApp', 'referral', 'other'];

export function LeadFiltersBar({
  values,
  onChange,
  staffOptions,
  branchOptions,
}: {
  values: LeadFilters;
  onChange: (patch: Partial<LeadFilters>) => void;
  staffOptions: SelectOption[];
  branchOptions: SelectOption[];
}) {
  const can = useCan();
  return (
    <div className="card flex flex-wrap items-end gap-3 p-4">
      <form
        className="min-w-52 flex-1"
        onSubmit={(e) => {
          e.preventDefault();
          const input = (e.currentTarget.elements.namedItem('q') as HTMLInputElement).value;
          onChange({ search: input, page: 1 });
        }}
      >
        <label htmlFor="lead-search" className="field-label">
          Search
        </label>
        <input
          id="lead-search"
          name="q"
          type="search"
          defaultValue={values.search ?? ''}
          placeholder="Name, phone, lead no…"
          className="h-11 w-full rounded-md border border-line bg-surface px-3 text-sm focus:border-brand-500"
        />
      </form>
      <div className="min-w-40">
        <label htmlFor="lead-status" className="field-label">Status</label>
        <Select
          id="lead-status"
          placeholder="All statuses"
          value={values.status ?? ''}
          options={LEAD_STATUSES.map((s) => ({ value: s, label: s }))}
          onChange={(v) => onChange({ status: v || undefined, page: 1 })}
        />
      </div>
      <div className="min-w-40">
        <label htmlFor="lead-source" className="field-label">Source</label>
        <Select
          id="lead-source"
          placeholder="All sources"
          value={values.source ?? ''}
          options={SOURCES.map((s) => ({ value: s, label: s }))}
          onChange={(v) => onChange({ source: v || undefined, page: 1 })}
        />
      </div>
      <div className="min-w-40">
        <label htmlFor="lead-priority" className="field-label">Priority</label>
        <Select
          id="lead-priority"
          placeholder="All priorities"
          value={values.priority ?? ''}
          options={['low', 'medium', 'high', 'urgent'].map((s) => ({ value: s, label: s }))}
          onChange={(v) => onChange({ priority: v || undefined, page: 1 })}
        />
      </div>
      {can('leads.assign') && staffOptions.length > 0 && (
        <div className="min-w-44">
          <label htmlFor="lead-assignee" className="field-label">Assigned to</label>
          <Select
            id="lead-assignee"
            placeholder="Anyone"
            value={values.assignedUserId ?? ''}
            options={staffOptions}
            onChange={(v) => onChange({ assignedUserId: v || undefined, page: 1 })}
          />
        </div>
      )}
      {branchOptions.length > 0 && (
        <div className="min-w-44">
          <label htmlFor="lead-branch" className="field-label">Branch</label>
          <Select
            id="lead-branch"
            placeholder="All branches"
            value={values.branchId ?? ''}
            options={branchOptions}
            onChange={(v) => onChange({ branchId: v || undefined, page: 1 })}
          />
        </div>
      )}
    </div>
  );
}
