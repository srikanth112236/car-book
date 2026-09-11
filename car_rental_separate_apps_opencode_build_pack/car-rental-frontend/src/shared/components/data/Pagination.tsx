import { Button } from '@/shared/components/ui/Button';

export interface PageMeta {
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export function Pagination({
  meta,
  onPage,
}: {
  meta: PageMeta;
  onPage: (page: number) => void;
}) {
  if (meta.pages <= 1) {
    return (
      <p className="text-sm text-ink-mute" aria-live="polite">
        {meta.total} result{meta.total === 1 ? '' : 's'}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-ink-mute" aria-live="polite">
        Page {meta.page} of {meta.pages} · {meta.total} results
      </p>
      <div className="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={meta.page <= 1}
          onClick={() => onPage(meta.page - 1)}
          aria-label="Previous page"
        >
          Prev
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={meta.page >= meta.pages}
          onClick={() => onPage(meta.page + 1)}
          aria-label="Next page"
        >
          Next
        </Button>
      </div>
    </div>
  );
}
