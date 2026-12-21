import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Booking, BookingSchema } from './schemas/booking.schema';
import { EsignEnvelope, EsignEnvelopeSchema } from './schemas/esign-envelope.schema';
import { WaitlistEntry, WaitlistEntrySchema } from './schemas/waitlist-entry.schema';
import { WaitlistService } from './waitlist.service';
import { RecurringBooking, RecurringBookingSchema } from './schemas/recurring-booking.schema';
import { RecurringBookingService } from './recurring-booking.service';
import { Quote, QuoteSchema } from './schemas/quote.schema';
import { RentalPackage, RentalPackageSchema } from './schemas/package.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { BookingsService } from './bookings.service';
import { BookingsController } from './bookings.controller';
import { PricingService } from './pricing.service';
import { CounterService } from '../common/utils/counter.service';
import { AuditModule } from '../common/audit/audit.module';
import { ContractsModule } from '../contracts/contracts.module';
import { BookingStateModule } from './booking-state.module';

import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Branch, BranchSchema } from '../settings/schemas/branch.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { PlatformSettings, PlatformSettingsSchema } from '../superadmin/schemas/platform-settings.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { Discount, DiscountSchema } from '../finance/schemas/discount.schema';
import { DepositTransaction, DepositTransactionSchema } from '../finance/schemas/deposit-transaction.schema';
import { FleetModule } from '../fleet/fleet.module';
import { SettingsModule } from '../settings/settings.module';
import { UploadsModule } from '../uploads/uploads.module';
import { RateCard, RateCardSchema } from './schemas/rate-card.schema';
import { VehicleBlock, VehicleBlockSchema } from '../fleet/schemas/vehicle-block.schema';
import { ProjectSite, ProjectSiteSchema } from '../fleet/schemas/project-site.schema';
import { RateCardService } from './rate-card.service';
import { BookingTemplateService } from './booking-templates.service';
import { RateCardController } from './rate-card.controller';
import { CatalogModule } from '../catalog/catalog.module';
import { RidePassModule } from '../rides/pass/ride-pass.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Booking.name, schema: BookingSchema },
      { name: EsignEnvelope.name, schema: EsignEnvelopeSchema },
      { name: Quote.name, schema: QuoteSchema },
      { name: RentalPackage.name, schema: RentalPackageSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: User.name, schema: UserSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: PlatformSettings.name, schema: PlatformSettingsSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Discount.name, schema: DiscountSchema },
      { name: DepositTransaction.name, schema: DepositTransactionSchema },
      { name: RateCard.name, schema: RateCardSchema },
      { name: VehicleBlock.name, schema: VehicleBlockSchema },
      { name: ProjectSite.name, schema: ProjectSiteSchema },
      { name: WaitlistEntry.name, schema: WaitlistEntrySchema },
      { name: RecurringBooking.name, schema: RecurringBookingSchema },
    ]),
    FleetModule,
    SettingsModule,
    ContractsModule,
    UploadsModule,
    BookingStateModule,
    CatalogModule,
    RidePassModule,
  ],
  providers: [BookingsService, PricingService, CounterService, RateCardService, BookingTemplateService, WaitlistService, RecurringBookingService],
  controllers: [BookingsController, RateCardController],
  exports: [BookingsService, WaitlistService, RecurringBookingService, MongooseModule],
})
export class BookingsModule {}
