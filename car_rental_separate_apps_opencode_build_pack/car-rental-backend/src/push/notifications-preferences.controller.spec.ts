import { ForbiddenException } from '@nestjs/common';
import { UnifiedNotificationPreferencesController } from './notifications-preferences.controller';

describe('UnifiedNotificationPreferencesController (Phase 2)', () => {
  it('resolves customer and captain principals for GET/PATCH /notifications/preferences', async () => {
    const preferences = {
      getMine: jest.fn(async () => ({ audience: 'customer', principalId: 'cust_1' })),
      patchMine: jest.fn(async () => ({ commuteReminders: false })),
    };
    const controller = new UnifiedNotificationPreferencesController(preferences as any);

    const customerReq = {
      pushPrincipal: { companyId: 'comp_a', principalType: 'customer', principalId: 'cust_1' },
    };
    const customer = await controller.getMine(customerReq);
    expect(customer).toMatchObject({ audience: 'customer', principalId: 'cust_1' });
    expect(preferences.getMine).toHaveBeenCalledWith('comp_a', 'customer', 'cust_1');

    const captainReq = {
      pushPrincipal: { companyId: 'comp_a', principalType: 'captain', principalId: 'rider_1' },
    };
    await controller.patchMine(captainReq, { commuteReminders: false });
    expect(preferences.patchMine).toHaveBeenCalledWith(
      'comp_a',
      'captain',
      'rider_1',
      { commuteReminders: false },
      { actorId: 'rider_1' },
    );
  });

  it('rejects missing or unsupported push principals', async () => {
    const preferences = { getMine: jest.fn(), patchMine: jest.fn() };
    const controller = new UnifiedNotificationPreferencesController(preferences as any);
    expect(() => controller.getMine({})).toThrow(ForbiddenException);
    expect(() =>
      controller.patchMine(
        { pushPrincipal: { companyId: 'comp_a', principalType: 'staff', principalId: 'u_1' } },
        {},
      ),
    ).toThrow(ForbiddenException);
  });
});
