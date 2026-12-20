import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryJob, DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliveryMapModule } from '../maps/delivery-map.module';
import { DeliveryRealtimeModule } from '../realtime/delivery-realtime.module';
import { DeliveryTrackingController } from './delivery-tracking.controller';
import { DeliveryTrackingService } from './delivery-tracking.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: DeliveryJob.name, schema: DeliveryJobSchema }]),
    DeliveryRealtimeModule,
    DeliveryMapModule,
  ],
  controllers: [DeliveryTrackingController],
  providers: [DeliveryTrackingService],
  exports: [DeliveryTrackingService],
})
export class DeliveryTrackingModule {}
