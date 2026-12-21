import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Payment, PaymentSchema } from './schemas/payment.schema';
import { Invoice, InvoiceSchema } from './schemas/invoice.schema';
import { Discount, DiscountSchema } from './schemas/discount.schema';
import { Offer, OfferSchema } from './schemas/offer.schema';
import { FinanceAudit, FinanceAuditSchema } from './schemas/finance-audit.schema';
import { CreditNote, CreditNoteSchema } from './schemas/credit-note.schema';
import { DepositTransaction, DepositTransactionSchema } from './schemas/deposit-transaction.schema';
import { RefundRequest, RefundRequestSchema } from './schemas/refund-request.schema';
import { Expense, ExpenseSchema } from './schemas/expense.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Referral, ReferralSchema } from '../rewards/schemas/referral.schema';
import { RewardTxn, RewardTxnSchema } from '../rewards/schemas/reward-txn.schema';
import { Branch, BranchSchema } from '../settings/schemas/branch.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { FinanceService } from './finance.service';
import { FinanceController } from './finance.controller';
import { ExpensesService } from './expenses.service';
import { ExpensesController } from './expenses.controller';
import { CounterService } from '../common/utils/counter.service';
import { RazorpayService } from '../payments/razorpay.service';
import { SettingsModule } from '../settings/settings.module';
import { ApprovalsModule } from '../common/approvals/approvals.module';
import { BookingStateModule } from '../bookings/booking-state.module';
import { RidePassModule } from '../rides/pass/ride-pass.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Payment.name, schema: PaymentSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: Discount.name, schema: DiscountSchema },
      { name: Offer.name, schema: OfferSchema },
      { name: FinanceAudit.name, schema: FinanceAuditSchema },
      { name: CreditNote.name, schema: CreditNoteSchema },
      { name: DepositTransaction.name, schema: DepositTransactionSchema },
      { name: RefundRequest.name, schema: RefundRequestSchema },
      { name: Expense.name, schema: ExpenseSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Referral.name, schema: ReferralSchema },
      { name: RewardTxn.name, schema: RewardTxnSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: Customer.name, schema: CustomerSchema },
    ]),
    SettingsModule,
    ApprovalsModule,
    BookingStateModule,
    RidePassModule,
  ],
  providers: [FinanceService, ExpensesService, CounterService, RazorpayService],
  controllers: [FinanceController, ExpensesController],
  exports: [FinanceService, ExpensesService],
})
export class FinanceModule {}
