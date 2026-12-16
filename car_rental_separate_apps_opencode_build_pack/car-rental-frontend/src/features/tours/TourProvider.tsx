import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { TOURS, getTourById, getTourForPath, type TourDefinition, type TourStep } from './tours';
import { TourOverlay } from './TourOverlay';

type ProgressRow = {
  tourId: string;
  status: 'completed' | 'dismissed';
  completedAt?: string | null;
  dismissedAt?: string | null;
};

type ProgressResponse = {
  autoDisabled: boolean;
  progress: ProgressRow[];
};

type TourContextValue = {
  activeTour: TourDefinition | null;
  stepIndex: number;
  currentStep: TourStep | null;
  currentPageTour: TourDefinition | null;
  tours: TourDefinition[];
  startTour: (tourId: string) => void;
  nextStep: () => void;
  prevStep: () => void;
  skipTour: () => void;
  autoDisabled: boolean;
  setAutoDisabled: (value: boolean) => Promise<void>;
  resetTour: (tourId: string) => Promise<void>;
  resetAllTours: () => Promise<void>;
};

const TourContext = createContext<TourContextValue | null>(null);

export function useTour(): TourContextValue {
  const context = useContext(TourContext);
  if (!context) {
    throw new Error('useTour must be used inside a TourProvider');
  }
  return context;
}

