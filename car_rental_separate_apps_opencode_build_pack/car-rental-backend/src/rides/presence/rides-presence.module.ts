import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RedisModule } from '../../redis/redis.module';
import { Rider, RiderSchema } from '../../delivery/riders/schemas/rider.schema';
import { RiderVehicle, RiderVehicleSchema } from '../../delivery/riders/schemas/rider-vehicle.schema';
import {
  RiderDocumentRecord,
  RiderDocumentRecordSchema,
} from '../../delivery/riders/schemas/rider-document.schema';
import {
  RiderSubscription,
  RiderSubscriptionSchema,
} from '../../delivery/riders/schemas/rider-subscription.schema';
import {
  RiderComplianceState,
  RiderComplianceStateSchema,
} from '../compliance/schemas/rider-compliance-state.schema';
import { RidesPresenceService } from './rides-presence.service';

/**
 * Local Rides Phase 8.1: Redis GEO/H3 presence hot path and cached
 * eligibility projection. Registered by the delivery rider ingestion module
 * (shared `/rider/location` + `/rider/availability/*`) and the rides dispatch
 * lifecycle module.
 */
@Module({
  imports: [
    RedisModule,
    MongooseModule.forFeature([
      { name: Rider.name, schema: RiderSchema },
      { name: RiderVehicle.name, schema: RiderVehicleSchema },
      { name: RiderDocumentRecord.name, schema: RiderDocumentRecordSchema },
      { name: RiderSubscription.name, schema: RiderSubscriptionSchema },
      { name: RiderComplianceState.name, schema: RiderComplianceStateSchema },
    ]),
  ],
  providers: [RidesPresenceService],
  exports: [RidesPresenceService],
})
export class RidesPresenceModule {}
