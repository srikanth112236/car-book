import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushModule } from '../../push/push.module';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { RidePushDispatcherService } from './ride-push-dispatcher.service';
import { RidePushProvider } from './ride-push.providers';
import {
  RidePushDelivery,
  RidePushDeliverySchema,
} from './schemas/ride-push-delivery.schema';

@Module({
  imports: [
    PushModule,
    MongooseModule.forFeature([
      { name: Ride.name, schema: RideSchema },
      { name: RidePushDelivery.name, schema: RidePushDeliverySchema },
    ]),
  ],
  providers: [RidePushProvider, RidePushDispatcherService],
  exports: [RidePushProvider, RidePushDispatcherService],
})
export class RideNotificationsModule {}
