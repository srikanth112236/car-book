import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DeliveryAddressModule } from '../../delivery/address/delivery-address.module';
import { RideRateCard, RideRateCardSchema } from '../ratecards/schemas/ride-rate-card.schema';
import { RideZonesModule } from '../zones/ride-zones.module';
import { RideQuote, RideQuoteSchema } from './schemas/ride-quote.schema';
import { RideQuotesService } from './ride-quotes.service';
import { RideQuoteController } from './ride-quote.controller';
import { RidePassModule } from '../pass/ride-pass.module';

@Module({
  imports: [
    RideZonesModule,
    DeliveryAddressModule,
    RidePassModule,
    MongooseModule.forFeature([
      { name: RideQuote.name, schema: RideQuoteSchema },
      { name: RideRateCard.name, schema: RideRateCardSchema },
    ]),
  ],
  controllers: [RideQuoteController],
  providers: [RideQuotesService],
  exports: [RideQuotesService, MongooseModule],
})
export class RideQuotesModule {}
