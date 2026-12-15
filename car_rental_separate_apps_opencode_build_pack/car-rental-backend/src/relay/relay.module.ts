import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RelayHub, RelayHubSchema } from './schemas/relay-hub.schema';
import { RelayLeg, RelayLegSchema } from './schemas/relay-leg.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { TelematicsPosition, TelematicsPositionSchema } from '../fleet/schemas/telematics-position.schema';
import { RelayService } from './relay.service';
import { RelayController } from './relay.controller';
import { RelayPublicController } from './relay-public.controller';
import { BookingsModule } from '../bookings/bookings.module';
import { BookingStateModule } from '../bookings/booking-state.module';
import { FleetModule } from '../fleet/fleet.module';
import { AuditModule } from '../common/audit/audit.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: RelayHub.name, schema: RelayHubSchema },
      { name: RelayLeg.name, schema: RelayLegSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: TelematicsPosition.name, schema: TelematicsPositionSchema },
    ]),
    BookingsModule,
    BookingStateModule,
    FleetModule,
    AuditModule,
  ],
  providers: [RelayService],
  controllers: [RelayController, RelayPublicController],
  exports: [RelayService, MongooseModule],
})
export class RelayModule {}
