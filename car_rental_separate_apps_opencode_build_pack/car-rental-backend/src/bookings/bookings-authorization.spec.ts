import { Reflector } from '@nestjs/core';
import { BookingsController } from './bookings.controller';
import { SaasTenantBillingController } from '../saas-billing/saas-tenant-billing.controller';
import { PERMISSIONS_KEY } from '../common/decorators/auth.decorators';

const reflector = new Reflector();
const perms = (target: any, key: string) => reflector.get<string[]>(PERMISSIONS_KEY, target[key]);

describe('sensitive endpoint authorization metadata', () => {
  it('guards fleet reassignment with drivers.assign', () => {
    expect(perms(BookingsController.prototype, 'assign')).toEqual(['drivers.assign']);
  });

  it('guards staff contract signing with bookings.edit', () => {
    expect(perms(BookingsController.prototype, 'signContract')).toEqual(['bookings.edit']);
  });

  it('guards every SaaS billing mutation with settings.manage', () => {
    for (const key of [
      'updateOnboarding',
      'createChangeOrder',
      'applyChangeOrder',
      'recordDunning',
      'initiateTrialFee',
      'verifyTrialFee',
      'createPlanCheckout',
      'verifyPlanPayment',
      'completeOnboarding',
      'checkLifecycle',
    ]) {
      expect(perms(SaasTenantBillingController.prototype, key)).toEqual(['settings.manage']);
    }
  });
});
