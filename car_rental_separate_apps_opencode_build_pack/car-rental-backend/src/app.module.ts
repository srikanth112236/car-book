import { Module, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { join } from 'path';
import { MongooseModule, InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { JwtModule } from '@nestjs/jwt';
import configuration from './config/configuration';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { CorrelationInterceptor } from './common/interceptors/correlation.interceptor';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { TenantLifecycleGuard } from './common/guards/tenant-lifecycle.guard';
import { FeatureGuard } from './common/guards/feature.guard';
import { CounterService } from './common/utils/counter.service';
import { IndexCleanupService } from './common/utils/index-cleanup.service';
import { AuditModule } from './common/audit/audit.module';
import { RedisModule } from './redis/redis.module';
import { EventsModule } from './events/events.module';
import { HealthModule } from './health/health.module';
import { MetaWebhookModule } from './meta-webhook/meta-webhook.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RolesModule } from './roles/roles.module';
import { CrmModule } from './crm/crm.module';
import { BookingsModule } from './bookings/bookings.module';
import { FleetModule } from './fleet/fleet.module';
import { FinanceModule } from './finance/finance.module';
import { RewardsModule } from './rewards/rewards.module';
import { SettingsModule } from './settings/settings.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ReportsModule } from './reports/reports.module';
import { AiModule } from './ai/ai.module';
import { UploadsModule } from './uploads/uploads.module';
import { PortalModule } from './portal/portal.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { SaasBillingModule } from './saas-billing/saas-billing.module';
import { SuperadminModule } from './superadmin/superadmin.module';
import { UsersService } from './users/users.service';
import { RolesService } from './roles/roles.service';
import { ALL_PERMISSIONS } from './roles/dto/role.dto';
import { User, UserSchema } from './users/schemas/user.schema';
import { Role, RoleSchema } from './roles/schemas/role.schema';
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
      { name: 'default', ttl: 60000, limit: 1000 },
      { name: 'auth', ttl: 60000, limit: 60 },
    ]),
    JwtModule.register({ global: true }),
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Role.name, schema: RoleSchema },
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
    EventsModule,
    AuditModule,
    HealthModule,
    MetaWebhookModule,
    AuthModule,
    UsersModule,
    RolesModule,
    SettingsModule,
    CrmModule,
    BookingsModule,
    FleetModule,
    FinanceModule,
    RewardsModule,
    NotificationsModule,
    ReportsModule,
    AiModule,
    UploadsModule,
    PortalModule,
    SubscriptionsModule,
    SuperadminModule,
    SaasBillingModule,
  ],
  providers: [
    CounterService,
    IndexCleanupService,
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: CorrelationInterceptor },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: TenantLifecycleGuard },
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
    try {
      // Seed Platform SuperAdmin User ONLY
      const superAdminEmail = 'admin@platform.local';
      const superAdminUser: any = await this.users.seedUser('platform_global', superAdminEmail, 'SuperAdmin@123', 'Platform SuperAdmin', '+91 99999 99999');
      if (superAdminUser && !superAdminUser.isPlatformSuperAdmin) {
        superAdminUser.isPlatformSuperAdmin = true;
        superAdminUser.allBranches = true;
        await superAdminUser.save();
      }
      this.logger.log(`Seeded Platform SuperAdmin: ${superAdminEmail}`);
    } catch (e: any) {
      this.logger.warn(`Seed skipped: ${e.message}`);
    }
  }
}
