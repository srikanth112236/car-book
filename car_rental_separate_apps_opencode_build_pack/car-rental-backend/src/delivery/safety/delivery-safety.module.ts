import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { DeliveryRealtimeModule } from '../realtime/delivery-realtime.module';
import { DeliveryRidersModule } from '../riders/delivery-riders.module';
import { RiderSafetyController } from './rider-safety.controller';
import { RiderSafetyService } from './rider-safety.service';
import { SafetyEvent, SafetyEventSchema } from './schemas/safety-event.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: SafetyEvent.name, schema: SafetyEventSchema }]),
    DeliveryProvidersModule,
    DeliveryRealtimeModule,
    DeliveryIdempotencyModule,
    DeliveryRidersModule,
  ],
  controllers: [RiderSafetyController],
  providers: [RiderSafetyService],
  exports: [RiderSafetyService, MongooseModule],
})
export class DeliverySafetyModule {}
