import { createContext, useContext } from 'react';
import type { MarketplaceStorefront } from '../api/storefront';

export type StorefrontState = {
  slug: string | null;
  storefront: MarketplaceStorefront | null;
  loading: boolean;
};

export const StorefrontContext = createContext<StorefrontState>({
  slug: null,
  storefront: null,
  loading: false,
});

export function useStorefront(): StorefrontState {
  return useContext(StorefrontContext);
}
