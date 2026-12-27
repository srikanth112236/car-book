import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';

const STORAGE_KEY = 'kwiqdo_home_display_prefs_v2';

export type HomeSectionKey = 'promo_banners' | 'rebook' | 'savings' | 'explore';

export const DEFAULT_SECTION_ORDER: readonly HomeSectionKey[] = [
  'promo_banners',
  'rebook',
  'savings',
  'explore',
];

export type HomeDisplayPrefs = {
  showPromoBanners: boolean;
  showRebook: boolean;
  showSavings: boolean;
  showExplore: boolean;
  order: HomeSectionKey[];
};

export const DEFAULT_HOME_DISPLAY_PREFS: HomeDisplayPrefs = {
  showPromoBanners: true,
  showRebook: true,
  showSavings: true,
  showExplore: true,
  order: [...DEFAULT_SECTION_ORDER],
};

let cachedPrefs: HomeDisplayPrefs | null = null;
const listeners = new Set<(prefs: HomeDisplayPrefs) => void>();

function normalizeOrder(rawOrder: unknown): HomeSectionKey[] {
  const valid = new Set<HomeSectionKey>(DEFAULT_SECTION_ORDER);
  const out: HomeSectionKey[] = [];
  if (Array.isArray(rawOrder)) {
    for (const item of rawOrder) {
      if (typeof item === 'string' && valid.has(item as HomeSectionKey)) {
        const key = item as HomeSectionKey;
        if (!out.includes(key)) out.push(key);
      }
    }
  }
  for (const key of DEFAULT_SECTION_ORDER) {
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

function normalize(raw: Partial<HomeDisplayPrefs> | null | undefined): HomeDisplayPrefs {
  return {
    showPromoBanners: raw?.showPromoBanners !== false,
    showRebook: raw?.showRebook !== false,
    showSavings: raw?.showSavings !== false,
    showExplore: raw?.showExplore !== false,
    order: normalizeOrder(raw?.order),
  };
}

export function isSectionEnabled(prefs: HomeDisplayPrefs, key: HomeSectionKey): boolean {
  switch (key) {
    case 'promo_banners':
      return prefs.showPromoBanners;
    case 'rebook':
      return prefs.showRebook;
    case 'savings':
      return prefs.showSavings;
    case 'explore':
      return prefs.showExplore;
  }
}

export function withSectionEnabled(
  prefs: HomeDisplayPrefs,
  key: HomeSectionKey,
  enabled: boolean,
): HomeDisplayPrefs {
  switch (key) {
    case 'promo_banners':
      return { ...prefs, showPromoBanners: enabled };
    case 'rebook':
      return { ...prefs, showRebook: enabled };
    case 'savings':
      return { ...prefs, showSavings: enabled };
    case 'explore':
      return { ...prefs, showExplore: enabled };
  }
}

export function moveSection(
  order: readonly HomeSectionKey[],
  key: HomeSectionKey,
  direction: -1 | 1,
): HomeSectionKey[] {
  const next = [...order];
  const idx = next.indexOf(key);
  if (idx < 0) return next;
  const swapIdx = idx + direction;
  if (swapIdx < 0 || swapIdx >= next.length) return next;
  const tmp = next[idx];
  next[idx] = next[swapIdx];
  next[swapIdx] = tmp;
  return next;
}

export async function loadHomeDisplayPrefs(): Promise<HomeDisplayPrefs> {
  if (cachedPrefs) return cachedPrefs;
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (raw) {
      cachedPrefs = normalize(JSON.parse(raw) as Partial<HomeDisplayPrefs>);
      return cachedPrefs;
    }
  } catch {
    // Fallback to defaults if storage unavailable.
  }
  cachedPrefs = { ...DEFAULT_HOME_DISPLAY_PREFS, order: [...DEFAULT_SECTION_ORDER] };
  return cachedPrefs;
}

export async function saveHomeDisplayPrefs(next: HomeDisplayPrefs): Promise<HomeDisplayPrefs> {
  const normalized = normalize(next);
  cachedPrefs = normalized;
  listeners.forEach((fn) => fn(normalized));
  try {
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Keep in-memory update even if persistence fails.
  }
  return normalized;
}

export function useHomeDisplayPrefs(): HomeDisplayPrefs {
  const [prefs, setPrefs] = useState<HomeDisplayPrefs>(
    () => cachedPrefs ?? DEFAULT_HOME_DISPLAY_PREFS,
  );

  useEffect(() => {
    let active = true;
    const onChange = (next: HomeDisplayPrefs) => {
      if (active) setPrefs(next);
    };
    listeners.add(onChange);
    void loadHomeDisplayPrefs().then((loaded) => {
      if (active) setPrefs(loaded);
    });
    return () => {
      active = false;
      listeners.delete(onChange);
    };
  }, []);

  return prefs;
}
