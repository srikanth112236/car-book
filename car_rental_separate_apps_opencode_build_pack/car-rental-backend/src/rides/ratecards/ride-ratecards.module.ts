import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideRateCard, RideRateCardSchema } from './schemas/ride-rate-card.schema';
import { RideRateCardsService } from './ride-ratecards.service';
import { RideRateCardsAdminController } from './ride-ratecards.admin.controller';

@Module({
  imports: [
    RideIdempotencyModule,
    MongooseModule.forFeature([{ name: RideRateCard.name, schema: RideRateCardSchema }]),
  ],
  controllers: [RideRateCardsAdminController],
  providers: [RideRateCardsService],
  exports: [RideRateCardsService, MongooseModule],
})
export class RideRateCardsModule {}
