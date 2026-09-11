import { forwardRef, type InputHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export interface PhoneInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  error?: string;
  warning?: string;
  success?: string | boolean;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement> | { target: { name?: string; value: string } }) => void;
  containerClassName?: string;
}

export const PhoneInput = forwardRef<HTMLInputElement, PhoneInputProps>(function PhoneInput(
  { error, warning, success, value = '', onChange, className, containerClassName, id, name, ...rest },
  ref,
) {
  // Strip +91 for inner input display if present
  let displayDigits = typeof value === 'string' ? value : '';
  if (displayDigits.startsWith('+91')) {
    displayDigits = displayDigits.replace(/^\+91\s?/, '');
  }
  displayDigits = displayDigits.replace(/\D/g, '').slice(0, 10);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawDigits = e.target.value.replace(/\D/g, '').slice(0, 10);
    const fullFormatted = rawDigits ? `+91 ${rawDigits}` : '';
    if (onChange) {
      onChange({ target: { name, value: fullFormatted } });
    }
  };

  const isComplete = displayDigits.length === 10;
  const showSuccess = success || (isComplete && !error && !warning);

  return (
    <div className={cn('w-full space-y-1', containerClassName)}>
      <div className="relative flex items-center">
        {/* +91 Prefix badge */}
        <div className="absolute left-1 top-1 bottom-1 flex items-center px-3 rounded-lg bg-slate-100 border-r border-slate-200 text-xs font-bold text-slate-700 select-none pointer-events-none gap-1">
          <span>🇮🇳</span>
          <span>+91</span>
        </div>

        <input
          ref={ref}
          id={id}
          name={name}
          type="tel"
          inputMode="numeric"
          placeholder="98765 43210"
          value={displayDigits}
          onChange={handleInputChange}
          maxLength={10}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          className={cn(
            'h-11 w-full rounded-xl border pl-20 pr-10 text-sm text-slate-900 font-mono tracking-wider placeholder:text-slate-400 placeholder:font-sans placeholder:tracking-normal bg-white',
            'transition-all duration-150 outline-hidden focus:ring-2',
            error
              ? 'border-red-500 bg-red-50/30 text-red-900 focus:border-red-600 focus:ring-red-500/20'
              : warning
              ? 'border-amber-500 bg-amber-50/30 text-amber-900 focus:border-amber-600 focus:ring-amber-500/20'
              : showSuccess
              ? 'border-emerald-500 bg-emerald-50/20 text-emerald-900 focus:border-emerald-600 focus:ring-emerald-500/20'
              : 'border-slate-200 focus:border-teal-600 focus:ring-teal-500/20',
            className,
          )}
          {...rest}
        />

        <div className="absolute right-3 flex items-center gap-1">
          {error && (
            <span className="text-red-500 font-bold text-xs" title="Error">
              ✕
            </span>
          )}
          {!error && warning && (
            <span className="text-amber-500 font-bold text-xs" title="Warning">
              ⚠️
            </span>
          )}
          {!error && !warning && showSuccess && (
            <span className="text-emerald-600 font-bold text-xs" title="Valid 10-digit number">
              ✓
            </span>
          )}
        </div>
      </div>

      {error && (
        <p id={`${id}-error`} role="alert" className="field-error">
          <svg className="h-3.5 w-3.5 shrink-0" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
          </svg>
          <span>{error}</span>
        </p>
      )}
      {!error && warning && (
        <p id={`${id}-warning`} role="status" className="field-warning">
          <span>⚠️ {warning}</span>
        </p>
      )}
      {!error && !warning && typeof success === 'string' && (
        <p id={`${id}-success`} role="status" className="field-success">
          <span>✓ {success}</span>
        </p>
      )}
    </div>
  );
});
