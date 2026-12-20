import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PincodeCentroid, PincodeCentroidSchema } from './pincode-centroid.schema';
import { DeliveryGeoController } from './delivery-geo.controller';
import { DeliveryGeoService } from './delivery-geo.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: PincodeCentroid.name, schema: PincodeCentroidSchema }]),
  ],
  providers: [DeliveryGeoService],
  controllers: [DeliveryGeoController],
  exports: [DeliveryGeoService],
})
export class DeliveryGeoModule {}
