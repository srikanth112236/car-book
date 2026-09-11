import { Button } from '@/shared/components/ui/Button';
import { isSafeImageUrl, sanitizeFilename } from '@/shared/utils/safe-url';

interface ImagePreviewModalProps {
  title: string;
  imageUrl: string;
  onClose: () => void;
}

export function ImagePreviewModal({ title, imageUrl, onClose }: ImagePreviewModalProps) {
  // Phase 5 harden: only https:/blob:/data:image/ sources render; sanitize download name.
  const safeUrl = isSafeImageUrl(imageUrl) ? imageUrl : '';
  const fileName = `${sanitizeFilename(title.toLowerCase().replace(/\s+/g, '_'), 'document')}.png`;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 animate-in fade-in">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-2xl space-y-4 border border-slate-200">
        <div className="flex items-center justify-between border-b pb-3">
          <div className="flex items-center gap-2">
            <span className="text-lg">🔍</span>
            <h3 className="font-bold text-slate-900 text-sm md:text-base">{title}</h3>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 text-xl font-bold px-2 py-1"
          >
            ✕
          </button>
        </div>

        <div className="relative aspect-video w-full rounded-xl bg-slate-900 overflow-hidden flex items-center justify-center border border-slate-200">
          {safeUrl ? (
            <img src={safeUrl} alt={title} className="h-full w-full object-contain max-h-[70vh]" />
          ) : (
            <p className="p-6 text-sm text-slate-300">Blocked: unsafe image source.</p>
          )}
        </div>

        <div className="flex justify-between items-center pt-2">
          {safeUrl ? (
            <a href={safeUrl} download={fileName}>
              <Button size="sm" variant="secondary" className="text-xs font-semibold">
                📥 Download Document
              </Button>
            </a>
          ) : (
            <span />
          )}
          <Button size="sm" onClick={onClose} className="bg-slate-900 text-white font-bold text-xs">
            Close Preview
          </Button>
        </div>
      </div>
    </div>
  );
}
