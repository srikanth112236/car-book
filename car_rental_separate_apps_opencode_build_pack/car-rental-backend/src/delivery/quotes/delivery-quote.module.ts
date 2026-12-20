import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryPricingRule, DeliveryPricingRuleSchema } from '../admin/schemas/delivery-pricing-rule.schema';
import { DeliveryAddressModule } from '../address/delivery-address.module';
import { DeliveryServiceabilityModule } from '../serviceability/delivery-serviceability.module';
import { DeliveryQuote, DeliveryQuoteSchema } from './delivery-quote.schema';
import { DeliveryQuoteController } from './delivery-quote.controller';
import { DeliveryQuoteService } from './delivery-quote.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DeliveryQuote.name, schema: DeliveryQuoteSchema },
      { name: DeliveryPricingRule.name, schema: DeliveryPricingRuleSchema },
    ]),
    DeliveryServiceabilityModule,
    DeliveryAddressModule,
  ],
  providers: [DeliveryQuoteService],
  controllers: [DeliveryQuoteController],
  exports: [DeliveryQuoteService],
})
export class DeliveryQuoteModule {}
