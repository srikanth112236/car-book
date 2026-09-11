import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface CheckboxProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: ReactNode;
  error?: string;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  function Checkbox({ label, error, className, id, checked, defaultChecked, onChange, ...rest }, ref) {
    return (
      <div className="space-y-1">
        <label className="inline-flex items-start gap-2.5 cursor-pointer select-none group">
          <div className="relative flex items-center mt-0.5">
            <input
              ref={ref}
              id={id}
              type="checkbox"
              checked={checked}
              defaultChecked={defaultChecked}
              onChange={onChange}
              className={cn(
                'peer h-5 w-5 shrink-0 appearance-none rounded-md border border-slate-300 bg-white transition-all cursor-pointer',
                'checked:border-teal-600 checked:bg-teal-600 focus:outline-hidden focus:ring-2 focus:ring-teal-500/30',
                'disabled:cursor-not-allowed disabled:opacity-50',
                error && 'border-red-500',
                className,
              )}
              {...rest}
            />
            {/* SVG Checkmark Overlay */}
            <svg
              className="pointer-events-none absolute h-3.5 w-3.5 left-0.75 top-0.75 stroke-white fill-none opacity-0 peer-checked:opacity-100 transition-opacity"
              viewBox="0 0 24 24"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>
          {label && <span className="text-xs font-medium text-slate-700 leading-snug group-hover:text-slate-900">{label}</span>}
        </label>
        {error && <p role="alert" className="field-error">{error}</p>}
      </div>
    );
  },
);
