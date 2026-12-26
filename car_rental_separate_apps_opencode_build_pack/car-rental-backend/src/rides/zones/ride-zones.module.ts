import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryAddressModule } from '../../delivery/address/delivery-address.module';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideZone, RideZoneSchema } from './schemas/ride-zone.schema';
import { RideZonesService } from './ride-zones.service';
import { RideServiceabilityService } from './ride-serviceability.service';
import { RideZonesAdminController } from './ride-zones.admin.controller';
import { RideServiceabilityController } from './ride-serviceability.controller';
import { RidePlacesController } from './ride-places.controller';

@Module({
  imports: [
    RideIdempotencyModule,
    DeliveryAddressModule,
    MongooseModule.forFeature([{ name: RideZone.name, schema: RideZoneSchema }]),
  ],
  controllers: [RideZonesAdminController, RideServiceabilityController, RidePlacesController],
  providers: [RideZonesService, RideServiceabilityService],
  exports: [RideZonesService, RideServiceabilityService, MongooseModule],
})
export class RideZonesModule {}
