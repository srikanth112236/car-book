import { forwardRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: string;
  warning?: string;
  success?: string | boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  containerClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    error,
    warning,
    success,
    leftIcon,
    rightIcon,
    className,
    containerClassName,
    id,
    type = 'text',
    ...rest
  },
  ref,
) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === 'password';
  const effectiveType = isPassword ? (showPassword ? 'text' : 'password') : type;

  const hasStatus = Boolean(error || warning || success);

  return (
    <div className={cn('w-full space-y-1', containerClassName)}>
      <div className="relative flex items-center">
        {leftIcon && (
          <div className="absolute left-3.5 flex items-center pointer-events-none text-slate-400">
            {leftIcon}
          </div>
        )}

        <input
          ref={ref}
          id={id}
          type={effectiveType}
          aria-invalid={Boolean(error)}
          aria-describedby={
            error ? `${id}-error` : warning ? `${id}-warning` : success ? `${id}-success` : undefined
          }
          className={cn(
            'h-11 w-full rounded-xl border px-3.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white',
            'transition-all duration-150 outline-hidden focus:ring-2',
            leftIcon && 'pl-10',
            (rightIcon || isPassword || hasStatus) && 'pr-10',
            error
              ? 'border-red-500 bg-red-50/30 text-red-900 focus:border-red-600 focus:ring-red-500/20'
              : warning
              ? 'border-amber-500 bg-amber-50/30 text-amber-900 focus:border-amber-600 focus:ring-amber-500/20'
              : success
              ? 'border-emerald-500 bg-emerald-50/20 text-emerald-900 focus:border-emerald-600 focus:ring-emerald-500/20'
              : 'border-slate-200 focus:border-teal-600 focus:ring-teal-500/20',
            className,
          )}
          {...rest}
        />

        {/* Right Status / Eye Toggle / Icon Container */}
        <div className="absolute right-3 flex items-center gap-1.5 text-slate-400">
          {isPassword && (
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              tabIndex={-1}
              className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition focus:outline-hidden"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              title={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? (
                /* EyeOff Icon */
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858-5.908a10.046 10.046 0 013.682-.863c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m-6.165-4.436a3 3 0 11-4.243-4.243m4.242 4.242L3 3l18 18" />
                </svg>
              ) : (
                /* Eye Icon */
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                </svg>
              )}
            </button>
          )}

          {!isPassword && error && (
            <span className="text-red-500 font-bold text-xs" title="Error">
              ✕
            </span>
          )}
          {!isPassword && !error && warning && (
            <span className="text-amber-500 font-bold text-xs" title="Warning">
              ⚠️
            </span>
          )}
          {!isPassword && !error && !warning && success && (
            <span className="text-emerald-600 font-bold text-xs" title="Success">
              ✓
            </span>
          )}
          {rightIcon && !isPassword && !hasStatus && rightIcon}
        </div>
      </div>

      {/* Validation helper text underneath input */}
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
