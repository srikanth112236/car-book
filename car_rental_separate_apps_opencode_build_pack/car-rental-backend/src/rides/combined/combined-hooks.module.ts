import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  DeliveryAssignment,
  DeliveryAssignmentSchema,
} from '../../delivery/dispatch/schemas/delivery-assignment.schema';
import { DeliveryJobsModule } from '../../delivery/jobs/delivery-jobs.module';
import { DeliveryJob, DeliveryJobSchema } from '../../delivery/jobs/schemas/delivery-job.schema';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { CombinedAssignmentService } from './combined-assignment.service';
import {
  CombinedBooking,
  CombinedBookingSchema,
} from './schemas/combined-booking.schema';

/**
 * P2.2 low-level combined booking hooks (no dependency on RideLifecycleModule
 * or DeliveryRiderFlowModule so both can inject it without circular graphs).
 */
@Module({
  imports: [
    DeliveryJobsModule,
    MongooseModule.forFeature([
      { name: CombinedBooking.name, schema: CombinedBookingSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: DeliveryAssignment.name, schema: DeliveryAssignmentSchema },
      { name: Ride.name, schema: RideSchema },
    ]),
  ],
  providers: [CombinedAssignmentService],
  exports: [CombinedAssignmentService, MongooseModule],
})
export class CombinedHooksModule {}
