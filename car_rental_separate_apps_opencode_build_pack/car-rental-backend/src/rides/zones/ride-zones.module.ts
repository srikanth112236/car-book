import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideZone, RideZoneSchema } from './schemas/ride-zone.schema';
import { RideZonesService } from './ride-zones.service';
import { RideZonesAdminController } from './ride-zones.admin.controller';
import { RideServiceabilityController } from './ride-serviceability.controller';

@Module({
  imports: [
    RideIdempotencyModule,
    MongooseModule.forFeature([{ name: RideZone.name, schema: RideZoneSchema }]),
  ],
  controllers: [RideZonesAdminController, RideServiceabilityController],
  providers: [RideZonesService],
  exports: [RideZonesService, MongooseModule],
})
export class RideZonesModule {}
