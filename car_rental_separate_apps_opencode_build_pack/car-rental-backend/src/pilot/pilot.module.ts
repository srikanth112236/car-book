import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import {
  AssetAllocation,
  AssetAllocationSchema,
} from '../common/allocation/asset-allocation.schema';
import { BookingStateModule } from '../bookings/booking-state.module';
import { PilotReport, PilotReportSchema } from './schemas/pilot-report.schema';
import { PilotReconciliationService } from './pilot-reconciliation.service';
import { PilotController } from './pilot.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Booking.name, schema: BookingSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: AssetAllocation.name, schema: AssetAllocationSchema },
      { name: PilotReport.name, schema: PilotReportSchema },
    ]),
    BookingStateModule,
  ],
  providers: [PilotReconciliationService],
  controllers: [PilotController],
  exports: [PilotReconciliationService],
})
export class PilotModule {}
