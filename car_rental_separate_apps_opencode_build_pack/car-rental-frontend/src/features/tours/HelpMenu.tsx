import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useToast } from '@/shared/components/feedback/Toast';
import { useTour } from './TourProvider';

export function HelpMenu() {
  const {
    currentPageTour,
    activeTour,
    startTour,
    autoDisabled,
    setAutoDisabled,
    resetTour,
    resetAllTours,
  } = useTour();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const replayCurrent = () => {
    if (!currentPageTour) return;
    setOpen(false);
    startTour(currentPageTour.id);
  };

  const toggleAuto = async (checked: boolean) => {
    setBusy(true);
    try {
      await setAutoDisabled(!checked);
      toast(checked ? 'Page tours will start automatically once per page.' : 'Auto-start tours turned off.', 'ok');
    } catch {
      toast('Could not save tour preference. Please try again.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const resetCurrent = async () => {
    if (!currentPageTour) return;
    setBusy(true);
    try {
      await resetTour(currentPageTour.id);
      toast('Tour progress reset for this page.', 'ok');
    } finally {
      setBusy(false);
    }
  };

  const resetEverything = async () => {
    setBusy(true);
    try {
      await resetAllTours();
      setOpen(false);
      toast('All tour progress reset. Tours will play again when you visit pages.', 'ok');
    } catch {
      toast('Could not reset tours right now.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        aria-label="Help and tours"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex h-11 w-11 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-brand-50 hover:text-brand-700"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-line text-sm font-bold leading-none">
          ?
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Help and guided tours"
          className="absolute right-0 top-12 z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-line bg-surface p-4 text-ink shadow-xl"
        >
          <div className="text-sm font-bold">Help &amp; guided tours</div>
          <p className="mt-0.5 text-xs text-ink-mute">
            Short, story-style walkthroughs for the complex parts of the app.
          </p>

          <div className="mt-3 rounded-xl border border-line bg-surface-soft p-3">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand-700">This page</div>
            {currentPageTour ? (
              <>
                <div className="mt-1 text-sm font-semibold text-ink">{currentPageTour.title}</div>
                <p className="mt-0.5 text-xs text-ink-mute">{currentPageTour.subtitle}</p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={replayCurrent}
                    className="rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700"
                  >
                    {activeTour ? 'Restart tour' : 'Take the tour'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void resetCurrent()}
                    disabled={busy}
                    className="rounded-xl border border-line px-3 py-1.5 text-xs font-semibold text-ink-soft transition hover:border-brand-300 hover:text-brand-700 disabled:opacity-50"
                  >
                    Reset progress
                  </button>
                </div>
              </>
            ) : (
              <p className="mt-1 text-xs text-ink-soft">
                There is no guided tour on this page. Open Dashboard, Bookings, Fleet, Finance or Billing to see one.
              </p>
            )}
          </div>

          <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-line p-3 text-xs">
            <input
              type="checkbox"
              checked={!autoDisabled}
              disabled={busy}
              onChange={(event) => void toggleAuto(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-line accent-brand-600"
            />
            <span>
              <span className="block font-semibold text-ink">Auto-start tours on new pages</span>
              <span className="mt-0.5 block text-[11px] leading-snug text-ink-mute">
                Each page tour plays once per user. Turn this off for a quieter workspace; you can still replay from
                here.
              </span>
            </span>
          </label>

          <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3">
            <span className="text-[11px] text-ink-mute">Want every tour to appear again?</span>
            <button
              type="button"
              onClick={() => void resetEverything()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-ink-soft transition hover:bg-slate-100 hover:text-ink disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset all tours
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
