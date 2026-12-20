import { Module } from '@nestjs/common';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { DeliveryMapService } from './delivery-map.service';

@Module({
  imports: [DeliveryProvidersModule],
  providers: [DeliveryMapService],
  exports: [DeliveryMapService],
})
export class DeliveryMapModule {}
