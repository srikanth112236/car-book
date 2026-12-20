import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideIdempotencyRecord, RideIdempotencyRecordSchema } from './schemas/ride-idempotency-record.schema';
import { RideIdempotencyService } from './ride-idempotency.service';
import { RideIdempotencyInterceptor } from './ride-idempotency.interceptor';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: RideIdempotencyRecord.name, schema: RideIdempotencyRecordSchema }]),
  ],
  providers: [RideIdempotencyService, RideIdempotencyInterceptor],
  exports: [RideIdempotencyService, RideIdempotencyInterceptor, MongooseModule],
})
export class RideIdempotencyModule {}
