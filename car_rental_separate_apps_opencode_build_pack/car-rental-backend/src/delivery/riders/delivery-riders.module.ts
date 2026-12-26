import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryAssignment, DeliveryAssignmentSchema } from '../dispatch/schemas/delivery-assignment.schema';
import { Rider, RiderSchema } from './schemas/rider.schema';
import {
  RiderAvailability,
  RiderAvailabilitySchema,
} from './schemas/rider-availability.schema';
import {
  RiderLocationRecord,
  RiderLocationRecordSchema,
} from './schemas/rider-location.schema';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliveryStop, DeliveryStopSchema } from '../jobs/schemas/delivery-stop.schema';
import { DeliveryJobsModule } from '../jobs/delivery-jobs.module';
import { DeliveryIdempotencyModule } from '../idempotency/delivery-idempotency.module';
import { DeliveryRealtimeModule } from '../realtime/delivery-realtime.module';
import { DeliveryMapModule } from '../maps/delivery-map.module';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { DeliveryFraudModule } from '../fraud/delivery-fraud.module';
import { RiderArrivalController } from './rider-arrival.controller';
import { RiderArrivalService } from './rider-arrival.service';
import { RiderAvailabilityController } from './rider-availability.controller';
import { RiderAvailabilityService } from './rider-availability.service';
import { RiderBearerGuard } from './rider-bearer.guard';
import { RiderLocationController } from './rider-location.controller';
import { RiderLocationService } from './rider-location.service';
import { RiderAdminController } from './rider-admin.controller';
import { RiderAdminService } from './rider-admin.service';
import { RiderProfileController } from './rider-profile.controller';
import { RiderProfileService } from './rider-profile.service';
import { RiderVehicle, RiderVehicleSchema } from './schemas/rider-vehicle.schema';
import { RiderDevice, RiderDeviceSchema } from './schemas/rider-device.schema';
import {
  RiderDocumentRecord,
  RiderDocumentRecordSchema,
} from './schemas/rider-document.schema';
import {
  RiderSubscription,
  RiderSubscriptionSchema,
} from './schemas/rider-subscription.schema';
import { RiderPenalty, RiderPenaltySchema } from '../finance/schemas/rider-penalty.schema';
import { ServiceZone, ServiceZoneSchema } from '../admin/schemas/service-zone.schema';
import { RiderEligibilityGateService } from './rider-eligibility.service';
import { RidesPresenceModule } from '../../rides/presence/rides-presence.module';
import { CaptainKycModule } from '../../captain-kyc/captain-kyc.module';

@Module({
  imports: [
    DeliveryRealtimeModule,
    DeliveryMapModule,
    DeliveryJobsModule,
    DeliveryIdempotencyModule,
    DeliveryProvidersModule,
    DeliveryFraudModule,
    RidesPresenceModule,
    CaptainKycModule,
    MongooseModule.forFeature([
      { name: Rider.name, schema: RiderSchema },
      { name: RiderAvailability.name, schema: RiderAvailabilitySchema },
      { name: RiderLocationRecord.name, schema: RiderLocationRecordSchema },
      { name: DeliveryAssignment.name, schema: DeliveryAssignmentSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: DeliveryStop.name, schema: DeliveryStopSchema },
      { name: RiderVehicle.name, schema: RiderVehicleSchema },
      { name: RiderDocumentRecord.name, schema: RiderDocumentRecordSchema },
      { name: RiderSubscription.name, schema: RiderSubscriptionSchema },
      { name: RiderDevice.name, schema: RiderDeviceSchema },
      { name: RiderPenalty.name, schema: RiderPenaltySchema },
      { name: ServiceZone.name, schema: ServiceZoneSchema },
    ]),
  ],
  controllers: [
    RiderLocationController,
    RiderArrivalController,
    RiderProfileController,
    RiderAvailabilityController,
    RiderAdminController,
  ],
  providers: [
    RiderEligibilityGateService,
    RiderBearerGuard,
    RiderLocationService,
    RiderArrivalService,
    RiderProfileService,
    RiderAvailabilityService,
    RiderAdminService,
  ],
  exports: [
    MongooseModule,
    RiderEligibilityGateService,
    RiderLocationService,
    RiderArrivalService,
    RiderProfileService,
    RiderAvailabilityService,
    RiderBearerGuard,
  ],
})
export class DeliveryRidersModule {}
