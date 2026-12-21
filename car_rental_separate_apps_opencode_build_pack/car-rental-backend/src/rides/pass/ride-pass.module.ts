import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RidePassController } from './ride-pass.controller';
import { RidePassAdminController } from './ride-pass.admin.controller';
import { RidePassEntitlementService } from './ride-pass-entitlement.service';
import { RidePassService } from './ride-pass.service';
import { CustomerPass, CustomerPassSchema } from './schemas/customer-pass.schema';
import { CustomerPassUsage, CustomerPassUsageSchema } from './schemas/customer-pass-usage.schema';

/**
 * Local Rides WheelHouse Pass module (Phase 6.1): pass plan/product service,
 * entitlement/usage-counter service, customer portal controller and the
 * `customer_passes` + `customer_pass_usages` collections.
 */
@Module({
  imports: [
    RideIdempotencyModule,
    RideFinanceModule,
    MongooseModule.forFeature([
      { name: CustomerPass.name, schema: CustomerPassSchema },
      { name: CustomerPassUsage.name, schema: CustomerPassUsageSchema },
    ]),
  ],
  controllers: [RidePassController, RidePassAdminController],
  providers: [RidePassService, RidePassEntitlementService],
  exports: [RidePassService, RidePassEntitlementService, MongooseModule],
})
export class RidePassModule {}
