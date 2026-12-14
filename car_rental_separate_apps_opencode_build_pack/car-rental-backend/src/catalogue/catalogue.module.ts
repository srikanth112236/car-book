import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CatalogueItem, CatalogueItemSchema } from './schemas/catalogue-item.schema';
import { CatalogueProjectionService } from './catalogue-projection.service';
import { CatalogueController } from './catalogue.controller';
import { SaaSPlan, SaaSPlanSchema } from '../saas-billing/schemas/saas-plan.schema';
import { SubscriptionPlan, SubscriptionPlanSchema } from '../subscriptions/schemas/subscription-plan.schema';
import { PricingPlan, PricingPlanSchema } from '../content/schemas/pricing-plan.schema';
import { CaasPlan, CaasPlanSchema } from '../content/schemas/caas-plan.schema';
import { PlatformOffer, PlatformOfferSchema } from '../superadmin/schemas/platform-offer.schema';
import { SaaSPromo, SaaSPromoSchema } from '../saas-billing/schemas/saas-promo.schema';
import { Offer, OfferSchema } from '../finance/schemas/offer.schema';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: CatalogueItem.name, schema: CatalogueItemSchema },
      { name: SaaSPlan.name, schema: SaaSPlanSchema },
      { name: SubscriptionPlan.name, schema: SubscriptionPlanSchema },
      { name: PricingPlan.name, schema: PricingPlanSchema },
      { name: CaasPlan.name, schema: CaasPlanSchema },
      { name: PlatformOffer.name, schema: PlatformOfferSchema },
      { name: SaaSPromo.name, schema: SaaSPromoSchema },
      { name: Offer.name, schema: OfferSchema },
    ]),
  ],
  providers: [CatalogueProjectionService],
  controllers: [CatalogueController],
  exports: [CatalogueProjectionService],
})
export class CatalogueModule {}
