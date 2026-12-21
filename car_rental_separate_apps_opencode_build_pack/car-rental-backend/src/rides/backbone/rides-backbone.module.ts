import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RedisModule } from '../../redis/redis.module';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { RidesBackboneService } from './rides-backbone.service';
import { RidesBackboneWorkerService } from './rides-backbone.worker.service';

/**
 * Local Rides Phase 8.2 queue/stream backbone.
 *
 * API pods run producers (outbox relay enqueue, delayed job scheduling) and
 * may run workers only when `RIDES_WORKER_ROLE` allows it. Dedicated worker
 * deployments run the same module through `scripts/rides-worker.js` without
 * opening an HTTP port (`RIDES_WORKER_ROLE=worker`).
 */
@Module({
  imports: [
    RedisModule,
    MongooseModule.forFeature([{ name: Ride.name, schema: RideSchema }]),
  ],
  providers: [RidesBackboneService, RidesBackboneWorkerService],
  exports: [RidesBackboneService, RidesBackboneWorkerService],
})
export class RidesBackboneModule {}
