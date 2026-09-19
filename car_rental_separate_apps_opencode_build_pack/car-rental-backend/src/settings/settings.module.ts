import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CompanySettings, CompanySettingsSchema } from './schemas/company-settings.schema';
import { Branch, BranchSchema } from './schemas/branch.schema';
import { FeatureFlag, FeatureFlagSchema } from './schemas/feature-flag.schema';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';

import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';

import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { Quote, QuoteSchema } from '../bookings/schemas/quote.schema';
import { ExportService } from './export.service';
import { ExportController } from './export.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: FeatureFlag.name, schema: FeatureFlagSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: User.name, schema: UserSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Quote.name, schema: QuoteSchema },
    ]),
  ],
  providers: [SettingsService, ExportService],
  controllers: [SettingsController, ExportController],
  exports: [SettingsService, ExportService],
})
export class SettingsModule {}
