import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AiService } from './ai.service';
import { AiController } from './ai.controller';
import { DeepSeekProvider } from './deepseek.provider';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Booking.name, schema: BookingSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Vehicle.name, schema: VehicleSchema },
    ]),
  ],
  providers: [AiService, DeepSeekProvider],
  controllers: [AiController],
  exports: [AiService],
})
export class AiModule {}

