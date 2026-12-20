import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  hashDeliveryTrackingToken,
  verifyDeliveryTrackingToken,
} from '../tracking/delivery-tracking-token.service';
import {
  normalizeDeliveryRealtimePrincipal,
  type DeliveryRealtimePrincipal,
} from './delivery-realtime.types';

export class DeliveryRealtimeAuthError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'DeliveryRealtimeAuthError';
    this.code = code;
  }
}

/**
 * Verifies the JWT supplied on the delivery WebSocket handshake and converts
 * claims to a scoped rider/customer/admin/support principal (Chunk 4.1).
 * Tokens without company scope or a permitted delivery role are rejected.
 */
@Injectable()
export class DeliveryRealtimeAuthService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async authenticate(token: string): Promise<DeliveryRealtimePrincipal> {
    const raw = typeof token === 'string' ? token.trim() : '';
    if (!raw) throw new DeliveryRealtimeAuthError('AUTH_REQUIRED', 'Authentication token is required');
    const secret =
      this.config?.get<string>('app.jwtAccessSecret') ||
      process.env.JWT_ACCESS_SECRET ||
      'wheelhouse-dev-secret-change-me';
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(raw, { secret });
    } catch (error: any) {
      const expired = String(error?.name || '').toLowerCase().includes('expired');
      // Guest tracking tokens are HMAC job-scoped tokens with a single dot
      // (`payload.signature`), never JWTs. Accept them as a restricted
      // `tracking` principal that can only join its own job room (Chunk 4.2).
      if (!expired && raw.split('.').length === 2) {
        try {
          const tracking = verifyDeliveryTrackingToken(raw, { env: process.env });
          return {
            role: 'tracking',
            companyId: tracking.companyId,
            trackingJobId: tracking.jobId,
            trackingTokenHash: hashDeliveryTrackingToken(raw),
          };
        } catch (trackingError: any) {
          const trackingExpired = /expired/i.test(String(trackingError?.message || ''));
          throw new DeliveryRealtimeAuthError(
            trackingExpired ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_INVALID',
            trackingExpired ? 'Tracking token has expired' : 'Authentication token is invalid',
          );
        }
      }
      throw new DeliveryRealtimeAuthError(
        expired ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_INVALID',
        expired ? 'Authentication token has expired' : 'Authentication token is invalid',
      );
    }
    try {
      return normalizeDeliveryRealtimePrincipal(payload as Record<string, any>);
    } catch (error: any) {
      const message = String(error?.message || 'invalid claims');
      throw new DeliveryRealtimeAuthError('AUTH_INVALID', message);
    }
  }
}
