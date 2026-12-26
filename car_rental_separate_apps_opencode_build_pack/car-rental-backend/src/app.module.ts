import { Module, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { join } from 'path';
import { MongooseModule, InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { TenantThrottlerGuard } from './common/guards/tenant-throttler.guard';
import { JwtModule } from '@nestjs/jwt';
import configuration from './config/configuration';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { CorrelationInterceptor } from './common/interceptors/correlation.interceptor';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { MetricsModule } from './common/metrics/metrics.module';
import { MetricsInterceptor } from './common/metrics/metrics.interceptor';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { ApiKeyGuard } from './common/guards/api-key.guard';
import { TenantLifecycleGuard } from './common/guards/tenant-lifecycle.guard';
import { FeatureGuard } from './common/guards/feature.guard';
import { MfaPolicyGuard } from './common/guards/mfa-policy.guard';
import { CounterService } from './common/utils/counter.service';
import { CounterSyncService } from './common/utils/counter-sync.service';
import { IndexCleanupService } from './common/utils/index-cleanup.service';
import { SchedulerService } from './common/scheduler/scheduler.service';
import { QuotaModule } from './common/utils/quota.module';
import { AuditModule } from './common/audit/audit.module';
import { TurnstileModule } from './common/security/turnstile.module';
import { RedisModule } from './redis/redis.module';
import { QueueModule } from './common/queue/queue.module';
import { EventsModule } from './events/events.module';
import { OutboxModule } from './common/outbox/outbox.module';
import { ApprovalsModule } from './common/approvals/approvals.module';
import { TenantLifecycleModule } from './common/lifecycle/tenant-lifecycle.module';
import { AssetAllocationModule } from './common/allocation/asset-allocation.module';
import { CatalogueModule } from './catalogue/catalogue.module';
import { CatalogModule } from './catalog/catalog.module';
import { HealthModule } from './health/health.module';
import { MetaWebhookModule } from './meta-webhook/meta-webhook.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RolesModule } from './roles/roles.module';
import { CrmModule } from './crm/crm.module';
import { BookingsModule } from './bookings/bookings.module';
import { BookingStateModule } from './bookings/booking-state.module';
import { RelayModule } from './relay/relay.module';
import { FxModule } from './fx/fx.module';
import { InspectionsModule } from './inspections/inspections.module';
import { EquipmentShiftsModule } from './fleet/equipment-shifts/equipment-shifts.module';
import { FleetModule } from './fleet/fleet.module';
import { FinanceModule } from './finance/finance.module';
import { RewardsModule } from './rewards/rewards.module';
import { SettingsModule } from './settings/settings.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PushModule } from './push/push.module';
import { ReportsModule } from './reports/reports.module';
import { AiModule } from './ai/ai.module';
import { UploadsModule } from './uploads/uploads.module';
import { PortalModule } from './portal/portal.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { SaasBillingModule } from './saas-billing/saas-billing.module';
import { SuperadminModule } from './superadmin/superadmin.module';
import { ContentModule } from './content/content.module';
import { ExternalModule } from './external/external.module';
import { AccountsModule } from './accounts/accounts.module';
import { PilotUatModule } from './pilot-uat/pilot-uat.module';
import { PrivacyModule } from './privacy/privacy.module';
import { MessagingModule } from './messaging/messaging.module';
import { PilotModule } from './pilot/pilot.module';
import { OpsModule } from './operations/ops.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { MarketplaceModule } from './marketplace/marketplace.module';
import { DeliveryProvidersModule } from './delivery/providers/delivery-providers.module';
import { DeliveryGeoModule } from './delivery/geo/delivery-geo.module';
import { DeliveryAdminModule } from './delivery/admin/delivery-admin.module';
import { RideZonesModule } from './rides/zones/ride-zones.module';
import { RideRateCardsModule } from './rides/ratecards/ride-ratecards.module';
import { RideQuotesModule } from './rides/quotes/ride-quotes.module';
import { RideComplianceModule } from './rides/compliance/ride-compliance.module';
import { RideDisputesModule } from './rides/disputes/ride-disputes.module';
import { RideLifecycleModule } from './rides/rides/ride-lifecycle.module';
import { RideFinanceModule } from './rides/finance/ride-finance.module';
import { RideAdvanceModule } from './rides/advances/ride-advance.module';
import { RideSupportModule } from './rides/support/ride-support.module';
import { RideLoyaltyModule } from './rides/loyalty/ride-loyalty.module';
import { RideEngagementModule } from './rides/engagement/ride-engagement.module';
import { FavouriteRidersModule } from './rides/favourites/favourite-riders.module';
import { RideTipsModule } from './rides/tips/ride-tips.module';
import { RecurringRidesModule } from './rides/recurring/recurring-rides.module';
import { RideWebhooksModule } from './rides/webhooks/ride-webhooks.module';
import { RidePassModule } from './rides/pass/ride-pass.module';
import { RideSplitFareModule } from './rides/split/ride-split-fare.module';
import { RideCombinedModule } from './rides/combined/ride-combined.module';
import { RideReferralsModule } from './rides/referrals/ride-referrals.module';
import { RidePenaltiesModule } from './rides/penalties/ride-penalties.module';
import { RideSafetyModule } from './rides/safety/ride-safety.module';
import { RidesRealtimeModule } from './rides/realtime/rides-realtime.module';
import { RidesObservabilityModule } from './rides/observability/rides-observability.module';
import { DeliveryAddressModule } from './delivery/address/delivery-address.module';
import { DeliveryServiceabilityModule } from './delivery/serviceability/delivery-serviceability.module';
import { DeliveryQuoteModule } from './delivery/quotes/delivery-quote.module';
import { DeliveryJobsModule } from './delivery/jobs/delivery-jobs.module';
import { DeliveryIdempotencyModule } from './delivery/idempotency/delivery-idempotency.module';
import { DeliveryBookingLockModule } from './delivery/booking/delivery-booking-lock.module';
import { DeliveryBookingModule } from './delivery/booking/delivery-booking.module';
import { DeliveryPolicyModule } from './delivery/policy/delivery-policy.module';
import { DeliveryDisputesModule } from './delivery/disputes/delivery-disputes.module';
import { DeliveryRidersModule } from './delivery/riders/delivery-riders.module';
import { DeliveryKycModule } from './delivery/kyc/delivery-kyc.module';
import { CaptainKycModule } from './captain-kyc/captain-kyc.module';
import { DeliveryDispatchModule } from './delivery/dispatch/delivery-dispatch.module';
import { DeliveryRealtimeModule } from './delivery/realtime/delivery-realtime.module';
import { DeliveryTrackingModule } from './delivery/tracking/delivery-tracking.module';
import { DeliveryNotificationsModule } from './delivery/notifications/delivery-notifications.module';
import { DeliveryRiderAuthModule } from './delivery/auth/delivery-rider-auth.module';
import { DeliverySafetyModule } from './delivery/safety/delivery-safety.module';
import { DeliverySubscriptionsModule } from './delivery/subscriptions/delivery-subscriptions.module';
import { DeliveryRiderFlowModule } from './delivery/rider-flow/delivery-rider-flow.module';
import { DeliveryRiderFinanceModule } from './delivery/finance/delivery-rider-finance.module';
import { DeliveryCodModule } from './delivery/cod/delivery-cod.module';
import { DeliveryProofModule } from './delivery/proof/delivery-proof.module';
import { DeliveryObservabilityModule } from './delivery/observability/delivery-observability.module';
import { DeliveryObservabilityInterceptor } from './delivery/observability/delivery-observability.interceptor';
import { DeliveryTelemetryModule } from './delivery/observability/delivery-telemetry.module';
import { DeliverySellerModule } from './delivery/seller/delivery-seller.module';
import { DeliveryReconciliationModule } from './delivery/reconciliation/delivery-reconciliation.module';
import { DeliveryRewardsModule } from './delivery/rewards/delivery-rewards.module';
import { UsersService } from './users/users.service';
import { RolesService } from './roles/roles.service';
import { ALL_PERMISSIONS } from './roles/dto/role.dto';
import { User, UserSchema } from './users/schemas/user.schema';
import { Role, RoleSchema } from './roles/schemas/role.schema';
import { WorkspaceMembership, WorkspaceMembershipSchema } from './auth/schemas/workspace-membership.schema';
import { Customer, CustomerSchema } from './crm/schemas/customer.schema';
import { Vehicle, VehicleSchema } from './fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from './fleet/schemas/driver.schema';
import { Lead, LeadSchema } from './crm/schemas/lead.schema';
import { Booking, BookingSchema } from './bookings/schemas/booking.schema';
import { RentalPackage, RentalPackageSchema } from './bookings/schemas/package.schema';

import { Tenant, TenantSchema } from './tenants/schemas/tenant.schema';
import { PlatformSettings, PlatformSettingsSchema } from './superadmin/schemas/platform-settings.schema';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      envFilePath: [join(process.cwd(), '.env'), join(__dirname, '..', '.env')],
    }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('app.mongodbUri'),
      }),
    }),
    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60000, limit: Number(process.env.THROTTLE_DEFAULT_LIMIT ?? 5000) },
      // `auth` is a named bucket that auth routes narrow with @Throttle.
      // Every route receives all named throttlers, so a low global default
      // here would cap every endpoint (e.g. reports) at that limit.
      { name: 'auth', ttl: 60000, limit: Number(process.env.THROTTLE_AUTH_LIMIT ?? 5000) },
    ]),
    JwtModule.register({ global: true }),
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Role.name, schema: RoleSchema },
      { name: WorkspaceMembership.name, schema: WorkspaceMembershipSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: RentalPackage.name, schema: RentalPackageSchema },
      { name: PlatformSettings.name, schema: PlatformSettingsSchema },
    ]),
    RedisModule,
    QueueModule,
    MetricsModule,
    OutboxModule,
    ApprovalsModule,
    TenantLifecycleModule,
    AssetAllocationModule,
    CatalogueModule,
    CatalogModule,
    EventsModule,
    AuditModule,
    TurnstileModule,
    QuotaModule,
    HealthModule,
    MetaWebhookModule,
    AuthModule,
    UsersModule,
    RolesModule,
    SettingsModule,
    CrmModule,
    BookingStateModule,
    BookingsModule,
    RelayModule,
    FxModule,
    InspectionsModule,
    EquipmentShiftsModule,
    FleetModule,
    FinanceModule,
    RewardsModule,
    NotificationsModule,
    PushModule,
    MessagingModule,
    ReportsModule,
    AiModule,
    UploadsModule,
    PortalModule,
    SubscriptionsModule,
    SuperadminModule,
    SaasBillingModule,
    ContentModule,
    ExternalModule,
    AccountsModule,
    PilotUatModule,
    PrivacyModule,
    PilotModule,
    OpsModule,
    OnboardingModule,
    MarketplaceModule,
    DeliveryProvidersModule,
    DeliveryGeoModule,
    DeliveryAdminModule,
    RideZonesModule,
    RideRateCardsModule,
    RideQuotesModule,
    RideComplianceModule,
    RideDisputesModule,
    RidePenaltiesModule,
    RideSafetyModule,
    RidesRealtimeModule,
    RidesObservabilityModule,
    RideLifecycleModule,
    RideFinanceModule,
    RideAdvanceModule,
    RideSupportModule,
    RideLoyaltyModule,
    RideEngagementModule,
    FavouriteRidersModule,
    RideTipsModule,
    RecurringRidesModule,
    RidePassModule,
    RideSplitFareModule,
    RideCombinedModule,
    RideWebhooksModule,
    RideReferralsModule,
    DeliveryAddressModule,
    DeliveryServiceabilityModule,
    DeliveryQuoteModule,
    DeliveryJobsModule,
    DeliveryIdempotencyModule,
    DeliveryBookingLockModule,
    DeliveryBookingModule,
    DeliveryPolicyModule,
    DeliveryDisputesModule,
    DeliveryRidersModule,
    DeliveryKycModule,
    CaptainKycModule,
    DeliveryDispatchModule,
    DeliveryRealtimeModule,
    DeliveryTrackingModule,
    DeliveryNotificationsModule,
    DeliveryRiderAuthModule,
    DeliverySafetyModule,
    DeliverySubscriptionsModule,
    DeliveryRiderFlowModule,
    DeliveryRiderFinanceModule,
    DeliveryProofModule,
    DeliveryCodModule,
    DeliveryTelemetryModule,
    DeliveryObservabilityModule,
    DeliverySellerModule,
    DeliveryReconciliationModule,
    DeliveryRewardsModule,
  ],
  providers: [
    CounterService,
    CounterSyncService,
    IndexCleanupService,
    SchedulerService,
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: CorrelationInterceptor },
    { provide: APP_INTERCEPTOR, useClass: DeliveryObservabilityInterceptor },
    { provide: APP_INTERCEPTOR, useClass: MetricsInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_GUARD, useClass: TenantThrottlerGuard },
    { provide: APP_GUARD, useClass: ApiKeyGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: TenantLifecycleGuard },
    { provide: APP_GUARD, useClass: MfaPolicyGuard },
    { provide: APP_GUARD, useClass: FeatureGuard },
  ],
})
export class AppModule implements OnApplicationBootstrap {
  private readonly logger = new Logger(AppModule.name);
  constructor(
    private config: ConfigService,
    private users: UsersService,
    private roles: RolesService,
  ) {}

  async onApplicationBootstrap() {
    // Platform SuperAdmin seeding is opt-in via environment variables.
    // Never ship a hard-coded default password in the source tree.
    const email = this.config.get<string>('SEED_SUPERADMIN_EMAIL')?.trim();
    const password = this.config.get<string>('SEED_SUPERADMIN_PASSWORD')?.trim();
    if (!email || !password) {
      this.logger.log('Platform SuperAdmin seed skipped (SEED_SUPERADMIN_EMAIL/PASSWORD not set)');
      return;
    }
    try {
      const superAdminUser: any = await this.users.seedUser(
        'platform_global',
        email,
        password,
        'Platform SuperAdmin',
        '+91 99999 99999',
      );
      if (superAdminUser && !superAdminUser.isPlatformSuperAdmin) {
        superAdminUser.isPlatformSuperAdmin = true;
        superAdminUser.allBranches = true;
        await superAdminUser.save();
      }
      this.logger.log(`Seeded Platform SuperAdmin: ${email}`);
    } catch (e: any) {
      this.logger.warn(`Seed skipped: ${e.message}`);
    }
  }
}
