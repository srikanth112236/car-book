import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearEntitlementCache,
  entitlementCacheKey,
  getCachedEntitlements,
  getEntitlementRevision,
  notifyEntitlementsChanged,
  setCachedEntitlements,
  subscribeEntitlementRevision,
} from './entitlements-cache';

describe('entitlements cache', () => {
  beforeEach(() => clearEntitlementCache());

  it('scopes entries by company and branch', () => {
    const globalKey = entitlementCacheKey('comp1', '');
    const branchKey = entitlementCacheKey('comp1', 'branch1');
    expect(globalKey).toBe('comp1:all');
    expect(branchKey).toBe('comp1:branch1');
    expect(globalKey).not.toBe(branchKey);

    setCachedEntitlements(globalKey, { features: { dispatchDriverDuty: true } });
    setCachedEntitlements(branchKey, { features: { dispatchDriverDuty: false } });
    expect(getCachedEntitlements(globalKey)?.features?.dispatchDriverDuty).toBe(true);
    expect(getCachedEntitlements(branchKey)?.features?.dispatchDriverDuty).toBe(false);
  });

  it('clears every cached company and branch entry on session change', () => {
    setCachedEntitlements('comp1:all', { features: { crmBookings: true } });
    setCachedEntitlements('comp1:branch1', { features: { crmBookings: false } });
    setCachedEntitlements('comp2:all', { features: { crmBookings: true } });
    clearEntitlementCache();
    expect(getCachedEntitlements('comp1:all')).toBeUndefined();
    expect(getCachedEntitlements('comp1:branch1')).toBeUndefined();
    expect(getCachedEntitlements('comp2:all')).toBeUndefined();
  });

  it('notifies active entitlement consumers when live invalidation arrives', () => {
    let notifications = 0;
    const unsubscribe = subscribeEntitlementRevision(() => {
      notifications += 1;
    });
    setCachedEntitlements('comp1:all', { features: { crmBookings: true } });
    const before = getEntitlementRevision();
    notifyEntitlementsChanged();
    expect(getEntitlementRevision()).toBe(before + 1);
    expect(getCachedEntitlements('comp1:all')).toBeUndefined();
    expect(notifications).toBe(1);
    unsubscribe();
    notifyEntitlementsChanged();
    expect(notifications).toBe(1);
  });
});
