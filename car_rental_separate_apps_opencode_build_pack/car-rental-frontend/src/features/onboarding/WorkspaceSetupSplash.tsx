import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, Loader2, Sparkles } from 'lucide-react';
import { api } from '@/lib/api-client';
import { registerFeatureCatalogue } from '@/app/feature-labels';
import { useBranchStore } from '@/app/branch-store';
import { onboardingApi, type OnboardingState } from './api';

const MIN_DURATION_MS = 9200;
const MILESTONE_MS = 2200;
const SKIP_AFTER_MS = 2000;

const MILESTONES = [
  { title: 'Securing your workspace', detail: 'Plan features and permissions' },
  { title: 'Placing your hubs on the map', detail: 'Branches and active location' },
  { title: 'Loading your fleet & bookings', detail: 'Vehicles, packages and live trips' },
  { title: 'Polishing your dashboard', detail: 'Almost ready for you' },
];

export function WorkspaceSetupSplash({
  state,
  onDone,
}: {
  state: OnboardingState;
  onDone: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [taskDone, setTaskDone] = useState<boolean[]>([false, false, false, false]);
  const finishedRef = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const companyName = String(state.business?.companyName || 'your workspace');
  const initial = companyName.trim().charAt(0).toUpperCase() || 'W';
  const reduceMotion = useMemo(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    [],
  );

  // Real background loading: these promises drive the milestones. Failures
  // settle too so the splash never gets stuck.
  useEffect(() => {
    let cancelled = false;
    const mark = (index: number) => {
      if (cancelled) return;
      setTaskDone((prev) => {
        if (prev[index]) return prev;
        const next = [...prev];
        next[index] = true;
        return next;
      });
    };

    api<any>('/saas/entitlements')
      .then((res) => registerFeatureCatalogue(res?.catalogue))
      .catch(() => undefined)
      .finally(() => mark(0));

    useBranchStore
      .getState()
      .fetchBranches()
      .catch(() => undefined)
      .finally(() => mark(1));

    if (state.tenantStatus === 'trial_pending_payment') {
      api<any>('/saas/my-subscription')
        .then(() => api<any>('/saas/plans').catch(() => null))
        .catch(() => undefined)
        .finally(() => mark(2));
    } else {
      Promise.allSettled([
        api<any>('/vehicles?page=1&limit=1'),
        api<any>('/bookings?page=1&limit=1'),
        api<any>('/packages?limit=1'),
      ])
        .catch(() => undefined)
        .finally(() => mark(2));
    }

    api<any>('/notifications?limit=5')
      .catch(() => undefined)
      .finally(() => mark(3));

    return () => {
      cancelled = true;
    };
  }, [state.tenantStatus]);

  const allTasksDone = taskDone.every(Boolean);
  const currentIndex = useMemo(() => {
    const idx = MILESTONES.findIndex((_, index) => !(taskDone[index] && elapsed >= (index + 1) * MILESTONE_MS));
    return idx === -1 ? MILESTONES.length : idx;
  }, [elapsed, taskDone]);

  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Date.now() - started), 80);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (finishedRef.current) return;
    if (elapsed >= MIN_DURATION_MS && allTasksDone) {
      finishedRef.current = true;
      void onboardingApi
        .splashSeen()
        .catch(() => undefined)
        .finally(() => onDoneRef.current());
    }
  }, [elapsed, allTasksDone]);

  const finishEarly = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    void onboardingApi
      .splashSeen()
      .catch(() => undefined)
      .finally(() => onDoneRef.current());
  };

  const progress = Math.min(97, Math.round((elapsed / MIN_DURATION_MS) * 100));
  const skipReady = elapsed >= SKIP_AFTER_MS;
  const radius = 62;
  const circumference = 2 * Math.PI * radius;

  return (
    <div
      className="fixed inset-0 z-[300] flex flex-col overflow-hidden bg-[#070b1a] text-white"
      role="status"
      aria-live="polite"
      aria-label="Setting up your workspace"
      data-testid="workspace-setup-splash"
    >
      {/* Ambient background */}
      <div className="pointer-events-none absolute inset-0">
        <motion.div
          className="absolute -left-24 -top-24 h-[28rem] w-[28rem] rounded-full bg-indigo-500/30 blur-3xl"
          animate={reduceMotion ? undefined : { x: [0, 40, 0], y: [0, 30, 0], scale: [1, 1.08, 1] }}
          transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute -bottom-32 -right-16 h-[30rem] w-[30rem] rounded-full bg-teal-400/20 blur-3xl"
          animate={reduceMotion ? undefined : { x: [0, -30, 0], y: [0, -20, 0], scale: [1, 1.05, 1] }}
          transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute left-1/3 top-1/4 h-72 w-72 rounded-full bg-fuchsia-500/10 blur-3xl"
          animate={reduceMotion ? undefined : { opacity: [0.5, 0.9, 0.5] }}
          transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
        />
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(to right, white 1px, transparent 1px), linear-gradient(to bottom, white 1px, transparent 1px)',
            backgroundSize: '56px 56px',
          }}
        />
      </div>

      <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-5 py-10">
        <motion.div
          initial={{ opacity: 0, y: 14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.6, ease: 'easeOut' }}
          className="flex w-full max-w-3xl flex-col items-center text-center"
        >
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-indigo-200 backdrop-blur">
            <Sparkles className="h-3.5 w-3.5" />
            Workspace setup
          </div>

          <div className="relative mb-7 flex h-40 w-40 items-center justify-center">
            <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 160 160" aria-hidden="true">
              <circle cx="80" cy="80" r={radius} fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth="6" />
              <motion.circle
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke="url(#setupGradient)"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={circumference - (circumference * progress) / 100}
                transition={{ ease: 'linear', duration: 0.1 }}
              />
              <defs>
                <linearGradient id="setupGradient" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#818cf8" />
                  <stop offset="55%" stopColor="#38bdf8" />
                  <stop offset="100%" stopColor="#2dd4bf" />
                </linearGradient>
              </defs>
            </svg>
            <motion.div
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.15, type: 'spring', stiffness: 170, damping: 16 }}
              className="flex h-24 w-24 items-center justify-center rounded-[1.75rem] border border-white/15 bg-gradient-to-br from-indigo-500 via-blue-500 to-teal-400 text-3xl font-black text-white shadow-2xl shadow-indigo-950/60"
            >
              {allTasksDone && elapsed >= MIN_DURATION_MS ? <Check className="h-10 w-10" /> : initial}
            </motion.div>
          </div>

          <h1 className="max-w-2xl text-balance text-3xl font-bold tracking-tight sm:text-4xl">
            Setting up {companyName}
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-indigo-100/75 sm:text-base">
            Your business, fleet and rental packages are saved. We are preparing your workspace and dashboard for
            the first time.
          </p>

          {/* Milestones */}
          <div className="mt-9 w-full max-w-xl space-y-2.5 text-left">
            {MILESTONES.map((milestone, index) => {
              const done = taskDone[index] && elapsed >= (index + 1) * MILESTONE_MS;
              const active = !done && index === Math.min(currentIndex, MILESTONES.length - 1);
              return (
                <motion.div
                  key={milestone.title}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.15 + index * 0.08 }}
                  className={`flex items-center gap-3 rounded-2xl border px-4 py-3 transition-colors ${
                    done
                      ? 'border-teal-300/20 bg-teal-400/[0.08]'
                      : active
                        ? 'border-indigo-300/30 bg-white/[0.08]'
                        : 'border-white/5 bg-white/[0.03]'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                      done
                        ? 'border-teal-300/40 bg-teal-400/20 text-teal-200'
                        : active
                          ? 'border-indigo-300/40 bg-indigo-400/20 text-indigo-100'
                          : 'border-white/10 bg-white/5 text-white/40'
                    }`}
                  >
                    {done ? (
                      <Check className="h-4 w-4" />
                    ) : active ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-sm font-semibold ${done || active ? 'text-white' : 'text-white/45'}`}>
                      {milestone.title}
                    </span>
                    <span className="block text-xs text-indigo-100/50">{milestone.detail}</span>
                  </span>
                  <AnimatePresence>
                    {done && (
                      <motion.span
                        initial={{ opacity: 0, scale: 0.8 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className="text-[10px] font-bold uppercase tracking-wider text-teal-300"
                      >
                        Done
                      </motion.span>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
          </div>

          <div className="mt-8 flex w-full max-w-xl items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-400 via-sky-400 to-teal-300 transition-[width] duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="w-10 text-right text-xs font-semibold tabular-nums text-indigo-100/70">{progress}%</span>
          </div>

          <button
            type="button"
            onClick={finishEarly}
            disabled={!skipReady}
            className="mt-6 rounded-full border border-white/15 px-5 py-2 text-xs font-semibold text-white/80 transition hover:border-white/30 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {skipReady ? 'Skip animation' : 'Skip in a moment…'}
          </button>
          <p className="mt-3 text-[11px] text-indigo-100/45">
            This setup animation plays only once. Your dashboard opens automatically.
          </p>
        </motion.div>
      </div>
    </div>
  );
}
