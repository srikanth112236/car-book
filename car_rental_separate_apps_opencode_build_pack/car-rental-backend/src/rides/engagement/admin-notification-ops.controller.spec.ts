import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { AdminNotificationOpsController } from './admin-notification-ops.controller';

describe('AdminNotificationOpsController (Phase 6 admin ops)', () => {
  function build() {
    const ops = {
      getHealth: jest.fn(async (options: any) => ({ ok: true, options, kind: 'health' })),
      getDeliveries: jest.fn(async (options: any) => ({ ok: true, options, kind: 'deliveries' })),
      getRollout: jest.fn(async (options: any) => ({ ok: true, options, kind: 'rollout' })),
    };
    const controller = new AdminNotificationOpsController(ops as any);
    return { controller, ops };
  }

  const tenantAdmin = { companyId: 'comp_a', sub: 'admin_a', isPlatformSuperAdmin: false } as any;
  const platformAdmin = { companyId: '', sub: 'super_1', isPlatformSuperAdmin: true } as any;

  it('wires the admin ops routes under notifications.manage with GET metadata', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AdminNotificationOpsController)).toBe(
      'admin/engagement/notifications',
    );
    expect(Reflect.getMetadata(PERMISSIONS_KEY, AdminNotificationOpsController)).toEqual([
      'notifications.manage',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, AdminNotificationOpsController.prototype.health)).toBe(
      'health',
    );
    expect(Reflect.getMetadata(PATH_METADATA, AdminNotificationOpsController.prototype.deliveries)).toBe(
      'deliveries',
    );
    expect(Reflect.getMetadata(PATH_METADATA, AdminNotificationOpsController.prototype.rollout)).toBe(
      'rollout',
    );
    for (const method of ['health', 'deliveries', 'rollout'] as const) {
      expect(
        Reflect.getMetadata(METHOD_METADATA, AdminNotificationOpsController.prototype[method]),
      ).toBe(RequestMethod.GET);
    }
  });

  it('forces tenant scope for tenant admins and validates the health window', async () => {
    const { controller, ops } = build();
    await controller.health(tenantAdmin, 'comp_b', '30', 'true');
    expect(ops.getHealth).toHaveBeenCalledWith({
      companyId: 'comp_a',
      windowMinutes: 30,
      refresh: true,
    });

    await controller.health(tenantAdmin);
    expect(ops.getHealth).toHaveBeenLastCalledWith({ companyId: 'comp_a' });

    expect(() => controller.health(tenantAdmin, undefined, '1')).toThrow(BadRequestException);
    expect(() => controller.health(tenantAdmin, undefined, 'abc')).toThrow(BadRequestException);
    try {
      controller.health(tenantAdmin, undefined, '9999');
    } catch (error: any) {
      expect(error.getResponse()).toMatchObject({
        code: 'NOTIFICATION_OPS_INVALID_QUERY',
      });
    }

    const noTenant = { ...tenantAdmin, companyId: '' };
    expect(() => controller.health(noTenant)).toThrow(ForbiddenException);
    expect(() => controller.rollout(noTenant)).toThrow(ForbiddenException);
    expect(() => controller.deliveries(noTenant, {})).toThrow(ForbiddenException);
  });

  it('lets platform superadmins filter by optional companyId and scope delivery triage', async () => {
    const { controller, ops } = build();
    await controller.health(platformAdmin, 'comp_b', undefined, 'false');
    expect(ops.getHealth).toHaveBeenCalledWith({ companyId: 'comp_b' });

    await controller.health(platformAdmin);
    expect(ops.getHealth).toHaveBeenLastCalledWith({ companyId: undefined });

    await controller.rollout(platformAdmin, 'comp_b');
    expect(ops.getRollout).toHaveBeenCalledWith({ companyId: 'comp_b' });

    await controller.deliveries(tenantAdmin, {
      companyId: 'comp_b',
      event: 'ride.booked',
      status: 'failed',
      page: '2',
      limit: '10',
    });
    expect(ops.getDeliveries).toHaveBeenCalledWith({
      companyId: 'comp_a',
      event: 'ride.booked',
      status: 'failed',
      page: '2',
      limit: '10',
    });

    await controller.deliveries(platformAdmin, {
      companyId: 'comp_b',
      channel: 'push',
    });
    expect(ops.getDeliveries).toHaveBeenLastCalledWith({
      companyId: 'comp_b',
      channel: 'push',
    });

    await controller.deliveries(platformAdmin, { channel: 'inbox' });
    expect(ops.getDeliveries).toHaveBeenLastCalledWith({
      companyId: undefined,
      channel: 'inbox',
    });
  });
});
