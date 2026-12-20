import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ServiceZone, ServiceZoneSchema } from '../admin/schemas/service-zone.schema';
import { DeliveryAssignment, DeliveryAssignmentSchema } from '../dispatch/schemas/delivery-assignment.schema';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliveryPresenceService } from './delivery-presence.service';
import { DeliveryRealtimeBufferService } from './delivery-realtime-buffer.service';
import { DeliveryRealtimeAuthService } from './delivery-realtime-auth.service';
import { DeliveryRealtimeGateway } from './delivery-realtime.gateway';
import { DeliveryRealtimePubSubService } from './delivery-realtime-pubsub.service';
import { DeliveryRealtimeSequenceService } from './delivery-realtime-sequence.service';

/**
 * Delivery realtime foundation module (Chunk 4.1): `/delivery` Socket.IO
 * namespace, JWT handshake auth, job/rider/zone rooms, Redis Pub/Sub adapter,
 * per-stream sequence envelope and presence heartbeat/timeout tracking.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: DeliveryAssignment.name, schema: DeliveryAssignmentSchema },
      { name: ServiceZone.name, schema: ServiceZoneSchema },
    ]),
  ],
  providers: [
    DeliveryRealtimeAuthService,
    DeliveryRealtimeSequenceService,
    DeliveryRealtimePubSubService,
    DeliveryRealtimeBufferService,
    DeliveryPresenceService,
    DeliveryRealtimeGateway,
  ],
  exports: [
    DeliveryRealtimeGateway,
    DeliveryRealtimeSequenceService,
    DeliveryRealtimePubSubService,
    DeliveryRealtimeBufferService,
    DeliveryPresenceService,
  ],
})
export class DeliveryRealtimeModule {}
