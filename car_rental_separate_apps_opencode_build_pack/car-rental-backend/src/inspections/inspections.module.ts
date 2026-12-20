import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Inspection, InspectionSchema } from './schemas/inspection.schema';
import { InspectionTemplate, InspectionTemplateSchema } from './schemas/inspection-template.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { InspectionsController } from './inspections.controller';
import { InspectionsService } from './inspections.service';
import { UploadsModule } from '../uploads/uploads.module';
import { BookingStateModule } from '../bookings/booking-state.module';
import { ContractsModule } from '../contracts/contracts.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Inspection.name, schema: InspectionSchema },
      { name: InspectionTemplate.name, schema: InspectionTemplateSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Vehicle.name, schema: VehicleSchema },
    ]),
    UploadsModule,
    BookingStateModule,
    ContractsModule,
  ],
  controllers: [InspectionsController],
  providers: [InspectionsService],
  exports: [InspectionsService],
})
export class InspectionsModule {}
