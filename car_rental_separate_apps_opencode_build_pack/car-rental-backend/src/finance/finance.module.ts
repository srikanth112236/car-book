import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Payment, PaymentSchema } from './schemas/payment.schema';
import { Invoice, InvoiceSchema } from './schemas/invoice.schema';
import { Discount, DiscountSchema } from './schemas/discount.schema';
import { Offer, OfferSchema } from './schemas/offer.schema';
import { FinanceAudit, FinanceAuditSchema } from './schemas/finance-audit.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Referral, ReferralSchema } from '../rewards/schemas/referral.schema';
import { RewardTxn, RewardTxnSchema } from '../rewards/schemas/reward-txn.schema';
import { FinanceService } from './finance.service';
import { FinanceController } from './finance.controller';
import { CounterService } from '../common/utils/counter.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Payment.name, schema: PaymentSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: Discount.name, schema: DiscountSchema },
      { name: Offer.name, schema: OfferSchema },
      { name: FinanceAudit.name, schema: FinanceAuditSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Referral.name, schema: ReferralSchema },
      { name: RewardTxn.name, schema: RewardTxnSchema },
    ]),
  ],
  providers: [FinanceService, CounterService],
  controllers: [FinanceController],
  exports: [FinanceService],
})
export class FinanceModule {}
