import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryAdminModule } from '../admin/delivery-admin.module';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryPaymentModule } from '../payments/delivery-payment.module';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { DeliveryRidersModule } from '../riders/delivery-riders.module';
import { RiderPlanAdminController } from './rider-plan-admin.controller';
import { RiderPlanAdminService } from './rider-plan-admin.service';
import { RiderPlanCatalogController } from './rider-plan-catalog.controller';
import { RiderPlanCatalogService } from './rider-plan-catalog.service';
import { RiderSubscriptionController } from './rider-subscription.controller';
import { RiderSubscriptionService } from './rider-subscription.service';
import {
  DeliveryPaymentWebhookController,
  RiderSubscriptionAdminController,
} from './delivery-webhook.controller';
import { RiderInvoice, RiderInvoiceSchema } from './schemas/rider-invoice.schema';
import { RiderPlan, RiderPlanSchema } from './schemas/rider-plan.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: RiderPlan.name, schema: RiderPlanSchema },
      { name: RiderInvoice.name, schema: RiderInvoiceSchema },
    ]),
    DeliveryAdminModule,
    DeliveryRidersModule,
    DeliveryProvidersModule,
    DeliveryIdempotencyModule,
    DeliveryPaymentModule,
  ],
  controllers: [
    RiderPlanAdminController,
    RiderPlanCatalogController,
    RiderSubscriptionController,
    DeliveryPaymentWebhookController,
    RiderSubscriptionAdminController,
  ],
  providers: [
    RiderPlanAdminService,
    RiderPlanCatalogService,
    RiderSubscriptionService,
  ],
  exports: [
    RiderPlanAdminService,
    RiderPlanCatalogService,
    RiderSubscriptionService,
    MongooseModule,
  ],
})
export class DeliverySubscriptionsModule {}
