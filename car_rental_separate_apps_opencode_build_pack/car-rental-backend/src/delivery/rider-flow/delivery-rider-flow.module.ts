import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryDispatchModule } from '../dispatch/delivery-dispatch.module';
import { DeliveryAssignment, DeliveryAssignmentSchema } from '../dispatch/schemas/delivery-assignment.schema';
import { DeliveryOffer, DeliveryOfferSchema } from '../dispatch/schemas/delivery-offer.schema';
import { DeliveryJobsModule } from '../jobs/delivery-jobs.module';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliveryStop, DeliveryStopSchema } from '../jobs/schemas/delivery-stop.schema';
import { ProofOfDelivery, ProofOfDeliverySchema } from '../proof/schemas/proof-of-delivery.schema';
import { DeliveryRealtimeModule } from '../realtime/delivery-realtime.module';
import {
  RiderAvailability,
  RiderAvailabilitySchema,
} from '../riders/schemas/rider-availability.schema';
import { DeliveryUsageModule } from '../usage/delivery-usage.module';
import { DeliveryOtpModule } from '../otp/delivery-otp.module';
import { DeliveryProofModule } from '../proof/delivery-proof.module';
import { DeliveryCodModule } from '../cod/delivery-cod.module';
import { DeliveryFraudModule } from '../fraud/delivery-fraud.module';
import { DeliveryPolicyModule } from '../policy/delivery-policy.module';
import { RiderJobFlowController } from './rider-job-flow.controller';
import { RiderJobFlowService } from './rider-job-flow.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DeliveryOffer.name, schema: DeliveryOfferSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: DeliveryAssignment.name, schema: DeliveryAssignmentSchema },
      { name: DeliveryStop.name, schema: DeliveryStopSchema },
      { name: ProofOfDelivery.name, schema: ProofOfDeliverySchema },
      { name: RiderAvailability.name, schema: RiderAvailabilitySchema },
    ]),
    DeliveryDispatchModule,
    DeliveryJobsModule,
    DeliveryUsageModule,
    DeliveryOtpModule,
    DeliveryProofModule,
    DeliveryCodModule,
    DeliveryFraudModule,
    DeliveryPolicyModule,
    DeliveryRealtimeModule,
  ],
  controllers: [RiderJobFlowController],
  providers: [RiderJobFlowService],
  exports: [RiderJobFlowService],
})
export class DeliveryRiderFlowModule {}
