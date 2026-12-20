import { ServiceUnavailableException } from '@nestjs/common';
import {
  CreatePaymentOrderInput,
  CreatePaymentOrderResult,
  GeocodeInput,
  GeocodeResult,
  GeocodingProvider,
  KycProvider,
  MapTileConfig,
  MapTileProvider,
  OtpProvider,
  PaymentProvider,
  PushMessageInput,
  PushMessageResult,
  PushProvider,
  RefundPaymentInput,
  RefundPaymentResult,
  RoutingProvider,
  RouteRequest,
  RouteResult,
  SendOtpInput,
  SendOtpResult,
  VerifyDocumentInput,
  VerifyDocumentResult,
  VerifySelfieInput,
  VerifySelfieResult,
  VerifyWebhookInput,
  VerifyWebhookResult,
} from './provider.interfaces';

function providerNotConfigured(provider: string, reason: string, missingEnv: string[]): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'PROVIDER_NOT_CONFIGURED',
    provider,
    reason,
    missingEnv,
    message: `Delivery provider "${provider}" is not available: ${reason}`,
  });
}

/**
 * Fail-closed providers used in production when a live provider is missing
 * credentials or has no live adapter wired yet (Track 8). Every side-effect
 * call rejects with 503 PROVIDER_NOT_CONFIGURED; webhook verification returns
 * invalid so callers reject the request.
 */
export class UnavailableRoutingProvider implements RoutingProvider {
  readonly live = false;
  readonly devMode = false;
  constructor(
    readonly reason: string,
    readonly missingEnv: string[] = [],
    readonly name = 'routing-unavailable',
  ) {}
  async route(_input: RouteRequest): Promise<RouteResult> {
    throw providerNotConfigured('routing', this.reason, this.missingEnv);
  }
}

export class UnavailableOtpProvider implements OtpProvider {
  readonly live = false;
  readonly devMode = false;
  constructor(
    readonly reason: string,
    readonly missingEnv: string[] = [],
    readonly name = 'otp-unavailable',
  ) {}
  async sendOtp(_input: SendOtpInput): Promise<SendOtpResult> {
    throw providerNotConfigured('otp', this.reason, this.missingEnv);
  }
}

export class UnavailablePushProvider implements PushProvider {
  readonly live = false;
  readonly devMode = false;
  constructor(
    readonly reason: string,
    readonly missingEnv: string[] = [],
    readonly name = 'push-unavailable',
  ) {}
  async send(_input: PushMessageInput): Promise<PushMessageResult> {
    throw providerNotConfigured('push', this.reason, this.missingEnv);
  }
}

export class UnavailablePaymentProvider implements PaymentProvider {
  readonly live = false;
  readonly devMode = false;
  constructor(
    readonly reason: string,
    readonly missingEnv: string[] = [],
    readonly name = 'payment-unavailable',
  ) {}
  async createOrder(_input: CreatePaymentOrderInput): Promise<CreatePaymentOrderResult> {
    throw providerNotConfigured('payment', this.reason, this.missingEnv);
  }
  async verifyWebhook(_input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    return { valid: false, reason: `PROVIDER_NOT_CONFIGURED:${this.reason}` };
  }
  async createRefund(_input: RefundPaymentInput): Promise<RefundPaymentResult> {
    throw providerNotConfigured('payment', this.reason, this.missingEnv);
  }
}

export class UnavailableKycProvider implements KycProvider {
  readonly live = false;
  readonly devMode = false;
  constructor(
    readonly reason: string,
    readonly missingEnv: string[] = [],
    readonly name = 'kyc-unavailable',
  ) {}
  async verifyDocument(_input: VerifyDocumentInput): Promise<VerifyDocumentResult> {
    throw providerNotConfigured('kyc', this.reason, this.missingEnv);
  }
  async verifySelfie(_input: VerifySelfieInput): Promise<VerifySelfieResult> {
    throw providerNotConfigured('kyc', this.reason, this.missingEnv);
  }
  async verifyWebhook(_input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    return { valid: false, reason: `PROVIDER_NOT_CONFIGURED:${this.reason}` };
  }
}

export class UnavailableMapTileProvider implements MapTileProvider {
  readonly live = false;
  readonly devMode = false;
  constructor(
    readonly reason: string,
    readonly missingEnv: string[] = [],
    readonly name = 'map-unavailable',
  ) {}
  config(): MapTileConfig {
    throw providerNotConfigured('map', this.reason, this.missingEnv);
  }
}

export class UnavailableGeocodingProvider implements GeocodingProvider {
  readonly live = false;
  readonly devMode = false;
  constructor(
    readonly reason: string,
    readonly missingEnv: string[] = [],
    readonly name = 'geocoding-unavailable',
  ) {}
  async geocode(_input: GeocodeInput): Promise<GeocodeResult> {
    throw providerNotConfigured('geocoding', this.reason, this.missingEnv);
  }
}
