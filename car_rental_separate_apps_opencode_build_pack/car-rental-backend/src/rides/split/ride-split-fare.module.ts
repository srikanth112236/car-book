import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RewardsCoreModule } from '../../delivery/rewards/rewards-core.module';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideSplitController } from './ride-split.controller';
import { RideSplitFareService } from './ride-split-fare.service';
import {
  RideSplitInvite,
  RideSplitInviteSchema,
} from './schemas/ride-split-invite.schema';
import { RideSplitPlan, RideSplitPlanSchema } from './schemas/ride-split-plan.schema';

/**
 * Local Rides split fare (P2.1): `ride_split_plans` + `ride_split_invites`,
 * customer controller, share payment orders, expiry/failure policy and
 * proportional refund allocation. Captain payouts stay platform-settled and
 * unchanged.
 */
@Module({
  imports: [
    RideIdempotencyModule,
    RideFinanceModule,
    RewardsCoreModule,
    MongooseModule.forFeature([
      { name: RideSplitPlan.name, schema: RideSplitPlanSchema },
      { name: RideSplitInvite.name, schema: RideSplitInviteSchema },
    ]),
  ],
  controllers: [RideSplitController],
  providers: [RideSplitFareService],
  exports: [RideSplitFareService, MongooseModule],
})
export class RideSplitFareModule {}
