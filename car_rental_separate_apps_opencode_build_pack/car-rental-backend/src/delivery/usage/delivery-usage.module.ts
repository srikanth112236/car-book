import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryAssignment, DeliveryAssignmentSchema } from '../dispatch/schemas/delivery-assignment.schema';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { Rider, RiderSchema } from '../riders/schemas/rider.schema';
import {
  RiderSubscription,
  RiderSubscriptionSchema,
} from '../riders/schemas/rider-subscription.schema';
import { DeliveryUsageService } from './delivery-usage.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Rider.name, schema: RiderSchema },
      { name: RiderSubscription.name, schema: RiderSubscriptionSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: DeliveryAssignment.name, schema: DeliveryAssignmentSchema },
    ]),
  ],
  providers: [DeliveryUsageService],
  exports: [DeliveryUsageService],
})
export class DeliveryUsageModule {}
