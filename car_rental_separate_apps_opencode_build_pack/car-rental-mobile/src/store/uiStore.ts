import { create } from 'zustand';

export interface UiBanner {
  id: string;
  tier: 'T1' | 'T2' | 'T3' | 'T4';
  title: string;
  body: string;
  deepLink?: string;
}

interface UiState {
  banners: UiBanner[];
  pendingDeepLink: string | null;
  activeRideSheetIndex: number;
  enqueueBanner: (banner: UiBanner) => void;
  dismissBanner: (id: string) => void;
  setPendingDeepLink: (link: string | null) => void;
  setActiveRideSheetIndex: (index: number) => void;
  resetUi: () => void;
}

/**
 * Tiny ephemeral UI store ONLY.
 * Server state (rides, quotes, payments, passes, inbox) lives in TanStack Query.
 */
export const useUiStore = create<UiState>((set) => ({
  banners: [],
  pendingDeepLink: null,
  activeRideSheetIndex: 0,
  enqueueBanner: (banner) =>
    set((state) => {
      if (state.banners.some((b) => b.id === banner.id)) return state;
      const next = [...state.banners, banner];
      // Keep at most 3 queued items so alerts never stack infinitely.
      return { banners: next.slice(-3) };
    }),
  dismissBanner: (id) =>
    set((state) => ({ banners: state.banners.filter((b) => b.id !== id) })),
  setPendingDeepLink: (pendingDeepLink) => set({ pendingDeepLink }),
  setActiveRideSheetIndex: (activeRideSheetIndex) => set({ activeRideSheetIndex }),
  resetUi: () => set({ banners: [], pendingDeepLink: null, activeRideSheetIndex: 0 }),
}));
