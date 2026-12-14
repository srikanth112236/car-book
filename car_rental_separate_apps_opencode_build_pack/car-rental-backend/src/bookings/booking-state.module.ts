import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Booking, BookingSchema } from './schemas/booking.schema';
import { WaitlistEntry, WaitlistEntrySchema } from './schemas/waitlist-entry.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import {
  CompanySettings,
  CompanySettingsSchema,
} from '../settings/schemas/company-settings.schema';
import {
  AssetAllocation,
  AssetAllocationSchema,
} from '../common/allocation/asset-allocation.schema';
import { BookingStateService } from './booking-state.service';
import { SettingsModule } from '../settings/settings.module';

/**
 * Shared single-writer for booking status. Depends only on global services and
 * its own models so Inspections, Fleet, Finance, Portal and Bookings can all
 * import it without circular modules.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Booking.name, schema: BookingSchema },
      { name: WaitlistEntry.name, schema: WaitlistEntrySchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: AssetAllocation.name, schema: AssetAllocationSchema },
    ]),
    SettingsModule,
  ],
  providers: [BookingStateService],
  exports: [BookingStateService],
})
export class BookingStateModule {}
