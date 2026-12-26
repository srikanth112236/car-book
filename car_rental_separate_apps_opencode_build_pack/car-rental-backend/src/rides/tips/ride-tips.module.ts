import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushModule } from '../../push/push.module';
import { RideTipsController } from './ride-tips.controller';
import { RideTipsService } from './ride-tips.service';
import { RideTip, RideTipSchema } from './schemas/ride-tip.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: RideTip.name, schema: RideTipSchema }]),
    PushModule,
  ],
  controllers: [RideTipsController],
  providers: [RideTipsService],
  exports: [RideTipsService],
})
export class RideTipsModule {}
