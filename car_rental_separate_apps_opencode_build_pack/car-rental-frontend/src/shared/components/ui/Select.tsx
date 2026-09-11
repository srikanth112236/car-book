import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { Icon } from './Icon';

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  error?: string;
  className?: string;
  size?: 'md' | 'sm';
  autoFocus?: boolean;
  onBlur?: () => void;
}

/**
 * Fully custom dropdown (button + listbox, no native <select>).
 * Keyboard: Down/Up/Home/End to move, Enter to pick, Esc to close.
 */
export function Select({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select…',
  disabled,
  error,
  className,
  size = 'md',
  autoFocus,
  onBlur,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(() => Math.max(0, options.findIndex((o) => o.value === value)));
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((o) => o.value === value);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (wasOpen.current && !open) onBlur?.();
    wasOpen.current = open;
  }, [open, onBlur]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open ]);

  useEffect(() => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
  }, [value, options]);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(options.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(options.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (options[active]) pick(options[active].value);
    } else if (e.key.length === 1) {
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        type="button"
        id={id}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-invalid={Boolean(error)}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onKey}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-md border bg-surface px-3 text-left text-sm text-ink',
          'transition-colors focus:border-brand-500 disabled:cursor-not-allowed disabled:opacity-50',
          size === 'md' ? 'h-11' : 'h-9 text-xs',
          error ? 'border-danger' : 'border-line',
          !selected && 'text-ink-mute',
        )}
      >
        <span className="truncate">{selected?.label ?? placeholder}</span>
        <Icon name="chevron" className={cn('h-4 w-4 shrink-0 rotate-90 text-ink-mute transition-transform', open && '-rotate-90')} />
      </button>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={placeholder}
          className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-pop"
        >
          {placeholder && (
            <li role="option" aria-selected={value === ''}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick('')}
                onMouseEnter={() => setActive(-1)}
                className={cn(
                  'flex min-h-10 w-full items-center px-3 text-left text-sm hover:bg-brand-50',
                  value === '' ? 'font-semibold text-brand-700' : 'text-ink-mute',
                )}
              >
                {placeholder}
              </button>
            </li>
          )}
          {options.map((o, i) => (
            <li key={o.value} role="option" aria-selected={o.value === value} id={`${listId}-${i}`}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o.value)}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  'flex min-h-10 w-full items-center justify-between px-3 text-left text-sm hover:bg-brand-50',
                  o.value === value ? 'font-semibold text-brand-700' : 'text-ink',
                  i === active && 'bg-brand-50',
                )}
              >
                {o.label}
                {o.value === value && <span aria-hidden="true" className="text-brand-600">✓</span>}
              </button>
            </li>
          ))}
          {options.length === 0 && <li className="px-3 py-2 text-sm text-ink-mute">No options</li>}
        </ul>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}
