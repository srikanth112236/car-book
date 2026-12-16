import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Check, Compass, X } from 'lucide-react';
import { useTour } from './TourProvider';

type TargetRect = { top: number; left: number; width: number; height: number };

function findVisibleTarget(selector?: string): HTMLElement | null {
  if (!selector) return null;
  try {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
    for (const el of nodes) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 4 && rect.height > 4) return el;
    }
  } catch {
    return null;
  }
  return null;
}

export function TourOverlay() {
  const { activeTour, stepIndex, currentStep, nextStep, prevStep, skipTour } = useTour();
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const cardRef = useRef<HTMLDivElement | null>(null);
  const totalSteps = activeTour?.steps.length || 0;
  const isLast = totalSteps > 0 && stepIndex >= totalSteps - 1;
  const reduceMotion = useMemo(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    [],
  );

  // Track viewport size for positioning/clamping.
  useEffect(() => {
    if (!activeTour) return;
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [activeTour]);

  // Find and track the spotlight target for the current step.
  useEffect(() => {
    if (!activeTour || !currentStep) {
      setRect(null);
      return;
    }
    const selector = currentStep.target;
    if (!selector) {
      setRect(null);
      return;
    }
    let cancelled = false;
    let retryTimer: number | undefined;
    let settleTimer: number | undefined;

    const measure = () => {
      if (cancelled) return false;
      const el = findVisibleTarget(selector);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      return true;
    };

    const attempt = (tries: number) => {
      if (cancelled) return;
      const target = findVisibleTarget(selector);
      if (target) {
        try {
          target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center', inline: 'center' });
        } catch {
          /* ignore */
        }
        settleTimer = window.setTimeout(() => {
          if (!cancelled) measure();
        }, reduceMotion ? 0 : 220);
        return;
      }
      if (tries < 14) {
        retryTimer = window.setTimeout(() => attempt(tries + 1), 140);
      } else {
        setRect(null);
      }
    };

    setRect(null);
    attempt(0);
    const onViewportChange = () => {
      if (!cancelled) measure();
    };
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);

    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (settleTimer) window.clearTimeout(settleTimer);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [activeTour, currentStep, stepIndex, reduceMotion]);

  // Keyboard controls + focus management.
  useEffect(() => {
    if (!activeTour) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        skipTour();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        nextStep();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        prevStep();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const focusTimer = window.setTimeout(() => cardRef.current?.focus(), 60);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(focusTimer);
    };
  }, [activeTour, stepIndex, nextStep, prevStep, skipTour]);

  if (!activeTour || !currentStep) return null;

  const mobile = viewport.width < 768;
  const cardWidth = Math.min(388, viewport.width - 32);
  const approxHeight = 250;
  let cardStyle: CSSProperties = {};
  if (mobile) {
    cardStyle = {
      position: 'fixed',
      left: 12,
      right: 12,
      bottom: 12,
      maxHeight: '62vh',
      overflowY: 'auto',
    };
  } else if (rect) {
    const pad = 14;
    const spaceBelow = viewport.height - (rect.top + rect.height);
    const spaceAbove = rect.top;
    let top: number;
    if (spaceBelow > approxHeight + 36) top = rect.top + rect.height + pad;
    else if (spaceAbove > approxHeight + 36) top = rect.top - approxHeight - pad;
    else top = (viewport.height - approxHeight) / 2;
    top = Math.min(Math.max(16, top), Math.max(16, viewport.height - approxHeight - 16));
    const left = Math.min(Math.max(16, rect.left + rect.width / 2 - cardWidth / 2), Math.max(16, viewport.width - cardWidth - 16));
    cardStyle = {
      position: 'fixed',
      left,
      top,
      width: cardWidth,
      maxHeight: 'calc(100vh - 32px)',
      overflowY: 'auto',
    };
  } else {
    cardStyle = {
      position: 'fixed',
      left: Math.max(16, (viewport.width - cardWidth) / 2),
      top: Math.max(16, (viewport.height - approxHeight) / 2),
      width: cardWidth,
      maxHeight: 'calc(100vh - 32px)',
      overflowY: 'auto',
    };
  }

  const spotPad = 8;
  const spot = rect
    ? {
        x: Math.max(0, rect.left - spotPad),
        y: Math.max(0, rect.top - spotPad),
        width: Math.min(viewport.width, rect.width + spotPad * 2),
        height: Math.min(viewport.height, rect.height + spotPad * 2),
      }
    : null;

  return (
    <div className="fixed inset-0 z-[220]" data-testid="tour-overlay" data-tour-id={activeTour.id}>
      <svg
        className="pointer-events-none fixed inset-0"
        width={viewport.width}
        height={viewport.height}
        aria-hidden="true"
      >
        <defs>
          <mask id="tour-spotlight-mask">
            <rect x="0" y="0" width={viewport.width} height={viewport.height} fill="white" />
            {spot && (
              <rect
                x={spot.x}
                y={spot.y}
                width={spot.width}
                height={spot.height}
                rx="18"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width={viewport.width}
          height={viewport.height}
          fill="rgba(2, 6, 23, 0.74)"
          mask="url(#tour-spotlight-mask)"
        />
      </svg>

      {spot && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
          className="pointer-events-none fixed z-[221] rounded-[18px] border-2 border-indigo-300/90 shadow-[0_0_0_4px_rgba(129,140,248,0.28)]"
          style={{ left: spot.x, top: spot.y, width: spot.width, height: spot.height }}
          aria-hidden="true"
        />
      )}

      {/* Blocks pointer interaction with the page while the tour is open. */}
      <div className="fixed inset-0 z-[222]" aria-hidden="true" />

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={`${activeTour.id}-${stepIndex}`}
          ref={cardRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={`Guided tour: ${activeTour.title}`}
          initial={{ opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 6, scale: 0.98 }}
          transition={{ duration: 0.24, ease: 'easeOut' }}
          style={cardStyle}
          className="z-[230] rounded-3xl border border-slate-200 bg-white p-5 text-ink shadow-2xl outline-none"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-indigo-600">
              <Compass className="h-4 w-4 shrink-0" />
              <span className="truncate">{activeTour.title}</span>
            </div>
            <button
              type="button"
              onClick={skipTour}
              aria-label="Close tour"
              className="-mr-1 -mt-1 rounded-full p-1.5 text-ink-mute transition hover:bg-slate-100 hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 flex items-center gap-1.5">
            {activeTour.steps.map((_, index) => (
              <span
                key={index}
                className={`h-1.5 rounded-full transition-all ${
                  index === stepIndex
                    ? 'w-5 bg-indigo-600'
                    : index < stepIndex
                      ? 'w-2.5 bg-indigo-300'
                      : 'w-2.5 bg-slate-200'
                }`}
              />
            ))}
            <span className="ml-auto text-[11px] font-semibold text-ink-mute">
              {stepIndex + 1} of {totalSteps}
            </span>
          </div>

          <h2 className="mt-3 text-base font-bold leading-snug text-ink sm:text-lg">{currentStep.title}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{currentStep.body}</p>

          <div className="mt-5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={skipTour}
              className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-ink-mute transition hover:bg-slate-100 hover:text-ink"
            >
              Skip tour
            </button>
            <div className="flex items-center gap-2">
              {stepIndex > 0 && (
                <button
                  type="button"
                  onClick={prevStep}
                  className="inline-flex items-center gap-1 rounded-xl border border-line px-3 py-1.5 text-xs font-semibold text-ink-soft transition hover:border-indigo-300 hover:text-indigo-700"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </button>
              )}
              <button
                type="button"
                onClick={nextStep}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700"
              >
                {isLast ? (
                  <>
                    Finish <Check className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    Next <ArrowRight className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
