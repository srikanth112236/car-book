import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RiderAvailability, RiderAvailabilitySchema } from '../../delivery/riders/schemas/rider-availability.schema';
import { Rider, RiderSchema } from '../../delivery/riders/schemas/rider.schema';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RewardsCoreModule } from '../../delivery/rewards/rewards-core.module';
import { PushModule } from '../../push/push.module';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { RideCommunicationService } from './ride-communication.service';
import { RideFeedbackService } from './ride-feedback.service';
import { RidePreferencesService } from './ride-preferences.service';
import { RideSafetyCustomerController } from './ride-safety-customer.controller';
import { RideSafetyRiderController } from './ride-safety-rider.controller';
import { RideSafetyService } from './ride-safety.service';
import { RideSosAdminController } from './ride-sos.admin.controller';
import {
  RideCustomerPreference,
  RideCustomerPreferenceSchema,
} from './schemas/ride-customer-preference.schema';
import { RideSafetyEvent, RideSafetyEventSchema } from './schemas/ride-safety-event.schema';

/**
 * Local Rides Phase 6.5 safety module: masked chat/call, SOS + ops queue,
 * post-ride ratings/reviews, minimal preferences profile and smooth-driver
 * signal ingestion (stored only, no enforcement).
 */
@Module({
  imports: [
    RideIdempotencyModule,
    RewardsCoreModule,
    PushModule,
    MongooseModule.forFeature([
      { name: Ride.name, schema: RideSchema },
      { name: RideSafetyEvent.name, schema: RideSafetyEventSchema },
      { name: RideCustomerPreference.name, schema: RideCustomerPreferenceSchema },
      { name: Rider.name, schema: RiderSchema },
      { name: RiderAvailability.name, schema: RiderAvailabilitySchema },
    ]),
  ],
  controllers: [
    RideSafetyCustomerController,
    RideSafetyRiderController,
    RideSosAdminController,
  ],
  providers: [
    RideCommunicationService,
    RideSafetyService,
    RidePreferencesService,
    RideFeedbackService,
  ],
  exports: [
    RideCommunicationService,
    RideSafetyService,
    RidePreferencesService,
    RideFeedbackService,
    MongooseModule,
  ],
})
export class RideSafetyModule {}
