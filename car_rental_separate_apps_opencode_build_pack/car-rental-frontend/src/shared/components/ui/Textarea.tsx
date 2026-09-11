import { forwardRef, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { error, className, ...rest },
  ref,
) {
  return (
    <>
      <textarea
        ref={ref}
        aria-invalid={Boolean(error)}
        rows={3}
        className={cn(
          'w-full rounded-md border bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-mute',
          'transition-colors focus:border-brand-500',
          error ? 'border-danger' : 'border-line',
          className,
        )}
        {...rest}
      />
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </>
  );
});
