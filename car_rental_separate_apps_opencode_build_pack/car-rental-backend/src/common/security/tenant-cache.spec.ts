import { invalidateTenantCache, tenantCache } from './tenant-cache';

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
});
