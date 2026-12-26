import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushController } from './push.controller';
import { PushDevicesController, PushDevicePrincipalGuard } from './push-devices.controller';
import { PushDevicesService } from './push-devices.service';
import { SuperadminPushController } from './superadmin-push.controller';
import {
  PushSubscription,
  PushSubscriptionSchema,
} from './schemas/push-subscription.schema';
import { PushDevice, PushDeviceSchema } from './schemas/push-device.schema';
import {
  NotificationPreference,
  NotificationPreferenceSchema,
} from './schemas/notification-preference.schema';
import { NotificationPreferencesService } from './notification-preferences.service';
import {
  RiderNotificationPreferencesController,
  CustomerNotificationPreferencesController,
} from './notification-preferences.controller';
import { UnifiedNotificationPreferencesController } from './notifications-preferences.controller';
import { WebPushService } from './web-push.service';
import { MessagingModule } from '../messaging/messaging.module';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';
import { RidesRealtimeModule } from '../rides/realtime/rides-realtime.module';
import {
  InAppNotification,
  InAppNotificationSchema,
} from '../rides/engagement/schemas/in-app-notification.schema';
import {
  NotificationDelivery,
  NotificationDeliverySchema,
} from './schemas/notification-delivery.schema';
import { FirebasePushProvider } from './firebase-push.provider';
import { NotificationDispatchService } from './notification-dispatch.service';
import { NotificationObservabilityService } from './notification-observability.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PushSubscription.name, schema: PushSubscriptionSchema },
      { name: PushDevice.name, schema: PushDeviceSchema },
      { name: NotificationPreference.name, schema: NotificationPreferenceSchema },
      { name: InAppNotification.name, schema: InAppNotificationSchema },
      { name: NotificationDelivery.name, schema: NotificationDeliverySchema },
    ]),
    MessagingModule,
    RidesRealtimeModule,
  ],
  providers: [
    WebPushService,
    PushDevicesService,
    PushDevicePrincipalGuard,
    SuperAdminGuard,
    NotificationPreferencesService,
    FirebasePushProvider,
    NotificationDispatchService,
    NotificationObservabilityService,
  ],
  controllers: [
    PushController,
    PushDevicesController,
    SuperadminPushController,
    RiderNotificationPreferencesController,
    CustomerNotificationPreferencesController,
    UnifiedNotificationPreferencesController,
  ],
  exports: [
    WebPushService,
    PushDevicesService,
    NotificationPreferencesService,
    PushDevicePrincipalGuard,
    FirebasePushProvider,
    NotificationDispatchService,
    NotificationObservabilityService,
  ],
})
export class PushModule {}
