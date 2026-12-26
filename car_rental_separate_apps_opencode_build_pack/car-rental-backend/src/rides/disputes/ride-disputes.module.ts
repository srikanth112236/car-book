import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { PushModule } from '../../push/push.module';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { RideDispute, RideDisputeSchema } from './schemas/ride-dispute.schema';
import { RideDisputeService } from './ride-dispute.service';
import { RideDisputesAdminController } from './ride-disputes.admin.controller';

@Module({
  imports: [
    RideIdempotencyModule,
    RideFinanceModule,
    PushModule,
    MongooseModule.forFeature([
      { name: RideDispute.name, schema: RideDisputeSchema },
      { name: Ride.name, schema: RideSchema },
    ]),
  ],
  controllers: [RideDisputesAdminController],
  providers: [RideDisputeService],
  exports: [RideDisputeService, MongooseModule],
})
export class RideDisputesModule {}
