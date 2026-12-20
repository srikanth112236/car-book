import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { DeliveryRealtimeModule } from '../realtime/delivery-realtime.module';
import { DeliveryRidersModule } from '../riders/delivery-riders.module';
import { RiderDevice, RiderDeviceSchema } from '../riders/schemas/rider-device.schema';
import { DeliveryDeviceController } from './delivery-device.controller';
import { DeliveryDeviceService } from './delivery-device.service';
import { DeliveryRiderReminderService } from './delivery-rider-reminder.service';
import { RiderNotificationController } from './rider-notification.controller';
import {
  RiderNotification,
  RiderNotificationSchema,
} from './schemas/rider-notification.schema';
import {
  DELIVERY_MESSAGING_TRANSPORT,
  createDeliveryMessagingTransport,
} from './delivery-messaging.transport';
import { DeliveryNotificationService } from './delivery-notification.service';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: RiderDevice.name, schema: RiderDeviceSchema },
      { name: RiderNotification.name, schema: RiderNotificationSchema },
    ]),
    DeliveryProvidersModule,
    DeliveryRealtimeModule,
    DeliveryRidersModule,
    DeliveryIdempotencyModule,
  ],
  controllers: [DeliveryDeviceController, RiderNotificationController],
  providers: [
    DeliveryDeviceService,
    DeliveryNotificationService,
    DeliveryRiderReminderService,
    {
      provide: DELIVERY_MESSAGING_TRANSPORT,
      useFactory: () => createDeliveryMessagingTransport(process.env),
    },
  ],
  exports: [DeliveryDeviceService, DeliveryNotificationService, DeliveryRiderReminderService],
})
export class DeliveryNotificationsModule {}
