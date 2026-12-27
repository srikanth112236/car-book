import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  assertRiderPrincipalActive,
  resolveJwtAccessSecret,
} from '../../common/security/principal-status-check';

export interface DeliveryRiderPrincipal {
  riderId: string;
  companyId: string;
  userId?: string;
  deviceId?: string;
}

/**
 * Rider-namespace bearer authentication (Chunk 4.3 foundation for the
 * separate `/rider/*` workspace; full rider OTP/refresh issuance lands in
 * Chunk 5.1). Only `Authorization: Bearer` rider tokens are accepted; staff
 * cookies and staff/non-rider JWTs are rejected.
 */
@Injectable()
export class RiderBearerGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header = req?.headers?.authorization;
    if (typeof header !== 'string' || !/^Bearer\s+/i.test(header)) {
      throw new UnauthorizedException('Rider bearer token is required');
    }
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) throw new UnauthorizedException('Rider bearer token is required');

    const secret = resolveJwtAccessSecret(this.config);
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(token, { secret });
    } catch {
      throw new UnauthorizedException('Invalid or expired rider token');
    }

    const role = String(payload?.role || payload?.userType || '').trim().toLowerCase();
    const kind = String(payload?.kind || payload?.tokenType || '').trim().toLowerCase();
    const roles = Array.isArray(payload?.roles)
      ? payload.roles.map((entry: any) => String(entry ?? '').trim().toLowerCase())
      : [];
    const isRider =
      kind === 'rider' ||
      kind === 'delivery_rider' ||
      role === 'rider' ||
      role === 'delivery_rider' ||
      roles.includes('rider') ||
      roles.includes('delivery_rider');
    if (!isRider) {
      throw new ForbiddenException('Staff or non-rider tokens cannot access rider routes');
    }

    const riderId = String(payload?.riderId || payload?.deliveryRiderId || '').trim();
    const companyId = String(payload?.companyId || '').trim();
    if (!riderId || !companyId) {
      throw new ForbiddenException('Rider token is missing riderId or companyId');
    }
    await assertRiderPrincipalActive(this.connection, { companyId, riderId, payload });
    const principal: DeliveryRiderPrincipal = {
      riderId,
      companyId,
      ...(payload?.sub ? { userId: String(payload.sub) } : {}),
      ...(payload?.deviceId ? { deviceId: String(payload.deviceId) } : {}),
    };
    req.deliveryRider = principal;
    return true;
  }
}

export const CurrentDeliveryRider = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): DeliveryRiderPrincipal => {
    return ctx.switchToHttp().getRequest().deliveryRider;
  },
);
