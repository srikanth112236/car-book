import { forwardRef, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { Calendar } from './Calendar';
import { Icon } from './Icon';

function fmt(date?: Date) {
  if (!date || Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

interface DatePickerProps {
  id?: string;
  value: string;
  onChange: (isoDate: string) => void;
  min?: string;
  disabled?: boolean;
  error?: string;
  className?: string;
}

/** Custom date picker (button + calendar popup, no native input). Value: yyyy-MM-dd. */
export const DatePicker = forwardRef<HTMLButtonElement, DatePickerProps>(function DatePicker(
  { id, value, onChange, min, disabled, error, className },
  ref,
) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [open ]);

  const current = value ? new Date(`${value}T00:00:00`) : undefined;
  const display = current && !Number.isNaN(current.getTime()) ? current.toLocaleDateString() : '';

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        ref={ref}
        type="button"
        id={id}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-invalid={Boolean(error)}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex h-11 w-full items-center justify-between gap-2 rounded-md border bg-surface px-3 text-sm',
          'transition-colors focus:border-brand-500 disabled:cursor-not-allowed disabled:opacity-50',
          error ? 'border-danger' : 'border-line',
          display ? 'text-ink' : 'text-ink-mute',
        )}
      >
        <span className="truncate">{display || 'Pick a date'}</span>
        <Icon name="booking" className="h-4 w-4 shrink-0 text-ink-mute" />
      </button>
      {open && (
        <div role="dialog" aria-label="Choose a date" className="absolute z-30 mt-1 rounded-lg border border-line bg-surface shadow-pop">
          <Calendar
            value={current}
            min={min ? new Date(`${min}T00:00:00`) : undefined}
            onPick={(d) => {
              onChange(fmt(d));
              setOpen(false);
            }}
          />
          <div className="flex justify-between border-t border-line p-2">
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
              className="min-h-10 rounded-md px-3 text-sm font-medium text-ink-soft hover:bg-brand-50"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => {
                onChange(fmt(new Date()));
                setOpen(false);
              }}
              className="min-h-10 rounded-md px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50"
            >
              Today
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </div>
  );
});
