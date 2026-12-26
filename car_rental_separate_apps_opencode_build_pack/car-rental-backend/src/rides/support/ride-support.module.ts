import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UploadsModule } from '../../uploads/uploads.module';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { RideSupportAdminController } from './ride-support-admin.controller';
import { RideSupportCustomerController } from './ride-support-customer.controller';
import { RideSupportRiderController } from './ride-support-rider.controller';
import { RideSupportService } from './ride-support.service';
import {
  RideSupportTicket,
  RideSupportTicketSchema,
} from './schemas/ride-support-ticket.schema';

/**
 * Local Rides support SLA & ticketing (P2.4): `ride_support_tickets`,
 * customer/captain support centers, admin queue/assignment/escalation,
 * attachment scan/size limits/private signed URLs, SLA pause/resume policy,
 * breach sweep and tenant/category metrics.
 */
@Module({
  imports: [
    RideIdempotencyModule,
    UploadsModule,
    MongooseModule.forFeature([
      { name: RideSupportTicket.name, schema: RideSupportTicketSchema },
      { name: Ride.name, schema: RideSchema },
    ]),
  ],
  controllers: [
    RideSupportCustomerController,
    RideSupportRiderController,
    RideSupportAdminController,
  ],
  providers: [RideSupportService],
  exports: [RideSupportService, MongooseModule],
})
export class RideSupportModule {}
