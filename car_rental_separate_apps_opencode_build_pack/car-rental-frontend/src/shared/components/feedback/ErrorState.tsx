import { ApiError } from '@/lib/api-client';
import { Button } from '@/shared/components/ui/Button';

export function ErrorState({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const message =
    error instanceof ApiError
      ? `${error.message}${error.correlationId ? ` (ref ${error.correlationId})` : ''}`
      : 'Something went wrong. Please try again.';
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-danger/30 bg-surface px-6 py-10 text-center">
      <h3 className="text-base font-bold text-danger">Couldn&apos;t load this section</h3>
      <p className="max-w-md text-sm text-ink-soft">{message}</p>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
