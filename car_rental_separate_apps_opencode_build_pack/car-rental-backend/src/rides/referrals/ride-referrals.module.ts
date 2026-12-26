import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushModule } from '../../push/push.module';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideFinancial, RideFinancialSchema } from '../finance/schemas/ride-financial.schema';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { DeliveryJob, DeliveryJobSchema } from '../../delivery/jobs/schemas/delivery-job.schema';
import {
  CaptainKycRecord,
  CaptainKycRecordSchema,
} from '../../captain-kyc/schemas/captain-kyc-record.schema';
import { FraudEvent, FraudEventSchema } from '../../delivery/fraud/schemas/fraud-event.schema';
import { Rider, RiderSchema } from '../../delivery/riders/schemas/rider.schema';
import { ReferralCode, ReferralCodeSchema } from './schemas/referral-code.schema';
import { ReferralEvent, ReferralEventSchema } from './schemas/referral-event.schema';
import { RideReferralService } from './referral.service';
import { RideReferralRiderController } from './referral-rider.controller';
import { RideReferralCustomerController } from './referral-customer.controller';

/**
 * Referral + joining bonus module (P1.2). Reuses the finance module's
 * mobility ledger (captain incentive credits) and ride financials
 * (qualification facts); customer rewards settle as ride-discount credits
 * drawn by CustomerDiscountService.
 */
@Module({
  imports: [
    RideIdempotencyModule,
    RideFinanceModule,
    PushModule,
    MongooseModule.forFeature([
      { name: ReferralCode.name, schema: ReferralCodeSchema },
      { name: ReferralEvent.name, schema: ReferralEventSchema },
      { name: RideFinancial.name, schema: RideFinancialSchema },
      { name: Ride.name, schema: RideSchema },
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: CaptainKycRecord.name, schema: CaptainKycRecordSchema },
      { name: FraudEvent.name, schema: FraudEventSchema },
      { name: Rider.name, schema: RiderSchema },
    ]),
  ],
  controllers: [RideReferralRiderController, RideReferralCustomerController],
  providers: [RideReferralService],
  exports: [RideReferralService, MongooseModule],
})
export class RideReferralsModule {}
