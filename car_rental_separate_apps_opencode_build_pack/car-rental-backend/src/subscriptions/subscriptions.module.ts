import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';
import { SubscriptionPlan, SubscriptionPlanSchema } from './schemas/subscription-plan.schema';
import { CustomerSubscription, CustomerSubscriptionSchema } from './schemas/customer-subscription.schema';
import { NotificationsModule } from '../notifications/notifications.module';

import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Discount, DiscountSchema } from '../finance/schemas/discount.schema';
import { CounterService } from '../common/utils/counter.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SubscriptionPlan.name, schema: SubscriptionPlanSchema },
      { name: CustomerSubscription.name, schema: CustomerSubscriptionSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Discount.name, schema: DiscountSchema },
    ]),
    NotificationsModule,
  ],
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService, CounterService],
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
