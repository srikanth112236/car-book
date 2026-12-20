import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MarketplaceSeller,
  MarketplaceSellerSchema,
} from '../../marketplace/schemas/marketplace-seller.schema';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliverySellerController } from './delivery-seller.controller';
import { DeliverySellerService } from './delivery-seller.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: MarketplaceSeller.name, schema: MarketplaceSellerSchema },
    ]),
  ],
  controllers: [DeliverySellerController],
  providers: [DeliverySellerService],
  exports: [DeliverySellerService],
})
export class DeliverySellerModule {}
