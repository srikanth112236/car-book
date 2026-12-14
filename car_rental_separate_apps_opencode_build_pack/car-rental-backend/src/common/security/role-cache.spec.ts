import { invalidateRoleCache, registerRoleCachePublisher, roleCache } from './role-cache';

describe('role cache invalidation', () => {
  it('clears cached roles and notifies the shared publisher', () => {
    const publish = jest.fn();
    registerRoleCachePublisher(publish);
    roleCache.set('company_test:1:role_a', [{ permissions: ['drivers.view'] }]);
    expect(roleCache.get('company_test:1:role_a')).toBeDefined();

    invalidateRoleCache();

    expect(roleCache.get('company_test:1:role_a')).toBeUndefined();
    expect(publish).toHaveBeenCalledTimes(1);
    registerRoleCachePublisher(() => undefined);
  });
});
