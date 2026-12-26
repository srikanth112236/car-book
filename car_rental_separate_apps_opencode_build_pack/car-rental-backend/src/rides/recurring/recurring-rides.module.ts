import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushModule } from '../../push/push.module';
import { RecurringRidesController } from './recurring-rides.controller';
import { RecurringRidesService } from './recurring-rides.service';
import { RecurringRide, RecurringRideSchema } from './schemas/recurring-ride.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: RecurringRide.name, schema: RecurringRideSchema },
    ]),
    PushModule,
  ],
  controllers: [RecurringRidesController],
  providers: [RecurringRidesService],
  exports: [RecurringRidesService],
})
export class RecurringRidesModule {}
