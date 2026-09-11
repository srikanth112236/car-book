import { useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { Icon } from './Icon';
import type { SelectOption } from './Select';

interface ComboboxProps {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label: string;
}

/** Filterable dropdown — styled replacement for plain <select> where needed. */
export function Combobox({ options, value, onChange, placeholder = 'Search…', label }: ComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(
    () => options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase())).slice(0, 50),
    [options, query],
  );
  const selected = options.find((o) => o.value === value);

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        onBlur={(e) => {
          if (!boxRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
        }}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 text-sm text-ink focus:border-brand-500"
      >
        <span className={cn('truncate', !selected && 'text-ink-mute')}>{selected?.label ?? placeholder}</span>
        <Icon name="chevron" className="h-4 w-4 rotate-90 text-ink-mute" />
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-full rounded-md border border-line bg-surface shadow-pop">
          <input
            type="search"
            aria-label={`Filter ${label}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="h-11 w-full border-b border-line bg-transparent px-3 text-sm focus:border-brand-500"
          />
          <ul role="listbox" aria-label={label} className="max-h-56 overflow-y-auto py-1">
            {filtered.map((o) => (
              <li key={o.value} role="option" aria-selected={o.value === value}>
                <button
                  type="button"
                  onMouseDown={() => {
                    onChange(o.value);
                    setOpen(false);
                    setQuery('');
                  }}
                  className={cn(
                    'flex min-h-11 w-full items-center px-3 text-left text-sm hover:bg-brand-50',
                    o.value === value ? 'font-semibold text-brand-700' : 'text-ink',
                  )}
                >
                  {o.label}
                </button>
              </li>
            ))}
            {filtered.length === 0 && <li className="px-3 py-3 text-sm text-ink-mute">No matches</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
