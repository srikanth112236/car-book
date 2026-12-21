import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideAssignment, RideAssignmentSchema } from '../dispatch/schemas/ride-assignment.schema';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { RidesRealtimeAuthService } from './rides-realtime-auth.service';
import { RidesRealtimeGateway } from './rides-realtime.gateway';
import { RidesRealtimePubSubService } from './rides-realtime-pubsub.service';

/**
 * Local Rides realtime module (Phase 7.4, scaled in Phase 8.3): `/rides`
 * Socket.IO namespace with rider/customer/staff/share-tracking auth,
 * per-ride/zone Redis Pub/Sub fan-out and sequence-numbered replay/resume from
 * persisted ride events.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Ride.name, schema: RideSchema },
      { name: RideAssignment.name, schema: RideAssignmentSchema },
    ]),
  ],
  providers: [RidesRealtimeAuthService, RidesRealtimePubSubService, RidesRealtimeGateway],
  exports: [RidesRealtimeAuthService, RidesRealtimePubSubService, RidesRealtimeGateway],
})
export class RidesRealtimeModule {}
