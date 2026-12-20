import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CompanySettings, CompanySettingsSchema } from './schemas/company-settings.schema';
import { Branch, BranchSchema } from './schemas/branch.schema';
import { BranchConfig, BranchConfigSchema } from './schemas/branch-config.schema';
import { BranchTransferRequest, BranchTransferRequestSchema } from './schemas/branch-transfer-request.schema';
import { FeatureFlag, FeatureFlagSchema } from './schemas/feature-flag.schema';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';
import { BranchConfigService } from './branch-config.service';
import { LocaleResolverService } from './locale-resolver.service';

import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { Invoice, InvoiceSchema } from '../finance/schemas/invoice.schema';
import { Expense, ExpenseSchema } from '../finance/schemas/expense.schema';

import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { Quote, QuoteSchema } from '../bookings/schemas/quote.schema';
import { CustomerSubscription, CustomerSubscriptionSchema } from '../subscriptions/schemas/customer-subscription.schema';
import { Role, RoleSchema } from '../roles/schemas/role.schema';
import { Offer, OfferSchema } from '../finance/schemas/offer.schema';
import { Referral, ReferralSchema } from '../rewards/schemas/referral.schema';
import { MarketplaceSeller, MarketplaceSellerSchema } from '../marketplace/schemas/marketplace-seller.schema';
import { MarketplaceLedgerEntry, MarketplaceLedgerEntrySchema } from '../marketplace/schemas/marketplace-ledger-entry.schema';
import { MarketplaceDisputeCase, MarketplaceDisputeCaseSchema } from '../marketplace/schemas/marketplace-dispute-case.schema';
import { ExportService } from './export.service';
import { ExportController } from './export.controller';
import { CounterService } from '../common/utils/counter.service';
import { TenantApiKey, TenantApiKeySchema } from './schemas/tenant-api-key.schema';
import { TenantWebhook, TenantWebhookSchema } from './schemas/tenant-webhook.schema';
import { IntegrationsService } from './integrations.service';
import { ExportJob, ExportJobSchema } from './schemas/export-job.schema';
import { ExportJobService } from './export-job.service';
import { UploadsModule } from '../uploads/uploads.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: BranchConfig.name, schema: BranchConfigSchema },
      { name: BranchTransferRequest.name, schema: BranchTransferRequestSchema },
      { name: FeatureFlag.name, schema: FeatureFlagSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: User.name, schema: UserSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: Expense.name, schema: ExpenseSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Quote.name, schema: QuoteSchema },
      { name: CustomerSubscription.name, schema: CustomerSubscriptionSchema },
      { name: Role.name, schema: RoleSchema },
      { name: Offer.name, schema: OfferSchema },
      { name: Referral.name, schema: ReferralSchema },
      { name: MarketplaceSeller.name, schema: MarketplaceSellerSchema },
      { name: MarketplaceLedgerEntry.name, schema: MarketplaceLedgerEntrySchema },
      { name: MarketplaceDisputeCase.name, schema: MarketplaceDisputeCaseSchema },
      { name: TenantApiKey.name, schema: TenantApiKeySchema },
      { name: TenantWebhook.name, schema: TenantWebhookSchema },
      { name: ExportJob.name, schema: ExportJobSchema },
    ]),
    UploadsModule,
  ],
  providers: [SettingsService, ExportService, ExportJobService, BranchConfigService, CounterService, IntegrationsService, LocaleResolverService],
  controllers: [SettingsController, ExportController],
  exports: [SettingsService, ExportService, BranchConfigService, IntegrationsService, LocaleResolverService],
})
export class SettingsModule {}
