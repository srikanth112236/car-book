import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Booking, BookingSchema } from './schemas/booking.schema';
import { Quote, QuoteSchema } from './schemas/quote.schema';
import { RentalPackage, RentalPackageSchema } from './schemas/package.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { BookingsService } from './bookings.service';
import { BookingsController } from './bookings.controller';
import { PricingService } from './pricing.service';
import { CounterService } from '../common/utils/counter.service';
import { AuditModule } from '../common/audit/audit.module';

import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Branch, BranchSchema } from '../settings/schemas/branch.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { PlatformSettings, PlatformSettingsSchema } from '../superadmin/schemas/platform-settings.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Booking.name, schema: BookingSchema },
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
    ]),
  ],
  providers: [BookingsService, PricingService, CounterService],
  controllers: [BookingsController],
  exports: [BookingsService, MongooseModule],
})
export class BookingsModule {}
