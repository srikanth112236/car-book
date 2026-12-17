import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ServiceOffering, ServiceOfferingSchema } from './schemas/service-offering.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { ServiceOfferingsService } from './service-offerings.service';
import { ServiceOfferingsController } from './service-offerings.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ServiceOffering.name, schema: ServiceOfferingSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
    ]),
  ],
  providers: [ServiceOfferingsService],
  controllers: [ServiceOfferingsController],
  exports: [ServiceOfferingsService],
})
export class CatalogModule {}
