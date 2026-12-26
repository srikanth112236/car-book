import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OutboxModule } from '../../common/outbox/outbox.module';
import { DeliveryUsageModule } from '../usage/delivery-usage.module';
import { DeliveryRiderFinanceModule } from '../finance/delivery-rider-finance.module';
import { RewardsCoreModule } from '../rewards/rewards-core.module';
import { DeliveryOtpModule } from '../otp/delivery-otp.module';
import { DeliveryJob, DeliveryJobSchema } from './schemas/delivery-job.schema';
import { DeliveryStop, DeliveryStopSchema } from './schemas/delivery-stop.schema';
import { DeliveryParcel, DeliveryParcelSchema } from './schemas/delivery-parcel.schema';
import { DeliveryEvent, DeliveryEventSchema } from './schemas/delivery-event.schema';
import { DeliveryJobStateMachineService } from './delivery-job-state.service';
import { PushModule } from '../../push/push.module';

@Module({
  imports: [
    OutboxModule,
    DeliveryUsageModule,
    DeliveryRiderFinanceModule,
    DeliveryOtpModule,
    RewardsCoreModule,
    PushModule,
    MongooseModule.forFeature([
      { name: DeliveryJob.name, schema: DeliveryJobSchema },
      { name: DeliveryStop.name, schema: DeliveryStopSchema },
      { name: DeliveryParcel.name, schema: DeliveryParcelSchema },
      { name: DeliveryEvent.name, schema: DeliveryEventSchema },
    ]),
  ],
  providers: [DeliveryJobStateMachineService],
  exports: [DeliveryJobStateMachineService],
})
export class DeliveryJobsModule {}
