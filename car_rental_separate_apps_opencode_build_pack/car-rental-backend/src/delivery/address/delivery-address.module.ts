import { Module } from '@nestjs/common';
import { DeliveryProvidersModule } from '../providers/delivery-providers.module';
import { DeliveryDistanceService } from './delivery-distance.service';
import { DeliveryAddressService } from './delivery-address.service';

/**
 * Address/geo validation + distance primitives (Chunk 2.2). No controllers
 * yet: Chunk 2.3 serviceability and 2.4 quote consume these exported services.
 */
@Module({
  imports: [DeliveryProvidersModule],
  providers: [DeliveryDistanceService, DeliveryAddressService],
  exports: [DeliveryDistanceService, DeliveryAddressService],
})
export class DeliveryAddressModule {}
