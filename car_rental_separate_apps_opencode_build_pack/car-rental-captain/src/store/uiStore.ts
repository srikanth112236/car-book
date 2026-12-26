import { create } from 'zustand';

export interface CaptainBanner {
  id: string;
  tier: 'T1' | 'T2' | 'T3' | 'T4';
  title: string;
  body: string;
}

interface CaptainUiState {
  banners: CaptainBanner[];
  activeOfferId: string | null;
  enqueueBanner: (banner: CaptainBanner) => void;
  dismissBanner: (id: string) => void;
  setActiveOfferId: (offerId: string | null) => void;
  resetUi: () => void;
}

/** Tiny ephemeral UI store ONLY. Server state lives in TanStack Query. */
export const useCaptainUiStore = create<CaptainUiState>((set) => ({
  banners: [],
  activeOfferId: null,
  enqueueBanner: (banner) =>
    set((state) => {
      if (state.banners.some((b) => b.id === banner.id)) return state;
      return { banners: [...state.banners, banner].slice(-3) };
    }),
  dismissBanner: (id) =>
    set((state) => ({ banners: state.banners.filter((b) => b.id !== id) })),
  setActiveOfferId: (activeOfferId) => set({ activeOfferId }),
  resetUi: () => set({ banners: [], activeOfferId: null }),
}));
