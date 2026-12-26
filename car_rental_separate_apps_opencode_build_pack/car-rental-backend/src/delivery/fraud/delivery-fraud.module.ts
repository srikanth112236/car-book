import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { Rider, RiderSchema } from '../riders/schemas/rider.schema';
import { DeliveryFraudAdminController } from './delivery-fraud-admin.controller';
import { FraudAbuseService } from './fraud-abuse.service';
import {
  FraudBlacklistEntry,
  FraudBlacklistEntrySchema,
} from './schemas/fraud-blacklist.schema';
import { FraudEvent, FraudEventSchema } from './schemas/fraud-event.schema';

/**
 * Delivery fraud/spoof/abuse rules module (Chunk 7.4).
 *
 * Centralizes blacklist storage/matching, risk event evidence and the admin
 * blacklist/risk-events APIs. Runtime delivery modules inject
 * `FraudAbuseService` optionally so manual unit harnesses stay lightweight.
 */
@Module({
  imports: [
    DeliveryIdempotencyModule,
    MongooseModule.forFeature([
      { name: FraudEvent.name, schema: FraudEventSchema },
      { name: FraudBlacklistEntry.name, schema: FraudBlacklistEntrySchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: Rider.name, schema: RiderSchema },
    ]),
  ],
  controllers: [DeliveryFraudAdminController],
  providers: [FraudAbuseService],
  exports: [FraudAbuseService],
})
export class DeliveryFraudModule {}
