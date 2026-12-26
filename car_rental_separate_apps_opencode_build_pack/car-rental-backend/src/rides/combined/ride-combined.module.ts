import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryBookingModule } from '../../delivery/booking/delivery-booking.module';
import {
  DeliveryAssignment,
  DeliveryAssignmentSchema,
} from '../../delivery/dispatch/schemas/delivery-assignment.schema';
import { DeliveryJobsModule } from '../../delivery/jobs/delivery-jobs.module';
import { DeliveryJob, DeliveryJobSchema } from '../../delivery/jobs/schemas/delivery-job.schema';
import { DeliveryQuoteModule } from '../../delivery/quotes/delivery-quote.module';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideQuotesModule } from '../quotes/ride-quotes.module';
import { RideLifecycleModule } from '../rides/ride-lifecycle.module';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { CombinedHooksModule } from './combined-hooks.module';
import { RideCombinedController } from './ride-combined.controller';
import { RideCombinedService } from './ride-combined.service';
import {
  CombinedBooking,
  CombinedBookingSchema,
} from './schemas/combined-booking.schema';

/**
 * Local Rides combined Ride + Parcel module (P2.2). Reuses the existing ride
 * quote/create/dispatch/cancel and delivery quote/book/job services; owns the
 * `combined_bookings` aggregate + endpoints.
 */
@Module({
  imports: [
    RideIdempotencyModule,
    RideQuotesModule,
    RideLifecycleModule,
    DeliveryQuoteModule,
    DeliveryBookingModule,
    DeliveryJobsModule,
    CombinedHooksModule,
    MongooseModule.forFeature([
      { name: CombinedBooking.name, schema: CombinedBookingSchema },
      { name: Ride.name, schema: RideSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: DeliveryAssignment.name, schema: DeliveryAssignmentSchema },
    ]),
  ],
  controllers: [RideCombinedController],
  providers: [RideCombinedService],
  exports: [RideCombinedService, CombinedHooksModule],
})
export class RideCombinedModule {}
