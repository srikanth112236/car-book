import { cn } from '@/lib/cn';
import { Icon } from '@/shared/components/ui/Icon';

/**
 * Square media thumbnail used for inspection photos and condition evidence.
 * Shows an upload overlay and a single remove action, never a bare <img>.
 */
export function MediaTile({
  src,
  alt,
  onRemove,
  uploading = false,
  progress,
  className,
}: {
  src: string;
  alt: string;
  onRemove?: () => void;
  uploading?: boolean;
  progress?: number;
  className?: string;
}) {
  return (
    <figure
      className={cn(
        'group relative aspect-square overflow-hidden rounded-lg border border-line bg-brand-50/40',
        className,
      )}
    >
      {src ? (
        <img src={src} alt={alt} className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[11px] text-ink-mute">No preview</div>
      )}

      {uploading && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-ink/55 text-white">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/60 border-t-transparent" />
          <span className="text-[10px] font-semibold">{progress != null ? `${progress}%` : 'Uploading'}</span>
        </div>
      )}

      {onRemove && !uploading && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${alt}`}
          className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-md bg-ink/65 text-white opacity-0 transition-opacity hover:bg-danger focus-visible:opacity-100 group-hover:opacity-100"
        >
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      )}
    </figure>
  );
}
