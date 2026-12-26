import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { NotificationsModule } from '../../notifications/notifications.module';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryJobsModule } from '../jobs/delivery-jobs.module';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { ServiceZone, ServiceZoneSchema } from '../admin/schemas/service-zone.schema';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { DeliveryFraudModule } from '../fraud/delivery-fraud.module';
import { DeliveryRidersModule } from '../riders/delivery-riders.module';
import { DeliveryRealtimeModule } from '../realtime/delivery-realtime.module';
import { PushModule } from '../../push/push.module';
import { DeliveryDispatchOpsController } from './delivery-dispatch-ops.controller';
import { DeliveryDispatchOpsService } from './delivery-dispatch-ops.service';
import { DispatchAcceptService } from './dispatch-accept.service';
import { DeliveryAssignment, DeliveryAssignmentSchema } from './schemas/delivery-assignment.schema';
import { DeliveryOffer, DeliveryOfferSchema } from './schemas/delivery-offer.schema';
import { RiderLockService } from './rider-lock.service';
import { RiderMatchingScoreService } from './rider-matching.service';
import { WaveDispatchService } from './wave-dispatch.service';

@Module({
  imports: [
    DeliveryIdempotencyModule,
    DeliveryProvidersModule,
    DeliveryFraudModule,
    DeliveryRidersModule,
    DeliveryJobsModule,
    DeliveryRealtimeModule,
    NotificationsModule,
    PushModule,
    MongooseModule.forFeature([
      { name: DeliveryAssignment.name, schema: DeliveryAssignmentSchema },
      { name: DeliveryOffer.name, schema: DeliveryOfferSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: ServiceZone.name, schema: ServiceZoneSchema },
    ]),
  ],
  controllers: [DeliveryDispatchOpsController],
  providers: [
    RiderMatchingScoreService,
    RiderLockService,
    WaveDispatchService,
    DispatchAcceptService,
    DeliveryDispatchOpsService,
  ],
  exports: [
    MongooseModule,
    RiderMatchingScoreService,
    WaveDispatchService,
    RiderLockService,
    DispatchAcceptService,
    DeliveryDispatchOpsService,
  ],
})
export class DeliveryDispatchModule {}
