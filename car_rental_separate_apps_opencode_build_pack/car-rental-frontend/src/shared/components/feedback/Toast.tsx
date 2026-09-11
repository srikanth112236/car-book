import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '@/lib/cn';

type Tone = 'ok' | 'danger' | 'info';

interface ToastItem {
  id: number;
  message: string;
  tone: Tone;
}

const ToastContext = createContext<(message: string, tone?: Tone) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

const TONES: Record<Tone, { container: string; badge: string }> = {
  ok: {
    container: 'border-emerald-200 bg-white/95 text-slate-900 shadow-xl backdrop-blur-md',
    badge: 'bg-emerald-100 text-emerald-700',
  },
  danger: {
    container: 'border-rose-200 bg-white/95 text-slate-900 shadow-xl backdrop-blur-md',
    badge: 'bg-rose-100 text-rose-700',
  },
  info: {
    container: 'border-amber-200 bg-white/95 text-slate-900 shadow-xl backdrop-blur-md',
    badge: 'bg-amber-100 text-amber-800',
  },
};

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const push = useCallback((message: string, tone: Tone = 'info') => {
    const id = nextId++;
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed top-4 right-4 z-[9999] flex flex-col items-end gap-2.5 px-4 max-w-sm w-full">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              role="status"
              initial={{ opacity: 0, x: 30, scale: 0.95 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 30, scale: 0.95 }}
              transition={{ duration: 0.2 }}
              className={cn(
                'pointer-events-auto flex items-start gap-3 w-full rounded-2xl border p-3.5 text-xs font-semibold shadow-lg transition-all',
                TONES[t.tone].container,
              )}
            >
              <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider', TONES[t.tone].badge)}>
                {t.tone === 'ok' ? '✓ Success' : t.tone === 'danger' ? '✕ Alert' : 'i Info'}
              </span>
              <span className="flex-1 leading-snug">{t.message}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
