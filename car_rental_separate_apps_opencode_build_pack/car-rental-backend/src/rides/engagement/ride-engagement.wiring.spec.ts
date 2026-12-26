import { HTTP_CODE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RideCustomerBearerGuard } from '../security/ride-customer-auth';
import { RIDE_FEATURE_FLAG_KEY } from '../security/rides-feature-flags';
import { RideCustomerController } from '../rides/ride-customer.controller';
import { RideScheduleAliasController } from './ride-schedule-alias.controller';
import { EngagementFeedbackController } from './engagement-feedback.controller';
import { NotificationsInboxController } from './notifications-inbox.controller';
import { AdminEngagementController } from './admin-engagement.controller';
import { UnifiedNotificationPreferencesController } from '../../push/notifications-preferences.controller';
import { PushDevicePrincipalGuard } from '../../push/push-devices.controller';

describe('Phase 2 engagement API wiring', () => {
  it('wires customer last-route + schedule routes on the canonical portal controller', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideCustomerController)).toBe('portal/rides');
    expect(typeof RideCustomerController.prototype.lastRoute).toBe('function');
    expect(typeof RideCustomerController.prototype.schedule).toBe('function');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideCustomerController.prototype.schedule)).toBe(201);
    expect(Reflect.getMetadata(PATH_METADATA, RideCustomerController.prototype.lastRoute)).toBe('last-route');
    expect(Reflect.getMetadata(PATH_METADATA, RideCustomerController.prototype.schedule)).toBe('schedule');
    const interceptors = Reflect.getMetadata('__interceptors__', RideCustomerController.prototype.schedule) ?? [];
    expect(interceptors).toContain(RideIdempotencyInterceptor);
  });

  it('wires the /api/v1/rides/schedule alias with customer bearer + rides flag + idempotency', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideScheduleAliasController)).toBe('rides');
    expect(Reflect.getMetadata(PATH_METADATA, RideScheduleAliasController.prototype.schedule)).toBe('schedule');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideScheduleAliasController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(Reflect.getMetadata('__guards__', RideScheduleAliasController)).toEqual(
      expect.arrayContaining([expect.any(Function), RideCustomerBearerGuard]),
    );
    expect(Reflect.getMetadata('__interceptors__', RideScheduleAliasController)).toEqual(
      expect.arrayContaining([RideContractHeadersInterceptor]),
    );
    const methodInterceptors =
      Reflect.getMetadata('__interceptors__', RideScheduleAliasController.prototype.schedule) ?? [];
    expect(methodInterceptors).toContain(RideIdempotencyInterceptor);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideScheduleAliasController.prototype.schedule)).toBe(201);
  });

  it('wires feedback, inbox, admin and unified preferences controllers with auth guards', () => {
    expect(Reflect.getMetadata(PATH_METADATA, EngagementFeedbackController)).toBe('engagement');
    expect(Reflect.getMetadata(PATH_METADATA, EngagementFeedbackController.prototype.record)).toBe('feedback');
    expect(Reflect.getMetadata('__guards__', EngagementFeedbackController)).toEqual([PushDevicePrincipalGuard]);

    expect(Reflect.getMetadata(PATH_METADATA, NotificationsInboxController)).toBe('notifications/inbox');
    expect(typeof NotificationsInboxController.prototype.list).toBe('function');
    expect(typeof NotificationsInboxController.prototype.read).toBe('function');
    expect(typeof NotificationsInboxController.prototype.readAll).toBe('function');
    expect(Reflect.getMetadata('__guards__', NotificationsInboxController)).toEqual([
      PushDevicePrincipalGuard,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, NotificationsInboxController.prototype.read)).toBe(':id/read');
    expect(Reflect.getMetadata(PATH_METADATA, NotificationsInboxController.prototype.readAll)).toBe('read-all');

    expect(Reflect.getMetadata(PATH_METADATA, AdminEngagementController)).toBe('admin/engagement');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, AdminEngagementController)).toEqual([
      'notifications.manage',
    ]);
    expect(typeof AdminEngagementController.prototype.templates).toBe('function');
    expect(typeof AdminEngagementController.prototype.updateTemplate).toBe('function');
    expect(typeof AdminEngagementController.prototype.metrics).toBe('function');

    expect(Reflect.getMetadata(PATH_METADATA, UnifiedNotificationPreferencesController)).toBe(
      'notifications/preferences',
    );
    expect(Reflect.getMetadata('__guards__', UnifiedNotificationPreferencesController)).toEqual([
      PushDevicePrincipalGuard,
    ]);
    expect(typeof UnifiedNotificationPreferencesController.prototype.getMine).toBe('function');
    expect(typeof UnifiedNotificationPreferencesController.prototype.patchMine).toBe('function');
  });
});
