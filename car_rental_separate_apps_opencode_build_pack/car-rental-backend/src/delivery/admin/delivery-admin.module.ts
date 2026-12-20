import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ServiceZone, ServiceZoneSchema } from './schemas/service-zone.schema';
import { DeliveryPricingRule, DeliveryPricingRuleSchema } from './schemas/delivery-pricing-rule.schema';
import { DeliverySlot, DeliverySlotSchema } from './schemas/delivery-slot.schema';
import { DeliveryAdminService } from './delivery-admin.service';
import { DeliveryAdminController } from './delivery-admin.controller';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';

@Module({
  imports: [
    DeliveryIdempotencyModule,
    MongooseModule.forFeature([
      { name: ServiceZone.name, schema: ServiceZoneSchema },
      { name: DeliveryPricingRule.name, schema: DeliveryPricingRuleSchema },
      { name: DeliverySlot.name, schema: DeliverySlotSchema },
    ]),
  ],
  providers: [DeliveryAdminService],
  controllers: [DeliveryAdminController],
  exports: [DeliveryAdminService, MongooseModule],
})
export class DeliveryAdminModule {}
