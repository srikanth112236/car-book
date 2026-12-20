import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ServiceZone, ServiceZoneSchema } from '../admin/schemas/service-zone.schema';
import { DeliveryAddressModule } from '../address/delivery-address.module';
import { DeliveryServiceabilityController } from './delivery-serviceability.controller';
import { DeliveryServiceabilityService } from './delivery-serviceability.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: ServiceZone.name, schema: ServiceZoneSchema }]),
    DeliveryAddressModule,
  ],
  providers: [DeliveryServiceabilityService],
  controllers: [DeliveryServiceabilityController],
  exports: [DeliveryServiceabilityService],
})
export class DeliveryServiceabilityModule {}
