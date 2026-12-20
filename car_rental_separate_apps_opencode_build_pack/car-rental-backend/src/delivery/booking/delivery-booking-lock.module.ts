import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryBookingLock, DeliveryBookingLockSchema } from './schemas/delivery-booking-lock.schema';
import { DeliveryBookingLockService } from './delivery-booking-lock.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: DeliveryBookingLock.name, schema: DeliveryBookingLockSchema }]),
  ],
  providers: [DeliveryBookingLockService],
  exports: [DeliveryBookingLockService],
})
export class DeliveryBookingLockModule {}
