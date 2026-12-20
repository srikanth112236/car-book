import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RiderAvailability, RiderAvailabilitySchema } from '../../delivery/riders/schemas/rider-availability.schema';
import { RideAssignment, RideAssignmentSchema } from '../dispatch/schemas/ride-assignment.schema';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { RideDailyCounter, RideDailyCounterSchema } from './schemas/ride-daily-counter.schema';
import { RideFinancial, RideFinancialSchema } from './schemas/ride-financial.schema';
import { RideFinancialService } from './ride-financial.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: RideFinancial.name, schema: RideFinancialSchema },
      { name: RideDailyCounter.name, schema: RideDailyCounterSchema },
      { name: Ride.name, schema: RideSchema },
      { name: RideAssignment.name, schema: RideAssignmentSchema },
      { name: RiderAvailability.name, schema: RiderAvailabilitySchema },
    ]),
  ],
  providers: [RideFinancialService],
  exports: [RideFinancialService, MongooseModule],
})
export class RideFinanceModule {}
