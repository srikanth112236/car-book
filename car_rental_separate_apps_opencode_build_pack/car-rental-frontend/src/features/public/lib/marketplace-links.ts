import { useParams } from 'react-router-dom';

/**
 * Base path for marketplace links. On tenant storefront routes
 * (`/t/:slug/marketplace`) links stay inside the tenant storefront; on the
 * global marketplace they use `/marketplace`.
 */
export function useMarketplaceBase(): string {
  const { slug } = useParams<{ slug?: string }>();
  return slug ? `/t/${encodeURIComponent(slug)}/marketplace` : '/marketplace';
}
