/**
 * Plain-English feature labels populated from the backend single feature
 * catalogue (`GET /saas/entitlements` / SuperAdmin matrix payloads). Before
 * the first payload arrives, keys are humanised so internal identifiers are
 * never shown to end users.
 */

export type FeatureCatalogueFeature = {
  key: string;
  label: string;
  description?: string;
  category?: string;
};

export type FeatureCatalogueLimit = {
  key: string;
  label: string;
  hint?: string;
  unlimited?: boolean;
  overrideKey?: string;
  usageKey?: string;
};

export type FeatureCataloguePayload = {
  version?: number;
  features: FeatureCatalogueFeature[];
  limits: FeatureCatalogueLimit[];
};

const labels = new Map<string, string>();
let catalogue: FeatureCataloguePayload | null = null;

export function registerFeatureCatalogue(payload?: Partial<FeatureCataloguePayload> | null): void {
  if (!payload || !Array.isArray(payload.features) || payload.features.length === 0) return;
  const features = payload.features.filter(
    (feature): feature is FeatureCatalogueFeature =>
      Boolean(feature && typeof feature.key === 'string' && typeof feature.label === 'string'),
  );
  const limits = Array.isArray(payload.limits)
    ? payload.limits.filter(
        (limit): limit is FeatureCatalogueLimit => Boolean(limit && typeof limit.key === 'string'),
      )
    : [];
  catalogue = { version: payload.version, features, limits };
  for (const feature of features) labels.set(feature.key, feature.label);
}

export function getFeatureCatalogue(): FeatureCataloguePayload | null {
  return catalogue;
}

function humanizeFeatureKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (char) => char.toUpperCase());
}

export function featureLabel(key?: string): string {
  if (!key) return 'This feature';
  return labels.get(key) || humanizeFeatureKey(key);
}
