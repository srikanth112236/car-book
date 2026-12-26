import { Module } from '@nestjs/common';
import { DeliveryProvidersService } from './delivery-providers.service';
import {
  DELIVERY_GEOCODING_PROVIDER,
  DELIVERY_KYC_PROVIDER,
  DELIVERY_MAP_PROVIDER,
  DELIVERY_MASKED_CALL_PROVIDER,
  DELIVERY_OTP_PROVIDER,
  DELIVERY_PAYMENT_PROVIDER,
  DELIVERY_PUSH_PROVIDER,
  DELIVERY_ROUTING_PROVIDER,
} from './provider.tokens';

/**
 * Provider abstraction layer (Chunk 0.3). No controllers yet; later delivery
 * modules inject the tokens or DeliveryProvidersService.
 */
@Module({
  providers: [
    DeliveryProvidersService,
    {
      provide: DELIVERY_ROUTING_PROVIDER,
      useFactory: (svc: DeliveryProvidersService) => svc.routing,
      inject: [DeliveryProvidersService],
    },
    {
      provide: DELIVERY_OTP_PROVIDER,
      useFactory: (svc: DeliveryProvidersService) => svc.otp,
      inject: [DeliveryProvidersService],
    },
    {
      provide: DELIVERY_PUSH_PROVIDER,
      useFactory: (svc: DeliveryProvidersService) => svc.push,
      inject: [DeliveryProvidersService],
    },
    {
      provide: DELIVERY_PAYMENT_PROVIDER,
      useFactory: (svc: DeliveryProvidersService) => svc.payment,
      inject: [DeliveryProvidersService],
    },
    {
      provide: DELIVERY_KYC_PROVIDER,
      useFactory: (svc: DeliveryProvidersService) => svc.kyc,
      inject: [DeliveryProvidersService],
    },
    {
      provide: DELIVERY_MAP_PROVIDER,
      useFactory: (svc: DeliveryProvidersService) => svc.map,
      inject: [DeliveryProvidersService],
    },
    {
      provide: DELIVERY_GEOCODING_PROVIDER,
      useFactory: (svc: DeliveryProvidersService) => svc.geocoding,
      inject: [DeliveryProvidersService],
    },
    {
      provide: DELIVERY_MASKED_CALL_PROVIDER,
      useFactory: (svc: DeliveryProvidersService) => svc.maskedCall,
      inject: [DeliveryProvidersService],
    },
  ],
  exports: [
    DeliveryProvidersService,
    DELIVERY_ROUTING_PROVIDER,
    DELIVERY_OTP_PROVIDER,
    DELIVERY_PUSH_PROVIDER,
    DELIVERY_PAYMENT_PROVIDER,
    DELIVERY_KYC_PROVIDER,
    DELIVERY_MAP_PROVIDER,
    DELIVERY_GEOCODING_PROVIDER,
    DELIVERY_MASKED_CALL_PROVIDER,
  ],
})
export class DeliveryProvidersModule {}
