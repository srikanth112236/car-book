import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Invoice, InvoiceSchema } from '../finance/schemas/invoice.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { RefundRequest, RefundRequestSchema } from '../finance/schemas/refund-request.schema';
import { DepositTransaction, DepositTransactionSchema } from '../finance/schemas/deposit-transaction.schema';
import { RewardTxn, RewardTxnSchema } from '../rewards/schemas/reward-txn.schema';
import { Referral, ReferralSchema } from '../rewards/schemas/referral.schema';
import { Offer, OfferSchema } from '../finance/schemas/offer.schema';
import { Discount, DiscountSchema } from '../finance/schemas/discount.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { StorageProvider } from '../uploads/storage.provider';
import { UploadsModule } from '../uploads/uploads.module';
import { ContractsModule } from '../contracts/contracts.module';
import { InspectionsModule } from '../inspections/inspections.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AppNotification, AppNotificationSchema } from '../notifications/schemas/notification.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { Branch, BranchSchema } from '../settings/schemas/branch.schema';
import { RentalPackage, RentalPackageSchema } from '../bookings/schemas/package.schema';
import { TelematicsPosition, TelematicsPositionSchema } from '../fleet/schemas/telematics-position.schema';
import { PrivacyRequest, PrivacyRequestSchema } from './schemas/privacy-request.schema';
import { CustomerReview, CustomerReviewSchema } from './schemas/customer-review.schema';
import { BookingMessage, BookingMessageSchema } from './schemas/booking-message.schema';
import { OfferClaim, OfferClaimSchema } from './schemas/offer-claim.schema';
import { SupportTicket, SupportTicketSchema } from '../superadmin/schemas/support-ticket.schema';
import { PortalService } from './portal.service';
import { PortalController } from './portal.controller';
import { PublicBookingService } from './public-booking.service';
import { PublicBookingController } from './public-booking.controller';
import { BookingsModule } from '../bookings/bookings.module';
import { CatalogModule } from '../catalog/catalog.module';
import { BookingStateModule } from '../bookings/booking-state.module';
import { FinanceModule } from '../finance/finance.module';
import { CrmModule } from '../crm/crm.module';
import { ContentModule } from '../content/content.module';
import { RewardsModule } from '../rewards/rewards.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RelayModule } from '../relay/relay.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Customer.name, schema: CustomerSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: RefundRequest.name, schema: RefundRequestSchema },
      { name: DepositTransaction.name, schema: DepositTransactionSchema },
      { name: RewardTxn.name, schema: RewardTxnSchema },
      { name: Referral.name, schema: ReferralSchema },
      { name: Offer.name, schema: OfferSchema },
      { name: Discount.name, schema: DiscountSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: AppNotification.name, schema: AppNotificationSchema },
      { name: User.name, schema: UserSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: RentalPackage.name, schema: RentalPackageSchema },
      { name: TelematicsPosition.name, schema: TelematicsPositionSchema },
      { name: PrivacyRequest.name, schema: PrivacyRequestSchema },
      { name: CustomerReview.name, schema: CustomerReviewSchema },
      { name: BookingMessage.name, schema: BookingMessageSchema },
      { name: OfferClaim.name, schema: OfferClaimSchema },
      { name: SupportTicket.name, schema: SupportTicketSchema },
    ]),
    InspectionsModule,
    SubscriptionsModule,
    BookingsModule,
    BookingStateModule,
    FinanceModule,
    CrmModule,
    ContentModule,
    RewardsModule,
    UploadsModule,
    ContractsModule,
    NotificationsModule,
    RelayModule,
    CatalogModule,
  ],
  providers: [PortalService, PublicBookingService],
  controllers: [PortalController, PublicBookingController],
  exports: [PortalService],
})
export class PortalModule {}
