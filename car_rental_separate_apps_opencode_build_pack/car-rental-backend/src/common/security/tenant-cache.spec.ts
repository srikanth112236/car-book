import { applyTenantCacheInvalidation, invalidateTenantCache, onTenantCacheInvalidated, tenantCache } from './tenant-cache';

describe('tenant cache invalidation', () => {
  it('removes a tenant immediately after invalidation', () => {
    tenantCache.set('company_test', { status: 'active' });
    expect(tenantCache.get('company_test')).toEqual({ status: 'active' });
    invalidateTenantCache('company_test');
    expect(tenantCache.get('company_test')).toBeUndefined();
  });

  it('can clear all tenants', () => {
    tenantCache.set('company_a', { status: 'active' });
    tenantCache.set('company_b', { status: 'active' });
    invalidateTenantCache();
    expect(tenantCache.get('company_a')).toBeUndefined();
    expect(tenantCache.get('company_b')).toBeUndefined();
  });

  it('notifies registered listeners with the company id and supports unsubscribe', () => {
    const seen: Array<string | undefined> = [];
    const unsubscribe = onTenantCacheInvalidated((companyId) => seen.push(companyId));
    invalidateTenantCache('company_live');
    invalidateTenantCache();
    unsubscribe();
    invalidateTenantCache('company_after_unsubscribe');
    expect(seen).toEqual(['company_live', undefined]);
  });

  it('applies cross-replica Redis invalidations to both caches and local listeners without republishing', () => {
    const seen: Array<string | undefined> = [];
    const unsubscribe = onTenantCacheInvalidated((companyId) => seen.push(companyId));
    tenantCache.set('company_remote', { status: 'active' });
    applyTenantCacheInvalidation('company_remote');
    expect(tenantCache.get('company_remote')).toBeUndefined();
    expect(seen).toEqual(['company_remote']);
    unsubscribe();
  });
});
