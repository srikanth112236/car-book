import { useEffect, useRef, useState } from 'react';
import { useModalFocus } from '../../hooks/useModalFocus';

/**
 * Shared mobile bottom sheet (P7.5): accessible modal dialog with drag handle,
 * swipe-down-to-dismiss, backdrop close, focus trap/Esc, scroll lock and safe
 * area padding. Conditionally rendered by the parent so only one copy of the
 * sheet content lives in the DOM.
 */
export function BottomSheet({
  onClose,
  title,
  titleId,
  closeLabel = 'Close',
  sheetId,
  visibilityClass = '',
  maxHeightClass = 'max-h-[90dvh]',
  bodyClassName = 'p-4',
  children,
}: {
  onClose: () => void;
  title: React.ReactNode;
  titleId: string;
  closeLabel?: string;
  sheetId?: string;
  /** Breakpoint class where the sheet is hidden (e.g. `md:hidden`). */
  visibilityClass?: string;
  maxHeightClass?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocus(true, onClose, panelRef);

  const stopDragRef = useRef<(() => void) | null>(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => () => stopDragRef.current?.(), []);

  // Window-level pointer listeners make swipe-down reliable even without
  // pointer capture (e.g. mouse leaving the header mid-drag, touch cancel).
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    // Stop native text selection / drag-and-drop from cancelling the pointer mid-swipe.
    e.preventDefault();
    stopDragRef.current?.();
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    const startY = e.clientY;
    const onMove = (ev: PointerEvent) => {
      setDragY(Math.max(0, ev.clientY - startY));
    };
    const finish = (ev: PointerEvent) => {
      cleanup();
      const distance = Math.max(0, ev.clientY - startY);
      setDragging(false);
      setDragY(0);
      if (distance > 90) onClose();
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      document.body.style.userSelect = previousUserSelect;
      stopDragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    stopDragRef.current = cleanup;
    setDragging(true);
  };

  return (
    <div
      className={`mk-fade-in fixed inset-0 z-[100] flex items-end bg-slate-900/45 ${visibilityClass}`}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        id={sheetId}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="bottom-sheet"
        className={`mk-enter flex w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none ${maxHeightClass}`}
        style={{
          transform: dragY ? `translateY(${dragY}px)` : undefined,
          transition: dragging ? 'none' : 'transform 0.2s ease',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          data-testid="bottom-sheet-header"
          className="shrink-0 cursor-grab select-none border-b border-slate-100 bg-white px-4 pb-3 pt-2 active:cursor-grabbing"
          style={{ touchAction: 'none' }}
          onPointerDown={onPointerDown}
        >
          <div className="mx-auto mb-2 h-1.5 w-11 rounded-full bg-slate-300" aria-hidden />
          <div className="flex items-center justify-between gap-3">
            <h2 id={titleId} className="min-w-0 flex-1 truncate text-left text-sm font-bold text-slate-900">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={closeLabel}
              className="mk-tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg text-slate-500 hover:bg-slate-100"
            >
              ✕
            </button>
          </div>
        </div>
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(1.5rem,env(safe-area-inset-bottom))] ${bodyClassName}`}>
          {children}
        </div>
      </div>
    </div>
  );
}
