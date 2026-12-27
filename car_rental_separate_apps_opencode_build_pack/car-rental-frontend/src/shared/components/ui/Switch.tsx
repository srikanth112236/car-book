import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'value'> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
}

export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch(
  { checked, onCheckedChange, label, disabled, className, ...rest },
  ref,
) {
  return (
    <label className={cn('inline-flex items-center gap-2 select-none cursor-pointer', disabled && 'cursor-not-allowed opacity-50')}>
      <button
        ref={ref}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => !disabled && onCheckedChange(!checked)}
        className={cn(
          'relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 outline-hidden focus:ring-2 focus:ring-teal-500/30',
          checked ? 'bg-teal-600' : 'bg-slate-200 border border-slate-300',
          className,
        )}
        {...rest}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow-xs transition-transform duration-200 ease-in-out',
            checked ? 'translate-x-5' : 'translate-x-0.5',
          )}
        />
      </button>
      {label && <span className="text-xs font-semibold text-slate-700">{label}</span>}
    </label>
  );
});
