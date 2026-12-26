import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushModule } from '../../push/push.module';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RewardsCoreModule } from '../../delivery/rewards/rewards-core.module';
import { RidePassController } from './ride-pass.controller';
import { RidePassAdminController } from './ride-pass.admin.controller';
import { CustomerRewardsController } from './customer-rewards.controller';
import { RidePassEntitlementService } from './ride-pass-entitlement.service';
import { RidePassService } from './ride-pass.service';
import { CustomerPass, CustomerPassSchema } from './schemas/customer-pass.schema';
import { CustomerPassUsage, CustomerPassUsageSchema } from './schemas/customer-pass-usage.schema';
import {
  CustomerPassTrial,
  CustomerPassTrialSchema,
} from './schemas/customer-pass-trial.schema';
import {
  CustomerPassAutopay,
  CustomerPassAutopaySchema,
} from './schemas/customer-pass-autopay.schema';

/**
 * Local Rides Kwiqdo Pass module (Phase 6.1): pass plan/product service,
 * entitlement/usage-counter service, customer portal controller and the
 * `customer_passes` + `customer_pass_usages` collections.
 */
@Module({
  imports: [
    RideIdempotencyModule,
    PushModule,
    RideFinanceModule,
    RewardsCoreModule,
    MongooseModule.forFeature([
      { name: CustomerPass.name, schema: CustomerPassSchema },
      { name: CustomerPassUsage.name, schema: CustomerPassUsageSchema },
      { name: CustomerPassTrial.name, schema: CustomerPassTrialSchema },
      { name: CustomerPassAutopay.name, schema: CustomerPassAutopaySchema },
    ]),
  ],
  controllers: [RidePassController, RidePassAdminController, CustomerRewardsController],
  providers: [RidePassService, RidePassEntitlementService],
  exports: [RidePassService, RidePassEntitlementService, MongooseModule],
})
export class RidePassModule {}
