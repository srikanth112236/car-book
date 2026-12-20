import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  DeliveryIdempotencyRecord,
  DeliveryIdempotencyRecordSchema,
} from './schemas/delivery-idempotency-record.schema';
import { DeliveryIdempotencyService } from './delivery-idempotency.service';
import { DeliveryIdempotencyInterceptor } from './delivery-idempotency.interceptor';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DeliveryIdempotencyRecord.name, schema: DeliveryIdempotencyRecordSchema },
    ]),
  ],
  providers: [DeliveryIdempotencyService, DeliveryIdempotencyInterceptor],
  exports: [DeliveryIdempotencyService, DeliveryIdempotencyInterceptor],
})
export class DeliveryIdempotencyModule {}
