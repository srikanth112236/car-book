import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { Rider, RiderSchema } from '../riders/schemas/rider.schema';
import {
  RiderDevice,
  RiderDeviceSchema,
} from '../riders/schemas/rider-device.schema';
import { DeliveryRiderAuthController } from './delivery-rider-auth.controller';
import { RiderAuthService } from './delivery-rider-auth.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Rider.name, schema: RiderSchema },
      { name: RiderDevice.name, schema: RiderDeviceSchema },
    ]),
    DeliveryProvidersModule,
    DeliveryIdempotencyModule,
  ],
  controllers: [DeliveryRiderAuthController],
  providers: [RiderAuthService, RiderBearerGuard],
  exports: [RiderAuthService],
})
export class DeliveryRiderAuthModule {}
