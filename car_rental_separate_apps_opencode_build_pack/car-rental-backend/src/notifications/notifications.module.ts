import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AppNotification, AppNotificationSchema } from './schemas/notification.schema';
import { FollowUp, FollowUpSchema } from '../crm/schemas/followup.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Ride, RideSchema } from '../fleet/schemas/ride.schema';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { TasksService } from './tasks.service';
import { RealtimeGateway } from './realtime.gateway';
import {
  EmailProvider,
  InAppProvider,
  PushProvider,
  SmsProvider,
  WhatsappProvider,
} from './channels/channel.providers';
import { RewardsModule } from '../rewards/rewards.module';

import { EmailCredentialsService } from './email-credentials.service';

@Module({
  imports: [
    RewardsModule,
    MongooseModule.forFeature([
      { name: AppNotification.name, schema: AppNotificationSchema },
      { name: FollowUp.name, schema: FollowUpSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Ride.name, schema: RideSchema },
    ]),
  ],
  providers: [
    NotificationsService,
    EmailCredentialsService,
    TasksService,
    RealtimeGateway,
    InAppProvider,
    EmailProvider,
    SmsProvider,
    WhatsappProvider,
    PushProvider,
  ],
  controllers: [NotificationsController],
  exports: [NotificationsService, EmailCredentialsService, RealtimeGateway],
})
export class NotificationsModule {}
