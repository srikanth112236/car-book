import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MarketplaceSeller, MarketplaceSellerSchema } from './schemas/marketplace-seller.schema';
import { MarketplaceListing, MarketplaceListingSchema } from './schemas/marketplace-listing.schema';
import { MarketplaceCommissionRule, MarketplaceCommissionRuleSchema } from './schemas/marketplace-commission-rule.schema';
import { MarketplaceDisputeCase, MarketplaceDisputeCaseSchema } from './schemas/marketplace-dispute-case.schema';
import { MarketplaceLedgerEntry, MarketplaceLedgerEntrySchema } from './schemas/marketplace-ledger-entry.schema';
import { MarketplacePool, MarketplacePoolSchema } from './pool/marketplace-pool.schema';
import { MarketplacePoolService } from './pool/marketplace-pool.service';
import { MarketplacePoolController, MarketplacePoolPublicController } from './pool/marketplace-pool.controller';
import { OneWayRide, OneWayRideSchema } from './rides/schemas/one-way-ride.schema';
import { MarketplaceRidesService } from './rides/marketplace-rides.service';
import { MarketplaceRidesController, MarketplaceRidesPublicController } from './rides/marketplace-rides.controller';
import { Settlement, SettlementSchema } from '../superadmin/schemas/settlement.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Quote, QuoteSchema } from '../bookings/schemas/quote.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Branch, BranchSchema } from '../settings/schemas/branch.schema';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { CustomerReview, CustomerReviewSchema } from '../portal/schemas/customer-review.schema';
import { SuperadminModule } from '../superadmin/superadmin.module';
import { DeliveryProvidersModule } from '../delivery/providers/delivery-providers.module';
import { UsersModule } from '../users/users.module';
import { RolesModule } from '../roles/roles.module';
import { BookingsModule } from '../bookings/bookings.module';
import { CrmModule } from '../crm/crm.module';
import { ContractsModule } from '../contracts/contracts.module';
import { PortalModule } from '../portal/portal.module';
import { MarketplaceService } from './marketplace.service';
import { MarketplaceController } from './marketplace.controller';
import { MarketplaceListingsService } from './listings/marketplace-listings.service';
import { MarketplaceListingsController } from './listings/marketplace-listings.controller';
import { MarketplaceCatalogService } from './catalog/marketplace-catalog.service';
import { MarketplaceCatalogController } from './catalog/marketplace-catalog.controller';
import { MarketplaceBookingService } from './bookings/marketplace-booking.service';
import { MarketplaceSellerBookingsController } from './bookings/marketplace-seller-bookings.controller';
import { MarketplaceCustomerController } from './bookings/marketplace-customer.controller';
import { MarketplaceLedgerService } from './settlements/marketplace-ledger.service';
import { MarketplaceSettlementsController } from './settlements/marketplace-settlements.controller';
import { MarketplaceTrustService } from './trust/marketplace-trust.service';
import { MarketplaceTrustController, MarketplaceTrustPublicController } from './trust/marketplace-trust.controller';
import { MarketplaceMessage, MarketplaceMessageSchema } from './messaging/schemas/marketplace-message.schema';
import { MarketplaceMessagingService } from './messaging/marketplace-messaging.service';
import {
  MarketplaceSavedSearch,
  MarketplaceSavedSearchSchema,
} from './saved-searches/schemas/marketplace-saved-search.schema';
import {
  MarketplaceSavedSearchAlert,
  MarketplaceSavedSearchAlertSchema,
} from './saved-searches/schemas/marketplace-saved-search-alert.schema';
import { MarketplaceSavedSearchesService } from './saved-searches/marketplace-saved-searches.service';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { MarketplaceStorefrontService } from './storefront/marketplace-storefront.service';
import { MarketplaceEnterpriseService } from './enterprise/marketplace-enterprise.service';
import { MarketplaceEnterpriseController } from './enterprise/marketplace-enterprise.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MarketplaceSeller.name, schema: MarketplaceSellerSchema },
      { name: MarketplaceListing.name, schema: MarketplaceListingSchema },
      { name: MarketplaceCommissionRule.name, schema: MarketplaceCommissionRuleSchema },
      { name: MarketplaceDisputeCase.name, schema: MarketplaceDisputeCaseSchema },
      { name: MarketplaceLedgerEntry.name, schema: MarketplaceLedgerEntrySchema },
      { name: MarketplacePool.name, schema: MarketplacePoolSchema },
      { name: OneWayRide.name, schema: OneWayRideSchema },
      { name: Settlement.name, schema: SettlementSchema },
      { name: User.name, schema: UserSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Quote.name, schema: QuoteSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: CustomerReview.name, schema: CustomerReviewSchema },
      { name: MarketplaceMessage.name, schema: MarketplaceMessageSchema },
      { name: MarketplaceSavedSearch.name, schema: MarketplaceSavedSearchSchema },
      { name: MarketplaceSavedSearchAlert.name, schema: MarketplaceSavedSearchAlertSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
    ]),
    SuperadminModule,
    DeliveryProvidersModule,
    UsersModule,
    RolesModule,
    BookingsModule,
    CrmModule,
    ContractsModule,
    PortalModule,
  ],
  providers: [
    MarketplaceService,
    MarketplaceListingsService,
    MarketplaceCatalogService,
    MarketplaceBookingService,
    MarketplaceLedgerService,
    MarketplaceTrustService,
    MarketplacePoolService,
    MarketplaceRidesService,
    MarketplaceMessagingService,
    MarketplaceSavedSearchesService,
    MarketplaceStorefrontService,
    MarketplaceEnterpriseService,
  ],
  controllers: [
    MarketplaceRidesController,
    MarketplaceRidesPublicController,
    MarketplaceController,
    MarketplaceListingsController,
    MarketplaceCatalogController,
    MarketplaceSellerBookingsController,
    MarketplaceCustomerController,
    MarketplaceSettlementsController,
    MarketplaceTrustController,
    MarketplaceTrustPublicController,
    MarketplacePoolController,
    MarketplacePoolPublicController,
    MarketplaceEnterpriseController,
  ],
  exports: [
    MarketplaceService,
    MarketplaceListingsService,
    MarketplaceCatalogService,
    MarketplaceBookingService,
    MarketplaceMessagingService,
    MarketplaceSavedSearchesService,
    MarketplaceStorefrontService,
    MarketplaceEnterpriseService,
    MarketplaceLedgerService,
    MongooseModule,
  ],
})
export class MarketplaceModule {}
