import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { PortalModule } from '../../portal/portal.module';
import { DeliveryQuoteModule } from '../quotes/delivery-quote.module';
import { DeliveryJobsModule } from '../jobs/delivery-jobs.module';
import { RewardsCoreModule } from '../rewards/rewards-core.module';
import { DeliveryPaymentModule } from '../payments/delivery-payment.module';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryTrackingTokenService } from '../tracking/delivery-tracking-token.service';
import { DeliveryTrackingModule } from '../tracking/delivery-tracking.module';
import { DeliveryOtpModule } from '../otp/delivery-otp.module';
import { DeliveryDispatchModule } from '../dispatch/delivery-dispatch.module';
import { DeliveryRealtimeModule } from '../realtime/delivery-realtime.module';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import {
  DeliveryAssignment,
  DeliveryAssignmentSchema,
} from '../dispatch/schemas/delivery-assignment.schema';
import {
  RiderAvailability,
  RiderAvailabilitySchema,
} from '../riders/schemas/rider-availability.schema';
import { Rider, RiderSchema } from '../riders/schemas/rider.schema';
import { DeliveryBookingLockModule } from './delivery-booking-lock.module';
import { DeliveryCodModule } from '../cod/delivery-cod.module';
import { DeliveryFraudModule } from '../fraud/delivery-fraud.module';
import { DeliveryBookingController } from './delivery-booking.controller';
import { DeliveryPublicActionsController } from './delivery-public-actions.controller';
import { DeliveryBookingService } from './delivery-booking.service';
import { DeliveryPublicActionsService } from './delivery-public-actions.service';
import { DeliveryCustomerController } from './delivery-customer.controller';
import { DeliveryCustomerService } from './delivery-customer.service';
import { CustomerPortalGuard } from './customer-portal.guard';

@Module({
  imports: [
    JwtModule.register({}),
    PortalModule,
    DeliveryQuoteModule,
    DeliveryJobsModule,
    RewardsCoreModule,
    DeliveryBookingLockModule,
    DeliveryPaymentModule,
    DeliveryIdempotencyModule,
    DeliveryCodModule,
    DeliveryFraudModule,
    DeliveryTrackingModule,
    DeliveryOtpModule,
    DeliveryDispatchModule,
    DeliveryRealtimeModule,
    MongooseModule.forFeature([
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: DeliveryAssignment.name, schema: DeliveryAssignmentSchema },
      { name: RiderAvailability.name, schema: RiderAvailabilitySchema },
      { name: Rider.name, schema: RiderSchema },
    ]),
  ],
  providers: [
    DeliveryBookingService,
    DeliveryTrackingTokenService,
    DeliveryPublicActionsService,
    DeliveryCustomerService,
    CustomerPortalGuard,
  ],
  controllers: [
    DeliveryBookingController,
    DeliveryPublicActionsController,
    DeliveryCustomerController,
  ],
  exports: [DeliveryBookingService, DeliveryTrackingTokenService, DeliveryPublicActionsService],
})
export class DeliveryBookingModule {}
