import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { HandoverOtpService } from './handover-otp.service';

/**
 * Handover OTP service module (Chunk 6.1): hashed pickup/drop OTP lifecycle
 * with TTL, single-use consume, attempt/resend limits and per-channel delivery
 * through the delivery OTP provider adapter.
 */
@Module({
  imports: [
    DeliveryProvidersModule,
    MongooseModule.forFeature([{ name: DeliveryJob.name, schema: DeliveryJobSchema }]),
  ],
  providers: [HandoverOtpService],
  exports: [HandoverOtpService],
})
export class DeliveryOtpModule {}
