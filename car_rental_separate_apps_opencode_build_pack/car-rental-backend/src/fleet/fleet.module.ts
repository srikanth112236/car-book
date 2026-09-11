import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Vehicle, VehicleSchema } from './schemas/vehicle.schema';
import { Driver, DriverSchema } from './schemas/driver.schema';
import { Ride, RideSchema } from './schemas/ride.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { FleetService } from './fleet.service';
import { FleetController } from './fleet.controller';
import { CounterService } from '../common/utils/counter.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Ride.name, schema: RideSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Customer.name, schema: CustomerSchema },
    ]),
  ],
  providers: [FleetService, CounterService],
  controllers: [FleetController],
  exports: [FleetService, MongooseModule],
})
export class FleetModule {}
