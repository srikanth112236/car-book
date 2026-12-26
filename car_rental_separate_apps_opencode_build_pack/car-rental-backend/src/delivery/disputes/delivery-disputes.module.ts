import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UploadsModule } from '../../uploads/uploads.module';
import { DeliveryRiderFinanceModule } from '../finance/delivery-rider-finance.module';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryJobsModule } from '../jobs/delivery-jobs.module';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliveryNotificationsModule } from '../notifications/delivery-notifications.module';
import { DeliveryRealtimeModule } from '../realtime/delivery-realtime.module';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import {
  DeliveryDisputeAdminController,
  DeliveryDisputePublicController,
  RiderDisputeController,
} from './delivery-dispute.controller';
import { DeliveryDisputeService } from './delivery-dispute.service';
import { DeliveryDispute, DeliveryDisputeSchema } from './schemas/delivery-dispute.schema';

/**
 * Delivery disputes module (Chunk 6.7): customer dispute opening + evidence
 * uploads, SLA timer/sweep, admin resolution with provisional refund/reserve
 * quote and optional rider penalty creation (append-only ledger + appeal
 * workflow), audit and notifications.
 */
@Module({
  imports: [
    DeliveryIdempotencyModule,
    DeliveryJobsModule,
    DeliveryRiderFinanceModule,
    DeliveryNotificationsModule,
    DeliveryRealtimeModule,
    UploadsModule,
    MongooseModule.forFeature([
      { name: DeliveryDispute.name, schema: DeliveryDisputeSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
    ]),
  ],
  controllers: [
    DeliveryDisputePublicController,
    RiderDisputeController,
    DeliveryDisputeAdminController,
  ],
  providers: [DeliveryDisputeService, RiderBearerGuard],
  exports: [DeliveryDisputeService],
})
export class DeliveryDisputesModule {}
