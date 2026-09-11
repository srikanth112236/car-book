import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RewardAccount, RewardAccountSchema } from './schemas/reward-account.schema';
import { RewardTxn, RewardTxnSchema } from './schemas/reward-txn.schema';
import { RewardConfig, RewardConfigSchema } from './schemas/reward-config.schema';
import { Referral, ReferralSchema } from './schemas/referral.schema';
import { ReferralConfig, ReferralConfigSchema } from './schemas/referral-config.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { RewardsService } from './rewards.service';
import { RewardsController } from './rewards.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: RewardAccount.name, schema: RewardAccountSchema },
      { name: RewardTxn.name, schema: RewardTxnSchema },
      { name: RewardConfig.name, schema: RewardConfigSchema },
      { name: Referral.name, schema: ReferralSchema },
      { name: ReferralConfig.name, schema: ReferralConfigSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Customer.name, schema: CustomerSchema },
    ]),
  ],
  providers: [RewardsService],
  controllers: [RewardsController],
  exports: [RewardsService],
})
export class RewardsModule {}
