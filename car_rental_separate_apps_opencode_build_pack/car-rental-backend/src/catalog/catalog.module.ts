import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ServiceOffering, ServiceOfferingSchema } from './schemas/service-offering.schema';
import { CatalogTripType, CatalogTripTypeSchema } from './schemas/trip-type.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { RentalPackage, RentalPackageSchema } from '../bookings/schemas/package.schema';
import { ServiceOfferingsService } from './service-offerings.service';
import { ServiceOfferingsController } from './service-offerings.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ServiceOffering.name, schema: ServiceOfferingSchema },
      { name: CatalogTripType.name, schema: CatalogTripTypeSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: RentalPackage.name, schema: RentalPackageSchema },
    ]),
  ],
  providers: [ServiceOfferingsService],
  controllers: [ServiceOfferingsController],
  exports: [ServiceOfferingsService],
})
export class CatalogModule {}
