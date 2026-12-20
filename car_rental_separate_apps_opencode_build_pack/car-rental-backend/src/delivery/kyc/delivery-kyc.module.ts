import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { DeliveryRidersModule } from '../riders/delivery-riders.module';
import {
  RiderDocumentRecord,
  RiderDocumentRecordSchema,
} from '../riders/schemas/rider-document.schema';
import { DeliveryKycController } from './delivery-kyc.controller';
import { DeliveryKycService } from './delivery-kyc.service';

/**
 * Delivery KYC/KYB provider webhook + document maintenance module (Chunk 8.2).
 */
@Module({
  imports: [
    DeliveryProvidersModule,
    DeliveryRidersModule,
    MongooseModule.forFeature([
      { name: RiderDocumentRecord.name, schema: RiderDocumentRecordSchema },
    ]),
  ],
  controllers: [DeliveryKycController],
  providers: [DeliveryKycService],
  exports: [DeliveryKycService],
})
export class DeliveryKycModule {}
