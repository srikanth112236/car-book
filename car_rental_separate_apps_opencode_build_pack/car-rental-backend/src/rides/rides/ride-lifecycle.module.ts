import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { DeliveryAddressModule } from '../../delivery/address/delivery-address.module';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { RideDisputesModule } from '../disputes/ride-disputes.module';
import { RideQuotesModule } from '../quotes/ride-quotes.module';
import { RideZonesModule } from '../zones/ride-zones.module';
import { RidePassModule } from '../pass/ride-pass.module';
import { RidePenaltiesModule } from '../penalties/ride-penalties.module';
import { Rider, RiderSchema } from '../../delivery/riders/schemas/rider.schema';
import { RiderAvailability, RiderAvailabilitySchema } from '../../delivery/riders/schemas/rider-availability.schema';
import { RiderVehicle, RiderVehicleSchema } from '../../delivery/riders/schemas/rider-vehicle.schema';
import { RiderDocumentRecord, RiderDocumentRecordSchema } from '../../delivery/riders/schemas/rider-document.schema';
import { RiderSubscription, RiderSubscriptionSchema } from '../../delivery/riders/schemas/rider-subscription.schema';
import { RiderComplianceState, RiderComplianceStateSchema } from '../compliance/schemas/rider-compliance-state.schema';
import { RideDispatchService } from '../dispatch/ride-dispatch.service';
import { RideAcceptService } from '../dispatch/ride-accept.service';
import { RideRiderService } from '../dispatch/ride-rider.service';
import { RideRiderLockService } from '../dispatch/ride-lock.service';
import { RideLifecycleTickerService } from '../dispatch/ride-lifecycle.ticker';
import { RideTripService } from '../trip/ride-trip.service';
import { RideTrackingService } from '../trip/ride-tracking.service';
import { RideTrackingController } from '../trip/ride-tracking.controller';
import { RideOffer, RideOfferSchema } from '../dispatch/schemas/ride-offer.schema';
import { RideAssignment, RideAssignmentSchema } from '../dispatch/schemas/ride-assignment.schema';
import { Ride, RideSchema } from './schemas/ride.schema';
import { RideCreateService } from './ride-create.service';
import { RideCancelService } from './ride-cancel.service';
import { RideCustomerController } from './ride-customer.controller';
import { RideRiderController } from './ride-rider.controller';
import { RideAdminOpsController } from './ride-admin-ops.controller';
import { RideOpsService } from './ride-ops.service';
import { RideCustomerBearerGuard } from '../security/ride-customer-auth';
import { RideRiderBearerGuard } from '../security/ride-rider-auth';
import { RidesPresenceModule } from '../presence/rides-presence.module';
import { RidesBackboneModule } from '../backbone/rides-backbone.module';
import { RidesRealtimeModule } from '../realtime/rides-realtime.module';

@Module({
  imports: [
    RideIdempotencyModule,
    DeliveryAddressModule,
    RideFinanceModule,
    RideDisputesModule,
    RideQuotesModule,
    RideZonesModule,
    RidePassModule,
    RidePenaltiesModule,
    RidesPresenceModule,
    RidesBackboneModule,
    RidesRealtimeModule,
    MongooseModule.forFeature([
      { name: Ride.name, schema: RideSchema },
      { name: RideOffer.name, schema: RideOfferSchema },
      { name: RideAssignment.name, schema: RideAssignmentSchema },
      { name: RiderComplianceState.name, schema: RiderComplianceStateSchema },
      { name: Rider.name, schema: RiderSchema },
      { name: RiderAvailability.name, schema: RiderAvailabilitySchema },
      { name: RiderVehicle.name, schema: RiderVehicleSchema },
      { name: RiderDocumentRecord.name, schema: RiderDocumentRecordSchema },
      { name: RiderSubscription.name, schema: RiderSubscriptionSchema },
    ]),
  ],
  controllers: [
    RideCustomerController,
    RideRiderController,
    RideAdminOpsController,
    RideTrackingController,
  ],
  providers: [
    RideCreateService,
    RideCancelService,
    RideDispatchService,
    RideAcceptService,
    RideRiderService,
    RideOpsService,
    RideTripService,
    RideTrackingService,
    RideLifecycleTickerService,
    RideRiderLockService,
    RideCustomerBearerGuard,
    RideRiderBearerGuard,
  ],
  exports: [
    MongooseModule,
    RideCreateService,
    RideCancelService,
    RideDispatchService,
    RideAcceptService,
    RideRiderService,
    RideOpsService,
    RideTripService,
    RideTrackingService,
    RideRiderLockService,
  ],
})
export class RideLifecycleModule {}
