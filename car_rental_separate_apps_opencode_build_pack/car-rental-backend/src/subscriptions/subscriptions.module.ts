import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';
import { SubscriptionPlan, SubscriptionPlanSchema } from './schemas/subscription-plan.schema';
import { CustomerSubscription, CustomerSubscriptionSchema } from './schemas/customer-subscription.schema';
import { NotificationsModule } from '../notifications/notifications.module';

import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SubscriptionPlan.name, schema: SubscriptionPlanSchema },
      { name: CustomerSubscription.name, schema: CustomerSubscriptionSchema },
      { name: Vehicle.name, schema: VehicleSchema },
    ]),
    NotificationsModule,
  ],
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService],
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
