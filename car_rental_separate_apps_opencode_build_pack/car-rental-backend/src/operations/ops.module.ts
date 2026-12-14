import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { OpsCommandService } from './ops-command.service';
import { OpsController } from './ops.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Booking.name, schema: BookingSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Customer.name, schema: CustomerSchema },
    ]),
  ],
  providers: [OpsCommandService],
  controllers: [OpsController],
  exports: [OpsCommandService],
})
export class OpsModule {}