export function TourProvider({
  children,
  autoStartEnabled = true,
}: {
  children: ReactNode;
  autoStartEnabled?: boolean;
}) {
  const location = useLocation();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const [activeTourId, setActiveTourId] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [localHandled, setLocalHandled] = useState<Set<string>>(() => new Set());
  const [autoDisabledLocal, setAutoDisabledLocal] = useState<boolean | null>(null);
  const lastPathRef = useRef(location.pathname);

  const identityKey = `${user?._id || 'anon'}:${user?.activeCompanyId || user?.companyId || 'anon'}`;
  const progressKey = useMemo(() => ['tours', 'progress', identityKey] as const, [identityKey]);
  const progressQuery = useQuery({
    queryKey: progressKey,
    queryFn: () => api<ProgressResponse>('/tours/progress'),
    enabled: Boolean(user?._id),
    staleTime: 30_000,
    retry: 0,
  });
  const progressData = progressQuery.data;

  const autoDisabled = autoDisabledLocal ?? Boolean(progressData?.autoDisabled);
  const handledIds = useMemo(() => {
    const set = new Set<string>(localHandled);
    for (const row of progressData?.progress || []) set.add(row.tourId);
    return set;
  }, [localHandled, progressData]);

  const activeTour = activeTourId ? getTourById(activeTourId) : null;
  const currentStep = activeTour ? activeTour.steps[stepIndex] || null : null;
  const currentPageTour = getTourForPath(location.pathname);

  // Reset tour state when the signed-in identity or workspace changes.
  const previousIdentityRef = useRef(identityKey);
  useEffect(() => {
    if (previousIdentityRef.current === identityKey) return;
    previousIdentityRef.current = identityKey;
    setLocalHandled(new Set());
    setAutoDisabledLocal(null);
    setActiveTourId(null);
    setStepIndex(0);
  }, [identityKey]);

  // Close an active tour if the user navigates to another page mid-way.
  useEffect(() => {
    if (lastPathRef.current !== location.pathname) {
      lastPathRef.current = location.pathname;
      if (activeTourId) {
        setActiveTourId(null);
        setStepIndex(0);
      }
    }
  }, [location.pathname, activeTourId]);

  const openTour = useCallback((tourId: string) => {
    const tour = getTourById(tourId);
    if (!tour) return;
    setActiveTourId(tour.id);
    setStepIndex(0);
  }, []);

  const startTour = useCallback((tourId: string) => {
    openTour(tourId);
  }, [openTour]);

  const markProgress = useCallback(
    async (tourId: string, status: 'completed' | 'dismissed') => {
      setLocalHandled((prev) => {
        const next = new Set(prev);
        next.add(tourId);
        return next;
      });
      queryClient.setQueryData<ProgressResponse>(progressKey, (old) => {
        const rest = (old?.progress || []).filter((row) => row.tourId !== tourId);
        const now = new Date().toISOString();
        return {
          autoDisabled: old?.autoDisabled ?? false,
          progress: [
            ...rest,
            {
              tourId,
              status,
              completedAt: status === 'completed' ? now : null,
              dismissedAt: status === 'dismissed' ? now : null,
            },
          ],
        };
      });
      try {
        await api(`/tours/${encodeURIComponent(tourId)}/${status === 'completed' ? 'complete' : 'dismiss'}`, {
          method: 'POST',
        });
      } catch {
        // Progress is best-effort on the client; local state already prevents repeat popups.
      }
    },
    [progressKey, queryClient],
  );

  const closeActive = useCallback(
    (status: 'completed' | 'dismissed') => {
      if (activeTourId) void markProgress(activeTourId, status);
      setActiveTourId(null);
      setStepIndex(0);
    },
    [activeTourId, markProgress],
  );

  const nextStep = useCallback(() => {
    if (!activeTour) return;
    if (stepIndex >= activeTour.steps.length - 1) {
      closeActive('completed');
      return;
    }
    setStepIndex((index) => index + 1);
  }, [activeTour, stepIndex, closeActive]);

  const prevStep = useCallback(() => {
    setStepIndex((index) => Math.max(0, index - 1));
  }, []);

  const skipTour = useCallback(() => {
    closeActive('dismissed');
  }, [closeActive]);

  const setAutoDisabled = useCallback(
    async (value: boolean) => {
      setAutoDisabledLocal(value);
      queryClient.setQueryData<ProgressResponse>(progressKey, (old) => ({
        autoDisabled: value,
        progress: old?.progress || [],
      }));
      try {
        await api('/tours/preferences', { method: 'PATCH', body: { autoDisabled: value } });
      } catch {
        setAutoDisabledLocal(null);
        void queryClient.invalidateQueries({ queryKey: progressKey });
        throw new Error('Could not save tour preference');
      }
    },
    [progressKey, queryClient],
  );

  const resetTour = useCallback(
    async (tourId: string) => {
      setLocalHandled((prev) => {
        const next = new Set(prev);
        next.delete(tourId);
        return next;
      });
      queryClient.setQueryData<ProgressResponse>(progressKey, (old) => ({
        autoDisabled: old?.autoDisabled ?? false,
        progress: (old?.progress || []).filter((row) => row.tourId !== tourId),
      }));
      try {
        await api(`/tours/${encodeURIComponent(tourId)}/reset`, { method: 'POST' });
      } catch {
        // Local reset already reflects in this session.
      }
    },
    [progressKey, queryClient],
  );

  const resetAllTours = useCallback(async () => {
    setLocalHandled(new Set());
    setActiveTourId(null);
    setStepIndex(0);
    queryClient.setQueryData<ProgressResponse>(progressKey, (old) => ({
      autoDisabled: old?.autoDisabled ?? false,
      progress: [],
    }));
    try {
      await api('/tours/reset-all', { method: 'POST' });
    } catch {
      // Best-effort; local progress is cleared for this session.
    }
  }, [progressKey, queryClient]);

  // Automation guard keeps the existing browser test suite free of auto-tour
  // overlays. A test that wants to exercise tours opts in via sessionStorage.
  const automation = useMemo(
    () => typeof navigator !== 'undefined' && Boolean((navigator as any).webdriver),
    [],
  );
  const forcedForTests = useMemo(() => {
    try {
      return typeof window !== 'undefined' && (
        sessionStorage.getItem('__e2e_tours__') === '1' || window.location.search.includes('tours=1')
      );
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (!autoStartEnabled || autoDisabled || !currentPageTour || !user?._id) return;
    if (!progressData) return;
    if (activeTourId || handledIds.has(currentPageTour.id)) return;
    if (automation && !forcedForTests) return;
    const delay = automation ? 300 : 1100;
    const timer = window.setTimeout(() => {
      openTour(currentPageTour.id);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    autoStartEnabled,
    autoDisabled,
    currentPageTour,
    user?._id,
    progressData,
    activeTourId,
    handledIds,
    automation,
    forcedForTests,
    openTour,
    location.pathname,
  ]);

  const value = useMemo<TourContextValue>(
    () => ({
      activeTour,
      stepIndex,
      currentStep,
      currentPageTour,
      tours: TOURS,
      startTour,
      nextStep,
      prevStep,
      skipTour,
      autoDisabled,
      setAutoDisabled,
      resetTour,
      resetAllTours,
    }),
    [
      activeTour,
      stepIndex,
      currentStep,
      currentPageTour,
      startTour,
      nextStep,
      prevStep,
      skipTour,
      autoDisabled,
      setAutoDisabled,
      resetTour,
      resetAllTours,
    ],
  );

  return (
    <TourContext.Provider value={value}>
      {children}
      <TourOverlay />
    </TourContext.Provider>
  );
}
