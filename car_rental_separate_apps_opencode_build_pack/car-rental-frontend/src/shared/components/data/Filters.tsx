import { useState } from 'react';
import { Input } from '@/shared/components/ui/Input';
import { Select, type SelectOption } from '@/shared/components/ui/Select';
import { Button } from '@/shared/components/ui/Button';

export interface FilterDef {
  key: string;
  label: string;
  type: 'search' | 'select';
  options?: SelectOption[];
  placeholder?: string;
}

/** Declarative filter bar — pages pass defs, Filters owns the inputs. */
export function Filters({
  defs,
  values,
  onChange,
  onReset,
}: {
  defs: FilterDef[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onReset?: () => void;
}) {
  const [draft, setDraft] = useState(values.search ?? '');
  const hasActive = Object.values(values).some(Boolean);

  return (
    <div className="flex flex-wrap items-end gap-3">
      {defs.map((d) =>
        d.type === 'search' ? (
          <form
            key={d.key}
            className="min-w-52 flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              onChange(d.key, draft);
            }}
          >
            <label htmlFor={`filter-${d.key}`} className="field-label">
              {d.label}
            </label>
            <div className="flex gap-2">
              <Input
                id={`filter-${d.key}`}
                type="search"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={d.placeholder ?? 'Search…'}
              />
              <Button type="submit" variant="secondary">
                Go
              </Button>
            </div>
          </form>
        ) : (
          <div key={d.key} className="min-w-44">
            <label htmlFor={`filter-${d.key}`} className="field-label">
              {d.label}
            </label>
            <Select
              id={`filter-${d.key}`}
              options={d.options ?? []}
              value={values[d.key] ?? ''}
              onChange={(v) => onChange(d.key, v)}
              placeholder={`All ${d.label.toLowerCase()}`}
            />
          </div>
        ),
      )}
      {hasActive && onReset && (
        <Button variant="ghost" onClick={onReset} className="mb-0.5">
          Clear
        </Button>
      )}
    </div>
  );
}
