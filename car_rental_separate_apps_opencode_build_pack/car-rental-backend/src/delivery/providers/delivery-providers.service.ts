import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  checkDeliveryProviderEnv,
  createDeliveryProviders,
  DeliveryFeatureFlags,
  DeliveryProviderBundle,
  DeliveryProviderEnvCheck,
  DeliveryProviderKey,
  DeliveryProviderStatus,
} from './delivery-provider-config';

/**
 * Resolves the active delivery provider adapters once at boot (Chunk 0.3).
 * Dev/staging gets deterministic dev adapters; production fails closed when
 * credentials are missing or a live adapter is not wired yet.
 */
@Injectable()
export class DeliveryProvidersService {
  private readonly bundle: DeliveryProviderBundle;

  constructor() {
    this.bundle = createDeliveryProviders(process.env);
  }

  get routing() {
    return this.bundle.routing;
  }
  get otp() {
    return this.bundle.otp;
  }
  get push() {
    return this.bundle.push;
  }
  get payment() {
    return this.bundle.payment;
  }
  get kyc() {
    return this.bundle.kyc;
  }
  get map() {
    return this.bundle.map;
  }

  get geocoding() {
    return this.bundle.geocoding;
  }

  get maskedCall() {
    return this.bundle.maskedCall;
  }

  get flags(): DeliveryFeatureFlags {
    return this.bundle.flags;
  }

  getStatus(): DeliveryProviderStatus[] {
    return this.bundle.statuses.map((status) => ({ ...status, missingEnv: [...status.missingEnv] }));
  }

  getStatusFor(key: DeliveryProviderKey): DeliveryProviderStatus | undefined {
    return this.getStatus().find((status) => status.key === key);
  }

  isReady(key: DeliveryProviderKey): boolean {
    return Boolean(this.getStatusFor(key)?.ready);
  }

  isDeliveryEnabled(): boolean {
    return this.bundle.flags.deliveryEnabled;
  }

  /** Hard feature gate for delivery controllers/services (DELIVERY_ENABLED). */
  assertDeliveryEnabled(): void {
    if (!this.bundle.flags.deliveryEnabled) {
      throw new ServiceUnavailableException({
        code: 'DELIVERY_DISABLED',
        message: 'Local delivery is disabled (DELIVERY_ENABLED=false)',
      });
    }
  }

  getEnvCheck(): DeliveryProviderEnvCheck {
    return checkDeliveryProviderEnv(process.env);
  }
}
