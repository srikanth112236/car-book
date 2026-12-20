import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Booking, BookingSchema } from '../../bookings/schemas/booking.schema';
import { UploadsModule } from '../../uploads/uploads.module';
import { Geofence, GeofenceSchema } from '../schemas/geofence.schema';
import { Vehicle, VehicleSchema } from '../schemas/vehicle.schema';
import { EquipmentShiftsController } from './equipment-shifts.controller';
import { EquipmentShiftsService } from './equipment-shifts.service';
import {
  EquipmentShift,
  EquipmentShiftSchema,
} from './schemas/equipment-shift.schema';

/**
 * Commercial/heavy equipment shift proof module (Chunk 6.4): hour-meter
 * start/end photo proof, shift log, geofence-backed idle/waiting timers,
 * operator/attachment checks and deterministic dispute evidence bundle.
 */
@Module({
  imports: [
    UploadsModule,
    MongooseModule.forFeature([
      { name: EquipmentShift.name, schema: EquipmentShiftSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Geofence.name, schema: GeofenceSchema },
    ]),
  ],
  controllers: [EquipmentShiftsController],
  providers: [EquipmentShiftsService],
  exports: [EquipmentShiftsService],
})
export class EquipmentShiftsModule {}
