import { Module } from '@nestjs/common';
import { PushModule } from '../../push/push.module';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryJob, DeliveryJobSchema } from '../../delivery/jobs/schemas/delivery-job.schema';
import { RewardGrant, RewardGrantSchema } from '../../delivery/rewards/schemas/reward-grant.schema';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import {
  RideLoyaltyCustomerController,
  RideLoyaltyRiderController,
} from './ride-loyalty.controller';
import { RideLoyaltyService } from './ride-loyalty.service';
import { LoyaltyProfile, LoyaltyProfileSchema } from './schemas/loyalty-profile.schema';

/**
 * Local Rides loyalty streaks, tiers and perk badges (P2.5):
 * `loyalty_profiles` + idempotent loyalty badge grants in shared
 * `reward_grants` (rewards engine).
 */
@Module({
  imports: [
    PushModule,
    MongooseModule.forFeature([
      { name: LoyaltyProfile.name, schema: LoyaltyProfileSchema },
      { name: RewardGrant.name, schema: RewardGrantSchema },
      { name: Ride.name, schema: RideSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
    ]),
  ],
  controllers: [RideLoyaltyCustomerController, RideLoyaltyRiderController],
  providers: [RideLoyaltyService],
  exports: [RideLoyaltyService, MongooseModule],
})
export class RideLoyaltyModule {}
